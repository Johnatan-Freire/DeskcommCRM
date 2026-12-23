/**
 * Regras da janela canônica (0.3.0): um mês do calendário, mês em curso só até
 * o último bloco fechado, passos por bloco a partir do marco.
 */
import { describe, expect, it } from "vitest";

import {
  diaJaComecadoEmTodoFuso,
  FRONTEIRAS_DOS_BLOCOS,
  lerMarcoDosPassos,
  motivoDeJanelaInvalida,
  resolverJanela,
} from "@/lib/analytics/janela-canonica";

const em = (iso: string) => new Date(iso);
const motivo = (f: () => unknown): string | null => {
  try {
    f();
    return null;
  } catch (e) {
    return (e as { detalhe?: string }).detalhe ?? (e as Error).message;
  }
};

describe("forma da janela (sem relógio)", () => {
  it.each([
    [undefined, undefined, null],
    ["2026-11-01", undefined, "informe_de_e_ate_juntos"],
    [undefined, "2026-12-01", "informe_de_e_ate_juntos"],
    ["2026-11-1", "2026-12-01", "data_invalida"],
    ["2026-11-02", "2026-12-01", "janela_nao_canonica"],
    ["2026-11-01", "2026-12-02", "janela_nao_canonica"],
    ["2026-10-01", "2026-12-01", "janela_nao_canonica"],
    ["2026-12-01", "2027-01-01", null],
  ])("de=%s ate=%s → %s", (de, ate, esperado) => {
    expect(motivoDeJanelaInvalida(de, ate)).toBe(esperado);
  });
});

describe("relógio: UTC−12", () => {
  it("o dia só conta como começado quando começou em todo fuso", () => {
    expect(diaJaComecadoEmTodoFuso(em("2026-12-16T11:59:59Z"))).toBe("2026-12-15");
    expect(diaJaComecadoEmTodoFuso(em("2026-12-16T12:00:00Z"))).toBe("2026-12-16");
  });
});

describe("marco dos passos", () => {
  it.each([
    ["2026-12", "2026-12-01"],
    [" 2027-01 ", "2027-01-01"],
    ["", null],
    [undefined, null],
    ["2026-13", null],
    ["2026-1", null],
    ["dezembro", null],
  ])("%s → %s", (bruto, esperado) => expect(lerMarcoDosPassos(bruto)).toBe(esperado));
});

describe("resolverJanela", () => {
  it("o corte desta versão é em quinzenas", () => {
    expect([...FRONTEIRAS_DOS_BLOCOS]).toEqual([16]);
  });

  it("mês encerrado depois do marco: dois passos (dia 16 e fim do mês)", () => {
    const j = resolverJanela({ de: "2026-11-01", ate: "2026-12-01" }, em("2026-12-23T15:00:00Z"), null);
    expect(j).toMatchObject({ mes: "2026-11-01", ate: "2026-12-01", parcial: false });
    expect(j.blocos).toEqual([
      { de: "2026-11-01", ate: "2026-11-16" },
      { de: "2026-11-16", ate: "2026-12-01" },
    ]);
    expect(j.passos).toEqual(["2026-11-16", "2026-12-01"]);
  });

  it("mês encerrado antes do marco: um passo só", () => {
    const j = resolverJanela({ de: "2026-11-01", ate: "2026-12-01" }, em("2026-12-23T15:00:00Z"), "2026-12-01");
    expect(j.passos).toEqual(["2026-12-01"]);
  });

  it("mês em curso: até o último bloco fechado, parcial", () => {
    const j = resolverJanela({}, em("2026-12-23T15:00:00Z"), "2026-12-01");
    expect(j).toMatchObject({ mes: "2026-12-01", ate: "2026-12-16", parcial: true, passos: ["2026-12-16"] });
  });

  it("sem período, antes do primeiro bloco fechar: o mês anterior inteiro", () => {
    const j = resolverJanela({}, em("2026-12-10T15:00:00Z"), null);
    expect(j).toMatchObject({ mes: "2026-11-01", ate: "2026-12-01", parcial: false });
  });

  it("a virada da quinzena espera o dia 16 começar em todo fuso", () => {
    expect(resolverJanela({}, em("2026-12-16T11:00:00Z"), null).mes).toBe("2026-11-01");
    expect(resolverJanela({}, em("2026-12-16T12:00:00Z"), null).ate).toBe("2026-12-16");
  });

  it("mês corrente pedido antes de o primeiro bloco fechar → mes_corrente_sem_bloco_fechado", () => {
    expect(
      motivo(() => resolverJanela({ de: "2026-12-01", ate: "2027-01-01" }, em("2026-12-10T15:00:00Z"), null)),
    ).toBe("mes_corrente_sem_bloco_fechado");
  });

  it("mês futuro → periodo_futuro", () => {
    expect(
      motivo(() => resolverJanela({ de: "2027-01-01", ate: "2027-02-01" }, em("2026-12-23T15:00:00Z"), null)),
    ).toBe("periodo_futuro");
  });

  it("endpoint só de mês fechado: recusa o mês em curso e, sem período, usa o anterior com um passo", () => {
    const agora = em("2026-12-23T15:00:00Z");
    expect(
      motivo(() => resolverJanela({ de: "2026-12-01", ate: "2027-01-01" }, agora, null, "so_mes_fechado")),
    ).toBe("mes_em_curso_so_em_leads_e_matriculas");
    const j = resolverJanela({}, agora, null, "so_mes_fechado");
    expect(j).toMatchObject({ mes: "2026-11-01", ate: "2026-12-01", passos: ["2026-12-01"] });
  });

  it("o último dia do mês só fecha quando o dia 1 seguinte começou em todo fuso", () => {
    const antes = resolverJanela({ de: "2026-11-01", ate: "2026-12-01" }, em("2026-12-01T11:00:00Z"), null);
    expect(antes).toMatchObject({ ate: "2026-11-16", parcial: true });
    const depois = resolverJanela({ de: "2026-11-01", ate: "2026-12-01" }, em("2026-12-01T12:00:00Z"), null);
    expect(depois).toMatchObject({ ate: "2026-12-01", parcial: false });
  });
});
