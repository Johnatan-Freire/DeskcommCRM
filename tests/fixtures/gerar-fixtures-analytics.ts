/**
 * Gera as fixtures FICTÍCIAS da API Analytics a partir da semente determinística.
 *
 *   ANALYTICS_FIXTURE_DB_URL=postgresql://…  npx tsx tests/fixtures/gerar-fixtures-analytics.ts
 *
 * O banco tem de ser DESCARTÁVEL e ter o `supabase/baseline.sql` aplicado (nunca
 * produção: o script recusa host que não seja 127.0.0.1/localhost). A semente
 * entra numa transação que termina em ROLLBACK — o banco sai como entrou.
 *
 * Saídas:
 *  - tests/fixtures/analytics-brutos.json — saída das funções SQL (A e B), que
 *    o teste das rotas usa como dublê de `agregar`;
 *  - docs/specs/analytics-v1-fixtures/*.json — respostas de exemplo de cada
 *    endpoint, montadas pelos montadores reais, para a equipe do MCP.
 *
 * `medido_em` é normalizado para um instante fixo; tudo o mais sai da semente.
 * Pendências são FOTOGRAFIA (dependem de `now()`): os números delas valem para o
 * dia em que as fixtures foram geradas.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import pg from "pg";

import { calcularEmPassos, resolverJanela } from "@/lib/analytics/janela-canonica";
import { calcularLeadsCanonico } from "@/lib/analytics/leads-canonico";
import {
  montarFollowup,
  montarFunil,
  montarMatriculas,
  montarPendencias,
  montarPerdas,
  montarSaude,
  montarTempos,
} from "@/lib/analytics/respostas";
import { CANONICAL_LOST_REASONS } from "@/lib/schemas/leads";

import { JANELA, ORG_A, ORG_B, SEMENTE_SQL } from "./analytics-semente";

const MEDIDO_EM = "2026-12-16T12:00:00.000Z";
const { de, ate } = JANELA;

const CHAMADAS = {
  saude: ["select public.fn_analytics_saude($1::uuid) as r", []],
  leads_total_origem: [
    "select public.fn_analytics_leads($1::uuid, $2::date, $3::date, $4::text, $5::text, $6::uuid) as r",
    [de, ate, "total", "origem", null],
  ],
  // 0.3.0: a rota de /leads lê SEMPRE a série diária por origem (o recorte em
  // quinzenas e a supressão são feitos em TypeScript sobre ela).
  leads_dia_origem: [
    "select public.fn_analytics_leads($1::uuid, $2::date, $3::date, $4::text, $5::text, $6::uuid) as r",
    [de, ate, "dia", "origem", null],
  ],
  leads_total_anuncio: [
    "select public.fn_analytics_leads($1::uuid, $2::date, $3::date, $4::text, $5::text, $6::uuid) as r",
    [de, ate, "total", "anuncio", null],
  ],
  leads_total_bloqueado: [
    "select public.fn_analytics_leads($1::uuid, $2::date, $3::date, $4::text, $5::text, $6::uuid) as r",
    [de, ate, "total", null, null],
  ],
  funil: [
    "select public.fn_analytics_funil($1::uuid, $2::date, $3::date, $4::uuid) as r",
    [de, ate, null],
  ],
  perdas: [
    "select public.fn_analytics_perdas($1::uuid, $2::date, $3::date, $4::uuid, $5::text[]) as r",
    [de, ate, null, [...CANONICAL_LOST_REASONS]],
  ],
  atendimento_tempos: [
    "select public.fn_analytics_atendimento_tempos($1::uuid, $2::date, $3::date) as r",
    [de, ate],
  ],
  followup: ["select public.fn_analytics_followup($1::uuid, $2::date, $3::date) as r", [de, ate]],
  pendencias: [
    "select public.fn_analytics_pendencias($1::uuid, $2::int, $3::uuid) as r",
    [7, null],
  ],
  matriculas: [
    "select public.fn_analytics_matriculas($1::uuid, $2::date, $3::date) as r",
    [de, ate],
  ],
} as const;

function normalizar(x: unknown): unknown {
  if (Array.isArray(x)) return x.map(normalizar);
  if (x && typeof x === "object") {
    return Object.fromEntries(
      Object.entries(x).map(([k, v]) => [k, k === "medido_em" ? MEDIDO_EM : normalizar(v)]),
    );
  }
  return x;
}

async function main() {
  const url = process.env.ANALYTICS_FIXTURE_DB_URL;
  if (!url) throw new Error("ANALYTICS_FIXTURE_DB_URL ausente");
  const host = new URL(url).hostname;
  if (!["127.0.0.1", "localhost"].includes(host))
    throw new Error(`recusado: ${host} não é banco local descartável`);

  const c = new pg.Client({ connectionString: url });
  await c.connect();
  const brutos: Record<"A" | "B", Record<string, unknown>> = { A: {}, B: {} };
  try {
    await c.query("begin");
    await c.query(SEMENTE_SQL);
    for (const [org, rotulo] of [
      [ORG_A, "A"],
      [ORG_B, "B"],
    ] as const) {
      for (const [nome, [sql, args]] of Object.entries(CHAMADAS)) {
        const r = await c.query(sql, [org, ...args]);
        brutos[rotulo][nome] = normalizar(r.rows[0]?.r);
      }
    }
  } finally {
    await c.query("rollback");
    await c.end();
  }

  const raiz = path.resolve(__dirname, "../..");
  writeFileSync(
    path.join(raiz, "tests/fixtures/analytics-brutos.json"),
    JSON.stringify(brutos, null, 2) + "\n",
  );

  const A = brutos.A as Record<keyof typeof CHAMADAS, Record<string, unknown>>;
  // As respostas de exemplo saem pelo MESMO caminho das rotas 0.3.0: janela
  // canônica do mês da semente, auditada. Marco no mês seguinte: o mês da semente
  // fechou antes de a API ser ligada, então é um passo só.
  const janela = resolverJanela({ de, ate }, new Date(MEDIDO_EM), ate.slice(0, 7));
  const leDia = async () => A.leads_dia_origem;
  const umPasso = <R>(bruto: Record<string, unknown>, montar: (b: Record<string, unknown>, p: Parameters<typeof montarFunil>[1]) => R) =>
    calcularEmPassos(janela, async () => bruto, (b, protecao) => montar(b, protecao));
  const exemplos: Record<string, unknown> = {
    "saude.dados": montarSaude(A.saude),
    "leads.origem": await calcularLeadsCanonico(janela, leDia, { granularidade: "total", agruparPor: "origem" }),
    "leads.quinzena": await calcularLeadsCanonico(janela, leDia, { granularidade: "quinzena" }),
    "leads.anuncio-aguardando-r1": await calcularLeadsCanonico(janela, leDia, {
      granularidade: "total",
      agruparPor: "anuncio",
    }),
    funil: await umPasso(A.funil, montarFunil),
    perdas: await umPasso(A.perdas, montarPerdas),
    "atendimento-tempos": await umPasso(A.atendimento_tempos, montarTempos),
    followup: await umPasso(A.followup, montarFollowup),
    pendencias: montarPendencias(A.pendencias),
    matriculas: await umPasso(A.matriculas, montarMatriculas),
  };
  const destino = path.join(raiz, "docs/specs/analytics-v1-fixtures");
  mkdirSync(destino, { recursive: true });
  for (const [nome, data] of Object.entries(exemplos)) {
    writeFileSync(
      path.join(destino, `${nome}.json`),
      JSON.stringify({ data: normalizar(data) }, null, 2) + "\n",
    );
  }
}

main().catch((err) => {
  process.stderr.write(`${(err as Error).message}\n`);
  process.exit(1);
});
