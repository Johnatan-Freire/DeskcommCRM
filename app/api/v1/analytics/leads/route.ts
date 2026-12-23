/**
 * GET /api/v1/analytics/leads — Leads da coorte (crm_leads.created_at) de UM mês, em blocos e por agrupamento.
 *
 * Escopo `analytics:leads`, custo 3, cache 300 s. A ordem de
 * segurança (token → cota → parâmetros → cache → cálculo → auditoria) é de
 * `executarLeitura`; a organização é a do token. O número sai da função
 * agregadora (`lib/analytics/banco.ts`) e só é publicado depois da supressão
 * (`lib/analytics/respostas.ts`). Régua e limitações: `/definicoes`.
 *
 * 0.3.0: janela canônica e passos (`lib/analytics/janela-canonica.ts`). Cada
 * passo lê a série DIÁRIA do mês até o passo e a soma nos blocos; a resposta
 * sem agrupamento é a publicação CANÔNICA do passo, e a agrupada herda dela,
 * travados, o total, os blocos e os contatos novos — assim as duas nunca
 * discordam sobre o que esconder. `funil_id` e `agrupar_por=funil` saíram:
 * o recorte por funil é do `/funil`, e duas rotas publicando a mesma quantidade
 * com supressões diferentes era um caminho de diferença.
 */
import type { NextRequest } from "next/server";
import { z } from "zod";

import { agregar } from "@/lib/analytics/banco";
import { resolverJanela } from "@/lib/analytics/janela-canonica";
import { calcularLeadsCanonico } from "@/lib/analytics/leads-canonico";
import { conferirJanela, granularidade, periodo } from "@/lib/analytics/parametros";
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
        agrupar_por: z.enum(["origem", "anuncio", "campanha"]).optional(),
      })
      .strict()
      .superRefine(conferirJanela),
    leDadosDoTenant: true,
    cacheSeg: 300,
    async calcular(ctx) {
      const p = ctx.parametros;
      return calcularLeadsCanonico(
        resolverJanela(p, ctx.agora),
        // Sempre a tabela inteira (série diária + origem): a decisão é sobre ela.
        (de, ate) => agregar("leads", ctx.organizationId, [de, ate, "dia", "origem", null]),
        { granularidade: p.granularidade, agruparPor: p.agrupar_por },
      );
    },
  });
}
