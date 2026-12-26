/**
 * Cota da API Analytics — por TOKEN e por ORGANIZAÇÃO, com CUSTO por endpoint.
 *
 * Janela fixa de 60 s, a mesma régua do resto do produto (`checkRateLimit`),
 * com duas diferenças deliberadas:
 *
 *  1. Cada endpoint gasta o seu custo (`custo`), não 1: uma consulta de funil
 *     de um ano não pesa o mesmo que ler o catálogo de definições.
 *  2. FALHA FECHADA. Sem o armazenamento compartilhado (Redis fora do ar ou
 *     não configurado), a resposta é 503 — nunca leitura analítica sem teto.
 *     Isso vale SÓ aqui; o rate limit do resto do produto não muda.
 *
 * O balde da organização só é cobrado depois que o do token passou: a chamada
 * recusada pelo teto do token não gasta a cota das outras integrações da mesma
 * organização.
 */
import { logger } from "@/lib/logger";

import { obterArmazem } from "./armazem";

export const JANELA_SEGUNDOS = 60;
/** Unidades de custo por token, por janela. */
export const LIMITE_POR_TOKEN = 30;
/** Unidades de custo somadas de todos os tokens de analytics da organização, por janela. */
export const LIMITE_POR_ORGANIZACAO = 120;

export type ResultadoDaCota =
  | { status: "ok"; headers: Record<string, string> }
  | { status: "excedido"; alvo: "token" | "organizacao"; headers: Record<string, string> }
  | { status: "indisponivel" };

function cabecalhos(limite: number, usado: number, resetSeg: number): Record<string, string> {
  return {
    "X-RateLimit-Limit": String(limite),
    "X-RateLimit-Remaining": String(Math.max(0, limite - usado)),
    // Segundos até a janela virar (delta, não epoch) — o mesmo número do Retry-After.
    "X-RateLimit-Reset": String(resetSeg),
  };
}

export async function consumirCota(input: {
  tokenId: string;
  organizationId: string;
  custo: number;
  agoraMs?: number;
}): Promise<ResultadoDaCota> {
  const armazem = obterArmazem();
  if (!armazem) return { status: "indisponivel" };

  const agora = input.agoraMs ?? Date.now();
  const janela = Math.floor(agora / (JANELA_SEGUNDOS * 1000));
  const resetSeg = Math.max(1, Math.ceil(((janela + 1) * JANELA_SEGUNDOS * 1000 - agora) / 1000));

  try {
    const usadoToken = await armazem.incrementar(
      `analytics:cota:tok:${input.tokenId}:${janela}`,
      input.custo,
      JANELA_SEGUNDOS,
    );
    if (usadoToken > LIMITE_POR_TOKEN) {
      return {
        status: "excedido",
        alvo: "token",
        headers: { ...cabecalhos(LIMITE_POR_TOKEN, usadoToken, resetSeg), "Retry-After": String(resetSeg) },
      };
    }
    const usadoOrg = await armazem.incrementar(
      `analytics:cota:org:${input.organizationId}:${janela}`,
      input.custo,
      JANELA_SEGUNDOS,
    );
    if (usadoOrg > LIMITE_POR_ORGANIZACAO) {
      return {
        status: "excedido",
        alvo: "organizacao",
        headers: {
          ...cabecalhos(LIMITE_POR_TOKEN, usadoToken, resetSeg),
          "X-RateLimit-Remaining": "0",
          "Retry-After": String(resetSeg),
        },
      };
    }
    // O que resta é o MENOR dos dois saldos: é o que de fato limita a próxima chamada.
    const restaToken = LIMITE_POR_TOKEN - usadoToken;
    const restaOrg = LIMITE_POR_ORGANIZACAO - usadoOrg;
    return {
      status: "ok",
      headers: {
        ...cabecalhos(LIMITE_POR_TOKEN, usadoToken, resetSeg),
        "X-RateLimit-Remaining": String(Math.max(0, Math.min(restaToken, restaOrg))),
      },
    };
  } catch (err) {
    logger.warn("[analytics.limite] armazenamento compartilhado falhou; recusando (fail-closed)", {
      error: err instanceof Error ? err.message : String(err),
    });
    return { status: "indisponivel" };
  }
}
