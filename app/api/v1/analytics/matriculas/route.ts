/**
 * GET /api/v1/analytics/matriculas — Pré-matrículas, matrículas registradas à mão e matrícula paga (inexistente).
 *
 * Escopo `analytics:atribuicao`, custo 2, cache 300 s. A ordem de
 * segurança (token → cota → parâmetros → cache → cálculo → auditoria) é de
 * `executarLeitura`; a organização é a do token. O número sai da função
 * agregadora (`lib/analytics/banco.ts`) e só é publicado depois da supressão
 * (`lib/analytics/respostas.ts`). Régua e limitações: `/definicoes`.
 */
import type { NextRequest } from "next/server";
import { z } from "zod";

import { agregar } from "@/lib/analytics/banco";
import { conferirPeriodo, periodo } from "@/lib/analytics/parametros";
import { montarMatriculas } from "@/lib/analytics/respostas";
import { executarLeitura } from "@/lib/analytics/rota";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest): Promise<Response> {
  return executarLeitura(req, {
    nome: "matriculas",
    escopo: "analytics:atribuicao",
    custo: 2,
    parametros: z
      .object({ ...periodo })
      .strict()
      .superRefine(conferirPeriodo),
    leDadosDoTenant: true,
    cacheSeg: 300,
    async calcular(ctx) {
      const p = ctx.parametros;
      const bruto = await agregar("matriculas", ctx.organizationId, [p.de ?? null, p.ate ?? null]);
      return montarMatriculas(bruto);
    },
  });
}
