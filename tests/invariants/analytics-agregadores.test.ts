/**
 * API Analytics (Fase 2) — as funções agregadoras no Postgres de verdade.
 *
 * O que só o banco prova, e por isso mora aqui e não no test:unit:
 *
 *  1. ISOLAMENTO: cada função, chamada com a organização A, devolve só o que é
 *     de A — inclusive com armadilhas de junção gravadas em A apontando para B
 *     (atividade para etapa de B, pré-matrícula com lead de B, qualificação
 *     configurada com etapa de B). Toda UUID que sai pertence a A.
 *  2. SEM DADO PESSOAL: nenhum marcador-isca (nome, telefone, e-mail, CPF,
 *     título, observação, motivo livre, curso) aparece em saída nenhuma.
 *  3. PERMISSÕES: nenhuma `fn_analytics_*` é executável por anon,
 *     authenticated nem service_role. As oito públicas são SECURITY DEFINER da
 *     dona restrita `analytics_leitor`, e só `analytics_executor` as executa.
 *  3b. IDENTIDADE DEDICADA (DSK-INT-03.1): TODA chamada deste arquivo sai pelo
 *     executor, que não lê tabela, não escreve, não assume outro papel e não
 *     alcança função nem schema fora das oito; a dona lê só visões presas a
 *     colunas e a UMA organização por transação; e o dono do banco é recusado
 *     pelo pool.
 *  4. RÉGUAS: coorte ≠ movimento; lead reaberto; movimentos repetidos; período
 *     vazio e denominador zero; qualificação sem configuração → indisponível.
 *  5. SUPRESSÃO sobre a saída REAL dos montadores (nenhuma contagem 1..4).
 *  6. TIMEOUT: o `set local statement_timeout` da transação cancela no
 *     servidor (sem backend sobrando), e o `set` DENTRO de função não cancela.
 *  7. EQUIVALÊNCIA com as telas: passagem = `calcularConversao`; categorias e
 *     etapas de perda = `agruparPerdas`.
 */
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  agregar,
  conferirIdentidade,
  ErroDaFonte,
  executarComTeto,
  usarPoolParaTeste,
} from "@/lib/analytics/banco";
import {
  montarFollowup,
  montarFunil,
  montarLeads,
  montarMatriculas,
  montarPendencias,
  montarPerdas,
  montarSaude,
  montarTempos,
} from "@/lib/analytics/respostas";
import { categoriaDoMotivo } from "@/lib/leads/motivos-de-perda-do-funil";
import { calcularConversao, type AtividadeDeEtapa, type LeadDaJanela } from "@/lib/metrics/funil";
import { agruparPerdas } from "@/lib/metrics/perdas";
import { CANONICAL_LOST_REASONS } from "@/lib/schemas/leads";
import {
  ETAPA,
  FUNIL_A,
  FUNIL_A2,
  FUNIL_B,
  JANELA,
  MARCADORES_PESSOAIS,
  ORG_A,
  ORG_B,
  SEMENTE_SQL,
} from "../fixtures/analytics-semente";
import { prepararPortaoNoHarness } from "./analytics-portao";

/** O dono do banco: só semeia e lê o catálogo. Nenhum agregador sai por ele. */
const pool = new pg.Pool({
  host: "127.0.0.1",
  port: Number(process.env.TEST_DB_PORT ?? 54329),
  user: "postgres",
  password: "postgres",
  database: "postgres",
  max: 3,
});

/**
 * A identidade da API. O papel nasce NOLOGIN (a migration não carrega senha);
 * o teste liga o login com uma senha descartável, como o operador faria, e
 * devolve NOLOGIN no fim — papel é do cluster, não do banco do teste.
 */
const SENHA_DO_TESTE = "somente-o-postgres-descartavel";
const executor = new pg.Pool({
  host: "127.0.0.1",
  port: Number(process.env.TEST_DB_PORT ?? 54329),
  user: "analytics_executor",
  password: SENHA_DO_TESTE,
  database: "postgres",
  max: 2,
});

const PUBLICAS = [
  "fn_analytics_atendimento_tempos(uuid,date,date)",
  "fn_analytics_followup(uuid,date,date)",
  "fn_analytics_funil(uuid,date,date,uuid)",
  "fn_analytics_leads(uuid,date,date,text,text,uuid)",
  "fn_analytics_matriculas(uuid,date,date)",
  "fn_analytics_pendencias(uuid,integer,uuid)",
  "fn_analytics_perdas(uuid,date,date,uuid,text[])",
  "fn_analytics_saude(uuid)",
];

/** Erro do Postgres como o executor o recebe (código e mensagem), nunca resultado. */
async function comoExecutor(sql: string): Promise<{ code?: string; message?: string }> {
  const c = await executor.connect();
  try {
    await c.query("begin read write");
    await c.query(sql);
    await c.query("rollback");
    return {};
  } catch (err) {
    await c.query("rollback").catch(() => undefined);
    const e = err as { code?: string; message?: string };
    return { code: e.code, message: e.message };
  } finally {
    c.release();
  }
}

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const { de, ate } = JANELA;
const CANONICOS = [...CANONICAL_LOST_REASONS];

type Bruto = Record<string, unknown>;

type Brutos = Record<
  | "saude"
  | "leads_origem"
  | "leads_funil_semana"
  | "leads_anuncio"
  | "leads_campanha"
  | "funil"
  | "perdas"
  | "tempos"
  | "followup"
  | "pendencias"
  | "matriculas",
  Bruto
>;

async function brutosDe(org: string): Promise<Brutos> {
  return {
    saude: await agregar("saude", org, []),
    leads_origem: await agregar("leads", org, [de, ate, "total", "origem", null]),
    leads_funil_semana: await agregar("leads", org, [de, ate, "semana", "funil", null]),
    leads_anuncio: await agregar("leads", org, [de, ate, "total", "anuncio", null]),
    leads_campanha: await agregar("leads", org, [de, ate, "dia", "campanha", null]),
    funil: await agregar("funil", org, [de, ate, null]),
    perdas: await agregar("perdas", org, [de, ate, null, CANONICOS]),
    tempos: await agregar("atendimento_tempos", org, [de, ate]),
    followup: await agregar("followup", org, [de, ate]),
    pendencias: await agregar("pendencias", org, [7, null]),
    matriculas: await agregar("matriculas", org, [de, ate]),
  };
}

function montados(b: Brutos): Record<string, unknown> {
  return {
    saude: montarSaude(b.saude),
    leads: montarLeads(b.leads_origem, { granularidade: "total", agruparPor: "origem" }),
    leads_semana: montarLeads(b.leads_funil_semana, {
      granularidade: "semana",
      agruparPor: "funil",
    }),
    funil: montarFunil(b.funil),
    perdas: montarPerdas(b.perdas),
    tempos: montarTempos(b.tempos),
    followup: montarFollowup(b.followup),
    pendencias: montarPendencias(b.pendencias),
    matriculas: montarMatriculas(b.matriculas),
  };
}

let brutosA: Brutos;
let brutosB: Brutos;
let idsDeA: Set<string>;

beforeAll(async () => {
  const c = await pool.connect();
  try {
    await c.query("begin");
    await c.query(SEMENTE_SQL);
    await c.query("commit");
  } catch (err) {
    await c.query("rollback");
    throw err;
  } finally {
    c.release();
  }
  await pool.query(`alter role analytics_executor login password '${SENHA_DO_TESTE}'`);
  // O portão da 8010 só deixa o executor entrar com a defesa pronta.
  expect(await prepararPortaoNoHarness(pool)).toEqual([]);
  usarPoolParaTeste(executor);
  brutosA = await brutosDe(ORG_A);
  brutosB = await brutosDe(ORG_B);
  const r = await pool.query<{ id: string }>(
    `select id::text from public.crm_pipelines where organization_id = $1
     union all select id::text from public.crm_stages where organization_id = $1
     union all select id::text from public.followup_flow_pointers where organization_id = $1`,
    [ORG_A],
  );
  idsDeA = new Set(r.rows.map((x) => x.id));
});

afterAll(async () => {
  usarPoolParaTeste(null);
  await executor.end();
  await pool.query("alter role analytics_executor nologin password null");
  await pool.end();
});

describe("isolamento entre organizações", () => {
  it("toda UUID na saída bruta e montada de A pertence a A (funil, etapa ou fluxo)", () => {
    const texto = JSON.stringify([brutosA, montados(brutosA)]);
    const estranhas = [...new Set(texto.match(UUID) ?? [])].filter(
      (u) => !idsDeA.has(u.toLowerCase()),
    );
    expect(estranhas).toEqual([]);
    expect(texto).not.toContain(FUNIL_B);
    expect(texto).not.toContain("OrgB-Etapa-Proibida");
  });

  it("contagens de A não somam nada de B (B tem 30 leads ganhos, 10 conversas, 20 inscrições, 25 pré-matrículas)", () => {
    expect(brutosA.leads_origem.total).toEqual({ leads: 22, ganhos: 6, perdidos: 5, abertos: 11 });
    expect(brutosB.leads_origem.total).toEqual({ leads: 30, ganhos: 30, perdidos: 0, abertos: 0 });
    expect(brutosA.leads_origem.contatos_novos).toBe(9);
    expect((brutosA.tempos as { conversas: number }).conversas).toBe(7);
    const fluxosA = brutosA.followup.fluxos as Array<{ inscricoes: number }>;
    expect(fluxosA.map((f) => f.inscricoes)).toEqual([8]);
    expect((brutosA.matriculas.total as { pre_matriculas: number }).pre_matriculas).toBe(7);
    expect((brutosA.saude as { leads_meta_ads_90d: number }).leads_meta_ads_90d).toBe(8);
  });

  it("pré-matrícula de A ligada a lead de B sai como lead_indisponivel, sem a origem de B", () => {
    const linhas = brutosA.matriculas.por_origem_do_lead as Array<{
      origem_do_lead: string;
      pre_matriculas: number;
    }>;
    expect(linhas).toContainEqual(
      expect.objectContaining({ origem_do_lead: "lead_indisponivel", pre_matriculas: 1 }),
    );
    expect(linhas.find((l) => l.origem_do_lead === "meta_ads")?.pre_matriculas).toBe(5);
  });

  it("qualificação configurada com etapa de OUTRA organização conta como não configurada", () => {
    const coorte = brutosA.funil.coorte as Array<{
      funil_id: string;
      qualificacao_configurada: boolean;
      qualificados: number | null;
    }>;
    expect(coorte.find((c) => c.funil_id === FUNIL_A2)).toMatchObject({
      qualificacao_configurada: false,
      qualificados: null,
    });
  });

  it("funil de B pedido com o token de A é 'não encontrado', nunca os dados de B", async () => {
    await expect(agregar("funil", ORG_A, [de, ate, FUNIL_B])).rejects.toMatchObject({
      tipo: "nao_encontrado",
    });
    await expect(agregar("leads", ORG_A, [de, ate, "total", null, FUNIL_B])).rejects.toMatchObject({
      tipo: "nao_encontrado",
    });
    await expect(agregar("perdas", ORG_A, [de, ate, FUNIL_B, CANONICOS])).rejects.toMatchObject({
      tipo: "nao_encontrado",
    });
    await expect(agregar("pendencias", ORG_A, [7, FUNIL_B])).rejects.toMatchObject({
      tipo: "nao_encontrado",
    });
  });
});

describe("sem dado pessoal", () => {
  it("nenhum marcador-isca aparece na saída bruta nem na montada, de A ou de B", () => {
    const texto = JSON.stringify([brutosA, brutosB, montados(brutosA), montados(brutosB)]);
    for (const m of MARCADORES_PESSOAIS) expect(texto, m).not.toContain(m);
  });

  it("anúncio e campanha saem só como código validado (ad_id numérico, utm sem texto livre)", () => {
    const anuncios = (brutosA.leads_anuncio.grupos as Array<{ chave: string }>).map((g) => g.chave);
    for (const c of anuncios) expect(c).toMatch(/^(\d{1,30}|__[a-z_]+__)$/);
    const campanhas = (brutosA.leads_campanha.grupos as Array<{ chave: string }>).map(
      (g) => g.chave,
    );
    expect(campanhas).toContain("matricula_2027");
  });
});

describe("permissões SQL", () => {
  it("nenhuma fn_analytics_* executável por anon, authenticated, service_role ou PUBLIC; só o executor, só as oito", async () => {
    const r = await pool.query<{
      fn: string;
      anon: boolean;
      auth: boolean;
      svc: boolean;
      pub: boolean;
      exec: boolean;
      definer: boolean;
      dono: string;
      cfg: string;
    }>(`
      select replace(p.oid::regprocedure::text, ' ', '') as fn,
             has_function_privilege('anon', p.oid, 'execute') as anon,
             has_function_privilege('authenticated', p.oid, 'execute') as auth,
             has_function_privilege('service_role', p.oid, 'execute') as svc,
             coalesce(p.proacl::text ~ '(^\\{|,)=X/', true) as pub, -- grant a PUBLIC; acl nula = padrão (PUBLIC executa)
             has_function_privilege('analytics_executor', p.oid, 'execute') as exec,
             p.prosecdef as definer,
             pg_get_userbyid(p.proowner) as dono,
             array_to_string(p.proconfig, ',') as cfg
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname like 'fn\\_analytics%'`);
    expect(r.rows.length).toBe(10);
    for (const f of r.rows) {
      const publica = PUBLICAS.includes(f.fn);
      expect(f, f.fn).toMatchObject({
        anon: false,
        auth: false,
        svc: false,
        pub: false,
        exec: publica,
        // Auxiliares são INVOKER: chamadas de dentro de uma definer, já rodam como a dona.
        definer: publica,
        dono: "analytics_leitor",
        cfg: "search_path=pg_catalog, public, pg_temp",
      });
    }
  });

  it("nenhuma usa SQL dinâmico (execute/format) nem recebe nome de tabela ou coluna", async () => {
    const r = await pool.query<{ fn: string; src: string }>(`
      select p.proname as fn, p.prosrc as src from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname like 'fn\\_analytics%'`);
    for (const f of r.rows) {
      expect(f.src, f.fn).not.toMatch(/\bexecute\b/i);
      expect(f.src, f.fn).not.toMatch(/\bformat\s*\(/i);
    }
  });
});

describe("réguas", () => {
  it("coorte e movimento são perguntas diferentes: 6 ganhos da coorte, 9 fechamentos no período", () => {
    const f = brutosA.funil as {
      coorte: Array<{ funil_id: string; ganhos: number }>;
      movimento: Array<{ funil_id: string; ganhos: number; perdidos: number }>;
    };
    expect(f.coorte.find((c) => c.funil_id === FUNIL_A)?.ganhos).toBe(6);
    expect(f.movimento.find((c) => c.funil_id === FUNIL_A)).toMatchObject({
      ganhos: 9,
      perdidos: 5,
    });
  });

  it("lead reaberto conta pelo status atual (aberto) e o movimento repetido conta uma vez por par", () => {
    const coorte = (
      brutosA.funil.coorte as Array<{ funil_id: string; abertos: number; qualificados: number }>
    ).find((c) => c.funil_id === FUNIL_A);
    expect(coorte?.abertos).toBe(9);
    expect(coorte?.qualificados).toBe(14);
    const etapas = (
      brutosA.funil.passagem as Array<{
        funil_id: string;
        etapas: Array<{ etapa_id: string; passaram: number }>;
      }>
    ).find((p) => p.funil_id === FUNIL_A)?.etapas;
    // A2→A3: 1..11 + o lead 12 (duas vezes) + o lead 14 pela IA = 13 leads distintos
    expect(etapas?.find((e) => e.etapa_id === ETAPA.A2)?.passaram).toBe(13);
  });

  it("período vazio devolve zeros, e a taxa sai como denominador_zero (não 0%)", async () => {
    const b = await agregar("funil", ORG_A, ["2025-01-01", "2025-02-01", null]);
    expect(b.coorte).toEqual([]);
    const m = montarFunil(b) as unknown as { coorte_total: Record<string, unknown> };
    expect(JSON.stringify(m)).not.toMatch(/"taxa[^"]*":\s*0[,}]/);
    const l = await agregar("leads", ORG_A, ["2025-01-01", "2025-02-01", "total", null, null]);
    expect(l.total).toEqual({ leads: 0, ganhos: 0, perdidos: 0, abertos: 0 });
  });

  it("filtros inválidos viram erro de parâmetro, nunca resultado", async () => {
    await expect(
      agregar("leads", ORG_A, ["2026-12-01", "2026-11-01", "total", null, null]),
    ).rejects.toMatchObject({ tipo: "parametro" });
    await expect(
      agregar("leads", ORG_A, ["2025-01-01", "2026-12-01", "total", null, null]),
    ).rejects.toMatchObject({ tipo: "parametro" });
    await expect(
      agregar("leads", ORG_A, ["2026-01-01", "2026-12-01", "dia", null, null]),
    ).rejects.toMatchObject({ tipo: "parametro" });
    await expect(agregar("leads", ORG_A, [de, ate, "hora", null, null])).rejects.toMatchObject({
      tipo: "parametro",
    });
    await expect(
      agregar("leads", ORG_A, [de, ate, "total", "tabela_qualquer", null]),
    ).rejects.toMatchObject({ tipo: "parametro" });
    await expect(agregar("pendencias", ORG_A, [0, null])).rejects.toMatchObject({
      tipo: "parametro",
    });
    await expect(
      agregar("saude", "00000000-0000-4000-8000-000000000000", []),
    ).rejects.toMatchObject({ tipo: "parametro" });
  });
});

describe("supressão sobre a saída real", () => {
  const NAO_CONTAGEM = new Set([
    "posicao",
    "hora",
    "dias_parado",
    "prazo_da_etapa_horas",
    "k_minimo",
    "valor",
    "valor_cents",
    "fluxos_omitidos",
    "grupos_somados",
    "janela_de_cobertura_dias",
    "atraso_segundos",
    "mediana_segundos",
    "p90_segundos",
    "mediana_horas",
    "p90_horas",
  ]);
  function contagensVisiveis(
    x: unknown,
    chave = "",
    saida: Array<[string, number]> = [],
  ): Array<[string, number]> {
    if (Array.isArray(x)) x.forEach((v) => contagensVisiveis(v, chave, saida));
    else if (x && typeof x === "object")
      for (const [k, v] of Object.entries(x)) contagensVisiveis(v, k, saida);
    else if (typeof x === "number" && Number.isInteger(x) && !NAO_CONTAGEM.has(chave))
      saida.push([chave, x]);
    return saida;
  }

  it("nenhuma contagem publicada pelos montadores fica entre 1 e 4", () => {
    for (const [nome, resposta] of Object.entries(montados(brutosA))) {
      if (nome === "saude") continue; // cobertura em contagens agregadas de 90 dias; ver /saude
      const pequenas = contagensVisiveis(resposta).filter(([, n]) => n > 0 && n < 5);
      expect(pequenas, nome).toEqual([]);
    }
  });

  it("funil secundário com 2 leads some, e o vizinho também (o total de /leads permitiria subtrair)", () => {
    const m = montarFunil(brutosA.funil) as unknown as {
      coorte: { funis: Array<{ funil_id: string; leads: unknown }> };
    };
    const porFunil = new Map(m.coorte.funis.map((f) => [f.funil_id, f.leads]));
    expect(porFunil.get(FUNIL_A2)).toMatchObject({
      disponibilidade: "suprimido",
      motivo: "protecao_de_amostra",
    });
    expect(porFunil.get(FUNIL_A)).toMatchObject({ disponibilidade: "suprimido" });
  });
});

describe("cancelamento efetivo", () => {
  async function semSleep(): Promise<number> {
    const r = await pool.query<{ n: string }>(
      "select count(*) as n from pg_stat_activity where query ilike '%pg_sleep(3)%' and pid <> pg_backend_pid()",
    );
    return Number(r.rows[0]?.n);
  }

  it("o teto da transação cancela no servidor e não deixa backend rodando", async () => {
    const t0 = Date.now();
    await expect(executarComTeto(executor, "select pg_sleep(3)", [], 300)).rejects.toMatchObject({
      tipo: "tempo_esgotado",
    });
    expect(Date.now() - t0).toBeLessThan(2_000);
    expect(await semSleep()).toBe(0);
  });

  it("controle: `set statement_timeout` DENTRO da função não cancela a instrução em curso", async () => {
    const c = await pool.connect();
    try {
      await c.query(`create function pg_temp.dorme() returns void language plpgsql as $$
        begin perform set_config('statement_timeout', '200', true); perform pg_sleep(1); end $$`);
      await c.query("begin");
      const t0 = Date.now();
      await c.query("select pg_temp.dorme()");
      const gasto = Date.now() - t0;
      await c.query("rollback");
      expect(gasto).toBeGreaterThanOrEqual(950);
    } finally {
      c.release();
    }
  });

  it("o agregador real respeita o teto (ErroDaFonte, nunca resultado parcial)", async () => {
    const erro = await executarComTeto(
      executor,
      "select public.fn_analytics_saude($1::uuid), pg_sleep(2)",
      [ORG_A],
      200,
    ).catch((e) => e);
    expect(erro).toBeInstanceOf(ErroDaFonte);
    expect(erro.tipo).toBe("tempo_esgotado");
  });
});

describe("identidade dedicada (DSK-INT-03.1)", () => {
  it("os dois papéis: sem superusuário, BYPASSRLS, CREATEROLE, CREATEDB nem REPLICATION; a dona sem login; o executor com limites próprios", async () => {
    const r = await pool.query<Record<string, unknown>>(`
      select rolname, rolsuper, rolbypassrls, rolcreaterole, rolcreatedb, rolreplication,
             rolconnlimit, array_to_string(rolconfig, ',') as cfg
        from pg_roles where rolname in ('analytics_leitor', 'analytics_executor') order by rolname`);
    expect(r.rows).toHaveLength(2);
    for (const papel of r.rows)
      expect(papel, String(papel.rolname)).toMatchObject({
        rolsuper: false,
        rolbypassrls: false,
        rolcreaterole: false,
        rolcreatedb: false,
        rolreplication: false,
      });
    const leitor = await pool.query(
      "select rolcanlogin from pg_roles where rolname = 'analytics_leitor'",
    );
    expect(leitor.rows[0]?.rolcanlogin).toBe(false);
    const exec = r.rows.find((x) => x.rolname === "analytics_executor");
    // 2 desde a 8010: o mesmo MAX_CONEXOES do pool de lib/analytics/banco.ts.
    expect(exec?.rolconnlimit).toBe(2);
    expect(String(exec?.cfg)).toMatch(/statement_timeout=5s/);
    expect(String(exec?.cfg)).toMatch(/lock_timeout=1s/);
    expect(String(exec?.cfg)).toMatch(/default_transaction_read_only=on/);
    // Ninguém é membro do executor nem o executor é membro de ninguém: não herda poder.
    const membros = await pool.query(`
      select 1 from pg_auth_members a
       where a.member = 'analytics_executor'::regrole or a.roleid = 'analytics_executor'::regrole`);
    expect(membros.rowCount).toBe(0);
  });

  it("o executor não alcança relação, coluna nem sequência de schema nenhum; nem USAGE no schema privado", async () => {
    const r = await pool.query<{ rel: string }>(`
      select n.nspname || '.' || c.relname as rel
        from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname not in ('pg_catalog', 'information_schema') and n.nspname not like 'pg_toast%'
         and case when c.relkind = 'S'
                  then has_sequence_privilege('analytics_executor', c.oid, 'usage,select,update')
                  when c.relkind in ('r', 'v', 'm', 'p', 'f')
                  then has_table_privilege('analytics_executor', c.oid,
                         'select,insert,update,delete,truncate,references,trigger')
                    or has_any_column_privilege('analytics_executor', c.oid, 'select,insert,update,references')
                  else false end`);
    expect(r.rows.map((x) => x.rel)).toEqual([]);
    const s2 = await pool.query(`
      select has_schema_privilege('analytics_executor', 'analytics_privado', 'usage') as privado,
             has_schema_privilege('analytics_executor', 'public', 'create') as cria`);
    expect(s2.rows[0]).toEqual({ privado: false, cria: false });
  });

  it("entre as SECURITY DEFINER do banco, o executor executa só as oito", async () => {
    const r = await pool.query<{ fn: string }>(`
      select replace(p.oid::regprocedure::text, ' ', '') as fn
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where p.prosecdef and n.nspname not in ('pg_catalog', 'information_schema')
         and has_function_privilege('analytics_executor', p.oid, 'execute') order by 1`);
    expect(r.rows.map((x) => x.fn)).toEqual(PUBLICAS);
  });

  it("a dona lê só as visões do schema privado — nenhuma tabela, nenhuma escrita", async () => {
    const tabelas = await pool.query<{ rel: string }>(`
      select n.nspname || '.' || c.relname as rel
        from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname not in ('pg_catalog', 'information_schema', 'analytics_privado')
         and n.nspname not like 'pg_toast%' and c.relkind in ('r', 'v', 'm', 'p', 'f')
         and (has_table_privilege('analytics_leitor', c.oid, 'select,insert,update,delete,truncate,references,trigger')
              or has_any_column_privilege('analytics_leitor', c.oid, 'select,insert,update,references'))`);
    expect(tabelas.rows.map((x) => x.rel)).toEqual([]);
    const visoes = await pool.query<{ rel: string; kind: string; escreve: boolean }>(`
      select c.relname as rel, c.relkind::text as kind,
             has_table_privilege('analytics_leitor', c.oid, 'insert,update,delete,truncate') as escreve
        from pg_class c where c.relnamespace = 'analytics_privado'::regnamespace order by 1`);
    expect(visoes.rows.every((v) => v.kind === "v" && !v.escreve)).toBe(true);
    expect(visoes.rows).toHaveLength(12);
  });

  it("nenhuma visão expõe coluna pessoal (nome, telefone, e-mail, CPF, texto, observação)", async () => {
    const r = await pool.query<{ col: string }>(`
      select c.relname || '.' || a.attname as col
        from pg_attribute a join pg_class c on c.oid = a.attrelid
       where c.relnamespace = 'analytics_privado'::regnamespace and a.attnum > 0
         and a.attname ~ '(^|_)(name|nome|phone|telefone|email|cpf|body|text|texto|content|notes|observ|title|titulo|custom_fields|wa_id|push_name)($|_)'
         and not (c.relname in ('crm_pipelines', 'crm_stages', 'followup_flow_pointers') and a.attname = 'name')`);
    // `name` de funil, etapa e fluxo é rótulo de configuração, publicado de propósito (D-definições).
    expect(r.rows.map((x) => x.col)).toEqual([]);
  });

  it("o executor é recusado ao ler tabela, ler o schema privado, escrever, assumir outro papel ou chamar outra função", async () => {
    const casos: Array<[string, RegExp]> = [
      ["select count(*) from public.crm_leads", /permission denied for table crm_leads/],
      ["select name from public.contacts limit 1", /permission denied for table contacts/],
      [
        "select count(*) from analytics_privado.crm_leads",
        /permission denied for schema analytics_privado/,
      ],
      [
        `insert into public.event_log (organization_id) values ('${ORG_A}')`,
        /permission denied for table event_log/,
      ],
      ["update public.contacts set name = 'x'", /permission denied for table contacts/],
      ["delete from public.messages", /permission denied for table messages/],
      // Desde a 8009 a recusa chega antes da permissão do schema: o gatilho de
      // evento veta toda DDL do executor (tests/invariants/analytics-defesa-executor.test.ts).
      ["create table public.x_analytics (id int)", /o executor não executa DDL \(CREATE TABLE\)/],
      ["set role analytics_leitor", /permission denied to set role/],
      ["set role postgres", /permission denied to set role/],
      [
        `select * from public.fn_analytics__janela('${ORG_A}', null, null, 30)`,
        /permission denied for function fn_analytics__janela/,
      ],
      ["select public.fn_user_org_ids()", /permission denied for function fn_user_org_ids/],
    ];
    for (const [sql, esperado] of casos) {
      const r = await comoExecutor(sql);
      expect(r.code, sql).toBe("42501");
      expect(r.message, sql).toMatch(esperado);
    }
  });

  it("a conexão do executor nasce somente-leitura e com os limites do papel", async () => {
    const r = await executor.query<Record<string, string>>(`
      select current_user as quem, current_setting('default_transaction_read_only') as ro,
             current_setting('statement_timeout') as st, current_setting('lock_timeout') as lt`);
    expect(r.rows[0]).toEqual({ quem: "analytics_executor", ro: "on", st: "5s", lt: "1s" });
    const c = await executor.connect();
    try {
      const erro = await c.query("create temporary table t_analytics (id int)").catch((e) => e);
      expect(erro.code).toBe("25006"); // read_only_sql_transaction
    } finally {
      c.release();
    }
  });

  it("a visão devolve só a organização armada na transação — e nada sem ela (defesa sem o filtro explícito)", async () => {
    const c = await pool.connect();
    try {
      await c.query("begin");
      await c.query("set local role analytics_leitor");
      const semNada = await c.query("select count(*)::int as n from analytics_privado.crm_leads");
      expect(semNada.rows[0]?.n).toBe(0);
      await c.query("select set_config('analytics.organizacao', $1, true)", [ORG_A]);
      // Consulta SEM `where organization_id` — o que um filtro esquecido faria:
      const orgs = await c.query<{ o: string }>(
        "select distinct organization_id::text as o from analytics_privado.crm_leads",
      );
      expect(orgs.rows.map((x) => x.o)).toEqual([ORG_A]);
      const deB = await c.query(
        "select count(*)::int as n from analytics_privado.crm_leads where organization_id = $1",
        [ORG_B],
      );
      expect(deB.rows[0]?.n).toBe(0);
      const tabela = await c.query("select count(*) from public.crm_leads").catch((e) => e);
      expect(tabela.code).toBe("42501");
    } finally {
      await c.query("rollback").catch(() => undefined);
      c.release();
    }
  });

  it("o pool recusa identidade privilegiada (o dono do banco) e aceita o executor", async () => {
    const recusa = await conferirIdentidade(pool).catch((e) => e);
    expect(recusa).toBeInstanceOf(ErroDaFonte);
    expect(recusa.detalhe).toBe("identidade_privilegiada");
    await expect(conferirIdentidade(executor)).resolves.toBeUndefined();
  });

  it("as respostas pelo executor são as mesmas das fixtures publicadas (contrato 0.3.0)", async () => {
    // Fixtures geradas ANTES da identidade dedicada (commit a01c1cf8cb). Fora as
    // que dependem do relógio (`/saude` e `/pendencias` são fotografia do agora).
    const fixture = JSON.parse(
      readFileSync(join(process.cwd(), "tests", "fixtures", "analytics-brutos.json"), "utf8"),
    ) as Record<"A" | "B", Record<string, Record<string, unknown>>>;
    const sem = (x: unknown) =>
      JSON.parse(JSON.stringify(x, (k, v) => (k === "medido_em" ? 0 : v)));
    for (const [rotulo, org] of [
      ["A", ORG_A],
      ["B", ORG_B],
    ] as const) {
      const f = fixture[rotulo];
      const pares: Array<[string, Promise<Record<string, unknown>>]> = [
        ["leads_total_origem", agregar("leads", org, [de, ate, "total", "origem", null])],
        ["leads_dia_origem", agregar("leads", org, [de, ate, "dia", "origem", null])],
        ["leads_total_anuncio", agregar("leads", org, [de, ate, "total", "anuncio", null])],
        ["funil", agregar("funil", org, [de, ate, null])],
        ["perdas", agregar("perdas", org, [de, ate, null, CANONICOS])],
        ["atendimento_tempos", agregar("atendimento_tempos", org, [de, ate])],
        ["followup", agregar("followup", org, [de, ate])],
        ["matriculas", agregar("matriculas", org, [de, ate])],
      ];
      for (const [nome, p] of pares)
        expect(sem(await p), `${rotulo}.${nome}`).toEqual(sem(f[nome]));
    }
  });
});

describe("equivalência com as telas existentes", () => {
  it("passagem de /funil = calcularConversao (Desempenho › Funil) etapa a etapa", async () => {
    const ini = new Date("2026-11-01T03:00:00Z").toISOString();
    const fim = new Date("2026-12-01T03:00:00Z").toISOString();
    const at = await pool.query<{
      lead_id: string;
      payload: Record<string, string | null>;
      performed_at: Date;
    }>(
      `select lead_id, payload, performed_at from public.crm_lead_activities
       where organization_id = $1 and type = 'stage_changed' and performed_at >= $2 and performed_at < $3`,
      [ORG_A, ini, fim],
    );
    const atividades: AtividadeDeEtapa[] = at.rows
      .map((a) => ({
        lead_id: a.lead_id,
        de: a.payload.from_stage_id ?? a.payload.de ?? null,
        para: a.payload.to_stage_id ?? a.payload.para ?? "",
        quando: a.performed_at.toISOString(),
      }))
      .filter((a) => a.lead_id && a.para);
    const ld = await pool.query(
      `select id, pipeline_id, stage_id, status, source, value_cents, currency, created_at, closed_at
       from public.crm_leads where organization_id = $1
         and ((created_at >= $2 and created_at < $3) or (closed_at >= $2 and closed_at < $3))`,
      [ORG_A, ini, fim],
    );
    const leads: LeadDaJanela[] = ld.rows.map((l) => ({
      ...l,
      source: l.source ?? "",
      created_at: l.created_at.toISOString(),
      closed_at: l.closed_at?.toISOString() ?? null,
    }));
    const et = await pool.query(
      `select id, name as nome, pipeline_id, position::float as posicao from public.crm_stages where organization_id = $1`,
      [ORG_A],
    );
    const tela = calcularConversao(atividades, leads, et.rows, { from: ini, to: fim });

    const api = (
      brutosA.funil.passagem as Array<{ etapas: Array<Record<string, unknown>> }>
    ).flatMap((f) => f.etapas);
    expect(api.length).toBe(tela.etapas.length);
    for (const linha of tela.etapas) {
      const nossa = api.find((e) => e.etapa_id === linha.etapa.id);
      expect(nossa, linha.etapa.nome).toMatchObject({
        entraram: linha.entraram,
        passaram: linha.passaram,
        desvios: linha.desvios,
        saidas_sem_entrada_na_janela: linha.saidas_sem_entrada_na_janela,
        proxima_etapa_id: linha.proxima?.id ?? null,
      });
    }
  });

  it("categorias e etapas de /perdas = agruparPerdas (painel Perdas)", async () => {
    const r = await pool.query(
      `select l.lost_reason, l.lost_from_stage_id, l.value_cents, l.currency, l.pipeline_id
       from public.crm_leads l where l.organization_id = $1 and l.status = 'lost'
         and l.closed_at >= '2026-11-01T03:00:00Z' and l.closed_at < '2026-12-01T03:00:00Z'`,
      [ORG_A],
    );
    const funis = await pool.query(
      `select id, settings from public.crm_pipelines where organization_id = $1`,
      [ORG_A],
    );
    const etapas = await pool.query(
      `select id, name from public.crm_stages where organization_id = $1`,
      [ORG_A],
    );
    const tela = agruparPerdas(r.rows, {
      settingsPorFunil: Object.fromEntries(funis.rows.map((f) => [f.id, f.settings])),
      etapas: Object.fromEntries(etapas.rows.map((e) => [e.id, e.name])),
    });

    const linhas = brutosA.perdas.linhas as Array<{
      motivo: string;
      funil_id: string;
      etapa_de_origem: string;
      n: number;
    }>;
    const settings = new Map(funis.rows.map((f) => [f.id, f.settings]));
    const porCategoria = new Map<string, number>();
    const porEtapa = new Map<string, number>();
    for (const l of linhas) {
      const cat =
        l.motivo === "__outro__"
          ? undefined
          : categoriaDoMotivo(l.motivo, settings.get(l.funil_id));
      const chave = cat ?? "Sem categoria";
      porCategoria.set(chave, (porCategoria.get(chave) ?? 0) + l.n);
      porEtapa.set(l.etapa_de_origem, (porEtapa.get(l.etapa_de_origem) ?? 0) + l.n);
    }
    expect(Object.fromEntries(porCategoria)).toEqual(
      Object.fromEntries(tela.porCategoria.map((c) => [c.chave, c.quantidade])),
    );
    expect(Object.fromEntries(porEtapa)).toEqual(
      Object.fromEntries(tela.porEtapa.map((c) => [c.chave, c.quantidade])),
    );
    expect(linhas.reduce((s, l) => s + l.n, 0)).toBe(tela.total);
  });
});
