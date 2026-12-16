/**
 * Versão do CONTRATO da API Analytics. Muda junto com
 * `docs/specs/analytics-v1.openapi.json` (o teste do contrato confere).
 */
export const VERSAO_DA_API_ANALYTICS = "0.2.0";

/** O que existe de fato nesta versão, relativo a `/api/v1/analytics`. */
export const ENDPOINTS_IMPLEMENTADOS = [
  "/saude",
  "/definicoes",
  "/leads",
  "/funil",
  "/perdas",
  "/atendimento/tempos",
  "/followup",
  "/pendencias",
  "/matriculas",
] as const;
