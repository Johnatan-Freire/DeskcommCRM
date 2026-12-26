/**
 * PROVA DA 0.3.0: nenhuma combinação de consultas permitidas deduz um número
 * escondido de 1 a 4.
 *
 * O atacante aqui é EXATO, não uma lista de truques: ele faz TODAS as consultas
 * que a API aceita sobre um mês — em cada passo (cada bloco fechado de
 * FRONTEIRAS_DOS_BLOCOS e o mês inteiro), sem agrupamento e agrupado por origem, com a série de blocos —, e
 * transforma cada número que saiu à mostra numa equação linear sobre as
 * quantidades de base (bloco × status × origem). Depois pergunta, por álgebra
 * linear, se alguma quantidade NATURAL (soma de blocos consecutivos de um
 * status, total ou por origem) que vale de 1 a 4 está no espaço gerado pelas
 * equações publicadas. Se estiver, ela é deduzível por alguma combinação de
 * somas e subtrações — vazamento.
 *
 * O CONTROLE roda o mesmo atacante com a herança entre publicações desligada
 * (o comportamento da 0.2.0 dentro de janelas canônicas) e TEM de achar
 * vazamento: é o que prova que o atacante enxerga o que procura.
 */
import { describe, expect, it } from "vitest";

import { type Bloco, FRONTEIRAS_DOS_BLOCOS, type JanelaCanonica, resolverJanela } from "@/lib/analytics/janela-canonica";
import { calcularLeadsCanonico } from "@/lib/analytics/leads-canonico";
import type { RespostaDeLeads } from "@/lib/analytics/respostas";

const STATUS = ["ganhos", "perdidos", "abertos"] as const;
const ORIGENS = ["meta_ads", "site", "indicacao"] as const;
/** Blocos de um mês fechado: um a mais que as fronteiras. */
const NB = FRONTEIRAS_DOS_BLOCOS.length + 1;
const BLOCOS = [...Array(NB).keys()];

/** PRNG determinístico (mulberry32): a mesma semente, os mesmos dados. */
function prng(semente: number) {
  let a = semente >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** x[bloco][status][origem]: muitas células pequenas, algumas grandes. */
type Dados = number[][][];

function gerar(rand: () => number): Dados {
  return BLOCOS.map(() =>
    STATUS.map(() =>
      ORIGENS.map(() => {
        const r = rand();
        if (r < 0.25) return 0;
        if (r < 0.7) return 1 + Math.floor(rand() * 4); // 1..4
        return 5 + Math.floor(rand() * 12);
      }),
    ),
  );
}

/** O que a função SQL devolveria para [de, ate) com estes dados. */
function brutoDe(dados: Dados, blocos: readonly Bloco[], de: string, ate: string, agrupar: string | null) {
  const dentro = blocos.map((b, i) => [b, i] as const).filter(([b]) => b.ate <= ate);
  const soma = (f: (b: number, s: number, o: number) => boolean) => {
    let n = 0;
    for (const [, b] of dentro)
      for (let s = 0; s < 3; s++) for (let o = 0; o < 3; o++) if (f(b, s, o)) n += dados[b]![s]![o]!;
    return n;
  };
  const linha = (f: (b: number, s: number, o: number) => boolean) => {
    const r: Record<string, number> = {};
    STATUS.forEach((st, s) => (r[st] = soma((b, ss, o) => ss === s && f(b, ss, o))));
    r.leads = STATUS.reduce((t, st) => t + r[st]!, 0);
    return r;
  };
  return {
    janela: { de, ate, fuso: "America/Sao_Paulo", aviso: null },
    medido_em: "2026-12-23T12:00:00Z",
    total: linha(() => true),
    contatos_novos: null,
    // Série diária: o bloco inteiro no primeiro dia dele (o dia não importa aqui).
    serie: dentro.map(([b, i]) => ({ periodo: b.de, ...linha((bb) => bb === i) })),
    grupos:
      agrupar === "origem"
        ? ORIGENS.map((o, oi) => ({ chave: o, rotulo: o, grupos_somados: 1, ...linha((_b, _s, oo) => oo === oi) }))
        : null,
  };
}

// ─── Álgebra: o espaço das equações publicadas ──────────────────────────────

const N = NB * 3 * 3;
const idx = (b: number, s: number, o: number) => b * 9 + s * 3 + o;

/** Funcional = vetor de coeficientes sobre as quantidades de base. */
function funcional(blocos: number[], status: number[], origens: number[]): number[] {
  const v = new Array<number>(N).fill(0);
  for (const b of blocos) for (const s of status) for (const o of origens) v[idx(b, s, o)] = 1;
  return v;
}

class Espaco {
  private readonly base: Array<{ pivo: number; linha: number[] }> = [];
  private reduzir(v: number[]): number[] {
    const r = [...v];
    for (const { pivo, linha } of this.base) {
      const f = r[pivo]!;
      if (Math.abs(f) < 1e-12) continue;
      for (let j = 0; j < N; j++) r[j] = r[j]! - f * linha[j]!;
    }
    return r;
  }
  acrescentar(v: number[]): void {
    const r = this.reduzir(v);
    let pivo = -1;
    for (let j = 0; j < N; j++) if (Math.abs(r[j]!) > 1e-9) { pivo = j; break; }
    if (pivo < 0) return;
    const f = r[pivo]!;
    const linha = r.map((x) => x / f);
    for (const e of this.base) {
      const g = e.linha[pivo]!;
      if (Math.abs(g) > 1e-12) for (let j = 0; j < N; j++) e.linha[j] = e.linha[j]! - g * linha[j]!;
    }
    this.base.push({ pivo, linha });
  }
  contem(v: number[]): boolean {
    return this.reduzir(v).every((x) => Math.abs(x) < 1e-9);
  }
}

const TODOS_S = [0, 1, 2];
const TODAS_O = [0, 1, 2];
const statusDe = (c: string) => (c === "leads" ? TODOS_S : [STATUS.indexOf(c as (typeof STATUS)[number])]);

/** Transforma os números À MOSTRA de uma resposta em equações. */
function equacoes(r: RespostaDeLeads, nBlocos: number, inicioDosBlocos: string[]): number[][] {
  const out: number[][] = [];
  const ate = [...Array(nBlocos).keys()];
  const campos = ["leads", ...STATUS] as const;
  for (const c of campos) {
    if (typeof r.total[c] === "number") out.push(funcional(ate, statusDe(c), TODAS_O));
  }
  for (const linha of r.serie ?? []) {
    const b = inicioDosBlocos.indexOf(linha.periodo);
    for (const c of campos) if (typeof linha[c] === "number") out.push(funcional([b], statusDe(c), TODAS_O));
  }
  if (r.agrupamento && "grupos" in r.agrupamento) {
    for (const g of r.agrupamento.grupos) {
      const o = ORIGENS.indexOf(g.chave as (typeof ORIGENS)[number]);
      for (const c of campos) if (typeof g[c] === "number") out.push(funcional(ate, statusDe(c), [o]));
    }
  }
  return out;
}

/** Toda quantidade natural: blocos consecutivos × (um status ou todos) × (uma origem ou todas). */
function quantidadesNaturais(): Array<{ nome: string; v: number[]; blocos: number[]; s: number[]; o: number[] }> {
  const out = [];
  for (let i = 0; i < NB; i++)
    for (let j = i; j < NB; j++) {
      const blocos = [...Array(j - i + 1).keys()].map((x) => x + i);
      for (const s of [...TODOS_S.map((x) => [x]), TODOS_S])
        for (const o of [...TODAS_O.map((x) => [x]), TODAS_O])
          out.push({ nome: `blocos ${i + 1}-${j + 1} s${s.join("")} o${o.join("")}`, v: funcional(blocos, s, o), blocos, s, o });
    }
  return out;
}

function valorReal(d: Dados, q: { blocos: number[]; s: number[]; o: number[] }): number {
  let n = 0;
  for (const b of q.blocos) for (const s of q.s) for (const o of q.o) n += d[b]![s]![o]!;
  return n;
}

async function atacar(dados: Dados, semProtecao: boolean): Promise<string[]> {
  // Mês fechado e sem marco: todos os passos foram publicados ao longo do mês.
  const final = resolverJanela({ de: "2026-11-01", ate: "2026-12-01" }, new Date("2026-12-23T15:00:00Z"), null);
  const inicios = final.blocos.map((b) => b.de);
  const espaco = new Espaco();
  for (let j = 1; j <= final.passos.length; j++) {
    // "No dia" do passo j: a API conhecia só os blocos até ele.
    const naquele: JanelaCanonica = {
      ...final,
      ate: final.passos[j - 1]!,
      parcial: j < final.passos.length,
      blocos: final.blocos.slice(0, j),
      passos: final.passos.slice(0, j),
    };
    // A rota sempre lê a tabela inteira (com origem).
    const ler = async (de: string, ate: string) => brutoDe(dados, final.blocos, de, ate, "origem");
    for (const agruparPor of [undefined, "origem" as const]) {
      const r = await calcularLeadsCanonico(naquele, ler, {
        granularidade: "quinzena",
        agruparPor,
        semProtecaoEntreConsultas: semProtecao,
      });
      for (const e of equacoes(r, j, inicios)) espaco.acrescentar(e);
    }
  }
  return quantidadesNaturais()
    .filter((q) => {
      const n = valorReal(dados, q);
      return n > 0 && n < 5 && espaco.contem(q.v);
    })
    .map((q) => `${q.nome} = ${valorReal(dados, q)}`);
}

describe("inferência entre consultas (0.3.0)", () => {
  const TENTATIVAS = 150;

  it(`em ${TENTATIVAS} meses sintéticos, nenhuma quantidade de 1 a 4 é deduzível pelas consultas permitidas`, async () => {
    const rand = prng(20261223);
    const vazamentos: string[] = [];
    for (let t = 0; t < TENTATIVAS; t++) {
      const achados = await atacar(gerar(rand), false);
      if (achados.length) vazamentos.push(`tentativa ${t}: ${achados.slice(0, 3).join("; ")}`);
    }
    expect(vazamentos).toEqual([]);
  }, 120_000);

  it("CONTROLE: sem a herança entre publicações, o mesmo atacante acha vazamento", async () => {
    const rand = prng(20261223);
    let comVazamento = 0;
    for (let t = 0; t < 40; t++) if ((await atacar(gerar(rand), true)).length) comVazamento++;
    expect(comVazamento).toBeGreaterThan(10);
  }, 120_000);

  it("com mais de 20 origens (o banco soma o resto em __outros__), nenhuma origem sai", async () => {
    // "outros" muda de membros entre passos: o modelo do auditor não vale e a
    // origem inteira fica de fora; o total do mês continua à mostra.
    const final = resolverJanela({ de: "2026-11-01", ate: "2026-12-01" }, new Date("2026-12-23T15:00:00Z"), null);
    const ler = async (de: string, ate: string) => {
      const n = ate === final.passos[0] ? 20 : 21;
      const grupos = Array.from({ length: n }, (_, i) => ({
        chave: i === 20 ? "__outros__" : `o${i}`, rotulo: null, grupos_somados: i === 20 ? 2 : 1,
        leads: 30, ganhos: 10, perdidos: 10, abertos: 10,
      }));
      const t = { leads: 30 * n, ganhos: 10 * n, perdidos: 10 * n, abertos: 10 * n };
      return { janela: { de, ate, fuso: "America/Sao_Paulo", aviso: null }, medido_em: "x", total: t, contatos_novos: null, serie: [], grupos };
    };
    const r = await calcularLeadsCanonico(final, ler, { granularidade: "total", agruparPor: "origem" });
    expect(typeof r.total.leads).toBe("number");
    expect(r.agrupamento && "grupos" in r.agrupamento).toBe(true);
    if (r.agrupamento && "grupos" in r.agrupamento)
      for (const g of r.agrupamento.grupos) for (const c of ["leads", ...STATUS] as const) expect(typeof g[c]).not.toBe("number");
  });

  it("e ainda publica: com volumes de uma escola (≈ 200 leads/mês), os totais do mês saem à mostra", async () => {
    // Volumes da ordem dos da operação real (fase 1: 471 leads abertos; dezenas
    // de leads por semana, a maioria de anúncio). Poisson por bloco e origem;
    // 10% ganhos, 40% perdidos, 50% abertos.
    const rand = prng(7);
    const poisson = (l: number) => {
      let k = 0;
      let p = Math.exp(-l);
      let s = p;
      const u = rand();
      while (u > s) {
        k++;
        p *= l / k;
        s += p;
      }
      return k;
    };
    const lambda = [160, 32, 8].map((x) => x / NB); // meta_ads, site, indicacao — por bloco (200/mês)
    const fatias = [0.1, 0.4, 0.5];
    const final = resolverJanela({ de: "2026-11-01", ate: "2026-12-01" }, new Date("2026-12-23T15:00:00Z"), null);
    const conta = { total: 0, totalVisivel: 0, origem: 0, origemVisivel: 0 };
    for (let t = 0; t < 30; t++) {
      const dados: Dados = BLOCOS.map(() => STATUS.map((_, s) => ORIGENS.map((_, o) => poisson(lambda[o]! * fatias[s]!))));
      const r = await calcularLeadsCanonico(final, async (de, ate) => brutoDe(dados, final.blocos, de, ate, "origem"), {
        granularidade: "quinzena",
        agruparPor: "origem",
      });
      for (const c of ["leads", ...STATUS] as const) {
        conta.total++;
        if (typeof r.total[c] === "number") conta.totalVisivel++;
      }
      if (r.agrupamento && "grupos" in r.agrupamento)
        for (const g of r.agrupamento.grupos.filter((x) => x.chave === "meta_ads")) {
          conta.origem++;
          if (typeof g.leads === "number") conta.origemVisivel++;
        }
    }
    // O total do mês (leads e cada status) e os leads da origem principal saem
    // quase sempre; o que some é o que é pequeno de verdade.
    expect(conta.totalVisivel / conta.total).toBeGreaterThan(0.9);
    expect(conta.origemVisivel / conta.origem).toBeGreaterThan(0.9);
  }, 60_000);
});
