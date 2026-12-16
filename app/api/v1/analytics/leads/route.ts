/**
 * GET /api/v1/analytics/leads — Leads da coorte (crm_leads.created_at) por período, série e agrupamento.
 *
 * Escopo `analytics:leads`, custo 3, cache 300 s. A ordem de
 * segurança (token → cota → parâmetros → cache → cálculo → auditoria) é de
 * `executarLeitura`; a organização é a do token. O número sai da função
 * agregadora (`lib/analytics/banco.ts`) e só é publicado depois da supressão
 * (`lib/analytics/respostas.ts`). Régua e limitações: `/definicoes`.
 */
import type { NextRequest } from "next/server";
import { z } from "zod";

import { agregar } from "@/lib/analytics/banco";
import { conferirPeriodo, funilId, granularidade, periodo } from "@/lib/analytics/parametros";
import { agrupamentoLiberado, montarLeads } from "@/lib/analytics/respostas";
import { executarLeitura } from "@/lib/analytics/rota";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest): Promise<Response> {
  return executarLeitura(req, {
    nome: "leads",
    escopo: "analytics:leads",
    custo: 3,
    parametros: z
      .object({
        ...periodo,
        granularidade,
        agrupar_por: z.enum(["origem", "funil", "anuncio", "campanha"]).optional(),
        funil_id: funilId,
      })
      .strict()
      .superRefine(conferirPeriodo),
    leDadosDoTenant: true,
    cacheSeg: 300,
    async calcular(ctx) {
      const p = ctx.parametros;
      const liberado = agrupamentoLiberado(p.agrupar_por);
      const bruto = await agregar("leads", ctx.organizationId, [
        p.de ?? null,
        p.ate ?? null,
        p.granularidade,
        liberado ? (p.agrupar_por ?? null) : null,
        p.funil_id ?? null,
      ]);
      return montarLeads(bruto, { granularidade: p.granularidade, agruparPor: p.agrupar_por });
    },
  });
}
