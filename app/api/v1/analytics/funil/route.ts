/**
 * GET /api/v1/analytics/funil — Passagem entre etapas, coorte por funil, fechamentos e tempo em cada etapa.
 *
 * Escopo `analytics:funil`, custo 5, cache 300 s. A ordem de
 * segurança (token → cota → parâmetros → cache → cálculo → auditoria) é de
 * `executarLeitura`; a organização é a do token. O número sai da função
 * agregadora (`lib/analytics/banco.ts`) e só é publicado depois da supressão
 * (`lib/analytics/respostas.ts`). Régua e limitações: `/definicoes`.
 */
import type { NextRequest } from "next/server";
import { z } from "zod";

import { agregar } from "@/lib/analytics/banco";
import { conferirPeriodo, funilId, periodo } from "@/lib/analytics/parametros";
import { montarFunil } from "@/lib/analytics/respostas";
import { executarLeitura } from "@/lib/analytics/rota";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest): Promise<Response> {
  return executarLeitura(req, {
    nome: "funil",
    escopo: "analytics:funil",
    custo: 5,
    parametros: z
      .object({ ...periodo, funil_id: funilId })
      .strict()
      .superRefine(conferirPeriodo),
    leDadosDoTenant: true,
    cacheSeg: 300,
    async calcular(ctx) {
      const p = ctx.parametros;
      const bruto = await agregar("funil", ctx.organizationId, [
        p.de ?? null,
        p.ate ?? null,
        p.funil_id ?? null,
      ]);
      return montarFunil(bruto);
    },
  });
}
