/**
 * Lista que o banco corta (top-N sem linha de "outros") não é uma soma: o total
 * menos as partes revelaria o resto cortado, que pode ser de 1 a 4. Quando a
 * lista chega no corte, as partes não saem; o total sai.
 */
import { describe, expect, it } from "vitest";

import {
  CORTE_DE_FUNIS,
  CORTE_DE_ORIGENS_DE_MATRICULA,
  montarFunil,
  montarMatriculas,
} from "@/lib/analytics/respostas";

const janela = { de: "2026-11-01", ate: "2026-12-01", fuso: "America/Sao_Paulo", aviso: null };

function matriculas(nOrigens: number) {
  const por = Array.from({ length: nOrigens }, (_, i) => ({ origem_do_lead: `o${i}`, pre_matriculas: 10, matriculas_registradas: 5 }));
  // O total inclui 3 pré-matrículas de uma 21ª origem que o banco cortou.
  const extra = nOrigens >= CORTE_DE_ORIGENS_DE_MATRICULA ? 3 : 0;
  const pre = 10 * nOrigens + extra;
  return montarMatriculas({
    janela,
    medido_em: "x",
    total: { pre_matriculas: pre, novas: pre - 5 * nOrigens, desistencias: 0, em_atendimento: 0, matriculas_registradas: 5 * nOrigens, registradas_pela_equipe: pre - 10, registradas_pelo_agente: 10 },
    por_origem_do_lead: por,
  });
}

function funil(nFunis: number) {
  const coorte = Array.from({ length: nFunis }, (_, i) => ({ funil: `F${i}`, funil_id: `f${i}`, leads: 30, ganhos: 10, perdidos: 10, abertos: 10, qualificados: null }));
  const movimento = Array.from({ length: nFunis }, (_, i) => ({ funil: `F${i}`, funil_id: `f${i}`, ganhos: 10, perdidos: 10 }));
  return montarFunil({ janela, medido_em: "x", passagem: [], coorte, movimento, tempo_na_etapa: [] });
}

describe("listas cortadas pelo banco", () => {
  it("matrículas: abaixo do corte, as origens saem", () => {
    const r = matriculas(3) as unknown as { pre_matriculas: unknown; por_origem_do_lead: Array<Record<string, unknown>> };
    expect(r.pre_matriculas).toBe(30);
    expect(JSON.stringify(r.por_origem_do_lead)).toContain("10");
  });

  it("matrículas: no corte, o total sai e nenhuma origem sai", () => {
    const r = matriculas(CORTE_DE_ORIGENS_DE_MATRICULA) as unknown as { pre_matriculas: unknown; por_origem_do_lead: unknown };
    expect(r.pre_matriculas).toBe(203);
    const texto = JSON.stringify(r.por_origem_do_lead);
    expect(texto).not.toMatch(/:(10|5)\b/);
  });

  it("funil: no corte de funis, a coorte e os fechamentos por funil não saem", () => {
    const r = funil(CORTE_DE_FUNIS) as unknown as { coorte: unknown; fechamentos_no_periodo?: unknown };
    expect(JSON.stringify(r.coorte)).not.toMatch(/"(leads|ganhos|perdidos|abertos)":(30|10)\b/);
  });

  it("funil: abaixo do corte, a coorte sai", () => {
    const r = funil(2) as unknown as { coorte: unknown };
    expect(JSON.stringify(r.coorte)).toMatch(/"leads":30/);
  });
});
