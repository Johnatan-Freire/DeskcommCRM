/**
 * GET /api/v1/analytics/perdas — Perdidos no período por categoria, motivo cadastrado e etapa de origem.
 *
 * Escopo `analytics:funil`, custo 3, cache 300 s. A ordem de
 * segurança (token → cota → parâmetros → cache → cálculo → auditoria) é de
 * `executarLeitura`; a organização é a do token. O número sai da função
 * agregadora (`lib/analytics/banco.ts`) e só é publicado depois da supressão
 * (`lib/analytics/respostas.ts`). Régua e limitações: `/definicoes`.
 */
import type { NextRequest } from "next/server";
import { z } from "zod";

import { agregar } from "@/lib/analytics/banco";
import { conferirPeriodo, funilId, periodo } from "@/lib/analytics/parametros";
import { montarPerdas } from "@/lib/analytics/respostas";
import { executarLeitura } from "@/lib/analytics/rota";
import { CANONICAL_LOST_REASONS } from "@/lib/schemas/leads";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest): Promise<Response> {
  return executarLeitura(req, {
    nome: "perdas",
    escopo: "analytics:funil",
    custo: 3,
    parametros: z
      .object({ ...periodo, funil_id: funilId })
      .strict()
      .superRefine(conferirPeriodo),
    leDadosDoTenant: true,
    cacheSeg: 300,
    async calcular(ctx) {
      const p = ctx.parametros;
      const bruto = await agregar("perdas", ctx.organizationId, [
        p.de ?? null,
        p.ate ?? null,
        p.funil_id ?? null,
        [...CANONICAL_LOST_REASONS],
      ]);
      return montarPerdas(bruto);
    },
  });
}
