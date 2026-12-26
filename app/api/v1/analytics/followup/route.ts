/**
 * GET /api/v1/analytics/followup — Inscrições de follow-up e desfechos, por fluxo.
 *
 * Escopo `analytics:atendimento`, custo 2, cache 300 s. A ordem de
 * segurança (token → cota → parâmetros → cache → cálculo → auditoria) é de
 * `executarLeitura`; a organização é a do token. O número sai da função
 * agregadora (`lib/analytics/banco.ts`) e só é publicado depois da supressão
 * (`lib/analytics/respostas.ts`). Régua e limitações: `/definicoes`.
 */
import type { NextRequest } from "next/server";
import { z } from "zod";

import { agregar } from "@/lib/analytics/banco";
import {
  avisosDaJanelaCanonica,
  calcularEmPassos,
  resolverJanela,
} from "@/lib/analytics/janela-canonica";
import { conferirJanela, periodo } from "@/lib/analytics/parametros";
import { montarFollowup } from "@/lib/analytics/respostas";
import { executarLeitura } from "@/lib/analytics/rota";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest): Promise<Response> {
  return executarLeitura(req, {
    nome: "followup",
    escopo: "analytics:atendimento",
    custo: 2,
    parametros: z
      .object({ ...periodo })
      .strict()
      .superRefine(conferirJanela),
    leDadosDoTenant: true,
    cacheSeg: 300,
    async calcular(ctx) {
      const janela = resolverJanela(ctx.parametros, ctx.agora, undefined, "so_mes_fechado");
      const r = await calcularEmPassos(
        janela,
        (ate) => agregar("followup", ctx.organizationId, [janela.de, ate]),
        (bruto, protecao) => montarFollowup(bruto, protecao),
      );
      return { ...r, avisos: [...r.avisos, ...avisosDaJanelaCanonica(janela)] };
    },
  });
}
