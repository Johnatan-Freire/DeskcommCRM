/**
 * GET /api/v1/analytics/saude — a saúde do DADO, para a integração de analytics.
 *
 * Não é o `/api/v1/health` da infraestrutura (Supabase, Redis, canal de WhatsApp). Responde
 * a pergunta de quem consome a API: "posso confiar nos números agora, e até
 * quando vale a minha credencial?" — última mensagem recebida, atraso da fila de
 * eventos, cobertura de origem dos leads e, para a validação R1, quanto dos leads
 * `meta_ads` chega com `ad_id` e com `ctwa_clid`.
 *
 * SEPARAÇÃO ENTRE ORGANIZAÇÃO E CREDENCIAL (ajuste do DSK-INT-03 §2). O cache é
 * POR ORGANIZAÇÃO, e dois tokens da mesma organização leem a mesma entrada.
 * Por isso `calcular` devolve só o que é da organização (`dados`, com o
 * `medido_em` do instante em que foi calculado), e `montar` acrescenta, a cada
 * requisição e nunca a partir do cache, o que é da CREDENCIAL: escopos e
 * validade do token que chamou. Vigiado em `tests/unit/analytics-api-fase1.test.ts`.
 *
 * Minimização: nenhuma contagem de pessoa sai sem a supressão k; taxas com o
 * numerador ou o denominador pequenos saem suprimidas.
 *
 * Qualquer token de analytics pode chamar (escopo `null`); custo 2.
 */
import type { NextRequest } from "next/server";
import { z } from "zod";

import { agregar } from "@/lib/analytics/banco";
import { VERSAO_DAS_DEFINICOES } from "@/lib/analytics/definicoes";
import { montarSaude } from "@/lib/analytics/respostas";
import { executarLeitura } from "@/lib/analytics/rota";
import { ENDPOINTS_IMPLEMENTADOS, VERSAO_DA_API_ANALYTICS } from "@/lib/analytics/versao";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest): Promise<Response> {
  return executarLeitura(req, {
    nome: "saude",
    escopo: null,
    custo: 2,
    parametros: z.object({}).strict(),
    leDadosDoTenant: true,
    cacheSeg: 60,
    async calcular(ctx) {
      return montarSaude(await agregar("saude", ctx.organizationId, []));
    },
    montar(dados, ctx) {
      const expira = ctx.expiraEm ? Date.parse(ctx.expiraEm) : NaN;
      return {
        status: "ok" as const,
        versao_api: VERSAO_DA_API_ANALYTICS,
        versao_definicoes: VERSAO_DAS_DEFINICOES,
        medido_em: dados.medido_em,
        endpoints_implementados: ENDPOINTS_IMPLEMENTADOS,
        credencial: {
          escopos: ctx.escopos,
          expira_em: ctx.expiraEm,
          dias_para_expirar: Number.isFinite(expira)
            ? Math.max(0, Math.floor((expira - ctx.agora.getTime()) / 86_400_000))
            : null,
        },
        dados,
      };
    },
  });
}
