/**
 * API Analytics — o portão do executor (migration 8010, ANALYTICS-SEC-02).
 *
 * O que se prova aqui, num Postgres puro (sem `plan_filter`, sem `pg_cron`):
 *  - o executor só fica com login quando NENHUM controle obrigatório falta; com
 *    qualquer pendência, a rodada do vigia tira o login e derruba as sessões;
 *  - `fn_ligar_executor()` recusa com a lista do que falta;
 *  - só duas pendências podem ser dispensadas, as que dependem do servidor;
 *  - rodada manual do vigia não conta como supervisão agendada;
 *  - o gatilho de login (PostgreSQL 17+) recusa o executor sem batimento
 *    agendado, depois de queda, com pendência ou fora da origem permitida, e
 *    não atrasa o login de outro papel nem com as tabelas da defesa presas;
 *  - caminho de rede alcançável pelo executor é pendência, e o bloco que fecha
 *    o schema `net` tira o acesso só dos papéis da Analytics.
 *
 * O laboratório com a imagem da produção (supabase/postgres 17.12, pg_net,
 * pg_cron, receptor HTTP real) está no relatório da ANALYTICS-SEC-02.
 */
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { prepararPortaoNoHarness, rodadaAgendada } from "./analytics-portao";

const PORTA = Number(process.env.TEST_DB_PORT ?? 54329);
const SENHA_EXECUTOR = "somente-o-postgres-descartavel-portao";
const OUTRO = "portao_outro_papel_de_teste";
const SENHA_OUTRO = "somente-o-postgres-descartavel-portao-outro";
const MIGRATION = join(process.cwd(), "supabase/migrations/20261228120000_8010_analytics_portao_do_executor.sql");

const pool = new pg.Pool({
  host: "127.0.0.1", port: PORTA, user: "postgres", password: "postgres", database: "postgres", max: 4,
});

function conectar(user: string, password: string): pg.Client {
  const c = new pg.Client({ host: "127.0.0.1", port: PORTA, user, password, database: "postgres" });
  c.on("error", () => undefined);
  return c;
}

/** Tenta entrar como executor; devolve "entrou" ou a mensagem da recusa. */
async function entrar(): Promise<string> {
  const c = conectar("analytics_executor", SENHA_EXECUTOR);
  try {
    await c.connect();
    await c.query("select 1");
    return "entrou";
  } catch (e) {
    return String((e as Error).message);
  } finally {
    await c.end().catch(() => undefined);
  }
}

async function login(): Promise<boolean> {
  return (await pool.query<{ l: boolean }>(
    "select rolcanlogin as l from pg_roles where rolname = 'analytics_executor'")).rows[0]!.l;
}

async function pendencias(): Promise<string[]> {
  return (await pool.query<{ p: string[] }>("select analytics_defesa.fn_pendencias_do_executor(false) as p")).rows[0]!.p;
}

async function ligar(): Promise<string> {
  return pool.query("select analytics_defesa.fn_ligar_executor()").then(() => "ligou", (e: Error) => e.message);
}

/** A sessão ainda existe no servidor? */
async function viva(pid: number): Promise<boolean> {
  for (let i = 0; i < 20; i++) {
    const r = await pool.query("select 1 from pg_stat_activity where pid = $1", [pid]);
    if (r.rowCount === 0) return false;
    await new Promise((ok) => setTimeout(ok, 50));
  }
  return true;
}

let pg17 = false;

beforeAll(async () => {
  pg17 = Number((await pool.query<{ v: string }>("select current_setting('server_version_num') as v")).rows[0]!.v) >= 170000;
  await pool.query(`alter role analytics_executor nologin password '${SENHA_EXECUTOR}'`);
  await pool.query(`drop role if exists ${OUTRO}`);
  await pool.query(`create role ${OUTRO} login password '${SENHA_OUTRO}'`);
});

afterAll(async () => {
  await pool.query("alter role analytics_executor nologin password null");
  await pool.query("alter role analytics_executor connection limit 2");
  await pool.query(`drop role if exists ${OUTRO}`);
  await pool.end();
});

describe("8010 — pendências e ativação", () => {
  it("sem preparo, o harness tem pendências e o executor não liga", async () => {
    const p = await pendencias();
    expect(p).toContain("c1_custo_indisponivel");
    expect(p).toContain("vigia_sem_rodada_agendada");
    if (!pg17) expect(p).toContain("c5_login_indisponivel");
    expect(p).not.toContain("rede");
    expect(await ligar()).toMatch(/pendências: .*vigia_sem_rodada_agendada/);
    expect(await login()).toBe(false);
  });

  it("só o que depende do servidor pode ser dispensado", async () => {
    for (const x of ["rede", "c2_veto_de_ddl", "disjuntor_desligado", "vigia_sem_rodada_agendada", "c5_login"]) {
      const e = await pool.query(`update analytics_defesa.vigia_config set dispensas = array['${x}'] where id`)
        .catch((err: { code?: string }) => err);
      expect((e as { code?: string }).code, x).toBe("23514");
    }
  });

  it("rodada manual não conta como supervisão; rodada agendada (pg_cron ou reserva) conta", async () => {
    await pool.query("update analytics_defesa.vigia_estado set ultima_rodada_cron = null, ultima_rodada_reserva = null where id");
    await pool.query("select analytics_defesa.fn_vigia_executor()");
    expect(await pendencias()).toContain("vigia_sem_rodada_agendada");
    expect((await rodadaAgendada(pool, "analytics-vigia-reserva")).origem).toBe("reserva");
    expect(await pendencias()).not.toContain("vigia_sem_rodada_agendada");
    const e = (await pool.query<{ c: unknown; r: unknown }>(
      "select ultima_rodada_cron as c, ultima_rodada_reserva as r from analytics_defesa.vigia_estado")).rows[0]!;
    expect(e.c).toBeNull();
    expect(e.r).not.toBeNull();
  });

  it("com o preparo, liga; o estado diz o que foi dispensado", async () => {
    expect(await prepararPortaoNoHarness(pool)).toEqual([]);
    expect(await ligar()).toBe("ligou");
    expect(await login()).toBe(true);
    const e = (await pool.query<{ e: Record<string, unknown> }>("select analytics_defesa.fn_defesa_estado() as e")).rows[0]!.e;
    expect(e.pronto_para_login).toBe(true);
    expect(e.dispensadas).toContain("c1_custo_indisponivel");
    expect(e.executor_conexoes).toBe(2);
    expect(e.rede_do_executor).toEqual([]);
  });
});

describe("8010 — o portão na rodada do vigia", () => {
  beforeAll(async () => {
    expect(await prepararPortaoNoHarness(pool)).toEqual([]);
  });

  const FALTAS: Array<{ nome: string; pendencia: string; mal: string; bem: string }> = [
    { nome: "veto de DDL desligado", pendencia: "c2_veto_de_ddl",
      mal: "alter event trigger analytics_veto_ddl_do_executor disable",
      bem: "alter event trigger analytics_veto_ddl_do_executor enable" },
    { nome: "disjuntor desligado", pendencia: "disjuntor_desligado",
      mal: "update analytics_defesa.vigia_config set disjuntor_ligado = false",
      bem: "update analytics_defesa.vigia_config set disjuntor_ligado = true" },
    { nome: "limite de disco apagado", pendencia: "c1_disco",
      mal: "alter role analytics_executor reset temp_file_limit",
      bem: "alter role analytics_executor set temp_file_limit = '256MB'" },
    { nome: "executor membro de outro papel", pendencia: "papel_privilegiado",
      mal: "grant pg_read_all_data to analytics_executor",
      bem: "revoke pg_read_all_data from analytics_executor" },
    { nome: "função privilegiada que faz rede, executável pelo executor", pendencia: "rede",
      mal: `create function public.portao_sonda_rede() returns int language sql security definer
              as $$ select 1 /* net.http_get */ $$;
            grant execute on function public.portao_sonda_rede() to analytics_executor`,
      bem: "drop function public.portao_sonda_rede()" },
  ];

  for (const f of FALTAS) {
    it(`${f.nome}: tira o login, derruba a sessão, recusa ligar; corrigido, volta`, async () => {
      expect(await ligar()).toBe("ligou");
      const exec = conectar("analytics_executor", SENHA_EXECUTOR);
      await exec.connect();
      const pe = (await exec.query<{ p: number }>("select pg_backend_pid() as p")).rows[0]!.p;
      try {
        await pool.query(f.mal);
        const v = await rodadaAgendada(pool);
        expect(v.bloqueou).toBe(true);
        expect(v.pendencias).toContain(f.pendencia);
        expect(await login()).toBe(false);
        expect(await viva(pe)).toBe(false);
        expect(await ligar()).toMatch(new RegExp(`pendências: .*${f.pendencia}`));
      } finally {
        await exec.end().catch(() => undefined);
        await pool.query(f.bem);
      }
      await rodadaAgendada(pool);
      expect(await ligar()).toBe("ligou");
    });
  }

  it("limite de conexões mexido volta sozinho, sem bloquear", async () => {
    expect(await ligar()).toBe("ligou");
    await pool.query("alter role analytics_executor connection limit 10");
    const v = await rodadaAgendada(pool);
    expect(v.bloqueou).toBe(false);
    expect(v.limites_restaurados).toBe(true);
    expect((await pool.query<{ n: number }>(
      "select rolconnlimit as n from pg_roles where rolname = 'analytics_executor'")).rows[0]!.n).toBe(2);
    expect(await login()).toBe(true);
  });

  it("com a configuração ilegível, a rodada só corrige limite que nenhuma escolha válida produz", async () => {
    const presa = new pg.Client({ host: "127.0.0.1", port: PORTA, user: "postgres", password: "postgres", database: "postgres" });
    await presa.connect();
    const limite = async () => (await pool.query<{ n: number }>(
      "select rolconnlimit as n from pg_roles where rolname = 'analytics_executor'")).rows[0]!.n;
    try {
      await pool.query("alter role analytics_executor connection limit 3");
      await presa.query("begin");
      await presa.query("lock table analytics_defesa.vigia_config in access exclusive mode");
      await rodadaAgendada(pool);
      expect(await limite()).toBe(3); // escolha válida que a rodada não leu: fica
      await pool.query("alter role analytics_executor connection limit 10");
      await rodadaAgendada(pool);
      expect(await limite()).toBe(2); // acima do teto: cai no padrão
      await pool.query("alter role analytics_executor connection limit -1");
      await rodadaAgendada(pool);
      expect(await limite()).toBe(2); // sem limite: idem
    } finally {
      await presa.query("rollback").catch(() => undefined);
      await presa.end();
    }
    await rodadaAgendada(pool);
    expect(await limite()).toBe(2);
    expect(await pendencias()).toEqual([]);
  });

  it("o executor não chama a ativação nem o estado da defesa", async () => {
    expect(await ligar()).toBe("ligou");
    const c = conectar("analytics_executor", SENHA_EXECUTOR);
    await c.connect();
    try {
      for (const sql of ["select analytics_defesa.fn_ligar_executor()",
                         "select analytics_defesa.fn_pendencias_do_executor(false)",
                         "select analytics_defesa.fn_vigia_executor()"]) {
        const e = await c.query(sql).catch((err: { code?: string }) => err);
        expect((e as { code?: string }).code, sql).toBe("42501");
      }
    } finally {
      await c.end();
    }
  });
});

describe("8010 — C5, o gatilho de login", () => {
  beforeAll(async () => {
    expect(await prepararPortaoNoHarness(pool)).toEqual([]);
    expect(await ligar()).toBe("ligou");
  });

  it("existe só a partir do PostgreSQL 17, no evento login", async () => {
    const t = await pool.query(`select evtevent, evtenabled::text as en from pg_event_trigger
                                 where evtname = 'analytics_login_do_executor'`);
    expect(t.rows).toEqual(pg17 ? [{ evtevent: "login", en: "O" }] : []);
  });

  it("sem batimento agendado recente, o executor não entra", async () => {
    if (!pg17) return;
    await pool.query("update analytics_defesa.vigia_config set vigia_vivo_ate_ms = 2000 where id");
    await pool.query("update analytics_defesa.vigia_estado set ultima_rodada_cron = now() - interval '5 seconds', ultima_rodada_reserva = null where id");
    try {
      expect(await entrar()).toMatch(/não tem rodada agendada recente/);
    } finally {
      await pool.query("update analytics_defesa.vigia_config set vigia_vivo_ate_ms = 600000 where id");
      await rodadaAgendada(pool);
    }
    expect(await entrar()).toBe("entrou");
  });

  it("depois de queda (marca ausente), não entra até o vigia avaliar", async () => {
    if (!pg17) return;
    await pool.query("truncate analytics_defesa.vigia_marca");
    expect(await entrar()).toMatch(/reiniciou/);
    await pool.query("insert into analytics_defesa.vigia_marca (id) values (true)");
    expect(await entrar()).toBe("entrou");
  });

  it("com pendência gravada, não entra", async () => {
    if (!pg17) return;
    await pool.query("update analytics_defesa.vigia_estado set pronto = false, pendencias = array['teste'] where id");
    try {
      expect(await entrar()).toMatch(/controles pendentes \(teste\)/);
    } finally {
      await rodadaAgendada(pool);
    }
    expect(await entrar()).toBe("entrou");
  });

  it("origem fora da lista não entra; dentro, entra", async () => {
    if (!pg17) return;
    // O endereço que o banco vê depende de como o harness publica a porta.
    const c = conectar("analytics_executor", SENHA_EXECUTOR);
    await c.connect();
    const daqui = (await c.query<{ a: string }>("select host(inet_client_addr()) as a")).rows[0]!.a;
    await c.end();
    try {
      await pool.query("update analytics_defesa.vigia_config set origens_permitidas = array['10.255.255.0/24']::cidr[] where id");
      expect(await entrar()).toMatch(/fora de origens_permitidas/);
      await pool.query("update analytics_defesa.vigia_config set origens_permitidas = array[$1::cidr] where id", [daqui]);
      expect(await entrar()).toBe("entrou");
    } finally {
      await pool.query("update analytics_defesa.vigia_config set origens_permitidas = null where id");
    }
  });

  it("com as tabelas da defesa presas, o executor é recusado logo e outro papel entra normalmente", async () => {
    if (!pg17) return;
    const trava = await pool.connect();
    try {
      await trava.query("begin");
      await trava.query(`lock table analytics_defesa.vigia_config, analytics_defesa.vigia_estado,
                                    analytics_defesa.vigia_marca in access exclusive mode`);
      let t0 = Date.now();
      expect(await entrar()).toMatch(/lock timeout/);
      expect(Date.now() - t0).toBeLessThan(3000);
      const o = conectar(OUTRO, SENHA_OUTRO);
      t0 = Date.now();
      await o.connect();
      await o.query("select 1");
      expect(Date.now() - t0).toBeLessThan(1000);
      await o.end();
    } finally {
      await trava.query("rollback").catch(() => undefined);
      trava.release();
    }
    expect(await entrar()).toBe("entrou");
  });
});

describe("8010 — o que a revisão independente achou", () => {
  it("outro banco que o executor alcança é pendência; a sessão dele lá cai; fechado, liga", async () => {
    expect(await prepararPortaoNoHarness(pool)).toEqual([]);
    expect(await ligar()).toBe("ligou");
    await pool.query("drop database if exists portao_outro_banco");
    await pool.query("create database portao_outro_banco");
    const c = new pg.Client({ host: "127.0.0.1", port: PORTA, user: "analytics_executor",
      password: SENHA_EXECUTOR, database: "portao_outro_banco" });
    c.on("error", () => undefined);
    try {
      await c.connect(); // banco novo: CONNECT de PUBLIC, e nenhum gatilho de login lá
      const pid = (await c.query<{ p: number }>("select pg_backend_pid() as p")).rows[0]!.p;
      expect(await pendencias()).toContain("outro_banco");
      const v = await rodadaAgendada(pool);
      expect(v.bloqueou).toBe(true);
      expect(await viva(pid)).toBe(false);
      expect(await login()).toBe(false);
      expect(await ligar()).toMatch(/pendências: .*outro_banco/);
    } finally {
      await c.end().catch(() => undefined);
    }
    await pool.query("revoke connect on database portao_outro_banco from public");
    expect(await pendencias()).toEqual([]);
    expect(await ligar()).toBe("ligou");
    await pool.query("drop database portao_outro_banco");
  });

  it("papel que vira o executor (SET ROLE) é pendência", async () => {
    await pool.query(`grant analytics_executor to ${OUTRO}`);
    try {
      expect(await pendencias()).toContain("papel_vira_executor");
    } finally {
      await pool.query(`revoke analytics_executor from ${OUTRO}`);
    }
    expect(await pendencias()).toEqual([]);
  });

  it("sem a marca (reinício que o vigia não avaliou), ligar recusa; a rodada seguinte não dispara o disjuntor", async () => {
    await pool.query("alter role analytics_executor nologin");
    await pool.query("delete from analytics_defesa.vigia_marca");
    expect(await ligar()).toMatch(/reiniciou e o vigia ainda não avaliou/);
    await rodadaAgendada(pool);
    const e = (await pool.query<{ m: string | null }>("select disjuntor_motivo as m from analytics_defesa.vigia_estado")).rows[0]!;
    expect(e.m).toBeNull();
    expect(await ligar()).toBe("ligou");
  });

  it("verificação que falha derruba as sessões abertas do executor e mantém o login", async () => {
    expect(await ligar()).toBe("ligou");
    const c = conectar("analytics_executor", SENHA_EXECUTOR);
    await c.connect();
    const pid = (await c.query<{ p: number }>("select pg_backend_pid() as p")).rows[0]!.p;
    const presa = new pg.Client({ host: "127.0.0.1", port: PORTA, user: "postgres", password: "postgres", database: "postgres" });
    await presa.connect();
    try {
      await presa.query("begin");
      await presa.query("lock table analytics_defesa.vigia_config in access exclusive mode");
      const v = await rodadaAgendada(pool);
      expect(v.pendencias).toEqual(["verificacao_falhou"]);
      expect(v.bloqueou).toBe(false);
      expect(await viva(pid)).toBe(false);
      expect(await login()).toBe(true);
    } finally {
      await presa.query("rollback").catch(() => undefined);
      await presa.end();
      await c.end().catch(() => undefined);
    }
    await rodadaAgendada(pool);
    expect(await pendencias()).toEqual([]);
  });
});

describe("8010 — as funções novas", () => {
  it("fixam search_path com pg_temp por último; das novas, só o gatilho de login é SECURITY DEFINER", async () => {
    const r = await pool.query<{ fn: string; definer: boolean; cfg: string[] }>(`
      select p.proname as fn, p.prosecdef as definer, p.proconfig as cfg
        from pg_proc p
       where p.pronamespace = 'analytics_defesa'::regnamespace
         and p.proname in ('fn_rede_do_executor', 'fn_pendencias_do_executor', 'fn_login_do_executor', 'fn_ligar_executor')
       order by 1`);
    expect(r.rows.map((x) => x.fn)).toEqual(
      ["fn_ligar_executor", "fn_login_do_executor", "fn_pendencias_do_executor", "fn_rede_do_executor"]);
    for (const f of r.rows) {
      expect(f.cfg, f.fn).toContain("search_path=pg_catalog, pg_temp");
      expect(f.definer, f.fn).toBe(f.fn === "fn_login_do_executor");
    }
    const login = r.rows.find((x) => x.fn === "fn_login_do_executor")!;
    expect(login.cfg).toEqual(expect.arrayContaining(["lock_timeout=200ms", "statement_timeout=1s"]));
  });
});

describe("8010 — rede e reaplicação", () => {
  it("o bloco do schema net tira o USAGE de PUBLIC e só os papéis da Analytics perdem acesso", async () => {
    const sql = readFileSync(MIGRATION, "utf8");
    const bloco = sql.slice(sql.lastIndexOf("-- Rede:"));
    await pool.query("create schema net");
    try {
      await pool.query("grant usage on schema net to public");
      const antes = (await pool.query<{ n: string; u: boolean }>(
        "select rolname as n, has_schema_privilege(oid, 'net', 'USAGE') as u from pg_roles order by 1")).rows;
      await pool.query(bloco);
      const depois = (await pool.query<{ n: string; u: boolean }>(
        "select rolname as n, has_schema_privilege(oid, 'net', 'USAGE') as u from pg_roles order by 1")).rows;
      const mudou = depois.filter((d) => antes.find((a) => a.n === d.n)?.u !== d.u).map((d) => d.n);
      expect(mudou.sort()).toEqual(["analytics_executor", "analytics_leitor"]);
      const publico = await pool.query(`select 1 from pg_namespace n, aclexplode(n.nspacl) a
                                         where n.nspname = 'net' and a.grantee = 0`);
      expect(publico.rowCount).toBe(0);
      await pool.query(bloco);  // de novo: não muda nada
      const terceira = (await pool.query<{ n: string; u: boolean }>(
        "select rolname as n, has_schema_privilege(oid, 'net', 'USAGE') as u from pg_roles order by 1")).rows;
      expect(terceira).toEqual(depois);
    } finally {
      await pool.query("drop schema net cascade");
    }
  });

  it("reaplicar a 8010 não duplica peça e não liga o login", async () => {
    await pool.query("alter role analytics_executor nologin");
    const contar = async () => (await pool.query(`
      select (select count(*) from pg_event_trigger where evtname like 'analytics_%')::int as gatilhos,
             (select count(*) from pg_proc where pronamespace = 'analytics_defesa'::regnamespace)::int as funcoes,
             (select count(*) from pg_constraint where conrelid = 'analytics_defesa.vigia_config'::regclass)::int as restricoes,
             (select count(*) from analytics_defesa.vigia_config)::int as config,
             (select count(*) from analytics_defesa.vigia_estado)::int as estado,
             (select rolcanlogin from pg_roles where rolname = 'analytics_executor') as login`)).rows[0];
    const antes = await contar();
    const sql = readFileSync(MIGRATION, "utf8");
    await pool.query(sql);
    await pool.query(sql);
    expect(await contar()).toEqual(antes);
    expect(antes).toMatchObject({ gatilhos: pg17 ? 2 : 1, funcoes: 8, config: 1, estado: 1, login: false });
  });
});
