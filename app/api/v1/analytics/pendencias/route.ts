/**
 * GET /api/v1/analytics/pendencias — Fotografia: conversas aguardando resposta e leads parados por etapa.
 *
 * Escopo `analytics:atendimento`, custo 3, cache 60 s. A ordem de
 * segurança (token → cota → parâmetros → cache → cálculo → auditoria) é de
 * `executarLeitura`; a organização é a do token. O número sai da função
 * agregadora (`lib/analytics/banco.ts`) e só é publicado depois da supressão
 * (`lib/analytics/respostas.ts`). Régua e limitações: `/definicoes`.
 */
import type { NextRequest } from "next/server";
import { z } from "zod";

import { agregar } from "@/lib/analytics/banco";
import { funilId } from "@/lib/analytics/parametros";
import { montarPendencias } from "@/lib/analytics/respostas";
import { executarLeitura } from "@/lib/analytics/rota";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest): Promise<Response> {
  return executarLeitura(req, {
    nome: "pendencias",
    escopo: "analytics:atendimento",
    custo: 3,
    parametros: z
      .object({
        dias_parado: z.coerce.number().int().min(1).max(90).default(7),
        funil_id: funilId,
      })
      .strict(),
    leDadosDoTenant: true,
    cacheSeg: 60,
    async calcular(ctx) {
      const p = ctx.parametros;
      const bruto = await agregar("pendencias", ctx.organizationId, [
        p.dias_parado,
        p.funil_id ?? null,
      ]);
      return montarPendencias(bruto);
    },
  });
}
