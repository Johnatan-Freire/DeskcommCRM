/**
 * A ÚNICA saída da API Analytics para o Postgres.
 *
 * O banco é o mesmo do atendimento em tempo real. Três cuidados que não se
 * negociam:
 *
 * 1. POOL PRÓPRIO E PEQUENO (`MAX_CONEXOES` por processo). É o limite de
 *    concorrência: a API nunca ocupa mais que isso, e não disputa as conexões do
 *    agente de IA (`lib/agent-engine/db/request-pool.ts`). Pool cheio por mais de
 *    `ESPERA_POR_CONEXAO_MS` vira 503 `analytics_ocupado`, não fila infinita.
 *
 * 2. TETO DE TEMPO QUE CANCELA DE VERDADE. `SET statement_timeout` declarado
 *    NA FUNÇÃO não serve: o Postgres arma o relógio no início da instrução, e o
 *    `SET` da função chega depois — a consulta segue até o fim (provado em
 *    `tests/invariants/analytics-agregadores.test.ts`). Aqui o teto é armado com
 *    `SET LOCAL statement_timeout` numa instrução ANTERIOR da mesma transação; a
 *    chamada seguinte nasce com ele, e o servidor a cancela (SQLSTATE 57014) sem
 *    depender do cliente. O `query_timeout` do driver fica acima do teto: é só a
 *    rede de segurança para socket mudo, porque ele desiste no cliente sem
 *    cancelar nada no servidor.
 *
 * 3. SOMENTE LEITURA. `BEGIN READ ONLY`: se uma função agregadora um dia tentar
 *    escrever, o Postgres recusa.
 *
 * Nada aqui aceita SQL de fora: `AGREGADORES` é uma lista fechada de chamadas
 * com parâmetros posicionais. A organização é sempre o primeiro argumento, e
 * quem a passa é o endpoint, a partir do TOKEN.
 */
import pg from "pg";

import { logger } from "@/lib/logger";

export const TETO_DA_CONSULTA_MS = 5_000;
export const MAX_CONEXOES = 2;
export const ESPERA_POR_CONEXAO_MS = 2_000;

export type TipoDeErroDaFonte =
  "tempo_esgotado" | "ocupado" | "indisponivel" | "parametro" | "nao_encontrado";

export class ErroDaFonte extends Error {
  constructor(
    readonly tipo: TipoDeErroDaFonte,
    readonly detalhe?: string,
  ) {
    super(`analytics: ${tipo}${detalhe ? ` (${detalhe})` : ""}`);
    this.name = "ErroDaFonte";
  }
}

const AGREGADORES = {
  saude: "select public.fn_analytics_saude($1::uuid) as r",
  leads:
    "select public.fn_analytics_leads($1::uuid, $2::date, $3::date, $4::text, $5::text, $6::uuid) as r",
  funil: "select public.fn_analytics_funil($1::uuid, $2::date, $3::date, $4::uuid) as r",
  perdas:
    "select public.fn_analytics_perdas($1::uuid, $2::date, $3::date, $4::uuid, $5::text[]) as r",
  atendimento_tempos:
    "select public.fn_analytics_atendimento_tempos($1::uuid, $2::date, $3::date) as r",
  followup: "select public.fn_analytics_followup($1::uuid, $2::date, $3::date) as r",
  pendencias: "select public.fn_analytics_pendencias($1::uuid, $2::int, $3::uuid) as r",
  matriculas: "select public.fn_analytics_matriculas($1::uuid, $2::date, $3::date) as r",
} as const;

export type NomeDoAgregador = keyof typeof AGREGADORES;

let poolAtual: pg.Pool | null = null;

function criarPool(url: string): pg.Pool {
  const pool = new pg.Pool({
    connectionString: url,
    max: MAX_CONEXOES,
    connectionTimeoutMillis: ESPERA_POR_CONEXAO_MS,
    idleTimeoutMillis: 30_000,
    query_timeout: TETO_DA_CONSULTA_MS + 5_000,
    keepAlive: true,
    application_name: "api-analytics",
  });
  // Conexão que cai com o Postgres não pode derrubar o processo (mesma lição
  // de lib/agent-engine/db/pool.ts).
  pool.on("connect", (c) =>
    c.on("error", (err) =>
      logger.warn("[analytics.banco] conexão caiu", { error: err.message.slice(0, 200) }),
    ),
  );
  pool.on("error", () => undefined);
  return pool;
}

function pool(): pg.Pool {
  if (poolAtual) return poolAtual;
  const url = process.env.SUPABASE_DB_URL;
  if (!url) throw new ErroDaFonte("indisponivel", "SUPABASE_DB_URL ausente");
  poolAtual = criarPool(url);
  return poolAtual;
}

/** Só para testes de banco: aponta o executor para o Postgres descartável. */
export function usarPoolParaTeste(p: pg.Pool | null): void {
  poolAtual = p;
}

function classificarErro(err: unknown): ErroDaFonte {
  if (err instanceof ErroDaFonte) return err;
  const e = err as { code?: string; message?: string };
  if (e.code === "57014") return new ErroDaFonte("tempo_esgotado");
  if (e.code === "22023")
    return new ErroDaFonte("parametro", (e.message ?? "").replace(/^analytics:/, ""));
  if (/timeout exceeded when trying to connect/i.test(e.message ?? ""))
    return new ErroDaFonte("ocupado");
  if (/Query read timeout/i.test(e.message ?? ""))
    return new ErroDaFonte("tempo_esgotado", "cliente");
  return new ErroDaFonte("indisponivel", e.code);
}

/**
 * Executa UMA instrução dentro de transação somente-leitura com teto de tempo
 * armado no servidor. Exportada para o teste de banco provar o cancelamento.
 */
export async function executarComTeto(
  p: pg.Pool,
  sql: string,
  parametros: readonly unknown[],
  tetoMs: number = TETO_DA_CONSULTA_MS,
): Promise<pg.QueryResult> {
  if (!Number.isInteger(tetoMs) || tetoMs < 1 || tetoMs > 60_000)
    throw new RangeError(`teto inválido: ${tetoMs}`);
  let cliente: pg.PoolClient;
  try {
    cliente = await p.connect();
  } catch (err) {
    throw classificarErro(err);
  }
  let quebrado = false;
  try {
    await cliente.query("begin read only");
    // Inteiro validado acima: interpolar não abre injeção.
    await cliente.query(`set local statement_timeout = ${tetoMs}`);
    await cliente.query("set local lock_timeout = 1000");
    const r = await cliente.query(sql, parametros as unknown[]);
    await cliente.query("commit");
    return r;
  } catch (err) {
    try {
      await cliente.query("rollback");
    } catch {
      quebrado = true;
    }
    throw classificarErro(err);
  } finally {
    cliente.release(quebrado);
  }
}

export async function agregar(
  nome: NomeDoAgregador,
  organizationId: string,
  argumentos: readonly unknown[],
): Promise<Record<string, unknown>> {
  const r = await executarComTeto(pool(), AGREGADORES[nome], [organizationId, ...argumentos]);
  const corpo = r.rows[0]?.r as Record<string, unknown> | null | undefined;
  if (!corpo || typeof corpo !== "object") throw new ErroDaFonte("indisponivel", "resposta vazia");
  if (corpo.erro === "funil_inexistente") throw new ErroDaFonte("nao_encontrado", "funil");
  return corpo;
}
