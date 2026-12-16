/**
 * Parâmetros da API Analytics: lista FECHADA por endpoint, objeto Zod estrito.
 *
 * Nenhum parâmetro escolhe tabela, coluna, expressão ou organização. Os filtros
 * possíveis são poucos de propósito — cada combinação a mais é uma forma a mais
 * de isolar uma célula pequena por diferença entre consultas.
 *
 *  - `de` / `ate`: dias inteiros (`AAAA-MM-DD`), janela `[de, ate)` no fuso da
 *    organização; ausentes = os 30 dias que terminam hoje; no máximo 366 dias.
 *  - `granularidade`: `total` | `dia` (até 92 dias) | `semana` | `mes`.
 *  - `funil_id`: uuid; funil de outra organização responde igual a inexistente (404).
 */
import { z } from "zod";

export const PERIODO_MAXIMO_DIAS = 366;
export const PERIODO_MAXIMO_POR_DIA = 92;

const dia = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((s) => {
    const d = new Date(`${s}T00:00:00Z`);
    return (
      Number.isFinite(d.getTime()) &&
      d.toISOString().slice(0, 10) === s &&
      s >= "2000-01-01" &&
      s <= "2100-01-01"
    );
  }, "data inexistente");

function dias(de: string, ate: string): number {
  return Math.round((Date.parse(`${ate}T00:00:00Z`) - Date.parse(`${de}T00:00:00Z`)) / 86_400_000);
}

export const periodo = {
  de: dia.optional(),
  ate: dia.optional(),
};

type ComPeriodo = { de?: string; ate?: string; granularidade?: string };

/** Regras de período que dependem de mais de um campo. */
export function conferirPeriodo<T extends ComPeriodo>(v: T, ctx: z.RefinementCtx): void {
  if (v.de && v.ate) {
    const n = dias(v.de, v.ate);
    if (n <= 0) ctx.addIssue({ code: "custom", path: ["ate"], message: "periodo_invertido" });
    if (n > PERIODO_MAXIMO_DIAS)
      ctx.addIssue({ code: "custom", path: ["de"], message: "periodo_longo_demais" });
    if (v.granularidade === "dia" && n > PERIODO_MAXIMO_POR_DIA) {
      ctx.addIssue({
        code: "custom",
        path: ["granularidade"],
        message: "granularidade_fina_demais",
      });
    }
  } else if (v.de || v.ate) {
    // Metade da janela é ambígua: o servidor não completa uma ponta por conta própria.
    ctx.addIssue({
      code: "custom",
      path: [v.de ? "ate" : "de"],
      message: "informe_de_e_ate_juntos",
    });
  }
}

export const funilId = z.uuid().optional();

export const granularidade = z.enum(["total", "dia", "semana", "mes"]).default("total");
