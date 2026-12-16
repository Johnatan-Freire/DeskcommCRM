/**
 * A regra de escopos de token — emissão e finalidade (DSK-INT-02, P0).
 *
 * O que não pode regredir:
 *  1. Escopo que nenhuma rota cobra é RECUSADO na emissão, nomeado. Era o
 *     defeito: a tela oferecia "Ler leads" e o token não restringia nada.
 *  2. Token de analytics não se mistura com outro escopo — nem `role:*`.
 *  3. Token de analytics vale no máximo 90 dias, e "sem prazo" não é 90 dias.
 *  4. Os escopos que o produto cobra de fato continuam emitíveis, e os internos
 *     do motor (`actor:ai_agent`, `agent_run:*`, `role:ai_operator`) não.
 */
import { describe, expect, it } from "vitest";

import {
  ESCOPOS_DE_ANALYTICS,
  ESCOPOS_LEGADOS_EMITIVEIS,
  escopoTemEfeito,
  finalidadeDoToken,
  prazoDeAnalyticsValido,
  validarEscoposParaEmissao,
} from "./escopos-de-token";

describe("emissão de token pela tela", () => {
  it.each(["contacts:read", "contacts:write", "leads:read", "leads:write", "messages:read", "messages:write", "audit:read"])(
    "recusa o escopo sem efeito %s, nomeando-o",
    (escopo) => {
      const r = validarEscoposParaEmissao(["mcp:read", escopo], undefined);
      expect(r.ok).toBe(false);
      if (r.ok) return;
      expect(r.code).toBe("api_token_escopo_sem_efeito");
      expect(r.details.escopos_recusados).toEqual([escopo]);
    },
  );

  it("aceita os escopos que alguma rota cobra, sem mudar o prazo opcional", () => {
    const r = validarEscoposParaEmissao([...ESCOPOS_LEGADOS_EMITIVEIS], undefined);
    expect(r).toEqual({ ok: true, finalidade: "legado", expiresInDays: undefined });
    expect(validarEscoposParaEmissao(["mcp:read"], 365)).toEqual({
      ok: true,
      finalidade: "legado",
      expiresInDays: 365,
    });
  });

  it.each(["actor:ai_agent", "agent_run:11111111-1111-4111-8111-111111111111", "role:ai_operator", "integration:x"])(
    "não deixa a tela emitir o escopo interno %s",
    (escopo) => {
      const r = validarEscoposParaEmissao(["mcp:read", escopo], undefined);
      expect(r.ok).toBe(false);
    },
  );

  it.each([["mcp:read"], ["role:admin"], ["config:read"], ["messages:on_behalf"]])(
    "recusa analytics misturado com %s",
    (outro) => {
      const r = validarEscoposParaEmissao(["analytics:funil", outro], 30);
      expect(r.ok).toBe(false);
      if (r.ok) return;
      expect(r.code).toBe("api_token_escopos_mistos");
      expect(r.details.escopos_recusados).toEqual([outro]);
    },
  );

  it("recusa escopo de analytics que não existe", () => {
    const r = validarEscoposParaEmissao(["analytics:tudo"], 30);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.code).toBe("api_token_escopo_sem_efeito");
  });

  it("token de analytics sem prazo nasce com 90 dias; 90 passa; 91 é recusado", () => {
    expect(validarEscoposParaEmissao(["analytics:leads"], undefined)).toEqual({
      ok: true,
      finalidade: "analytics",
      expiresInDays: 90,
    });
    expect(validarEscoposParaEmissao([...ESCOPOS_DE_ANALYTICS], 90).ok).toBe(true);
    const r = validarEscoposParaEmissao(["analytics:leads"], 91);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.code).toBe("api_token_prazo_excedido");
  });
});

describe("finalidade do token", () => {
  it("sem analytics:* é legado; só analytics conhecidos é analytics; o resto é inválido", () => {
    expect(finalidadeDoToken(["mcp:read", "leads:read"])).toEqual({ tipo: "legado" });
    expect(finalidadeDoToken(["analytics:funil", "analytics:funil"])).toEqual({
      tipo: "analytics",
      escopos: ["analytics:funil"],
    });
    expect(finalidadeDoToken(["analytics:funil", "role:admin"]).tipo).toBe("analytics_invalido");
    expect(finalidadeDoToken(["analytics:xyz"]).tipo).toBe("analytics_invalido");
  });
});

describe("prazo do token de analytics", () => {
  const criado = "2026-12-16T12:00:00.000Z";
  const mais = (dias: number, ms = 0) => new Date(Date.parse(criado) + dias * 86_400_000 + ms).toISOString();

  it("aceita até 90 dias (mais 1 minuto de folga de relógio) e recusa o resto", () => {
    expect(prazoDeAnalyticsValido(criado, mais(90))).toBe(true);
    expect(prazoDeAnalyticsValido(criado, mais(90, 59_000))).toBe(true);
    expect(prazoDeAnalyticsValido(criado, mais(90, 61_000))).toBe(false);
    expect(prazoDeAnalyticsValido(criado, mais(365))).toBe(false);
  });

  it("sem validade, sem criação, ou validade antes da criação: recusa", () => {
    expect(prazoDeAnalyticsValido(criado, null)).toBe(false);
    expect(prazoDeAnalyticsValido(null, mais(30))).toBe(false);
    expect(prazoDeAnalyticsValido(criado, mais(-1))).toBe(false);
  });
});

describe("marcação da tela", () => {
  it("marca sem efeito só o que nenhuma porta lê", () => {
    expect(escopoTemEfeito("leads:read")).toBe(false);
    expect(escopoTemEfeito("audit:read")).toBe(false);
    expect(escopoTemEfeito("mcp:write")).toBe(true);
    expect(escopoTemEfeito("analytics:funil")).toBe(true);
    expect(escopoTemEfeito("actor:ai_agent")).toBe(true);
    expect(escopoTemEfeito("integration:clinicfx")).toBe(true);
  });
});
