/**
 * A EMISSÃO DE TOKEN SÓ GRAVA ESCOPO QUE ALGUMA ROTA COBRA (DSK-INT-02, P0).
 *
 * `POST /api/v1/settings/api-tokens` aceitava qualquer string em `scopes`, e a
 * tela oferecia sete que nenhuma rota lia ("Ler leads", "Enviar mensagens"…).
 * O token nascia com uma restrição que não existia. Agora:
 *
 *  - escopo sem efeito → 422 `api_token_escopo_sem_efeito`, nada é gravado;
 *  - analytics + qualquer outro escopo → 422 `api_token_escopos_mistos`;
 *  - analytics acima de 90 dias → 422 `api_token_prazo_excedido`;
 *  - analytics sem prazo → grava com 90 dias;
 *  - o token comum de sempre (`mcp:read`, sem prazo) é gravado como antes.
 */
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const deps = vi.hoisted(() => ({
  support: vi.fn(),
  role: vi.fn(),
  audit: vi.fn(),
  insert: vi.fn(),
}));

vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: deps.support }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: deps.role }));
vi.mock("@/lib/audit", () => ({ audit: deps.audit }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: () => ({
      insert: (linha: Record<string, unknown>) => {
        deps.insert(linha);
        return {
          select: () => ({
            single: async () => ({ data: { id: "novo", ...linha }, error: null }),
          }),
        };
      },
    }),
  }),
}));

import { POST } from "@/app/api/v1/settings/api-tokens/route";

const pedir = (corpo: Record<string, unknown>) =>
  POST(
    new NextRequest("http://localhost/api/v1/settings/api-tokens", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "integracao", ...corpo }),
    }),
  );

beforeEach(() => {
  vi.resetAllMocks();
  deps.support.mockResolvedValue(null);
  deps.role.mockResolvedValue({ ok: true, user: { id: "humano", idioma: "pt-BR" }, org: { orgId: "org-1" } });
});

describe("recusas (nada é gravado)", () => {
  it("escopo sem efeito → 422 nomeando-o", async () => {
    const res = await pedir({ scopes: ["mcp:read", "leads:read"] });
    expect(res.status).toBe(422);
    const { error } = (await res.json()) as { error: { code: string; details: { escopos_recusados: string[] } } };
    expect(error.code).toBe("api_token_escopo_sem_efeito");
    expect(error.details.escopos_recusados).toEqual(["leads:read"]);
    expect(deps.insert).not.toHaveBeenCalled();
  });

  it("analytics misturado → 422 api_token_escopos_mistos", async () => {
    const res = await pedir({ scopes: ["analytics:funil", "mcp:read"], expires_in_days: 30 });
    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("api_token_escopos_mistos");
    expect(deps.insert).not.toHaveBeenCalled();
  });

  it("analytics acima de 90 dias → 422 api_token_prazo_excedido", async () => {
    const res = await pedir({ scopes: ["analytics:funil"], expires_in_days: 120 });
    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("api_token_prazo_excedido");
    expect(deps.insert).not.toHaveBeenCalled();
  });
});

describe("emissões aceitas", () => {
  it("analytics sem prazo nasce com 90 dias e a auditoria diz a finalidade", async () => {
    const antes = Date.now();
    const res = await pedir({ scopes: ["analytics:funil", "analytics:leads"] });
    expect(res.status).toBe(201);
    const linha = deps.insert.mock.calls[0]![0] as { expires_at: string; scopes: string[] };
    const dias = (Date.parse(linha.expires_at) - antes) / 86_400_000;
    expect(dias).toBeGreaterThan(89.99);
    expect(dias).toBeLessThanOrEqual(90.01);
    expect(deps.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "token.created",
        metadata: expect.objectContaining({ finalidade: "analytics" }),
      }),
    );
    const corpo = (await res.json()) as { data: { plaintext: string } };
    expect(corpo.data.plaintext).toMatch(/^dsk_[0-9a-f]{8}_/);
  });

  it("regressão: o token comum de sempre é gravado como antes (sem prazo, escopos intactos)", async () => {
    const res = await pedir({ scopes: ["mcp:read", "mcp:write", "role:manager"] });
    expect(res.status).toBe(201);
    const linha = deps.insert.mock.calls[0]![0] as { expires_at: string | null; scopes: string[] };
    expect(linha.expires_at).toBeNull();
    expect(linha.scopes).toEqual(["mcp:read", "mcp:write", "role:manager"]);
  });
});
