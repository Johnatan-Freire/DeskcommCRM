/**
 * GET /api/v1/analytics/saude — a saúde do DADO, para a integração de analytics.
 *
 * Não é o `/api/v1/health` da infraestrutura (Supabase, Redis, WAHA). Responde
 * a pergunta de quem consome a API: "posso confiar nos números agora, e até
 * quando vale a minha credencial?".
 *
 * Nesta fase NENHUM indicador de dado é calculado: todos dependem das funções
 * agregadoras da fase 2 (`fn_analytics_*`) e saem como ausência explícita
 * (`indisponivel` / `fonte_nao_implementada`), nunca como zero. O que a rota
 * devolve de concreto é o que já se sabe sem ler dado da organização: versão da
 * API e das definições, e a validade da própria credencial.
 *
 * Minimização: nada de contagem, nome, telefone, e-mail ou id de registro. A
 * parte cacheável é da organização; a da credencial é montada por token
 * (`montar`), para que o cache nunca entregue a validade de um token a outro.
 *
 * Qualquer token de analytics pode chamar (escopo `null`); custo 2.
 */
import type { NextRequest } from "next/server";
import { z } from "zod";

import { VERSAO_DAS_DEFINICOES } from "@/lib/analytics/definicoes";
import { ausente, type Ausencia } from "@/lib/analytics/medida";
import { executarLeitura } from "@/lib/analytics/rota";
import { VERSAO_DA_API_ANALYTICS } from "@/lib/analytics/versao";

export const dynamic = "force-dynamic";

interface DadosDaOrganizacao {
  ultima_mensagem_recebida: Ausencia;
  atraso_da_fila_de_eventos: Ausencia;
  cobertura_de_origem_dos_leads: Ausencia;
  cobertura_de_anuncio_nos_leads_meta_ads: Ausencia;
}

export async function GET(req: NextRequest): Promise<Response> {
  return executarLeitura(req, {
    nome: "saude",
    escopo: null,
    custo: 2,
    parametros: z.object({}).strict(),
    leDadosDoTenant: false,
    cacheSeg: 60,
    async calcular(): Promise<DadosDaOrganizacao> {
      const naoImplementado = ausente("indisponivel", "fonte_nao_implementada");
      return {
        ultima_mensagem_recebida: naoImplementado,
        atraso_da_fila_de_eventos: naoImplementado,
        cobertura_de_origem_dos_leads: naoImplementado,
        cobertura_de_anuncio_nos_leads_meta_ads: naoImplementado,
      };
    },
    montar(dados, ctx) {
      const expira = ctx.expiraEm ? Date.parse(ctx.expiraEm) : NaN;
      return {
        status: "ok" as const,
        versao_api: VERSAO_DA_API_ANALYTICS,
        versao_definicoes: VERSAO_DAS_DEFINICOES,
        medido_em: ctx.agora.toISOString(),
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
