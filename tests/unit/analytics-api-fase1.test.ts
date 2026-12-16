/**
 * API ANALYTICS, FASE 1 — contrato, autenticação e proteção (DSK-INT-02).
 *
 * Cobre, contra as rotas reais `/api/v1/analytics/{saude,definicoes}` e contra o
 * pipeline `executarLeitura` com um endpoint sintético que exige escopo e lê a
 * organização do contexto:
 *
 *   1. token ausente, inválido, desconhecido, expirado e revogado;
 *   2. token de analytics sem o escopo do endpoint (com auditoria da recusa);
 *   3. token de analytics misto, sem prazo, ou com prazo acima de 90 dias;
 *   5. token administrativo comum (sem escopo de analytics);
 *   6. duas organizações: o cache nunca atravessa, a resposta é sempre da
 *      organização do token;
 *   7. parâmetro de organização (e desconhecido, e repetido) recusado;
 *   8. revogação com o cache já quente;
 *   9. cota por token e por organização, com custo e cabeçalhos;
 *  10. armazenamento compartilhado fora do ar → 503 (fail-closed);
 *  11. auditoria sem segredo, sem IP, sem dado pessoal;
 *   +  HTTPS em produção, credencial em query string, sessão de cookie recusada.
 *
 * O banco é o dublê de `tests/helpers/admin-de-api-tokens.ts` (só `api_tokens`)
 * e o Redis é um armazém em memória injetado no lugar de `obterArmazem`.
 */
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import {
  criarAdminDeTokens,
  linhaDeToken,
  type LinhaDeToken,
  type RegistroDoAdmin,
} from "@/tests/helpers/admin-de-api-tokens";

const deps = vi.hoisted(() => ({
  admin: vi.fn(),
  audit: vi.fn(async (_evento: unknown) => undefined),
  falha: vi.fn(async () => undefined),
  armazem: vi.fn(),
  agregar: vi.fn(),
}));

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: deps.admin }));
vi.mock("@/lib/audit", () => ({ audit: deps.audit }));
vi.mock("@/lib/analytics/armazem", () => ({ obterArmazem: deps.armazem }));
// Fase 2: a saúde passou a ler a organização pelo agregador SQL. Aqui ele é dublê
// (o banco real é provado em tests/invariants/analytics-agregadores.test.ts).
vi.mock("@/lib/analytics/banco", async () => {
  const real = await vi.importActual<typeof import("@/lib/analytics/banco")>("@/lib/analytics/banco");
  return { ...real, agregar: deps.agregar };
});
vi.mock("@/lib/auth/rate-limit", async () => {
  const real = await vi.importActual<typeof import("@/lib/auth/rate-limit")>("@/lib/auth/rate-limit");
  return { ...real, tokenFailureLimited: async () => false, registrarFalhaDeToken: deps.falha };
});

import { GET as definicoes } from "@/app/api/v1/analytics/definicoes/route";
import { GET as saude } from "@/app/api/v1/analytics/saude/route";
import type { Armazem } from "@/lib/analytics/armazem";
import { LIMITE_POR_ORGANIZACAO, LIMITE_POR_TOKEN } from "@/lib/analytics/limite";
import { executarLeitura } from "@/lib/analytics/rota";
import { ENDPOINTS_IMPLEMENTADOS } from "@/lib/analytics/versao";
import { isPublicPath } from "@/lib/auth/public-paths";

const ORG_A = "aaaaaaaa-0000-4000-8000-00000000000a";
const ORG_B = "bbbbbbbb-0000-4000-8000-00000000000b";

const T = {
  a: "dsk_a0000001_analyticsdaorganizacaoA",
  aSoLeads: "dsk_a0000002_analyticssoleadsdaorgA",
  b: "dsk_b0000001_analyticsdaorganizacaoB",
  admin: "dsk_c0000001_tokencomumadministrador",
  misto: "dsk_c0000002_analyticsmisturadocomrole",
  semPrazo: "dsk_c0000003_analyticssemvalidade",
  prazoLongo: "dsk_c0000004_analyticscom365dias",
  revogado: "dsk_c0000005_analyticsrevogado",
  expirado: "dsk_c0000006_analyticsexpirado",
};

let reg: RegistroDoAdmin;
let tokens: Map<string, LinhaDeToken>;

/** Armazém em memória com chaves visíveis, e interruptores de falha. */
class ArmazemDeTeste implements Armazem {
  valores = new Map<string, string>();
  leituras: string[] = [];
  falhar = false;
  async incrementar(chave: string, custo: number) {
    if (this.falhar) throw new Error("ECONNREFUSED");
    const atual = Number(this.valores.get(chave) ?? 0) + custo;
    this.valores.set(chave, String(atual));
    return atual;
  }
  async ler(chave: string) {
    if (this.falhar) throw new Error("ECONNREFUSED");
    this.leituras.push(chave);
    return this.valores.get(chave) ?? null;
  }
  async gravar(chave: string, valor: string) {
    if (this.falhar) throw new Error("ECONNREFUSED");
    this.valores.set(chave, valor);
  }
  chaves(prefixo: string) {
    return [...this.valores.keys()].filter((k) => k.startsWith(prefixo));
  }
}
let armazem: ArmazemDeTeste;

beforeEach(() => {
  vi.clearAllMocks();
  reg = { acessosInesperados: [], usosRegistrados: [] };
  const todos = [
    "analytics:leads",
    "analytics:funil",
    "analytics:atendimento",
    "analytics:atribuicao",
    "analytics:atendentes",
  ];
  tokens = new Map<string, LinhaDeToken>([
    [T.a, linhaDeToken({ id: "tok-a", organization_id: ORG_A, scopes: todos }, 90)],
    [T.aSoLeads, linhaDeToken({ id: "tok-a-leads", organization_id: ORG_A, scopes: ["analytics:leads"] }, 30)],
    [T.b, linhaDeToken({ id: "tok-b", organization_id: ORG_B, scopes: todos }, 90)],
    [
      T.admin,
      linhaDeToken(
        { id: "tok-admin", organization_id: ORG_A, scopes: ["mcp:read", "mcp:write", "role:admin", "config:read"] },
        null,
      ),
    ],
    [T.misto, linhaDeToken({ id: "tok-misto", organization_id: ORG_A, scopes: ["analytics:funil", "role:admin"] }, 30)],
    [T.semPrazo, linhaDeToken({ id: "tok-sem-prazo", organization_id: ORG_A, scopes: ["analytics:funil"] }, null)],
    [T.prazoLongo, linhaDeToken({ id: "tok-longo", organization_id: ORG_A, scopes: ["analytics:funil"] }, 365)],
    [
      T.revogado,
      linhaDeToken(
        { id: "tok-rev", organization_id: ORG_A, scopes: ["analytics:funil"], revoked_at: "2026-12-01T00:00:00Z" },
        30,
      ),
    ],
    [
      T.expirado,
      {
        ...linhaDeToken({ id: "tok-exp", organization_id: ORG_A, scopes: ["analytics:funil"] }, 30),
        created_at: "2026-01-01T00:00:00Z",
        expires_at: "2026-02-01T00:00:00Z",
      },
    ],
  ]);
  deps.admin.mockImplementation(() => criarAdminDeTokens(tokens, reg));
  armazem = new ArmazemDeTeste();
  deps.armazem.mockImplementation(() => armazem);
  deps.agregar.mockImplementation(async (_nome: string, org: string) => saudeBruta(org));
});

/** Saída fictícia de fn_analytics_saude, diferente por organização. */
function saudeBruta(org: string) {
  const a = org === ORG_A;
  return {
    medido_em: "2026-12-16T12:00:00Z",
    ultima_mensagem_recebida: a ? "2026-12-16T11:30:00Z" : null,
    fila_de_eventos: { pendentes: 0, atraso_segundos: 0 },
    janela_de_cobertura_dias: 90,
    leads_90d: a ? 40 : 0,
    leads_com_origem_90d: a ? 30 : 0,
    leads_meta_ads_90d: a ? 20 : 0,
    leads_meta_ads_com_ad_id_90d: a ? 18 : 0,
    leads_meta_ads_com_ctwa_clid_90d: a ? 3 : 0,
  };
}

afterEach(() => {
  vi.unstubAllEnvs();
});

function req(caminho: string, opcoes: { token?: string; headers?: Record<string, string> } = {}) {
  const headers: Record<string, string> = { ...(opcoes.headers ?? {}) };
  if (opcoes.token) headers.authorization = `Bearer ${opcoes.token}`;
  return new NextRequest(`http://localhost${caminho}`, { headers });
}

/** Corpo JSON lido sem esquema: o teste confere campo a campo. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = Record<string, any>;

async function corpo(res: Response): Promise<Json> {
  return (await res.json()) as Json;
}

/** Endpoint sintético: exige `analytics:funil`, cacheia e devolve a organização do contexto. */
function endpointDeOrganizacao(calcular = vi.fn(async (ctx: { organizationId: string }) => ({ org: ctx.organizationId }))) {
  return {
    calcular,
    rodar: (r: NextRequest) =>
      executarLeitura(r, {
        nome: "sintetico",
        escopo: "analytics:funil",
        custo: 1,
        parametros: z.object({ de: z.string().optional() }).strict(),
        leDadosDoTenant: true,
        cacheSeg: 300,
        calcular,
      }),
  };
}

describe("1. credencial ausente, inválida, desconhecida, expirada, revogada", () => {
  it("sem Authorization → 401 unauthenticated (e conta como falha)", async () => {
    const res = await saude(req("/api/v1/analytics/saude"));
    expect(res.status).toBe(401);
    expect((await corpo(res)).error.code).toBe("unauthenticated");
    expect(deps.falha).toHaveBeenCalledWith(null);
  });

  it("sessão de navegador (cookie) sem bearer também é 401: a API é só de integração", async () => {
    const res = await saude(req("/api/v1/analytics/saude", { headers: { cookie: "sb-access-token=abc" } }));
    expect(res.status).toBe(401);
  });

  it("formato inválido e token desconhecido → 401", async () => {
    expect((await saude(req("/api/v1/analytics/saude", { token: "nao-e-dsk" }))).status).toBe(401);
    expect((await saude(req("/api/v1/analytics/saude", { token: "dsk_ffff_naoexiste" }))).status).toBe(401);
  });

  it("expirado → 401 token_expired; revogado → 401 token_revoked", async () => {
    const exp = await saude(req("/api/v1/analytics/saude", { token: T.expirado }));
    expect(exp.status).toBe(401);
    expect((await corpo(exp)).error.code).toBe("token_expired");
    const rev = await saude(req("/api/v1/analytics/saude", { token: T.revogado }));
    expect(rev.status).toBe(401);
    expect((await corpo(rev)).error.code).toBe("token_revoked");
  });

  it("nenhuma recusa de autenticação registra uso nem toca o armazém", async () => {
    await saude(req("/api/v1/analytics/saude", { token: T.revogado }));
    expect(reg.usosRegistrados).toEqual([]);
    expect(armazem.valores.size).toBe(0);
  });
});

describe("2. token de analytics sem o escopo do endpoint", () => {
  it("→ 403 forbidden, auditado como analytics.denied, sem calcular nem cobrar cota", async () => {
    const e = endpointDeOrganizacao();
    const res = await e.rodar(req("/api/v1/analytics/sintetico", { token: T.aSoLeads }));
    expect(res.status).toBe(403);
    expect((await corpo(res)).error.code).toBe("forbidden");
    expect(e.calcular).not.toHaveBeenCalled();
    expect(armazem.chaves("analytics:cota")).toEqual([]);
    expect(deps.audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "analytics.denied", actorApiTokenId: "tok-a-leads", organizationId: ORG_A }),
    );
  });
});

describe("3 e 5. token de outra finalidade", () => {
  it.each([
    ["misto (analytics + role:admin)", T.misto],
    ["sem prazo", T.semPrazo],
    ["com prazo de 365 dias", T.prazoLongo],
    ["administrativo comum, sem analytics", T.admin],
  ])("%s → 403 token_finalidade_incompativel, sem registrar uso", async (_n, token) => {
    for (const rota of [saude, definicoes]) {
      const res = await rota(req("/api/v1/analytics/saude", { token }));
      expect(res.status).toBe(403);
      expect((await corpo(res)).error.code).toBe("token_finalidade_incompativel");
    }
    expect(reg.usosRegistrados).toEqual([]);
    expect(deps.falha).not.toHaveBeenCalled();
  });
});

describe("6. duas organizações", () => {
  it("mesmos parâmetros, cache quente: cada token recebe a SUA organização", async () => {
    const e = endpointDeOrganizacao();
    const a1 = await corpo(await e.rodar(req("/api/v1/analytics/sintetico?de=2026-11-01", { token: T.a })));
    const b1 = await corpo(await e.rodar(req("/api/v1/analytics/sintetico?de=2026-11-01", { token: T.b })));
    const a2 = await corpo(await e.rodar(req("/api/v1/analytics/sintetico?de=2026-11-01", { token: T.a })));
    const b2 = await corpo(await e.rodar(req("/api/v1/analytics/sintetico?de=2026-11-01", { token: T.b })));
    expect([a1.data.org, a2.data.org]).toEqual([ORG_A, ORG_A]);
    expect([b1.data.org, b2.data.org]).toEqual([ORG_B, ORG_B]);
    // Calculou uma vez por organização; a segunda leitura de cada uma veio do cache DELA.
    expect(e.calcular).toHaveBeenCalledTimes(2);
    const chaves = armazem.chaves("analytics:cache");
    expect(chaves).toHaveLength(2);
    expect(chaves.filter((k) => k.includes(ORG_A))).toHaveLength(1);
    expect(chaves.filter((k) => k.includes(ORG_B))).toHaveLength(1);
  });

  it("a cota de uma organização não consome a da outra", async () => {
    for (let i = 0; i < LIMITE_POR_TOKEN; i += 1) await definicoes(req("/api/v1/analytics/definicoes", { token: T.a }));
    expect((await definicoes(req("/api/v1/analytics/definicoes", { token: T.a }))).status).toBe(429);
    expect((await definicoes(req("/api/v1/analytics/definicoes", { token: T.b }))).status).toBe(200);
  });

  it("a saúde nunca devolve a credencial de outro token, mesmo com o cache de dados compartilhado na organização", async () => {
    const a = await corpo(await saude(req("/api/v1/analytics/saude", { token: T.a })));
    const aLeads = await corpo(await saude(req("/api/v1/analytics/saude", { token: T.aSoLeads })));
    expect(a.data.credencial.escopos).toHaveLength(5);
    expect(aLeads.data.credencial.escopos).toEqual(["analytics:leads"]);
    expect(aLeads.data.credencial.dias_para_expirar).toBeLessThan(a.data.credencial.dias_para_expirar);
  });
});

describe("7. parâmetros", () => {
  it.each(["organization_id", "org", "tenant_id", "organizacao", "organizationId"])(
    "?%s=… → 400 com o motivo escrito, sem calcular",
    async (nome) => {
      const e = endpointDeOrganizacao();
      const res = await e.rodar(req(`/api/v1/analytics/sintetico?${nome}=${ORG_B}`, { token: T.a }));
      expect(res.status).toBe(400);
      const c = await corpo(res);
      expect(c.error.code).toBe("validation_failed");
      expect(c.error.details).toEqual({ parametro: nome, motivo: "organizacao_vem_da_credencial" });
      expect(e.calcular).not.toHaveBeenCalled();
    },
  );

  it("parâmetro desconhecido e parâmetro repetido → 400", async () => {
    expect((await saude(req("/api/v1/analytics/saude?formato=csv", { token: T.a }))).status).toBe(400);
    const e = endpointDeOrganizacao();
    expect((await e.rodar(req("/api/v1/analytics/sintetico?de=a&de=b", { token: T.a }))).status).toBe(400);
  });

  it("credencial na query string → 400 auth_in_query_forbidden, antes de qualquer lookup", async () => {
    const res = await saude(req(`/api/v1/analytics/saude?access_token=${T.a}`));
    expect(res.status).toBe(400);
    expect((await corpo(res)).error.code).toBe("auth_in_query_forbidden");
    expect(deps.admin).not.toHaveBeenCalled();
  });
});

describe("8. revogação com cache quente", () => {
  it("a segunda chamada recebe 401 e o cache nem é consultado", async () => {
    const e = endpointDeOrganizacao();
    expect((await e.rodar(req("/api/v1/analytics/sintetico", { token: T.a }))).status).toBe(200);
    expect(armazem.chaves("analytics:cache")).toHaveLength(1);
    const leiturasAntes = armazem.leituras.length;

    tokens.get(T.a)!.revoked_at = new Date().toISOString();

    const res = await e.rodar(req("/api/v1/analytics/sintetico", { token: T.a }));
    expect(res.status).toBe(401);
    expect((await corpo(res)).error.code).toBe("token_revoked");
    expect(armazem.leituras.length).toBe(leiturasAntes);
    expect(e.calcular).toHaveBeenCalledTimes(1);
  });
});

describe("9. cota", () => {
  it("custo 2 da saúde: 15 chamadas passam, a 16ª é 429 com Retry-After e X-RateLimit-*", async () => {
    let ultima: Response | undefined;
    for (let i = 0; i < LIMITE_POR_TOKEN / 2; i += 1) {
      ultima = await saude(req("/api/v1/analytics/saude", { token: T.a }));
      expect(ultima.status).toBe(200);
    }
    expect(ultima!.headers.get("X-RateLimit-Limit")).toBe(String(LIMITE_POR_TOKEN));
    expect(ultima!.headers.get("X-RateLimit-Remaining")).toBe("0");
    const res = await saude(req("/api/v1/analytics/saude", { token: T.a }));
    expect(res.status).toBe(429);
    expect((await corpo(res)).error.code).toBe("rate_limited");
    expect(Number(res.headers.get("Retry-After"))).toBeGreaterThan(0);
    expect(res.headers.get("X-RateLimit-Reset")).toBe(res.headers.get("Retry-After"));
  });

  it("o teto da organização soma os tokens dela", async () => {
    // 4 tokens × 30 unidades = 120 = teto da organização A; o 5º token recebe 429 de organização.
    const extras = [1, 2, 3].map((i) => `dsk_a00000${i}9_extraorgA${i}`);
    extras.forEach((t, i) =>
      tokens.set(t, linhaDeToken({ id: `tok-extra-${i}`, organization_id: ORG_A, scopes: ["analytics:leads"] }, 30)),
    );
    for (const t of [T.a, ...extras]) {
      for (let i = 0; i < LIMITE_POR_TOKEN; i += 1) {
        expect((await definicoes(req("/api/v1/analytics/definicoes", { token: t }))).status).toBe(200);
      }
    }
    expect(4 * LIMITE_POR_TOKEN).toBe(LIMITE_POR_ORGANIZACAO);
    const res = await definicoes(req("/api/v1/analytics/definicoes", { token: T.aSoLeads }));
    expect(res.status).toBe(429);
    expect((await corpo(res)).error.message).toContain("organization");
  });
});

describe("10. armazenamento compartilhado fora do ar", () => {
  it("sem configuração → 503 analytics_limite_indisponivel, sem calcular", async () => {
    deps.armazem.mockImplementation(() => null);
    const e = endpointDeOrganizacao();
    const res = await e.rodar(req("/api/v1/analytics/sintetico", { token: T.a }));
    expect(res.status).toBe(503);
    expect((await corpo(res)).error.code).toBe("analytics_limite_indisponivel");
    expect(res.headers.get("Retry-After")).toBe("30");
    expect(e.calcular).not.toHaveBeenCalled();
  });

  it("Redis recusando conexão → 503, nunca leitura sem teto", async () => {
    armazem.falhar = true;
    const res = await definicoes(req("/api/v1/analytics/definicoes", { token: T.a }));
    expect(res.status).toBe(503);
  });
});

describe("11. auditoria", () => {
  it("analytics.read com campos fechados: sem segredo, sem IP, sem user agent", async () => {
    await saude(
      req("/api/v1/analytics/saude", {
        token: T.a,
        headers: { "x-forwarded-for": "203.0.113.9", "user-agent": "mcp-marketing/1.0" },
      }),
    );
    const chamadas = deps.audit.mock.calls.map((c) => c[0] as Json);
    const leitura = chamadas.find((c) => c.action === "analytics.read")!;
    expect(leitura).toBeDefined();
    expect(leitura.actorApiTokenId).toBe("tok-a");
    expect(leitura.organizationId).toBe(ORG_A);
    expect(leitura.ip).toBeNull();
    expect(leitura.userAgent).toBeNull();
    // Fase 2: a saúde lê dado do tenant pelo agregador (D1) — o bypass é auditado.
    expect(leitura.bypassedRls).toBe(true);
    expect(leitura.metadata.resultado).toBe("ok");
    expect(Object.keys(leitura.metadata).sort()).toEqual(
      ["cache", "custo", "duracao_ms", "endpoint", "parametros", "resultado", "versao_definicoes"].sort(),
    );
    const tudo = JSON.stringify(chamadas);
    expect(tudo).not.toContain("dsk_");
    expect(tudo).not.toContain("203.0.113.9");
    expect(tudo).not.toContain("mcp-marketing");
  });

  it("endpoint que lê dado do tenant marca bypassed_rls (decisão D1)", async () => {
    await endpointDeOrganizacao().rodar(req("/api/v1/analytics/sintetico", { token: T.a }));
    const leitura = deps.audit.mock.calls.map((c) => c[0] as Json).find((c) => c.action === "analytics.read")!;
    expect(leitura.bypassedRls).toBe(true);
  });
});

describe("HTTPS atrás do proxy", () => {
  it("em produção, x-forwarded-proto http → 403 https_obrigatorio antes do lookup; https → 200", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const http = await saude(req("/api/v1/analytics/saude", { token: T.a, headers: { "x-forwarded-proto": "http" } }));
    expect(http.status).toBe(403);
    expect((await corpo(http)).error.code).toBe("https_obrigatorio");
    expect(deps.admin).not.toHaveBeenCalled();
    const semCabecalho = await saude(req("/api/v1/analytics/saude", { token: T.a }));
    expect(semCabecalho.status).toBe(403);
    const https = await saude(req("/api/v1/analytics/saude", { token: T.a, headers: { "x-forwarded-proto": "https" } }));
    expect(https.status).toBe(200);
  });
});

describe("conteúdo das duas rotas", () => {
  it("saúde: dados da organização do TOKEN, zero real é zero, taxa pequena suprimida", async () => {
    const res = await saude(req("/api/v1/analytics/saude", { token: T.a }));
    expect(res.status).toBe(200);
    const { data } = await corpo(res);
    expect(data.status).toBe("ok");
    expect(data.versao_api).toBe("0.2.0");
    expect(deps.agregar).toHaveBeenCalledWith("saude", ORG_A, []);
    expect(data.medido_em).toBe("2026-12-16T12:00:00Z");
    expect(data.dados.cobertura.leads_meta_ads_com_ad_id).toEqual({ valor: 0.9, n: 20 });
    // 3 de 20 com ctwa_clid: numerador abaixo de k some (com a taxa).
    expect(data.dados.cobertura.leads_meta_ads_com_ctwa_clid).toMatchObject({ disponibilidade: "suprimido" });
    expect(data.dados.atribuicao_por_anuncio).toEqual({ liberada_para_uso: false, motivo: "aguardando_validacao_r1" });
    const b = await corpo(await saude(req("/api/v1/analytics/saude", { token: T.b })));
    expect(b.data.dados.cobertura.leads_com_origem).toEqual({ valor: null, disponibilidade: "nao_aplicavel", motivo: "denominador_zero" });
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(res.headers.get("X-Request-Id")).toBeTruthy();
  });

  it("saúde: fonte fora do ar é 503, nunca zero, e o erro não entra no cache", async () => {
    const { ErroDaFonte } = await vi.importActual<typeof import("@/lib/analytics/banco")>("@/lib/analytics/banco");
    deps.agregar.mockRejectedValueOnce(new ErroDaFonte("indisponivel"));
    const falha = await saude(req("/api/v1/analytics/saude", { token: T.a }));
    expect(falha.status).toBe(503);
    expect((await corpo(falha)).error.code).toBe("analytics_fonte_indisponivel");
    expect(armazem.chaves("analytics:cache")).toHaveLength(0);
    expect((await saude(req("/api/v1/analytics/saude", { token: T.a }))).status).toBe(200);
  });

  it("definições: todo indicador declara régua, fonte, disponibilidade e escopo válidos", async () => {
    const { data } = await corpo(await definicoes(req("/api/v1/analytics/definicoes", { token: T.a })));
    expect(data.k_minimo).toBe(5);
    expect(data.indicadores.length).toBeGreaterThanOrEqual(15);
    for (const d of data.indicadores as Array<Json>) {
      expect(d.versao_definicao).toBe(data.versao_definicoes);
      expect(["implementado", "aguardando_validacao", "planejado", "inexistente"]).toContain(d.disponibilidade);
      if (d.disponibilidade !== "inexistente") expect(d.regua.length).toBeGreaterThan(0);
      for (const r of d.regua) expect(["coorte", "movimento", "fotografia"]).toContain(r);
      expect(d.escopo_necessario).toMatch(/^analytics:/);
      expect(Array.isArray(d.limitacoes)).toBe(true);
      expect(typeof d.comparabilidade).toBe("string");
      // "implementado" só com endpoint que existe; atribuição por anúncio só sai da R1 por código.
      if (d.disponibilidade === "implementado") expect(ENDPOINTS_IMPLEMENTADOS).toContain(d.endpoint);
      if (d.disponibilidade === "aguardando_validacao") expect(d.indicador).toBe("leads_por_campanha_e_anuncio");
      if (d.disponibilidade === "inexistente") expect(d.limitacoes.length).toBeGreaterThan(0);
    }
  });

  it("só os endpoints implementados são alcançáveis pelo proxy", () => {
    for (const e of ENDPOINTS_IMPLEMENTADOS) expect(isPublicPath(`/api/v1/analytics${e}`), e).toBe(true);
    for (const futuro of [
      "/api/v1/analytics/atendentes",
      "/api/v1/analytics/recuperacao",
      "/api/v1/analytics/saude/x",
      "/api/v1/analytics/atendimento",
      "/api/v1/analytics",
    ]) {
      expect(isPublicPath(futuro)).toBe(false);
    }
  });
});
