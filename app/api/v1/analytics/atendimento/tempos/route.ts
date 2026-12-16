/**
 * GET /api/v1/analytics/atendimento/tempos — Tempo até a primeira resposta, por respondente e por hora do dia.
 *
 * Escopo `analytics:atendimento`, custo 5, cache 300 s. A ordem de
 * segurança (token → cota → parâmetros → cache → cálculo → auditoria) é de
 * `executarLeitura`; a organização é a do token. O número sai da função
 * agregadora (`lib/analytics/banco.ts`) e só é publicado depois da supressão
 * (`lib/analytics/respostas.ts`). Régua e limitações: `/definicoes`.
 */
import type { NextRequest } from "next/server";
import { z } from "zod";

import { agregar } from "@/lib/analytics/banco";
import { conferirPeriodo, periodo } from "@/lib/analytics/parametros";
import { montarTempos } from "@/lib/analytics/respostas";
import { executarLeitura } from "@/lib/analytics/rota";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest): Promise<Response> {
  return executarLeitura(req, {
    nome: "atendimento/tempos",
    escopo: "analytics:atendimento",
    custo: 5,
    parametros: z
      .object({ ...periodo })
      .strict()
      .superRefine(conferirPeriodo),
    leDadosDoTenant: true,
    cacheSeg: 300,
    async calcular(ctx) {
      const p = ctx.parametros;
      const bruto = await agregar("atendimento_tempos", ctx.organizationId, [
        p.de ?? null,
        p.ate ?? null,
      ]);
      return montarTempos(bruto);
    },
  });
}
