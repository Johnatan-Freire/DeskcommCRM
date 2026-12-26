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
 * 4. IDENTIDADE DEDICADA, NUNCA A DONA DO BANCO. A conexão vem de
 *    `ANALYTICS_DB_URL` — o papel `analytics_executor` (migration 8008), que só
 *    tem EXECUTE nas oito funções públicas e não lê tabela nenhuma. Sem a
 *    variável, a API responde 503: não há recuo para `SUPABASE_DB_URL`. E antes
 *    da primeira consulta o pool confere quem é (`conferirIdentidade`): se a
 *    URL apontar para um papel que lê `crm_leads`, superusuário ou com
 *    BYPASSRLS, recusa e registra — preferível a API fora do ar a rodar com
 *    poder de dono por engano de configuração.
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
let identidadeConferida: Promise<void> | null = null;

/**
 * A pergunta é COMPORTAMENTAL ("este papel lê a tabela?"), não um nome de papel:
 * superusuário, dono das tabelas, service_role e postgres respondem todos `true`
 * em `has_table_privilege`, e é exatamente isso que tem de ser recusado.
 */
const SONDA_DE_IDENTIDADE = `
  select r.rolsuper or r.rolbypassrls
      or has_table_privilege('public.crm_leads', 'select')
      or has_any_column_privilege('public.crm_leads', 'select')
      or has_table_privilege('public.crm_leads', 'insert')
      or has_table_privilege('public.contacts', 'select') as privilegiada,
         has_function_privilege('public.fn_analytics_saude(uuid)', 'execute') as executa
    from pg_roles r where r.rolname = current_user`;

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
  const url = process.env.ANALYTICS_DB_URL;
  if (!url) throw new ErroDaFonte("indisponivel", "ANALYTICS_DB_URL ausente");
  poolAtual = criarPool(url);
  return poolAtual;
}

/** Só para testes de banco: aponta o executor para o Postgres descartável. */
export function usarPoolParaTeste(p: pg.Pool | null): void {
  poolAtual = p;
  identidadeConferida = null;
}

/**
 * Recusa identidade privilegiada. Exportada para o teste de banco provar os dois
 * lados (o executor passa; o dono do banco é recusado). A conferência roda uma
 * vez por pool; se falhar, a próxima chamada confere de novo.
 */
export async function conferirIdentidade(p: pg.Pool): Promise<void> {
  let linha: { privilegiada: boolean; executa: boolean } | undefined;
  try {
    const r = await p.query<{ privilegiada: boolean; executa: boolean }>(SONDA_DE_IDENTIDADE);
    linha = r.rows[0];
  } catch (err) {
    throw classificarErro(err);
  }
  if (!linha || linha.privilegiada) {
    logger.error("[analytics.banco] identidade privilegiada recusada", {
      motivo: "ANALYTICS_DB_URL aponta para um papel que lê tabelas; use analytics_executor",
    });
    throw new ErroDaFonte("indisponivel", "identidade_privilegiada");
  }
  if (!linha.executa) throw new ErroDaFonte("indisponivel", "identidade_sem_execute");
}

async function poolConferido(): Promise<pg.Pool> {
  const p = pool();
  if (!identidadeConferida) {
    identidadeConferida = conferirIdentidade(p).catch((err: unknown) => {
      identidadeConferida = null;
      throw err;
    });
  }
  await identidadeConferida;
  return p;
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
  const r = await executarComTeto(await poolConferido(), AGREGADORES[nome], [
    organizationId,
    ...argumentos,
  ]);
  const corpo = r.rows[0]?.r as Record<string, unknown> | null | undefined;
  if (!corpo || typeof corpo !== "object") throw new ErroDaFonte("indisponivel", "resposta vazia");
  if (corpo.erro === "funil_inexistente") throw new ErroDaFonte("nao_encontrado", "funil");
  return corpo;
}
