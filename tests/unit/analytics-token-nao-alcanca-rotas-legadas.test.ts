/**
 * UM TOKEN DE ANALYTICS NÃO ABRE NENHUMA OUTRA PORTA (DSK-INT-02, §4).
 *
 * O token de analytics é emitido para um consumidor externo (o MCP de
 * marketing) que só pode ler números agregados. A garantia não pode depender de
 * cada rota lembrar de recusar: ela mora no núcleo do bearer
 * (`resolveApiToken`, finalidade `legado` por padrão), por onde passa todo
 * `dsk_…` — MCP, `auth-dual` e a listagem de contatos.
 *
 * Esta suíte apresenta um token de analytics VÁLIDO, VIVO e com TODOS os
 * escopos de analytics a cada família de rota que aceita bearer, em cada
 * método, e exige:
 *
 *   1. 403 — não 401 (o token existe) e nunca 2xx;
 *   2. NENHUM acesso ao banco além da leitura do próprio token (o dublê
 *      registra qualquer outra tabela, RPC ou storage);
 *   3. nenhum `last_used_at` gravado — token na porta errada não registra uso;
 *   4. nenhum débito no teto de falhas — não é varredura.
 *
 * E a lista de famílias é FECHADA contra o código: se alguém acrescentar uma
 * rota com bearer sem incluí-la aqui, a suíte reprova (último bloco).
 *
 * Controle positivo: o mesmo arranjo com um token comum de `role:admin` chega
 * além da autenticação — prova de que o 403 vem da finalidade, não do dublê.
 */
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ESCOPOS_DE_ANALYTICS } from "@/lib/auth/escopos-de-token";
import {
  criarAdminDeTokens,
  linhaDeToken,
  type LinhaDeToken,
  type RegistroDoAdmin,
} from "@/tests/helpers/admin-de-api-tokens";

const deps = vi.hoisted(() => ({
  admin: vi.fn(),
  falha: vi.fn(),
}));

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: deps.admin }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: null }, error: null }) },
    from: () => {
      throw new Error("sessão não deveria ser consultada num request com bearer");
    },
  }),
}));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: async () => null }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/auth/rate-limit", async () => {
  const real = await vi.importActual<typeof import("@/lib/auth/rate-limit")>("@/lib/auth/rate-limit");
  return { ...real, tokenFailureLimited: async () => false, registrarFalhaDeToken: deps.falha };
});

const ORG = "aaaaaaaa-0000-4000-8000-00000000000a";
const UUID_A = "11111111-1111-4111-8111-111111111111";
const UUID_B = "22222222-2222-4222-8222-222222222222";

const TOKEN_ANALYTICS = "dsk_aaaa0001_analyticscomtodososescopos";
const TOKEN_ADMIN = "dsk_bbbb0002_tokencomumdeadministrador";

let reg: RegistroDoAdmin;
let tokens: Map<string, LinhaDeToken>;

beforeEach(() => {
  vi.clearAllMocks();
  reg = { acessosInesperados: [], usosRegistrados: [] };
  tokens = new Map([
    [
      TOKEN_ANALYTICS,
      linhaDeToken({ id: "tok-analytics", organization_id: ORG, scopes: [...ESCOPOS_DE_ANALYTICS] }, 90),
    ],
    [
      TOKEN_ADMIN,
      linhaDeToken(
        {
          id: "tok-admin",
          organization_id: ORG,
          scopes: ["mcp:read", "mcp:write", "config:read", "config:write", "role:admin", "messages:on_behalf"],
        },
        null,
      ),
    ],
  ]);
  deps.admin.mockImplementation(() => criarAdminDeTokens(tokens, reg));
});

type Metodo = "GET" | "POST" | "PATCH" | "DELETE";
interface Porta {
  arquivo: string;
  caminho: string;
  metodo: Metodo;
  params?: Record<string, string>;
  corpo?: unknown;
}

/** Toda rota que aceita bearer `dsk_…`, em cada método que o aceita. */
const PORTAS: Porta[] = [
  { arquivo: "app/api/mcp/route.ts", caminho: "/api/mcp", metodo: "POST", corpo: { jsonrpc: "2.0", id: 1, method: "tools/list" } },
  { arquivo: "app/api/v1/contacts/route.ts", caminho: "/api/v1/contacts", metodo: "GET" },
  { arquivo: "app/api/v1/messages/route.ts", caminho: "/api/v1/messages", metodo: "POST", corpo: { conversation_id: UUID_A, body: "oi" } },
  { arquivo: "app/api/v1/leads/[id]/route.ts", caminho: `/api/v1/leads/${UUID_A}`, metodo: "PATCH", params: { id: UUID_A }, corpo: { title: "x" } },
  { arquivo: "app/api/v1/agenda/agendamentos/route.ts", caminho: "/api/v1/agenda/agendamentos", metodo: "POST", corpo: {} },
  { arquivo: "app/api/v1/agenda/agendamentos/route.ts", caminho: "/api/v1/agenda/agendamentos", metodo: "PATCH", corpo: {} },
  { arquivo: "app/api/v1/agenda/agendamentos/route.ts", caminho: "/api/v1/agenda/agendamentos", metodo: "DELETE", corpo: {} },
  { arquivo: "app/api/v1/agenda/tipos/route.ts", caminho: "/api/v1/agenda/tipos", metodo: "GET" },
  { arquivo: "app/api/v1/agenda/tipos/route.ts", caminho: "/api/v1/agenda/tipos", metodo: "POST", corpo: {} },
  { arquivo: "app/api/v1/agenda/tipos/route.ts", caminho: "/api/v1/agenda/tipos", metodo: "PATCH", corpo: {} },
  { arquivo: "app/api/v1/agenda/tipos/route.ts", caminho: "/api/v1/agenda/tipos", metodo: "DELETE", corpo: {} },
  { arquivo: "app/api/v1/ai/agents/route.ts", caminho: "/api/v1/ai/agents", metodo: "GET" },
  { arquivo: "app/api/v1/ai/agents/route.ts", caminho: "/api/v1/ai/agents", metodo: "POST", corpo: {} },
  { arquivo: "app/api/v1/ai/agents/[id]/route.ts", caminho: `/api/v1/ai/agents/${UUID_A}`, metodo: "GET", params: { id: UUID_A } },
  { arquivo: "app/api/v1/ai/agents/[id]/route.ts", caminho: `/api/v1/ai/agents/${UUID_A}`, metodo: "PATCH", params: { id: UUID_A }, corpo: {} },
  { arquivo: "app/api/v1/ai/agents/[id]/route.ts", caminho: `/api/v1/ai/agents/${UUID_A}`, metodo: "DELETE", params: { id: UUID_A } },
  { arquivo: "app/api/v1/ai/agents/[id]/publish/route.ts", caminho: `/api/v1/ai/agents/${UUID_A}/publish`, metodo: "POST", params: { id: UUID_A }, corpo: {} },
  { arquivo: "app/api/v1/ai/agents/[id]/versions/route.ts", caminho: `/api/v1/ai/agents/${UUID_A}/versions`, metodo: "GET", params: { id: UUID_A } },
  { arquivo: "app/api/v1/ai/agents/[id]/versions/route.ts", caminho: `/api/v1/ai/agents/${UUID_A}/versions`, metodo: "POST", params: { id: UUID_A }, corpo: {} },
  { arquivo: "app/api/v1/ai/agents/[id]/versions/[vid]/route.ts", caminho: `/api/v1/ai/agents/${UUID_A}/versions/${UUID_B}`, metodo: "GET", params: { id: UUID_A, vid: UUID_B } },
  { arquivo: "app/api/v1/ai/agents/[id]/versions/[vid]/route.ts", caminho: `/api/v1/ai/agents/${UUID_A}/versions/${UUID_B}`, metodo: "PATCH", params: { id: UUID_A, vid: UUID_B }, corpo: {} },
  { arquivo: "app/api/v1/ai/agents/[id]/versions/[vid]/test/route.ts", caminho: `/api/v1/ai/agents/${UUID_A}/versions/${UUID_B}/test`, metodo: "POST", params: { id: UUID_A, vid: UUID_B }, corpo: {} },
  { arquivo: "app/api/v1/ai/followup-flows/route.ts", caminho: "/api/v1/ai/followup-flows", metodo: "GET" },
  { arquivo: "app/api/v1/ai/followup-flows/route.ts", caminho: "/api/v1/ai/followup-flows", metodo: "POST", corpo: {} },
  { arquivo: "app/api/v1/ai/followup-flows/from-model/route.ts", caminho: "/api/v1/ai/followup-flows/from-model", metodo: "POST", corpo: {} },
  { arquivo: "app/api/v1/prospecting/route.ts", caminho: "/api/v1/prospecting", metodo: "GET" },
  { arquivo: "app/api/v1/prospecting/route.ts", caminho: "/api/v1/prospecting", metodo: "POST", corpo: {} },
  { arquivo: "app/api/v1/conversations/open-with-contact/route.ts", caminho: "/api/v1/conversations/open-with-contact", metodo: "POST", corpo: { contact_id: UUID_A } },
  { arquivo: "app/api/v1/conversations/[id]/media/route.ts", caminho: `/api/v1/conversations/${UUID_A}/media`, metodo: "POST", params: { id: UUID_A } },
];

async function chamar(porta: Porta, token: string): Promise<Response> {
  const mod = (await import(`@/${porta.arquivo.replace(/\.ts$/, "")}`)) as Record<
    string,
    (req: NextRequest, ctx?: unknown) => Promise<Response>
  >;
  const handler = mod[porta.metodo];
  if (!handler) throw new Error(`${porta.arquivo} não exporta ${porta.metodo}`);
  const req = new NextRequest(`http://localhost${porta.caminho}`, {
    method: porta.metodo,
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: porta.corpo === undefined ? undefined : JSON.stringify(porta.corpo),
  });
  return handler(req, porta.params ? { params: Promise.resolve(porta.params) } : undefined);
}

describe("token de analytics em cada porta com bearer", () => {
  it.each(PORTAS.map((p) => [`${p.metodo} ${p.caminho}`, p] as const))(
    "%s → 403, sem tocar o banco, sem registrar uso, sem debitar o teto",
    async (_nome, porta) => {
      const res = await chamar(porta, TOKEN_ANALYTICS);
      expect(res.status).toBe(403);
      expect(reg.acessosInesperados).toEqual([]);
      expect(reg.usosRegistrados).toEqual([]);
      expect(deps.falha).not.toHaveBeenCalled();
    },
    20_000,
  );

  it("controle positivo: o token comum de administrador passa da autenticação nas mesmas portas", async () => {
    // Não exige 2xx (o dublê não tem dado nenhum): exige que a recusa NÃO seja
    // a de autenticação/finalidade — então o 403 de cima vem do token, não do arranjo.
    const statusDeAuth = new Set([401]);
    let passou = 0;
    for (const porta of PORTAS) {
      const res = await chamar(porta, TOKEN_ADMIN);
      const corpo = await res.clone().text();
      expect(statusDeAuth.has(res.status), `${porta.metodo} ${porta.caminho} → ${res.status}`).toBe(false);
      expect(corpo).not.toContain("analytics");
      expect(corpo).not.toContain("token_finalidade_incompativel");
      if (res.status !== 403) passou += 1;
    }
    // A maioria das portas segue adiante com o token comum (algumas ainda
    // recusam por regra própria, como pedir corpo válido); o que importa é que
    // nenhuma das recusas acima é de finalidade.
    expect(passou).toBeGreaterThan(PORTAS.length / 2);
  }, 120_000);
});

describe("a lista de portas é a do código", () => {
  it("toda rota que valida bearer `dsk_` está nesta suíte (ou é a própria API Analytics)", () => {
    const saida = execFileSync(
      "git",
      ["grep", "--untracked", "-lE", "resolveAuthDual\\(|validateBearerToken\\(|resolveApiToken\\(|resolverTokenDeAnalytics\\(", "--", "app"],
      { encoding: "utf8" },
    );
    const noCodigo = saida
      .split("\n")
      .filter(Boolean)
      .filter((f) => !/\.test\.tsx?$/.test(f))
      .filter((f) => !f.startsWith("app/api/v1/analytics/"))
      .sort();
    const nestaSuite = [...new Set(PORTAS.map((p) => p.arquivo))].sort();
    expect(nestaSuite).toEqual(noCodigo);
  });

  it("o núcleo `resolveApiToken` só é chamado pelos dois validadores conhecidos", () => {
    const saida = execFileSync("git", ["grep", "--untracked", "-lE", "resolveApiToken\\(", "--", "app", "lib", "workers"], {
      encoding: "utf8",
    });
    const chamadores = saida
      .split("\n")
      .filter(Boolean)
      .filter((f) => !/\.test\.tsx?$/.test(f))
      .sort();
    expect(chamadores).toEqual(["lib/analytics/auth.ts", "lib/mcp/auth.ts"]);
  });

  it("a finalidade padrão do núcleo é `legado` (negação por padrão)", () => {
    const fonte = readFileSync("lib/mcp/auth.ts", "utf8");
    expect(fonte).toMatch(/const porta = opcoes\.finalidade \?\? "legado";/);
  });
});
