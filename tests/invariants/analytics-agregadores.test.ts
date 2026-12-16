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
 *     authenticated nem service_role, e nenhuma é security definer.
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

import { agregar, ErroDaFonte, executarComTeto, usarPoolParaTeste } from "@/lib/analytics/banco";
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

const pool = new pg.Pool({
  host: "127.0.0.1",
  port: Number(process.env.TEST_DB_PORT ?? 54329),
  user: "postgres",
  password: "postgres",
  database: "postgres",
  max: 3,
});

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
  usarPoolParaTeste(pool);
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
  it("nenhuma fn_analytics_* executável por anon, authenticated ou service_role; nenhuma security definer", async () => {
    const r = await pool.query<{
      fn: string;
      anon: boolean;
      auth: boolean;
      svc: boolean;
      pub: boolean;
      definer: boolean;
    }>(`
      select p.oid::regprocedure::text as fn,
             has_function_privilege('anon', p.oid, 'execute') as anon,
             has_function_privilege('authenticated', p.oid, 'execute') as auth,
             has_function_privilege('service_role', p.oid, 'execute') as svc,
             coalesce(p.proacl::text ~ '(^\\{|,)=X/', true) as pub, -- grant a PUBLIC; acl nula = padrão (PUBLIC executa)
             p.prosecdef as definer
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname like 'fn\\_analytics%'`);
    expect(r.rows.length).toBe(10);
    for (const f of r.rows)
      expect(f, f.fn).toMatchObject({
        anon: false,
        auth: false,
        svc: false,
        pub: false,
        definer: false,
      });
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
    await expect(executarComTeto(pool, "select pg_sleep(3)", [], 300)).rejects.toMatchObject({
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
      pool,
      "select public.fn_analytics_saude($1::uuid), pg_sleep(2)",
      [ORG_A],
      200,
    ).catch((e) => e);
    expect(erro).toBeInstanceOf(ErroDaFonte);
    expect(erro.tipo).toBe("tempo_esgotado");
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
