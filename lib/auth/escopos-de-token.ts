/**
 * Escopos de `api_tokens` — o que cada um VALE, e a finalidade do token.
 *
 * ─── Por que este arquivo existe (DSK-INT-02, P0) ───────────────────────────
 *
 * A tela de tokens oferecia `contacts:read`, `contacts:write`, `leads:read`,
 * `leads:write`, `messages:read`, `messages:write` e `audit:read`, e NENHUMA
 * rota os cobra — `git grep` só os achava no próprio componente da tela. Quem
 * marcava "Ler leads" junto de `mcp:read` acreditava ter restringido o token a
 * leads, e ele lia contatos e conversas pelo `mcp:read`; quem marcava só "Ler
 * leads" recebia um token que fechava em 403 em toda porta. As duas leituras
 * são a mesma falha: permissão ilusória.
 *
 * A correção é declarar, num lugar só, quais escopos a EMISSÃO aceita — os que
 * alguma porta cobra de fato — e recusar o resto com o motivo escrito. Tokens
 * JÁ EMITIDOS com escopo sem efeito continuam valendo exatamente o que valiam:
 * o escopo era ignorado e segue ignorado. A tela passa a marcá-lo "sem efeito".
 *
 * ─── A finalidade ───────────────────────────────────────────────────────────
 *
 * Um token com qualquer `analytics:*` é um token de ANALYTICS: só abre
 * `/api/v1/analytics/*`, e só se TODOS os escopos dele forem de analytics. Não
 * herda papel (`role:*` é recusado nele), não abre MCP, configuração, contatos,
 * mensagens nem lead individual. Quem garante isso na hora do USO é
 * `resolveApiToken` (`lib/mcp/auth.ts`), o núcleo pelo qual passa todo bearer
 * `dsk_…` — a emissão recusa antes, e o uso recusa de novo, porque um token
 * pode ter sido gravado por outro caminho.
 *
 * Arquivo PURO de propósito (sem import): é lido pela tela (`"use client"`),
 * pela rota de emissão e pelo validador do bearer.
 */

/** Os domínios de leitura da API Analytics (`docs/specs/analytics-v1.openapi.json`). */
export const ESCOPOS_DE_ANALYTICS = [
  "analytics:leads",
  "analytics:funil",
  "analytics:atendimento",
  "analytics:atribuicao",
  "analytics:atendentes",
] as const;
export type EscopoDeAnalytics = (typeof ESCOPOS_DE_ANALYTICS)[number];

/** Prazo máximo de um token de analytics (decisão D3 do DSK-INT-02). */
export const PRAZO_MAXIMO_DO_TOKEN_DE_ANALYTICS_DIAS = 90;

/**
 * Escopos que uma pessoa pode conceder na tela, e que alguma porta COBRA:
 *   - `mcp:read` / `mcp:write`: ferramentas do MCP e as rotas REST de `auth-dual`;
 *   - `config:read` / `config:write`: configuração do agente de IA (#2052);
 *   - `messages:on_behalf`: enviar em nome de um atendente (#1613);
 *   - `role:*`: o papel do token (`scopesRole` em `lib/mcp/auth.ts`).
 *
 * `role:ai_operator`, `actor:ai_agent` e `agent_run:<id>` ficam FORA: são do
 * token efêmero do motor (`lib/ai/runtime/mcp_token.ts`), e concedê-los na tela
 * deixaria uma pessoa emitir um token que se apresenta como agente de IA.
 */
export const ESCOPOS_LEGADOS_EMITIVEIS = [
  "mcp:read",
  "mcp:write",
  "config:read",
  "config:write",
  "messages:on_behalf",
  "role:viewer",
  "role:agent",
  "role:manager",
  "role:admin",
] as const;

/**
 * Escopos que só os emissores INTERNOS gravam e que alguma porta lê. Não são
 * emitíveis pela tela, mas um token que os carrega não tem escopo "sem efeito".
 */
const PADROES_INTERNOS: RegExp[] = [
  /^actor:ai_agent$/,
  /^agent_run:[^\s]+$/,
  /^role:ai_operator$/,
  /^integration:[a-z0-9_-]+$/,
];

const EMITIVEIS = new Set<string>([...ESCOPOS_LEGADOS_EMITIVEIS, ...ESCOPOS_DE_ANALYTICS]);
const DE_ANALYTICS = new Set<string>(ESCOPOS_DE_ANALYTICS);

export function ehEscopoDeAnalytics(escopo: string): boolean {
  return escopo.startsWith("analytics:");
}

/** Basta UM escopo `analytics:*` para o token ser de analytics — inclusive os desconhecidos. */
export function ehTokenDeAnalytics(escopos: readonly string[]): boolean {
  return escopos.some(ehEscopoDeAnalytics);
}

export type FinalidadeDoToken =
  | { tipo: "legado" }
  | { tipo: "analytics"; escopos: EscopoDeAnalytics[] }
  /** Tem `analytics:*` e também outra coisa, ou um `analytics:*` que não existe. */
  | { tipo: "analytics_invalido"; motivo: "misto" | "escopo_desconhecido"; escopos: string[] };

export function finalidadeDoToken(escopos: readonly string[]): FinalidadeDoToken {
  if (!ehTokenDeAnalytics(escopos)) return { tipo: "legado" };
  const estranhos = escopos.filter((s) => !ehEscopoDeAnalytics(s));
  if (estranhos.length > 0) return { tipo: "analytics_invalido", motivo: "misto", escopos: estranhos };
  const desconhecidos = escopos.filter((s) => !DE_ANALYTICS.has(s));
  if (desconhecidos.length > 0) {
    return { tipo: "analytics_invalido", motivo: "escopo_desconhecido", escopos: desconhecidos };
  }
  return { tipo: "analytics", escopos: [...new Set(escopos)] as EscopoDeAnalytics[] };
}

/**
 * O prazo de um token de analytics é válido? Exige `expires_at` e, contado de
 * `created_at`, no máximo 90 dias (com 1 minuto de folga para o relógio entre a
 * aplicação e o banco). Token sem validade é recusado: "sem prazo" não é 90 dias.
 */
export function prazoDeAnalyticsValido(createdAt: string | null, expiresAt: string | null): boolean {
  if (!createdAt || !expiresAt) return false;
  const criado = Date.parse(createdAt);
  const expira = Date.parse(expiresAt);
  if (!Number.isFinite(criado) || !Number.isFinite(expira)) return false;
  const maximo = PRAZO_MAXIMO_DO_TOKEN_DE_ANALYTICS_DIAS * 86_400_000 + 60_000;
  return expira > criado && expira - criado <= maximo;
}

/** O escopo tem efeito em alguma porta? Usado pela tela para marcar os que não têm. */
export function escopoTemEfeito(escopo: string): boolean {
  return EMITIVEIS.has(escopo) || PADROES_INTERNOS.some((re) => re.test(escopo));
}

export type ValidacaoDeEmissao =
  | { ok: true; finalidade: "legado" | "analytics"; expiresInDays: number | undefined }
  | {
      ok: false;
      code: "api_token_escopo_sem_efeito" | "api_token_escopos_mistos" | "api_token_prazo_excedido";
      message: string;
      details: Record<string, unknown>;
    };

/**
 * A regra da EMISSÃO pela tela (`POST /api/v1/settings/api-tokens`).
 *
 * - escopo fora da lista emitível → recusa, nomeando cada um;
 * - token de analytics com qualquer outro escopo → recusa;
 * - token de analytics sem prazo → nasce com 90 dias; acima de 90 → recusa.
 *
 * Token legado segue a regra de sempre (prazo opcional, até 365 no schema).
 */
export function validarEscoposParaEmissao(
  escopos: readonly string[],
  expiresInDays: number | undefined,
): ValidacaoDeEmissao {
  const finalidade = finalidadeDoToken(escopos);
  if (finalidade.tipo === "analytics_invalido") {
    if (finalidade.motivo === "misto") {
      return {
        ok: false,
        code: "api_token_escopos_mistos",
        message:
          "Um token de analytics só pode ter escopos analytics:*. Crie um token separado para as outras permissões.",
        details: { escopos_recusados: finalidade.escopos },
      };
    }
    return {
      ok: false,
      code: "api_token_escopo_sem_efeito",
      message: "Escopo de analytics desconhecido.",
      details: { escopos_recusados: finalidade.escopos, escopos_aceitos: [...ESCOPOS_DE_ANALYTICS] },
    };
  }

  const semEfeito = escopos.filter((s) => !EMITIVEIS.has(s));
  if (semEfeito.length > 0) {
    return {
      ok: false,
      code: "api_token_escopo_sem_efeito",
      message:
        "Estes escopos não são cobrados por nenhuma rota e dariam uma falsa impressão de restrição: " +
        semEfeito.join(", ") +
        ".",
      details: { escopos_recusados: semEfeito, escopos_aceitos: [...EMITIVEIS] },
    };
  }

  if (finalidade.tipo === "analytics") {
    if (expiresInDays !== undefined && expiresInDays > PRAZO_MAXIMO_DO_TOKEN_DE_ANALYTICS_DIAS) {
      return {
        ok: false,
        code: "api_token_prazo_excedido",
        message: `Token de analytics expira em no máximo ${PRAZO_MAXIMO_DO_TOKEN_DE_ANALYTICS_DIAS} dias.`,
        details: { maximo_dias: PRAZO_MAXIMO_DO_TOKEN_DE_ANALYTICS_DIAS, pedido_dias: expiresInDays },
      };
    }
    return {
      ok: true,
      finalidade: "analytics",
      expiresInDays: expiresInDays ?? PRAZO_MAXIMO_DO_TOKEN_DE_ANALYTICS_DIAS,
    };
  }

  return { ok: true, finalidade: "legado", expiresInDays };
}
