/**
 * Cache de respostas da API Analytics.
 *
 * Duas regras que não se negociam:
 *
 *  1. A chave começa pela ORGANIZAÇÃO do token. Duas organizações com os mesmos
 *     filtros nunca compartilham entrada — e a organização vem da credencial,
 *     nunca de parâmetro.
 *  2. O cache só é lido DEPOIS de o token ser validado no banco
 *     (`lib/analytics/rota.ts`). Token revogado entre duas chamadas recebe 401
 *     na segunda mesmo com a entrada quente: a revogação não espera o TTL.
 *
 * Falha do armazenamento aqui vira "sem cache", nunca erro: quem garante o teto
 * de carga é a cota (`limite.ts`), que já falhou fechada antes de chegar aqui.
 */
import { createHash } from "node:crypto";

import { logger } from "@/lib/logger";

import { obterArmazem } from "./armazem";
import { VERSAO_DAS_DEFINICOES } from "./definicoes";

export function chaveDoCache(organizationId: string, endpoint: string, parametros: unknown): string {
  const filtros = createHash("sha256").update(JSON.stringify(parametros ?? {})).digest("hex");
  return `analytics:cache:${VERSAO_DAS_DEFINICOES}:${organizationId}:${endpoint}:${filtros}`;
}

export async function lerDoCache(chave: string): Promise<unknown | undefined> {
  const armazem = obterArmazem();
  if (!armazem) return undefined;
  try {
    const bruto = await armazem.ler(chave);
    return bruto == null ? undefined : (JSON.parse(bruto) as unknown);
  } catch (err) {
    logger.warn("[analytics.cache] leitura falhou; seguindo sem cache", {
      error: err instanceof Error ? err.message : String(err),
    });
    return undefined;
  }
}

export async function gravarNoCache(chave: string, valor: unknown, ttlSeg: number): Promise<void> {
  const armazem = obterArmazem();
  if (!armazem) return;
  try {
    await armazem.gravar(chave, JSON.stringify(valor), ttlSeg);
  } catch (err) {
    logger.warn("[analytics.cache] gravação falhou; seguindo sem cache", {
      error: err instanceof Error ? err.message : String(err),
    });
  }
}
