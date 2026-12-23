/**
 * Zero é zero; ausência tem nome. E o piso k é 5 e não desce.
 */
import { describe, expect, it } from "vitest";

import {
  ausente,
  contagemProtegida,
  kEfetivo,
  K_MINIMO,
  percentilProtegido,
  Planilha,
  taxaProtegida,
} from "./medida";

describe("contagem protegida", () => {
  it("zero é mostrado como zero, 1 a 4 são suprimidos, 5 em diante aparecem", () => {
    expect(contagemProtegida(0)).toBe(0);
    for (const n of [1, 2, 3, 4]) {
      expect(contagemProtegida(n)).toEqual({ valor: null, disponibilidade: "suprimido", motivo: "protecao_de_amostra" });
    }
    expect(contagemProtegida(5)).toBe(5);
  });

  it("o piso não desce: pedir k = 2 continua suprimindo abaixo de 5", () => {
    expect(kEfetivo(2)).toBe(K_MINIMO);
    expect(contagemProtegida(3, 2)).toMatchObject({ disponibilidade: "suprimido" });
    expect(contagemProtegida(7, 10)).toMatchObject({ disponibilidade: "suprimido" });
  });

  it("contagem negativa ou fracionária é defeito de quem chamou", () => {
    expect(() => contagemProtegida(-1)).toThrow(RangeError);
    expect(() => contagemProtegida(2.5)).toThrow(RangeError);
  });
});

describe("taxa protegida", () => {
  it("denominador zero é não aplicável, nunca taxa zero", () => {
    expect(taxaProtegida(0, 0)).toEqual(ausente("nao_aplicavel", "denominador_zero"));
  });

  it("denominador pequeno suprime a taxa inteira", () => {
    expect(taxaProtegida(1, 2)).toEqual(ausente("suprimido", "protecao_de_amostra"));
  });

  it("denominador suficiente devolve valor com quatro casas e o n", () => {
    expect(taxaProtegida(31, 91)).toEqual({ valor: 0.3407, n: 91 });
    expect(taxaProtegida(0, 10)).toEqual({ valor: 0, n: 10 });
  });
});

describe("Planilha: supressão primária e complementar", () => {
  /** Reconstrói por subtração tudo o que der: o ataque que a complementar impede. */
  function deduzivel(p: Planilha, total: string, partes: string[], escondida: string): boolean {
    const t = p.valor(total);
    if (typeof t !== "number") return false;
    const outras = partes.filter((x) => x !== escondida).map((x) => p.valor(x));
    return outras.every((v) => typeof v === "number");
  }

  it("uma célula pequena com total publicado leva junto a menor vizinha", () => {
    const p = new Planilha()
      .celula("leads", 40)
      .celula("ganhos", 3)
      .celula("perdidos", 12)
      .celula("abertos", 25)
      .restricao("leads", ["ganhos", "perdidos", "abertos"]);
    expect(p.valor("ganhos")).toEqual(ausente("suprimido", "protecao_de_amostra"));
    expect(p.valor("perdidos")).toEqual(ausente("suprimido", "protecao_de_amostra"));
    expect(p.valor("abertos")).toBe(25);
    expect(p.valor("leads")).toBe(40);
    expect(deduzivel(p, "leads", ["ganhos", "perdidos", "abertos"], "ganhos")).toBe(false);
  });

  it("vizinhas todas zero: quem some é o total", () => {
    const p = new Planilha().celula("t", 2).celula("a", 2).celula("b", 0).restricao("t", ["a", "b"]);
    expect(p.valor("a")).toMatchObject({ disponibilidade: "suprimido" });
    expect(p.valor("t")).toMatchObject({ disponibilidade: "suprimido" });
    expect(p.valor("b")).toBe(0);

    const q = new Planilha().celula("t", 9).celula("a", 3).celula("b", 0).restricao("t", ["a", "b"]);
    expect(q.valor("t")).toMatchObject({ disponibilidade: "suprimido" });
  });

  it("linhas e colunas: a complementar se propaga até nenhuma restrição ter uma só escondida", () => {
    // origem × status, com totais de linha e de coluna publicados.
    const p = new Planilha();
    const linhas = { meta: [30, 2, 10], site: [20, 8, 6] } as const;
    for (const [o, [a, g, l]] of Object.entries(linhas)) {
      p.celula(`${o}.abertos`, a).celula(`${o}.ganhos`, g).celula(`${o}.perdidos`, l);
      p.celula(`${o}.leads`, a + g + l).restricao(`${o}.leads`, [`${o}.abertos`, `${o}.ganhos`, `${o}.perdidos`]);
    }
    for (const c of ["abertos", "ganhos", "perdidos"]) {
      p.celula(`total.${c}`, Object.keys(linhas).reduce((s, o) => s + (linhas as Record<string, readonly number[]>)[o]![["abertos", "ganhos", "perdidos"].indexOf(c)]!, 0));
      p.restricao(`total.${c}`, Object.keys(linhas).map((o) => `${o}.${c}`));
    }
    const todas = ["meta", "site"].flatMap((o) => ["abertos", "ganhos", "perdidos"].map((c) => `${o}.${c}`));
    // Nenhuma restrição (linha ou coluna) pode ter exatamente uma célula escondida.
    for (const o of ["meta", "site"]) {
      const n = ["abertos", "ganhos", "perdidos"].filter((c) => p.suprimida(`${o}.${c}`)).length;
      expect(n === 0 || n >= 2).toBe(true);
    }
    for (const c of ["abertos", "ganhos", "perdidos"]) {
      const n = ["meta", "site"].filter((o) => p.suprimida(`${o}.${c}`)).length;
      expect(n === 0 || n >= 2).toBe(true);
    }
    expect(p.suprimida("meta.ganhos")).toBe(true);
    expect(todas.filter((c) => p.suprimida(c)).length).toBeGreaterThanOrEqual(4);
  });

  it("total que a resposta não publica, mas outro endpoint publica, também protege", () => {
    const p = new Planilha().celula("funilA", 30).celula("funilB", 2).restricao("total_de_leads", ["funilA", "funilB"]);
    expect(p.valor("funilB")).toMatchObject({ disponibilidade: "suprimido" });
    expect(p.valor("funilA")).toMatchObject({ disponibilidade: "suprimido" });
  });

  it("taxa some junto com a célula que a compõe; denominador zero é não aplicável", () => {
    const p = new Planilha()
      .celula("ganhos", 3).celula("perdidos", 40).celula("abertos", 0).celula("leads", 43)
      .restricao("leads", ["ganhos", "perdidos", "abertos"]);
    expect(p.taxa("ganhos", ["ganhos", "perdidos"])).toMatchObject({ disponibilidade: "suprimido" });
    const vazio = new Planilha().celula("g", 0).celula("p", 0);
    expect(vazio.taxa("g", ["g", "p"])).toEqual(ausente("nao_aplicavel", "denominador_zero"));
    const cheio = new Planilha().celula("g", 10).celula("p", 30);
    expect(cheio.taxa("g", ["g", "p"])).toEqual({ valor: 0.25, n: 40 });
  });

  it("valor monetário de célula escondida também é escondido", () => {
    const p = new Planilha().celula("preco", 2);
    expect(p.acompanha("preco", 199_00)).toMatchObject({ disponibilidade: "suprimido" });
  });

  it("percentil exige amostra: p50 com 5, p90 com 20", () => {
    expect(percentilProtegido(120, 4, "p50")).toMatchObject({ disponibilidade: "suprimido" });
    expect(percentilProtegido(120, 5, "p50")).toBe(120);
    expect(percentilProtegido(900, 19, "p90")).toMatchObject({ disponibilidade: "suprimido" });
    expect(percentilProtegido(900, 20, "p90")).toBe(900);
    expect(percentilProtegido(null, 0, "p50")).toEqual(ausente("nao_aplicavel", "denominador_zero"));
  });
});

describe("lista cortada pelo banco (restrição incompleta)", () => {
  it("sem o corte, total − partes visíveis revela a parte pequena; com o corte declarado, as partes não saem", () => {
    const completa = new Planilha(5)
      .celula("t", 100)
      .celula("a", 60)
      .celula("b", 37);
    completa.restricao("t", ["a", "b"]); // FALSA: falta um resto de 3
    expect(completa.valor("a")).toBe(60);
    expect(completa.valor("b")).toBe(37); // 100 − 60 − 37 = 3 vazaria

    const declarada = new Planilha(5).celula("t", 100).celula("a", 60).celula("b", 37);
    declarada.restricao("t", ["a", "b"], { incompleta: true });
    expect(declarada.valor("t")).toBe(100);
    expect(declarada.suprimida("a")).toBe(true);
    expect(declarada.suprimida("b")).toBe(true);
  });

  it("ocultarTodas esconde tudo", () => {
    const p = new Planilha(5).celula("x", 50).celula("y", 70).ocultarTodas();
    expect(p.suprimida("x") && p.suprimida("y")).toBe(true);
  });
});
