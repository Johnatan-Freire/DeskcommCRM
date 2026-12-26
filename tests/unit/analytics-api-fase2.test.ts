/**
 * API ANALYTICS, FASE 2 — as sete rotas de indicadores (DSK-INT-03).
 *
 * Contra as rotas reais, com o agregador SQL substituído pelas saídas que a
 * semente determinística produziu no Postgres (`tests/fixtures/analytics-brutos.json`,
 * gerado por `tests/fixtures/gerar-fixtures-analytics.ts`). O banco de verdade
 * — isolamento, permissões, timeout, equivalência com as telas — é provado em
 * `tests/invariants/analytics-agregadores.test.ts`. Aqui:
 *
 *  - escopo de cada endpoint (403 sem ele, sem calcular nem cobrar);
 *  - a organização que chega ao agregador é SEMPRE a do token;
 *  - parâmetro de organização, desconhecido, período inválido → 400 sem calcular;
 *  - funil de outra organização → 404; erros da fonte → 503 sem cache e sem zero;
 *  - cache isolado por organização e por parâmetro; revogação com cache quente;
 *  - atribuição por anúncio bloqueada até a R1, sem consultar o agrupamento;
 *  - matrícula paga inexistente; pré-matrícula nunca apresentada como paga;
 *  - nenhuma contagem publicada entre 1 e 4;
 *  - o proxy deixa passar exatamente as rotas implementadas.
 */
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  criarAdminDeTokens,
  linhaDeToken,
  type LinhaDeToken,
  type RegistroDoAdmin,
} from "@/tests/helpers/admin-de-api-tokens";

import brutos from "../fixtures/analytics-brutos.json";

const deps = vi.hoisted(() => ({
  admin: vi.fn(),
  audit: vi.fn(async (_evento: unknown) => undefined),
  armazem: vi.fn(),
  agregar: vi.fn(),
}));

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: deps.admin }));
vi.mock("@/lib/audit", () => ({ audit: deps.audit }));
vi.mock("@/lib/analytics/armazem", () => ({ obterArmazem: deps.armazem }));
vi.mock("@/lib/auth/rate-limit", async () => {
  const real =
    await vi.importActual<typeof import("@/lib/auth/rate-limit")>("@/lib/auth/rate-limit");
  return {
    ...real,
    tokenFailureLimited: async () => false,
    registrarFalhaDeToken: async () => undefined,
  };
});
vi.mock("@/lib/analytics/banco", async () => {
  const real =
    await vi.importActual<typeof import("@/lib/analytics/banco")>("@/lib/analytics/banco");
  return { ...real, agregar: deps.agregar };
});

import { GET as atendimentoTempos } from "@/app/api/v1/analytics/atendimento/tempos/route";
import { GET as followup } from "@/app/api/v1/analytics/followup/route";
import { GET as funil } from "@/app/api/v1/analytics/funil/route";
import { GET as leads } from "@/app/api/v1/analytics/leads/route";
import { GET as matriculas } from "@/app/api/v1/analytics/matriculas/route";
import { GET as pendencias } from "@/app/api/v1/analytics/pendencias/route";
import { GET as perdas } from "@/app/api/v1/analytics/perdas/route";
import type { Armazem } from "@/lib/analytics/armazem";
import { ErroDaFonte } from "@/lib/analytics/banco";
import { ATRIBUICAO_POR_ANUNCIO_VALIDADA } from "@/lib/analytics/atribuicao";

const ORG_A = "0a000000-0000-4000-8000-000000000001";
const ORG_B = "0b000000-0000-4000-8000-000000000001";
const FUNIL_A = "0a000000-0000-4000-8000-0000000000f1";

const T = {
  a: "dsk_a0000001_analyticsdaorganizacaoA",
  b: "dsk_b0000001_analyticsdaorganizacaoB",
  soLeads: "dsk_a0000002_analyticssoleadsdaorgA",
};

type Rota = (r: NextRequest) => Promise<Response>;
const ROTAS: Array<{ caminho: string; rota: Rota; escopo: string; bruto: string; nome: string }> = [
  {
    caminho: "/leads",
    rota: leads,
    escopo: "analytics:leads",
    bruto: "leads_total_origem",
    nome: "leads",
  },
  { caminho: "/funil", rota: funil, escopo: "analytics:funil", bruto: "funil", nome: "funil" },
  { caminho: "/perdas", rota: perdas, escopo: "analytics:funil", bruto: "perdas", nome: "perdas" },
  {
    caminho: "/atendimento/tempos",
    rota: atendimentoTempos,
    escopo: "analytics:atendimento",
    bruto: "atendimento_tempos",
    nome: "atendimento_tempos",
  },
  {
    caminho: "/followup",
    rota: followup,
    escopo: "analytics:atendimento",
    bruto: "followup",
    nome: "followup",
  },
  {
    caminho: "/pendencias",
    rota: pendencias,
    escopo: "analytics:atendimento",
    bruto: "pendencias",
    nome: "pendencias",
  },
  {
    caminho: "/matriculas",
    rota: matriculas,
    escopo: "analytics:atribuicao",
    bruto: "matriculas",
    nome: "matriculas",
  },
];

class ArmazemDeTeste implements Armazem {
  valores = new Map<string, string>();
  async incrementar(chave: string, custo: number) {
    const atual = Number(this.valores.get(chave) ?? 0) + custo;
    this.valores.set(chave, String(atual));
    return atual;
  }
  async ler(chave: string) {
    return this.valores.get(chave) ?? null;
  }
  async gravar(chave: string, valor: string) {
    this.valores.set(chave, valor);
  }
  chaves(prefixo: string) {
    return [...this.valores.keys()].filter((k) => k.startsWith(prefixo));
  }
}

let reg: RegistroDoAdmin;
let tokens: Map<string, LinhaDeToken>;
let armazem: ArmazemDeTeste;

/** Dublê do agregador: devolve a saída real da semente para a organização pedida. */
function brutoPara(nome: string, org: string, args: unknown[]): Record<string, unknown> {
  const lado = (org === ORG_A ? brutos.A : brutos.B) as Record<string, Record<string, unknown>>;
  if (nome === "leads") {
    const agrupar = args[3];
    // 0.3.0: a rota lê a série diária por origem.
    const chave =
      agrupar === "origem" && args[2] === "dia"
        ? "leads_dia_origem"
        : agrupar === "origem"
          ? "leads_total_origem"
          : "leads_total_bloqueado";
    return structuredClone(lado[chave] ?? {});
  }
  return structuredClone(lado[nome] ?? {});
}

// 0.3.0: a janela depende do relógio. Relógio fixo em 23/12/2026 (a 1ª quinzena
// de dezembro fechada) e o marco dos passos em dezembro: novembro, o mês destes
// testes, fechou antes de a API ser ligada e é UM cálculo. Os passos (vários
// cálculos por mês) têm prova própria em `tests/unit/analytics-janela-canonica.test.ts`
// e em `tests/unit/analytics-inferencia-entre-consultas.test.ts`.
const AGORA = new Date("2026-12-23T15:00:00Z");

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(AGORA);
  vi.stubEnv("ANALYTICS_PASSOS_DESDE", "2026-12");
  vi.clearAllMocks();
  reg = { acessosInesperados: [], usosRegistrados: [] };
  const todos = [
    "analytics:leads",
    "analytics:funil",
    "analytics:atendimento",
    "analytics:atribuicao",
    "analytics:atendentes",
  ];
  tokens = new Map([
    [T.a, linhaDeToken({ id: "tok-a", organization_id: ORG_A, scopes: todos }, 90)],
    [T.b, linhaDeToken({ id: "tok-b", organization_id: ORG_B, scopes: todos }, 90)],
    [
      T.soLeads,
      linhaDeToken({ id: "tok-leads", organization_id: ORG_A, scopes: ["analytics:leads"] }, 30),
    ],
  ]);
  deps.admin.mockImplementation(() => criarAdminDeTokens(tokens, reg));
  armazem = new ArmazemDeTeste();
  deps.armazem.mockImplementation(() => armazem);
  deps.agregar.mockImplementation(async (nome: string, org: string, args: unknown[]) =>
    brutoPara(nome, org, args),
  );
});

function req(caminho: string, token?: string) {
  return new NextRequest(`http://localhost/api/v1/analytics${caminho}`, {
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = Record<string, any>;
const corpo = async (r: Response) => (await r.json()) as Json;

function contagensPequenas(
  x: unknown,
  chave = "",
  saida: Array<[string, number]> = [],
): Array<[string, number]> {
  const NAO = new Set([
    "posicao",
    "hora",
    "dias_parado",
    "prazo_da_etapa_horas",
    "k_minimo",
    "valor",
    "valor_cents",
    "fluxos_omitidos",
    "grupos_somados",
    "mediana_horas",
    "p90_horas",
    "mediana_segundos",
    "p90_segundos",
  ]);
  if (Array.isArray(x)) x.forEach((v) => contagensPequenas(v, chave, saida));
  else if (x && typeof x === "object")
    for (const [k, v] of Object.entries(x)) contagensPequenas(v, k, saida);
  else if (typeof x === "number" && Number.isInteger(x) && !NAO.has(chave) && x > 0 && x < 5)
    saida.push([chave, x]);
  return saida;
}

describe.each(ROTAS)("$caminho", ({ caminho, rota, escopo, nome }) => {
  const consulta = caminho === "/pendencias" ? "" : "?de=2026-11-01&ate=2026-12-01";

  it("200 com régua, organização do token no agregador e nenhuma contagem entre 1 e 4", async () => {
    const res = await rota(req(caminho + consulta, T.a));
    expect(res.status).toBe(200);
    const { data } = await corpo(res);
    expect(data.regua).toMatchObject({
      k_minimo: 5,
      versao_definicoes: expect.any(String),
      medido_em: expect.any(String),
    });
    expect(["coorte", "movimento", "fotografia"]).toContain(data.regua.tipo);
    // Mês fechado antes do marco: um cálculo (pendências não tem janela).
    expect(deps.agregar).toHaveBeenCalledTimes(1);
    expect(deps.agregar.mock.calls[0]?.[0]).toBe(nome);
    expect(deps.agregar.mock.calls[0]?.[1]).toBe(ORG_A);
    if (caminho !== "/pendencias") {
      // A janela que chega ao banco é a canônica, nunca a do pedido cru.
      expect(deps.agregar.mock.calls[0]?.[2]?.slice(0, 2)).toEqual(["2026-11-01", "2026-12-01"]);
    }
    expect(contagensPequenas(data)).toEqual([]);
  });

  it(`sem ${escopo} → 403, sem calcular`, async () => {
    if (escopo === "analytics:leads") return; // o token só-leads TEM este escopo
    const res = await rota(req(caminho + consulta, T.soLeads));
    expect(res.status).toBe(403);
    expect(deps.agregar).not.toHaveBeenCalled();
  });

  it("organization_id na query → 400, sem calcular", async () => {
    const sep = consulta ? "&" : "?";
    const res = await rota(req(`${caminho}${consulta}${sep}organization_id=${ORG_B}`, T.a));
    expect(res.status).toBe(400);
    expect(deps.agregar).not.toHaveBeenCalled();
  });

  it("cache isolado: A e B com os mesmos parâmetros calculam cada um a sua", async () => {
    const a1 = await corpo(await rota(req(caminho + consulta, T.a)));
    const b1 = await corpo(await rota(req(caminho + consulta, T.b)));
    const a2 = await corpo(await rota(req(caminho + consulta, T.a)));
    expect(a2).toEqual(a1);
    expect(b1).not.toEqual(a1);
    expect(deps.agregar.mock.calls.map((c) => c[1])).toEqual([ORG_A, ORG_B]);
    const chaves = armazem.chaves("analytics:cache");
    expect(chaves.filter((k) => k.includes(ORG_A))).toHaveLength(1);
    expect(chaves.filter((k) => k.includes(ORG_B))).toHaveLength(1);
  });

  it.each([
    ["tempo_esgotado", "analytics_consulta_excedeu_tempo", "60"],
    ["ocupado", "analytics_ocupado", "5"],
    ["indisponivel", "analytics_fonte_indisponivel", "30"],
  ] as const)(
    "fonte %s → 503 %s com Retry-After %s, sem cache, auditado",
    async (tipo, codigo, espera) => {
      deps.agregar.mockRejectedValueOnce(new ErroDaFonte(tipo));
      const res = await rota(req(caminho + consulta, T.a));
      expect(res.status).toBe(503);
      expect((await corpo(res)).error.code).toBe(codigo);
      expect(res.headers.get("Retry-After")).toBe(espera);
      expect(armazem.chaves("analytics:cache")).toHaveLength(0);
      const leitura = deps.audit.mock.calls
        .map((c) => c[0] as Json)
        .find((c) => c.action === "analytics.read");
      expect(leitura?.metadata.resultado).toBe(`erro:${tipo}`);
    },
  );
});

describe("parâmetros", () => {
  it.each([
    "?de=2026-12-01&ate=2026-11-01",
    "?de=2025-01-01&ate=2026-12-01",
    "?de=2026-01-01&ate=2026-12-01&granularidade=dia",
    "?de=2026-11-01",
    "?de=2026-02-30&ate=2026-03-10",
    "?granularidade=hora",
    "?agrupar_por=tabela_qualquer",
    "?funil_id=nao-e-uuid",
    // 0.3.0 — janela não canônica, granularidades e filtros que saíram:
    "?de=2026-11-02&ate=2026-12-02",
    "?de=2026-11-01&ate=2026-11-15",
    "?de=2026-10-01&ate=2026-12-01",
    "?de=2026-11-01&ate=2026-12-01&granularidade=dia",
    "?de=2026-11-01&ate=2026-12-01&granularidade=mes",
    `?de=2026-11-01&ate=2026-12-01&funil_id=${FUNIL_A}`,
    "?de=2026-11-01&ate=2026-12-01&agrupar_por=funil",
    "?de=2027-01-01&ate=2027-02-01",
    "?colunas=nome",
    "?sql=select+1",
  ])("/leads%s → 400 sem calcular", async (q) => {
    const res = await leads(req(`/leads${q}`, T.a));
    expect(res.status).toBe(400);
    expect(deps.agregar).not.toHaveBeenCalled();
  });

  it("dias_parado fora dos limiares fixos → 400 (0.3.0: 8 também, para 7 − 8 não isolar ninguém)", async () => {
    for (const q of ["?dias_parado=0", "?dias_parado=91", "?dias_parado=abc", "?dias_parado=8", "?dias_parado=13"]) {
      const res = await pendencias(req(`/pendencias${q}`, T.a));
      expect(res.status, q).toBe(400);
    }
    expect(deps.agregar).not.toHaveBeenCalled();
    for (const n of [7, 14, 30, 60, 90]) {
      expect((await pendencias(req(`/pendencias?dias_parado=${n}`, T.a))).status).toBe(200);
    }
  });

  it("janela não canônica → 400 com o motivo escrito", async () => {
    const res = await leads(req("/leads?de=2026-11-02&ate=2026-12-02", T.a));
    expect(res.status).toBe(400);
    expect(JSON.stringify((await corpo(res)).error.details)).toContain("janela_nao_canonica");
    const futuro = await leads(req("/leads?de=2027-01-01&ate=2027-02-01", T.a));
    expect(JSON.stringify((await corpo(futuro)).error.details)).toContain("periodo_futuro");
  });

  it("perdas sem funil_id na 0.3.0 → 400", async () => {
    const res = await perdas(req(`/perdas?de=2026-11-01&ate=2026-12-01&funil_id=${FUNIL_A}`, T.a));
    expect(res.status).toBe(400);
    expect(deps.agregar).not.toHaveBeenCalled();
  });

  it("funil com funil_id = recorte da resposta sem filtro (mesma supressão)", async () => {
    const sem = (await corpo(await funil(req("/funil?de=2026-11-01&ate=2026-12-01", T.a)))).data;
    const com = (await corpo(await funil(req(`/funil?de=2026-11-01&ate=2026-12-01&funil_id=${FUNIL_A}`, T.a)))).data;
    const doFunil = (x: Json) => x.coorte.funis.filter((f: Json) => f.funil_id === FUNIL_A);
    expect(com.coorte.funis).toEqual(doFunil(sem));
    expect(com.coorte.funis.every((f: Json) => f.funil_id === FUNIL_A)).toBe(true);
    // A chamada com o filtro só confere a existência (404); o número vem da sem filtro.
    const chamadas = deps.agregar.mock.calls.filter((c) => c[0] === "funil");
    expect(chamadas.some((c) => c[2]?.[2] === null)).toBe(true);
  });

  it("funil de outra organização → 404 not_found, nunca dados", async () => {
    deps.agregar.mockRejectedValueOnce(new ErroDaFonte("nao_encontrado", "funil"));
    const res = await funil(req(`/funil?funil_id=0b000000-0000-4000-8000-0000000000f1`, T.a));
    expect(res.status).toBe(404);
    expect((await corpo(res)).error.code).toBe("not_found");
  });

  it("parâmetros diferentes não dividem cache", async () => {
    await leads(req("/leads?de=2026-11-01&ate=2026-12-01", T.a));
    await leads(req(`/leads?de=2026-11-01&ate=2026-12-01&granularidade=quinzena`, T.a));
    expect(deps.agregar).toHaveBeenCalledTimes(2);
  });
});

describe("revogação com cache quente", () => {
  it("a chamada seguinte é 401 e o agregador não é consultado", async () => {
    expect((await funil(req("/funil", T.a))).status).toBe(200);
    const antes = deps.agregar.mock.calls.length;
    tokens.set(T.a, { ...tokens.get(T.a)!, revoked_at: "2026-12-16T00:00:00Z" });
    const res = await funil(req("/funil", T.a));
    expect(res.status).toBe(401);
    expect(deps.agregar).toHaveBeenCalledTimes(antes);
  });
});

describe("atribuição por anúncio (R1)", () => {
  it("continua bloqueada nesta versão", () => {
    expect(ATRIBUICAO_POR_ANUNCIO_VALIDADA).toBe(false);
  });

  it.each(["anuncio", "campanha"])(
    "agrupar_por=%s → agrupamento indisponível, sem pedir esse agrupamento ao banco",
    async (por) => {
      const res = await leads(req(`/leads?agrupar_por=${por}`, T.a));
      expect(res.status).toBe(200);
      const { data } = await corpo(res);
      expect(data.agrupamento).toEqual({
        valor: null,
        disponibilidade: "indisponivel",
        motivo: "aguardando_validacao_r1",
      });
      // 0.3.0: a rota lê sempre a tabela inteira por ORIGEM (o auditor decide
      // sobre a mesma estrutura em toda consulta); anúncio/campanha nunca vão ao banco.
      for (const chamada of deps.agregar.mock.calls) expect(chamada[2]?.[3]).toBe("origem");
    },
  );
});

describe("matrículas", () => {
  it("paga é inexistente; registrada manualmente e pré-matrícula aparecem separadas", async () => {
    const { data } = await corpo(
      await matriculas(req("/matriculas?de=2026-11-01&ate=2026-12-01", T.a)),
    );
    expect(data.matriculas_pagas).toEqual({
      valor: null,
      disponibilidade: "inexistente",
      motivo: "integracao_escolar_inexistente",
    });
    expect(data).toHaveProperty("pre_matriculas");
    expect(data).toHaveProperty("matriculas_registradas_manualmente");
    expect(JSON.stringify(data)).toContain("pre_matricula_nao_e_matricula");
    expect(JSON.stringify(data)).not.toMatch(/"(pagas?|pagamento)":\s*\d/);
  });
});
