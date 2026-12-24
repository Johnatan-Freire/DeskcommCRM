/**
 * ATRIBUIÇÃO POR ANÚNCIO E CAMPANHA: PREPARADA, NÃO LIBERADA.
 *
 * O agrupamento de leads por `ad_id` (CTWA) e por `utm_campaign` existe na
 * função SQL (`fn_analytics_leads`, `p_agrupar_por` = `anuncio` | `campanha`) e
 * é provado com dados fictícios em `tests/invariants/analytics-agregadores.test.ts`.
 * O que falta é a validação R1 (DSK-INT-01 §4.2 e §11): medir, com dado real, se
 * o provedor do WhatsApp entrega `externalAdReply` com `ad_id` e `ctwaClid` de forma
 * consistente — e quanto dos leads `meta_ads` fica sem eles. Sem essa medida,
 * um ranking de anúncios pode estar contando só a fração que o protocolo deixou
 * passar, e o consumidor não teria como saber.
 *
 * Enquanto `false`, `/leads?agrupar_por=anuncio|campanha` responde a ausência
 * explícita `indisponivel` / `aguardando_validacao_r1`, sem consultar o banco.
 * A medida para a R1 já sai agregada em `/saude` (`cobertura.leads_meta_ads_com_ad_id`
 * e `..._com_ctwa_clid`).
 *
 * Liberar é uma mudança de código revisada (não variável de ambiente), feita só
 * depois da validação R1 registrada e autorizada: trocar para `true`, ajustar
 * `disponibilidade` em `lib/analytics/definicoes.ts` e o contrato OpenAPI.
 */
export const ATRIBUICAO_POR_ANUNCIO_VALIDADA = false;
