/**
 * Zero é zero; ausência tem nome. E o piso k é 5 e não desce.
 */
import { describe, expect, it } from "vitest";

import { ausente, contagemProtegida, kEfetivo, K_MINIMO, taxaProtegida } from "./medida";

describe("contagem protegida", () => {
  it("zero é mostrado como zero, 1 a 4 são suprimidos, 5 em diante aparecem", () => {
    expect(contagemProtegida(0)).toBe(0);
    for (const n of [1, 2, 3, 4]) {
      expect(contagemProtegida(n)).toEqual({ valor: null, disponibilidade: "suprimido", motivo: "amostra_menor_que_k" });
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
    expect(taxaProtegida(1, 2)).toEqual(ausente("suprimido", "amostra_menor_que_k"));
  });

  it("denominador suficiente devolve valor com quatro casas e o n", () => {
    expect(taxaProtegida(31, 91)).toEqual({ valor: 0.3407, n: 91 });
    expect(taxaProtegida(0, 10)).toEqual({ valor: 0, n: 10 });
  });
});
