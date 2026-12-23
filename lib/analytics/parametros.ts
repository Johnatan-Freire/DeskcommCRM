/**
 * Parâmetros da API Analytics: lista FECHADA por endpoint, objeto Zod estrito.
 *
 * Nenhum parâmetro escolhe tabela, coluna, expressão ou organização. Os filtros
 * possíveis são poucos de propósito — cada combinação a mais é uma forma a mais
 * de isolar uma célula pequena por diferença entre consultas.
 *
 *  - `de` / `ate` (0.3.0): UM mês do calendário — `de` = dia 1, `ate` = dia 1
 *    do mês seguinte — ou nenhum dos dois (o mês corrente). A forma é conferida
 *    aqui; o relógio (mês futuro, mês sem bloco fechado) em
 *    `lib/analytics/janela-canonica.ts`. Regras e porquês lá.
 *  - `granularidade` (só `/leads`): `total` | `quinzena` (os blocos fixos do
 *    mês, `FRONTEIRAS_DOS_BLOCOS`: 1–15 e 16–fim). `dia`, `semana` e `mes`
 *    saíram na 0.3.0.
 *  - `funil_id`: uuid; funil de outra organização responde igual a inexistente (404).
 *  - `dias_parado` (só `/pendencias`): um dos limiares fixos `DIAS_PARADO`.
 */
import { z } from "zod";

import { motivoDeJanelaInvalida } from "./janela-canonica";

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

export const periodo = {
  de: dia.optional(),
  ate: dia.optional(),
};

type ComPeriodo = { de?: string; ate?: string };

/** A forma canônica da janela (um mês do calendário, ou nenhuma). */
export function conferirJanela<T extends ComPeriodo>(v: T, ctx: z.RefinementCtx): void {
  const motivo = motivoDeJanelaInvalida(v.de, v.ate);
  if (motivo) {
    ctx.addIssue({
      code: "custom",
      path: [motivo === "informe_de_e_ate_juntos" ? (v.de ? "ate" : "de") : "de"],
      message: motivo,
    });
  }
}

export const funilId = z.uuid().optional();

export const granularidade = z.enum(["total", "quinzena"]).default("total");

/**
 * Limiares de "parado" aceitos por `/pendencias`. Fixos de propósito: com
 * qualquer inteiro de 1 a 90 (0.2.0), `parados(7) − parados(8)` entregava os
 * leads parados há exatamente 7 dias — um a um, se fossem poucos.
 */
export const DIAS_PARADO = [7, 14, 30, 60, 90] as const;

export const diasParado = z.coerce
  .number()
  .int()
  .refine((n) => (DIAS_PARADO as readonly number[]).includes(n), "dias_parado_fora_da_lista")
  .default(7);
