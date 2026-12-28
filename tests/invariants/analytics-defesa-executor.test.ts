/**
 * API Analytics — a defesa do banco contra a credencial do executor (migration 8009).
 *
 * O que só o banco prova:
 *
 *  1. ALCANCE: o schema `analytics_defesa` e as quatro funções não são
 *     alcançáveis por anon, authenticated, service_role, executor nem leitor; só
 *     a limpeza de objeto grande é SECURITY DEFINER, de superusuário, e TODAS
 *     fixam `search_path` com `pg_temp` por último.
 *  2. C1: os limites de superusuário estão no papel e o executor não os desfaz.
 *  3. C2: o executor não executa DDL nenhuma; outro papel com login, sim.
 *  4. C3: o vigia derruba SÓ sessão do executor fora do comportamento da API
 *     (advisory lock, consulta longa, ociosa em transação), deixa a sessão
 *     ociosa do pool e a de outro papel em paz, restaura os limites apagados e
 *     grava o batimento. O DISJUNTOR tira o login do executor depois de uma
 *     queda do servidor (marca UNLOGGED sumida) ou de derrubadas demais.
 *  5. C4: apaga só objeto grande do executor, inclusive quando quem chama cria
 *     um `pg_largeobject_metadata` temporário falso (sombra de catálogo).
 *  6. IDEMPOTÊNCIA: reaplicar a migration não duplica nada.
 *
 * O harness é Postgres puro, com superusuário e SEM `pg_cron`/`plan_filter`:
 * aqui o vigia é chamado à mão, e `fn_defesa_estado` tem de dizer que ele não
 * está agendado. A prova com a imagem do Supabase (postgres não superusuário,
 * pg_cron a cada 2 s, exaustão de memória) é a homologação ANALYTICS-SEC-01.
 */
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { prepararPortaoNoHarness, rodadaAgendada } from "./analytics-portao";

const PORTA = Number(process.env.TEST_DB_PORT ?? 54329);
const SENHA_EXECUTOR = "somente-o-postgres-descartavel-defesa";
const SENHA_OUTRO = "somente-o-postgres-descartavel-outro";
const OUTRO = "defesa_outro_papel_de_teste";

const pool = new pg.Pool({
  host: "127.0.0.1", port: PORTA, user: "postgres", password: "postgres", database: "postgres", max: 4,
});

function conectar(user: string, password: string): pg.Client {
  return new pg.Client({ host: "127.0.0.1", port: PORTA, user, password, database: "postgres" });
}

const FUNCOES = [
  "fn_apagar_objetos_grandes_do_executor()",
  "fn_defesa_estado()",
  "fn_veto_ddl_do_executor()",
  "fn_vigia_executor()",
];
const PAPEIS_SEM_ALCANCE = ["anon", "authenticated", "service_role", "analytics_executor", "analytics_leitor"];

async function vigiar(): Promise<Record<string, unknown>> {
  const r = await pool.query<{ v: Record<string, unknown> }>("select analytics_defesa.fn_vigia_executor() as v");
  return r.rows[0]!.v;
}

async function configDoExecutor(): Promise<string[]> {
  const r = await pool.query<{ c: string[] | null }>(`
    select s.setconfig as c from pg_db_role_setting s
     where s.setrole = 'analytics_executor'::regrole and s.setdatabase = 0`);
  return r.rows[0]?.c ?? [];
}

/** A sessão ainda existe no servidor? (o vigia derruba com pg_terminate_backend) */
async function viva(pid: number): Promise<boolean> {
  for (let i = 0; i < 20; i++) {
    const r = await pool.query("select 1 from pg_stat_activity where pid = $1", [pid]);
    if (r.rowCount === 0) return false;
    await new Promise((ok) => setTimeout(ok, 50));
  }
  return true;
}

let configOriginal: string[] = [];

beforeAll(async () => {
  configOriginal = await configDoExecutor();
  await pool.query(`alter role analytics_executor login password '${SENHA_EXECUTOR}'`);
  await pool.query(`drop role if exists ${OUTRO}`);
  await pool.query(`create role ${OUTRO} login password '${SENHA_OUTRO}'`);
  await pool.query(`grant create on schema public to ${OUTRO}`);
});

afterAll(async () => {
  // Papel e configuração de papel são do CLUSTER: devolve tudo como encontrou.
  await pool.query("alter role analytics_executor nologin password null");
  // O portão da 8010 devolve o limite do papel ao de vigia_config; aqui ele foi a 4.
  await pool.query("alter role analytics_executor connection limit 2");
  await pool.query("alter role analytics_executor reset all");
  for (const item of configOriginal) {
    const i = item.indexOf("=");
    await pool.query(`alter role analytics_executor set ${item.slice(0, i)} = '${item.slice(i + 1)}'`);
  }
  await pool.query(`revoke create on schema public from ${OUTRO}`);
  await pool.query(`drop owned by ${OUTRO}`);
  await pool.query(`drop role if exists ${OUTRO}`);
  await pool.end();
});

describe("8009 — alcance das peças da defesa", () => {
  it("nenhum papel da API nem do PostgREST alcança o schema, as tabelas ou as funções", async () => {
    for (const papel of PAPEIS_SEM_ALCANCE) {
      const s = await pool.query<{ u: boolean; c: boolean }>(
        `select has_schema_privilege($1, 'analytics_defesa', 'usage') as u,
                has_schema_privilege($1, 'analytics_defesa', 'create') as c`, [papel]);
      expect(s.rows[0], papel).toEqual({ u: false, c: false });
      for (const fn of FUNCOES) {
        const f = await pool.query<{ x: boolean }>(
          `select has_function_privilege($1, $2, 'execute') as x`, [papel, `analytics_defesa.${fn}`]);
        expect(f.rows[0]!.x, `${papel} → ${fn}`).toBe(false);
      }
      for (const t of ["vigia_config", "vigia_estado", "vigia_marca"]) {
        const t2 = await pool.query<{ x: boolean }>(
          `select has_table_privilege($1, $2, 'select,insert,update,delete,truncate,references,trigger') as x`,
          [papel, `analytics_defesa.${t}`]);
        expect(t2.rows[0]!.x, `${papel} → ${t}`).toBe(false);
      }
    }
  });

  it("só a limpeza é SECURITY DEFINER, de superusuário; todas fixam search_path com pg_temp por último", async () => {
    const r = await pool.query<{ fn: string; definer: boolean; super_dono: boolean; caminho: string[] | null }>(`
      select p.oid::regprocedure::text as fn, p.prosecdef as definer, o.rolsuper as super_dono, p.proconfig as caminho
        from pg_proc p join pg_roles o on o.oid = p.proowner
       where p.pronamespace = 'analytics_defesa'::regnamespace
         and p.oid::regprocedure::text = any($1::text[]) order by 1`,
      // As da 8010 (o gatilho de login também é SECURITY DEFINER) têm teste próprio.
      [FUNCOES.map((f) => `analytics_defesa.${f}`)]);
    expect(r.rows.map((x) => x.fn.replace("analytics_defesa.", ""))).toEqual(FUNCOES);
    for (const f of r.rows) {
      expect(f.caminho, f.fn).toEqual(["search_path=pg_catalog, pg_temp"]);
      expect(f.definer, f.fn).toBe(f.fn.includes("fn_apagar_objetos_grandes_do_executor"));
    }
    expect(r.rows.find((x) => x.definer)?.super_dono).toBe(true);
  });

  it("o gatilho de DDL está ligado no evento certo e o estado diz o que falta neste servidor", async () => {
    const t = await pool.query(`select evtevent, evtenabled::text as en from pg_event_trigger
                                 where evtname = 'analytics_veto_ddl_do_executor'`);
    expect(t.rows).toEqual([{ evtevent: "ddl_command_start", en: "O" }]);
    const e = (await pool.query<{ e: Record<string, unknown> }>("select analytics_defesa.fn_defesa_estado() as e")).rows[0]!.e;
    expect(e.c1_disco_temporario).toBe(true);
    expect(e.c2_veto_de_ddl).toBe(true);
    expect(e.c4_limpeza_de_objeto_grande).toBe(true);
    // Sem pg_cron e sem plan_filter neste harness: nada de "pronto".
    expect(e.c3_vigia_agendado).toBe(false);
    expect(e.c1_custo_de_consulta).toBe(false);
    expect(e.pronto_para_login).toBe(false);
  });
});

describe("8009 — C1 e C2 contra o próprio executor", () => {
  // A partir daqui os casos precisam de sessões do executor, e o portão da 8010
  // só as deixa entrar com a defesa pronta. Três sessões ao mesmo tempo no caso
  // das derrubadas: o limite vai a 4 (o teto que vigia_config aceita).
  beforeAll(async () => {
    expect(await prepararPortaoNoHarness(pool, { conexoes: 4 })).toEqual([]);
  });

  it("o executor não desliga temp_file_limit nem o apaga do papel", async () => {
    expect(await configDoExecutor()).toContain("temp_file_limit=256MB");
    const c = conectar("analytics_executor", SENHA_EXECUTOR);
    await c.connect();
    try {
      const e1 = await c.query("set temp_file_limit = -1").catch((e) => e);
      expect(e1.code).toBe("42501");
      await c.query("begin read write");
      await c.query("alter role analytics_executor reset all");
      await c.query("commit");
    } finally {
      await c.end();
    }
    const depois = await configDoExecutor();
    expect(depois).toContain("temp_file_limit=256MB");
    expect(depois).not.toContain("statement_timeout=5s"); // o RESET ALL apagou os comuns...
    const v = await vigiar();
    expect(v.limites_restaurados).toBe(true); // ...e o vigia os devolve
    expect(await configDoExecutor()).toEqual(expect.arrayContaining([
      "statement_timeout=5s", "lock_timeout=1s", "idle_in_transaction_session_timeout=15s",
      "default_transaction_read_only=on", "temp_file_limit=256MB",
    ]));
  });

  it("o executor não executa DDL nenhuma, nem tabela temporária; outro papel com login executa", async () => {
    const c = conectar("analytics_executor", SENHA_EXECUTOR);
    await c.connect();
    try {
      for (const sql of [
        "create temporary table t_def (i int)",
        "create temporary table t_def as select 1 as i",
        "select 1 as i into temporary t_def",
        "create table public.x_def (i int)",
      ]) {
        await c.query("begin read write");
        const e = await c.query(sql).catch((x) => x);
        await c.query("rollback");
        expect(e.code, sql).toBe("42501");
        expect(e.message, sql).toMatch(/o executor não executa DDL/);
      }
    } finally {
      await c.end();
    }
    const o = conectar(OUTRO, SENHA_OUTRO);
    await o.connect();
    try {
      await o.query("create temporary table t_def (i int)");
      await o.query("create table public.x_def_outro (i int)");
      await o.query("drop table public.x_def_outro");
    } finally {
      await o.end();
    }
  });
});

describe("8009 — C3, o vigia", () => {
  it("derruba a sessão do executor que segura advisory lock e deixa a de outro papel", async () => {
    const exec = conectar("analytics_executor", SENHA_EXECUTOR);
    const outro = conectar(OUTRO, SENHA_OUTRO);
    exec.on("error", () => undefined);
    await exec.connect();
    await outro.connect();
    try {
      await exec.query("select pg_advisory_lock(727258)");
      await outro.query("select pg_advisory_lock(990001)");
      const pe = (await exec.query<{ p: number }>("select pg_backend_pid() as p")).rows[0]!.p;
      const po = (await outro.query<{ p: number }>("select pg_backend_pid() as p")).rows[0]!.p;
      const v = await vigiar();
      expect(v.derrubadas).toBe(1);
      expect(v.motivo).toBe("advisory_lock");
      expect(await viva(pe)).toBe(false);
      expect(await viva(po)).toBe(true);
      // A fila volta a ser reivindicável na hora.
      const t = await pool.query("select pg_try_advisory_lock(727258) as ok");
      expect(t.rows[0].ok).toBe(true);
      await pool.query("select pg_advisory_unlock(727258)");
    } finally {
      await exec.end().catch(() => undefined);
      await outro.end();
    }
  });

  it("com a configuração e o estado presos por outra sessão, a rodada ainda derruba (e não fica na fila)", async () => {
    // Medido no laboratório: com variáveis do tipo das tabelas, o PL/pgSQL pedia
    // lock na COMPILAÇÃO e a rodada falhava antes de derrubar qualquer sessão.
    const trava = await pool.connect();
    const exec = conectar("analytics_executor", SENHA_EXECUTOR);
    exec.on("error", () => undefined);
    await exec.connect();
    try {
      await exec.query("select pg_advisory_lock(727258)");
      const pe = (await exec.query<{ p: number }>("select pg_backend_pid() as p")).rows[0]!.p;
      await trava.query("begin");
      await trava.query(`lock table analytics_defesa.vigia_config, analytics_defesa.vigia_estado,
                                    analytics_defesa.vigia_marca in access exclusive mode`);
      const chamador = await pool.connect();
      try {
        await chamador.query("set lock_timeout = '2s'");
        const v = (await chamador.query<{ v: Record<string, unknown> }>(
          "select analytics_defesa.fn_vigia_executor() as v")).rows[0]!.v;
        expect(v.derrubadas).toBe(1);
        expect(v.motivo).toBe("advisory_lock");
        expect(String(v.erro)).toMatch(/configuração: .*lock timeout/);
        expect(await viva(pe)).toBe(false);
      } finally {
        chamador.release();
      }
    } finally {
      await trava.query("rollback").catch(() => undefined);
      trava.release();
      await exec.end().catch(() => undefined);
    }
  });

  it("derruba consulta longa e ociosa em transação do executor; poupa a ociosa do pool e a de outro papel", async () => {
    await pool.query(`update analytics_defesa.vigia_config
                         set limite_ativa_ms = 1000, limite_ociosa_em_transacao_ms = 1000`);
    const longa = conectar("analytics_executor", SENHA_EXECUTOR);
    const parada = conectar("analytics_executor", SENHA_EXECUTOR);
    const ociosa = conectar("analytics_executor", SENHA_EXECUTOR);
    const outro = conectar(OUTRO, SENHA_OUTRO);
    for (const c of [longa, parada, ociosa, outro]) c.on("error", () => undefined);
    await Promise.all([longa.connect(), parada.connect(), ociosa.connect(), outro.connect()]);
    let sonoDoOutro: Promise<unknown> | undefined;
    try {
      const pid = async (c: pg.Client) => (await c.query<{ p: number }>("select pg_backend_pid() as p")).rows[0]!.p;
      const [pl, pp, poc, pout] = [await pid(longa), await pid(parada), await pid(ociosa), await pid(outro)];
      void longa.query("set statement_timeout = 0").then(() => longa.query("select pg_sleep(30)")).catch(() => undefined);
      await parada.query("begin");
      sonoDoOutro = outro.query("select pg_sleep(4)");
      await new Promise((ok) => setTimeout(ok, 1600));
      const v = await vigiar();
      expect(v.derrubadas).toBe(2);
      expect(await viva(pl)).toBe(false);
      expect(await viva(pp)).toBe(false);
      expect(await viva(poc)).toBe(true);
      expect(await viva(pout)).toBe(true);
      // A consulta do outro papel termina por si, sem cancelamento.
      await expect(sonoDoOutro).resolves.toBeDefined();
    } finally {
      await sonoDoOutro?.catch(() => undefined);
      await pool.query(`update analytics_defesa.vigia_config
                           set limite_ativa_ms = 4000, limite_ociosa_em_transacao_ms = 5000`);
      for (const c of [longa, parada, ociosa, outro]) await c.end().catch(() => undefined);
    }
  });

  it("grava o batimento e os contadores numa linha só", async () => {
    const antes = (await pool.query("select rodadas, sessoes_derrubadas from analytics_defesa.vigia_estado")).rows[0];
    await vigiar();
    const r = await pool.query("select count(*)::int as n, max(rodadas) as rodadas, max(ultima_rodada) as u from analytics_defesa.vigia_estado");
    expect(r.rows[0].n).toBe(1);
    expect(Number(r.rows[0].rodadas)).toBe(Number(antes.rodadas) + 1);
    expect(Date.now() - new Date(r.rows[0].u).getTime()).toBeLessThan(5000);
  });
});

describe("8009 — C3, o disjuntor", () => {
  const podeEntrar = async () =>
    (await pool.query<{ l: boolean }>("select rolcanlogin as l from pg_roles where rolname = 'analytics_executor'")).rows[0]!.l;
  const rearmar = async () => {
    await pool.query("alter role analytics_executor login");
    await pool.query(`update analytics_defesa.vigia_estado
                         set janela_inicio = null, derrubadas_na_janela = 0, disjuntor_motivo = null, disjuntor_disparado_em = null`);
    await pool.query("update analytics_defesa.vigia_config set disjuntor_ligado = true, disjuntor_derrubadas = 6");
    // Desde a 8010 o gatilho de login lê o "pronto" da última rodada agendada.
    await rodadaAgendada(pool);
  };

  it("depois de uma queda do servidor (a marca UNLOGGED sumiu) tira o login do executor e derruba as sessões dele", async () => {
    await rearmar();
    await vigiar(); // a rodada anterior: batimento gravado e marca posta
    const exec = conectar("analytics_executor", SENHA_EXECUTOR);
    exec.on("error", () => undefined);
    await exec.connect();
    try {
      const pe = (await exec.query<{ p: number }>("select pg_backend_pid() as p")).rows[0]!.p;
      // Na recuperação de queda o Postgres esvazia toda tabela UNLOGGED; aqui o efeito é reproduzido à mão.
      await pool.query("truncate analytics_defesa.vigia_marca");
      const v = await vigiar();
      expect(v.reiniciou).toBe(true);
      expect(v.disjuntor).toBe("reinicio_do_servidor");
      expect(await podeEntrar()).toBe(false);
      expect(await viva(pe)).toBe(false);
      const e = conectar("analytics_executor", SENHA_EXECUTOR);
      const erro = await e.connect().catch((x) => x);
      expect(String(erro?.message)).toMatch(/not permitted to log in/);
      // Com o login desligado, a próxima rodada não dispara de novo.
      expect((await vigiar()).disjuntor).toBeNull();
    } finally {
      await exec.end().catch(() => undefined);
      await rearmar();
    }
  });

  it("rodada que não conseguiu gravar a marca não faz a seguinte ler queda (sem falso disparo)", async () => {
    await rearmar();
    await vigiar(); // marca confirmada
    const trava = await pool.connect();
    try {
      // A marca some e fica presa durante uma rodada: essa rodada não a vê nem a regrava.
      await trava.query("begin");
      await trava.query("truncate analytics_defesa.vigia_marca");
      const presa = await vigiar();
      expect(presa.disjuntor).toBeNull();
      expect(String(presa.erro)).toMatch(/marca: .*lock timeout/);
      await trava.query("commit");
      // Antes da correção: batimento gravado + marca vazia = "queda" → login desligado.
      const seguinte = await vigiar();
      expect(seguinte.reiniciou).toBe(false);
      expect(seguinte.disjuntor).toBeNull();
      expect(await podeEntrar()).toBe(true);
      // E a detecção de queda de verdade continua: marca confirmada de novo, some → dispara.
      await pool.query("truncate analytics_defesa.vigia_marca");
      expect((await vigiar()).disjuntor).toBe("reinicio_do_servidor");
    } finally {
      await trava.query("rollback").catch(() => undefined);
      trava.release();
      await rearmar();
    }
  });

  it("dispara por derrubadas repetidas na janela; desligado, não dispara", async () => {
    await rearmar();
    await pool.query("update analytics_defesa.vigia_config set disjuntor_derrubadas = 2");
    const tentar = async () => {
      const cs = [conectar("analytics_executor", SENHA_EXECUTOR), conectar("analytics_executor", SENHA_EXECUTOR)];
      for (const c of cs) c.on("error", () => undefined);
      await Promise.all(cs.map((c) => c.connect()));
      await cs[0]!.query("select pg_advisory_lock(727258)");
      await cs[1]!.query("select pg_advisory_lock(990002)");
      const v = await vigiar();
      for (const c of cs) await c.end().catch(() => undefined);
      return v;
    };
    try {
      await pool.query("update analytics_defesa.vigia_config set disjuntor_ligado = false");
      const desligado = await tentar();
      expect(desligado.disjuntor).toBeNull();
      // Desde a 8010, disjuntor desligado é pendência: quem tira o login é o
      // portão, não o disjuntor.
      expect(desligado.bloqueou).toBe(true);
      expect(desligado.pendencias).toContain("disjuntor_desligado");
      expect(await podeEntrar()).toBe(false);
      await rearmar();
      await pool.query("update analytics_defesa.vigia_config set disjuntor_derrubadas = 2");
      await pool.query("update analytics_defesa.vigia_estado set janela_inicio = null, derrubadas_na_janela = 0");
      await pool.query("update analytics_defesa.vigia_config set disjuntor_ligado = true");
      const v = await tentar();
      expect(v.derrubadas).toBe(2);
      expect(v.disjuntor).toBe("derrubadas_repetidas");
      expect(await podeEntrar()).toBe(false);
    } finally {
      await rearmar();
    }
  });
});

describe("8009 — C4, objeto grande", () => {
  it("apaga só o do executor, e a sombra de catálogo por tabela temporária não muda o alvo", async () => {
    const c = conectar("analytics_executor", SENHA_EXECUTOR);
    await c.connect();
    let doExecutor: number;
    try {
      await c.query("begin read write");
      doExecutor = (await c.query<{ o: number }>("select lo_from_bytea(0, '\\x00'::bytea) as o")).rows[0]!.o;
      await c.query("commit");
    } finally {
      await c.end();
    }
    const cliente = await pool.connect();
    try {
      const doPostgres = (await cliente.query<{ o: number }>("select lo_from_bytea(0, '\\x01'::bytea) as o")).rows[0]!.o;
      // Quem chama tenta apontar a função para o objeto do postgres.
      await cliente.query("create temporary table pg_largeobject_metadata (oid oid, lomowner oid)");
      await cliente.query(
        "insert into pg_largeobject_metadata values ($1, 'analytics_executor'::regrole)", [doPostgres]);
      const n = await cliente.query<{ n: number }>("select analytics_defesa.fn_apagar_objetos_grandes_do_executor() as n");
      expect(n.rows[0]!.n).toBe(1);
      await cliente.query("drop table pg_temp.pg_largeobject_metadata");
      const sobra = await cliente.query<{ oid: number }>(
        "select oid::int from pg_catalog.pg_largeobject_metadata where oid = any($1::oid[]) order by 1",
        [[doExecutor, doPostgres]]);
      expect(sobra.rows.map((x) => x.oid)).toEqual([doPostgres]);
      await cliente.query("select lo_unlink($1)", [doPostgres]);
    } finally {
      cliente.release();
    }
  });
});

describe("8009 — reaplicar não duplica nada", () => {
  it("duas aplicações seguidas deixam o mesmo conjunto de peças", async () => {
    const sql = readFileSync(
      join(process.cwd(), "supabase/migrations/20261227120000_8009_analytics_defesa_do_executor.sql"), "utf8");
    const contar = async () => (await pool.query(`
      select (select count(*) from pg_event_trigger where evtname = 'analytics_veto_ddl_do_executor')::int as gatilhos,
             (select count(*) from pg_proc where pronamespace = 'analytics_defesa'::regnamespace
                 and proname in ('fn_apagar_objetos_grandes_do_executor', 'fn_defesa_estado',
                                 'fn_veto_ddl_do_executor', 'fn_vigia_executor'))::int as funcoes,
             (select count(*) from pg_class where relnamespace = 'analytics_defesa'::regnamespace and relkind = 'r')::int as tabelas,
             (select count(*) from analytics_defesa.vigia_config)::int as config,
             (select count(*) from analytics_defesa.vigia_estado)::int as estado`)).rows[0];
    const antes = await contar();
    await pool.query(sql);
    await pool.query(sql);
    expect(await contar()).toEqual(antes);
    expect(antes).toEqual({ gatilhos: 1, funcoes: 4, tabelas: 3, config: 1, estado: 1 });
  });
});
