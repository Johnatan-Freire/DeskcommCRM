/**
 * A FINALIDADE no núcleo do bearer (`resolveApiToken`) — DSK-INT-02.
 *
 * O núcleo atende duas portas. A padrão (`legado`) é a de todo o produto (MCP,
 * `auth-dual`, contatos) e NEGA token de analytics. A porta `analytics` aceita
 * só token de analytics puro com prazo de até 90 dias.
 *
 * A regressão que importa: os tokens que já existem — os da tela, o efêmero do
 * motor de IA (`lib/ai/runtime/mcp_token.ts`) e o do provisionamento
 * (`lib/tenants/api-key.ts`) — continuam resolvendo IGUAL na porta padrão,
 * inclusive os que carregam escopo sem efeito.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const deps = vi.hoisted(() => ({ admin: vi.fn(), falha: vi.fn(async () => undefined) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: deps.admin }));
vi.mock("@/lib/auth/rate-limit", async () => {
  const real = await vi.importActual<typeof import("@/lib/auth/rate-limit")>("@/lib/auth/rate-limit");
  return { ...real, tokenFailureLimited: async () => false, registrarFalhaDeToken: deps.falha };
});

import {
  criarAdminDeTokens,
  linhaDeToken,
  type LinhaDeToken,
  type RegistroDoAdmin,
} from "@/tests/helpers/admin-de-api-tokens";

import { ApiTokenError, type McpAuthError, resolveApiToken, validateBearerToken } from "./auth";

const ORG = "aaaaaaaa-0000-4000-8000-00000000000a";
let reg: RegistroDoAdmin;
let tokens: Map<string, LinhaDeToken>;

function com(plain: string, scopes: string[], validadeDias: number | null = 30): string {
  tokens.set(plain, linhaDeToken({ id: `id-${plain.slice(4, 12)}`, organization_id: ORG, scopes }, validadeDias));
  return plain;
}

beforeEach(() => {
  vi.clearAllMocks();
  reg = { acessosInesperados: [], usosRegistrados: [] };
  tokens = new Map();
  deps.admin.mockImplementation(() => criarAdminDeTokens(tokens, reg));
});

async function motivo(plain: string, finalidade?: "legado" | "analytics") {
  try {
    await resolveApiToken(plain, finalidade ? { finalidade } : {});
    return "aceito";
  } catch (err) {
    if (err instanceof ApiTokenError) return err.reason;
    throw err;
  }
}

describe("porta padrão (legado): regressão dos tokens existentes", () => {
  it.each([
    ["da tela, leitura", ["mcp:read"]],
    ["da tela, administrador", ["mcp:read", "mcp:write", "role:admin", "config:read", "config:write"]],
    ["antigo com escopos sem efeito", ["mcp:read", "leads:read", "contacts:write", "audit:read"]],
    ["efêmero do motor de IA", ["mcp:read", "mcp:write", "actor:ai_agent", "agent_run:abc", "role:ai_operator"]],
    ["do provisionamento", ["mcp:read", "mcp:write", "role:agent", "integration:clinicfx"]],
  ])("token %s continua aceito, com uso registrado", async (_n, scopes) => {
    const t = com(`dsk_${String(scopes.length).padStart(8, "0")}_x${scopes.join("")}`, scopes, null);
    expect(await motivo(t)).toBe("aceito");
    expect(reg.usosRegistrados).toHaveLength(1);
  });

  it("token de analytics é recusado por finalidade: 403 no MCP, sem debitar o teto e sem registrar uso", async () => {
    const t = com("dsk_a0000001_analytics", ["analytics:funil"]);
    expect(await motivo(t)).toBe("finalidade_incompativel");
    await expect(validateBearerToken(`Bearer ${t}`)).rejects.toMatchObject({
      httpStatus: 403,
      mcpCode: -32002,
    } satisfies Partial<McpAuthError>);
    expect(deps.falha).not.toHaveBeenCalled();
    expect(reg.usosRegistrados).toEqual([]);
  });

  it("token misto também é recusado na porta padrão", async () => {
    expect(await motivo(com("dsk_a0000002_misto", ["analytics:funil", "mcp:read"]))).toBe("finalidade_incompativel");
  });

  it("revogado e expirado respondem como tal antes da finalidade", async () => {
    const t = com("dsk_a0000003_revogado", ["analytics:funil"]);
    tokens.get(t)!.revoked_at = "2026-12-01T00:00:00Z";
    expect(await motivo(t)).toBe("revoked");
    expect(await motivo(t, "analytics")).toBe("revoked");
  });
});

describe("porta analytics", () => {
  it("aceita analytics puro de até 90 dias", async () => {
    expect(await motivo(com("dsk_b0000001_ok", ["analytics:funil", "analytics:leads"], 90), "analytics")).toBe("aceito");
  });

  it.each([
    ["comum", ["mcp:read"], 30],
    ["comum de administrador", ["mcp:read", "role:admin"], null],
    ["misto", ["analytics:funil", "role:admin"], 30],
    ["analytics desconhecido", ["analytics:tudo"], 30],
    ["analytics sem prazo", ["analytics:funil"], null],
    ["analytics de 365 dias", ["analytics:funil"], 365],
  ] as const)("recusa token %s", async (_n, scopes, dias) => {
    expect(await motivo(com(`dsk_c${String(dias)}_${scopes.join("")}`, [...scopes], dias), "analytics")).toBe(
      "finalidade_incompativel",
    );
    expect(reg.usosRegistrados).toEqual([]);
  });
});
