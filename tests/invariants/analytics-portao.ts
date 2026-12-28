/**
 * Põe a defesa do executor da API Analytics (migrations 8009 e 8010) em estado
 * "pronto" no harness, do jeito que o operador faria numa instalação real.
 *
 * O harness é um Postgres puro: não tem `plan_filter` (extensão da imagem do
 * Supabase) nem `pg_cron`, e no PostgreSQL 15 não tem gatilho de login. Sem
 * isto, o portão da 8010 manteria o executor sem login para sempre e os testes
 * que precisam de uma sessão dele não teriam o que medir. O que esta função faz:
 *
 *  - DISPENSA, pela coluna `vigia_config.dispensas`, só o que o servidor não
 *    oferece — `c1_custo_indisponivel` sem `plan_filter` e
 *    `c5_login_indisponivel` abaixo do 17. A restrição da tabela não aceita
 *    dispensar mais nada, e o próprio teste da 8010 prova isso;
 *  - simula UMA rodada do agendador (`application_name = 'pg_cron'`), que é
 *    o que o vigia conta como batimento agendado;
 *  - acerta o limite de conexões do papel com o configurado;
 *  - fecha o CONNECT de PUBLIC nos outros bancos do cluster de teste (o
 *    harness cria bancos depois do baseline);
 *  - alarga `vigia_vivo_ate_ms` para o batimento simulado valer o arquivo
 *    inteiro (sem pg_cron, ninguém renova o batimento entre os casos).
 */
import type pg from "pg";

export interface OpcoesDoPortao {
  /** Limite de conexões do executor (1–4). O padrão da 8010 é 2. */
  conexoes?: number;
}

export async function prepararPortaoNoHarness(pool: pg.Pool, opcoes: OpcoesDoPortao = {}): Promise<string[]> {
  const conexoes = opcoes.conexoes ?? 2;
  await pool.query(`
    update analytics_defesa.vigia_config
       set dispensas = array(
             select x from unnest(array[
               case when not exists (select 1 from pg_settings where name = 'plan_filter.statement_cost_limit')
                    then 'c1_custo_indisponivel' end,
               case when current_setting('server_version_num')::int < 170000
                    then 'c5_login_indisponivel' end]) x
            where x is not null),
           vigia_vivo_ate_ms = 600000,
           executor_conexoes = $1,
           disjuntor_ligado = true
     where id`, [conexoes]);
  // O vigia só corrige limite ACIMA do configurado (abaixo é mais restritivo e
  // fica); quem pede mais conexões ajusta o papel, como o operador faria.
  await pool.query(`alter role analytics_executor connection limit ${Number(conexoes)}`);
  // O harness cria bancos depois do baseline (o molde, um por arquivo), e banco
  // novo nasce com CONNECT para PUBLIC: fecha como a segunda parte da 8010 faz.
  await pool.query(`
    do $$
    declare d record;
    begin
      for d in select datname from pg_database
                where datallowconn and datname <> current_database()
                  and has_database_privilege('analytics_executor', oid, 'CONNECT') loop
        execute format('revoke connect on database %I from public, analytics_executor, analytics_leitor', d.datname);
      end loop;
    end $$`);
  await rodadaAgendada(pool);
  const r = await pool.query<{ p: string[] }>("select analytics_defesa.fn_pendencias_do_executor(false) as p");
  return r.rows[0]!.p;
}

/** Uma rodada do vigia como o pg_cron a faria (mesmo `application_name`). */
export async function rodadaAgendada(pool: pg.Pool, origem = "pg_cron"): Promise<Record<string, unknown>> {
  const c = await pool.connect();
  try {
    await c.query("select set_config('application_name', $1, false)", [origem]);
    const r = await c.query<{ v: Record<string, unknown> }>("select analytics_defesa.fn_vigia_executor() as v");
    return r.rows[0]!.v;
  } finally {
    await c.query("reset application_name").catch(() => undefined);
    c.release();
  }
}
