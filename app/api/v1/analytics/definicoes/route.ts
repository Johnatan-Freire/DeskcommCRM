/**
 * GET /api/v1/analytics/definicoes — o catálogo versionado das réguas.
 *
 * Publica, para cada indicador: definição, versão, fonte, régua (coorte,
 * movimento ou fotografia), denominador, exclusões, limitações, disponibilidade
 * NESTA versão e o escopo necessário. O consumidor lê isto antes de apresentar
 * qualquer número. Conteúdo estático (`lib/analytics/definicoes.ts`): não lê
 * dado da organização e não tem cache.
 *
 * Qualquer token de analytics pode chamar (escopo `null`); custo 1.
 */
import type { NextRequest } from "next/server";
import { z } from "zod";

import { DEFINICOES, VERSAO_DAS_DEFINICOES } from "@/lib/analytics/definicoes";
import { K_MINIMO } from "@/lib/analytics/medida";
import { executarLeitura } from "@/lib/analytics/rota";
import { VERSAO_DA_API_ANALYTICS } from "@/lib/analytics/versao";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest): Promise<Response> {
  return executarLeitura(req, {
    nome: "definicoes",
    escopo: null,
    custo: 1,
    parametros: z.object({}).strict(),
    leDadosDoTenant: false,
    async calcular() {
      return {
        versao_api: VERSAO_DA_API_ANALYTICS,
        versao_definicoes: VERSAO_DAS_DEFINICOES,
        k_minimo: K_MINIMO,
        indicadores: DEFINICOES,
      };
    },
  });
}
