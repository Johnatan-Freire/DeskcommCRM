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
import {
  avisosDaJanelaCanonica,
  calcularEmPassos,
  resolverJanela,
} from "@/lib/analytics/janela-canonica";
import { conferirJanela, periodo } from "@/lib/analytics/parametros";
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
      // 0.3.0: sem `funil_id`. Motivos por funil, contra os motivos da
      // organização, isolavam por diferença o funil vizinho; e não há uma
      // resposta por funil de onde recortar com a mesma supressão.
      .object({ ...periodo })
      .strict()
      .superRefine(conferirJanela),
    leDadosDoTenant: true,
    cacheSeg: 300,
    async calcular(ctx) {
      const janela = resolverJanela(ctx.parametros, ctx.agora, undefined, "so_mes_fechado");
      const r = await calcularEmPassos(
        janela,
        (ate) => agregar("perdas", ctx.organizationId, [janela.de, ate, null, [...CANONICAL_LOST_REASONS]]),
        (bruto, protecao) => montarPerdas(bruto, protecao),
      );
      return { ...r, avisos: [...r.avisos, ...avisosDaJanelaCanonica(janela)] };
    },
  });
}
