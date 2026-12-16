/**
 * Da saída bruta das funções `fn_analytics_*` à resposta publicada.
 *
 * As funções SQL devolvem contagens BRUTAS ao servidor; nada sai daqui sem
 * passar pela `Planilha` (`lib/analytics/medida.ts`), que aplica a supressão
 * primária e a complementar. Cada montador declara as restrições da própria
 * resposta — "este total é a soma destas partes" — inclusive os totais que outro
 * endpoint publica, para que a subtração entre respostas também não revele uma
 * célula escondida.
 *
 * Funções puras: o teste de banco chama as mesmas, com a saída real das funções
 * SQL, e as fixtures do MCP saem delas.
 */
import { categoriaDoMotivo } from "@/lib/leads/motivos-de-perda-do-funil";

import { ATRIBUICAO_POR_ANUNCIO_VALIDADA } from "./atribuicao";
import { VERSAO_DAS_DEFINICOES } from "./definicoes";
import {
  ausente,
  type Ausencia,
  type Contagem,
  K_MINIMO,
  percentilProtegido,
  Planilha,
  type Taxa,
} from "./medida";

// ─── Tipos da saída bruta (o que as funções SQL devolvem) ───────────────────

type Bruto = Record<string, unknown>;

interface JanelaBruta {
  de: string;
  ate: string;
  fuso: string;
  aviso: string | null;
}

export type TipoDeRegua = "coorte" | "movimento" | "fotografia";

export interface Regua {
  tipo: TipoDeRegua;
  de: string | null;
  ate: string | null;
  fuso: string | null;
  medido_em: string;
  versao_definicoes: string;
  k_minimo: number;
  indicadores: string[];
}

function num(v: unknown): number {
  const n = typeof v === "string" ? Number(v) : (v as number);
  if (typeof n !== "number" || !Number.isFinite(n)) return 0;
  return n;
}

function inteiro(v: unknown): number {
  return Math.max(0, Math.round(num(v)));
}

function numeroOuNulo(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function lista(v: unknown): Bruto[] {
  return Array.isArray(v) ? (v as Bruto[]) : [];
}

function regua(tipo: TipoDeRegua, bruto: Bruto, indicadores: string[]): Regua {
  const j = (bruto.janela ?? null) as JanelaBruta | null;
  return {
    tipo,
    de: j?.de ?? null,
    ate: j?.ate ?? null,
    fuso: j?.fuso ?? null,
    medido_em: String(bruto.medido_em),
    versao_definicoes: VERSAO_DAS_DEFINICOES,
    k_minimo: K_MINIMO,
    indicadores,
  };
}

function avisosDaJanela(bruto: Bruto): string[] {
  const j = (bruto.janela ?? null) as JanelaBruta | null;
  return j?.aviso ? [j.aviso] : [];
}

/** Aviso de coorte imatura: o número ainda vai mudar. */
function avisoDeMaturidade(abertos: number, leads: number): string[] {
  if (leads === 0 || abertos === 0) return [];
  return abertos / leads > 0.2 ? ["coorte_imatura"] : [];
}

const STATUS = ["ganhos", "perdidos", "abertos"] as const;

// ─── /leads ─────────────────────────────────────────────────────────────────

export type AgruparLeadsPor = "origem" | "funil" | "anuncio" | "campanha";

export interface LinhaDeLeads {
  leads: Contagem;
  ganhos: Contagem;
  perdidos: Contagem;
  abertos: Contagem;
}

export interface RespostaDeLeads {
  regua: Regua;
  total: LinhaDeLeads & { ainda_abertos: Taxa };
  contatos_novos: Contagem | Ausencia;
  serie: Array<LinhaDeLeads & { periodo: string; parcial: boolean }> | null;
  agrupamento:
    | null
    | Ausencia
    | {
        por: AgruparLeadsPor;
        grupos: Array<
          LinhaDeLeads & { chave: string; rotulo: string | null; grupos_somados: number }
        >;
      };
  avisos: string[];
}

/** Agrupamentos que dependem da atribuição por anúncio (R1). */
export const AGRUPAMENTOS_DE_ATRIBUICAO: readonly AgruparLeadsPor[] = ["anuncio", "campanha"];

export function agrupamentoLiberado(por: AgruparLeadsPor | undefined): boolean {
  return (
    por === undefined ||
    !AGRUPAMENTOS_DE_ATRIBUICAO.includes(por) ||
    ATRIBUICAO_POR_ANUNCIO_VALIDADA
  );
}

function fimDoPeriodo(inicio: string, granularidade: string): string {
  const d = new Date(`${inicio}T00:00:00Z`);
  if (granularidade === "dia") d.setUTCDate(d.getUTCDate() + 1);
  else if (granularidade === "semana") d.setUTCDate(d.getUTCDate() + 7);
  else d.setUTCMonth(d.getUTCMonth() + 1);
  return d.toISOString().slice(0, 10);
}

export function montarLeads(
  bruto: Bruto,
  opcoes: { granularidade: string; agruparPor?: AgruparLeadsPor },
): RespostaDeLeads {
  const p = new Planilha();
  const total = (bruto.total ?? {}) as Bruto;
  p.celula("t.leads", inteiro(total.leads));
  for (const s of STATUS) p.celula(`t.${s}`, inteiro(total[s]));
  p.restricao(
    "t.leads",
    STATUS.map((s) => `t.${s}`),
  );

  const contatos = bruto.contatos_novos;
  if (contatos !== null && contatos !== undefined) p.celula("contatos", inteiro(contatos));

  const serie = bruto.serie === null || bruto.serie === undefined ? null : lista(bruto.serie);
  serie?.forEach((linha, i) => {
    p.celula(`s${i}.leads`, inteiro(linha.leads));
    for (const s of STATUS) p.celula(`s${i}.${s}`, inteiro(linha[s]));
    p.restricao(
      `s${i}.leads`,
      STATUS.map((s) => `s${i}.${s}`),
    );
  });
  if (serie) {
    for (const c of ["leads", ...STATUS])
      p.restricao(
        `t.${c}`,
        serie.map((_, i) => `s${i}.${c}`),
      );
  }

  const liberado = agrupamentoLiberado(opcoes.agruparPor);
  const grupos = opcoes.agruparPor && liberado ? lista(bruto.grupos) : null;
  grupos?.forEach((linha, i) => {
    p.celula(`g${i}.leads`, inteiro(linha.leads));
    for (const s of STATUS) p.celula(`g${i}.${s}`, inteiro(linha[s]));
    p.restricao(
      `g${i}.leads`,
      STATUS.map((s) => `g${i}.${s}`),
    );
  });
  if (grupos) {
    for (const c of ["leads", ...STATUS])
      p.restricao(
        `t.${c}`,
        grupos.map((_, i) => `g${i}.${c}`),
      );
  }

  const linha = (prefixo: string): LinhaDeLeads => ({
    leads: p.valor(`${prefixo}.leads`),
    ganhos: p.valor(`${prefixo}.ganhos`),
    perdidos: p.valor(`${prefixo}.perdidos`),
    abertos: p.valor(`${prefixo}.abertos`),
  });

  const de = ((bruto.janela ?? {}) as JanelaBruta).de;
  const ate = ((bruto.janela ?? {}) as JanelaBruta).ate;

  let agrupamento: RespostaDeLeads["agrupamento"] = null;
  if (opcoes.agruparPor && !liberado)
    agrupamento = ausente("indisponivel", "aguardando_validacao_r1");
  else if (opcoes.agruparPor && grupos) {
    agrupamento = {
      por: opcoes.agruparPor,
      grupos: grupos.map((g, i) => ({
        chave: String(g.chave),
        rotulo: g.rotulo === null || g.rotulo === undefined ? null : String(g.rotulo),
        grupos_somados: inteiro(g.grupos_somados) || 1,
        ...linha(`g${i}`),
      })),
    };
  }

  return {
    regua: regua("coorte", bruto, [
      "leads_por_periodo",
      ...(opcoes.agruparPor ? [`leads_por_${opcoes.agruparPor}`] : []),
    ]),
    total: { ...linha("t"), ainda_abertos: p.taxa("t.abertos", ["t.leads"]) },
    contatos_novos:
      contatos === null || contatos === undefined
        ? ausente("nao_aplicavel", "denominador_zero")
        : p.valor("contatos"),
    serie: serie
      ? serie.map((s, i) => {
          const inicio = String(s.periodo);
          return {
            periodo: inicio,
            parcial: inicio < de || fimDoPeriodo(inicio, opcoes.granularidade) > ate,
            ...linha(`s${i}`),
          };
        })
      : null,
    agrupamento,
    avisos: [
      ...avisosDaJanela(bruto),
      ...avisoDeMaturidade(inteiro(total.abertos), inteiro(total.leads)),
    ],
  };
}

// ─── /funil ─────────────────────────────────────────────────────────────────

export interface RespostaDeFunil {
  regua: Regua;
  passagem: {
    regua: "movimento";
    funis: Array<{
      funil_id: string;
      funil: string;
      etapas: Array<{
        etapa_id: string;
        etapa: string;
        posicao: number;
        proxima_etapa_id: string | null;
        entraram: Contagem;
        passaram: Contagem;
        taxa_de_passagem: Taxa;
        desvios: Contagem;
        saidas_sem_entrada_na_janela: Contagem;
      }>;
    }>;
  };
  coorte: {
    regua: "coorte";
    funis: Array<{
      funil_id: string;
      funil: string;
      leads: Contagem;
      ganhos: Contagem;
      perdidos: Contagem;
      abertos: Contagem;
      taxa_de_fechamento_entre_encerrados: Taxa;
      ganhos_sobre_leads_da_coorte: Taxa;
      ainda_abertos: Taxa;
      qualificados: Contagem | Ausencia;
      taxa_de_qualificacao: Taxa;
    }>;
  };
  fechamentos_no_periodo: {
    regua: "movimento";
    funis: Array<{
      funil_id: string;
      funil: string;
      ganhos: Contagem;
      perdidos: Contagem;
      taxa_de_fechamento: Taxa;
    }>;
  };
  tempo_na_etapa: {
    regua: "movimento";
    etapas: Array<{
      funil_id: string;
      etapa_id: string;
      etapa: string;
      saidas: Contagem;
      mediana_horas: number | Ausencia;
      p90_horas: number | Ausencia;
    }>;
  };
  avisos: string[];
}

export function montarFunil(bruto: Bruto): RespostaDeFunil {
  const p = new Planilha();
  const passagem = lista(bruto.passagem);
  passagem.forEach((f, i) =>
    lista(f.etapas).forEach((e, j) => {
      const id = `p${i}.${j}`;
      p.celula(`${id}.entraram`, inteiro(e.entraram));
      p.celula(`${id}.passaram`, inteiro(e.passaram));
      p.celula(`${id}.desvios`, inteiro(e.desvios));
      p.celula(`${id}.sem_entrada`, inteiro(e.saidas_sem_entrada_na_janela));
    }),
  );

  const coorte = lista(bruto.coorte);
  coorte.forEach((f, i) => {
    p.celula(`c${i}.leads`, inteiro(f.leads));
    for (const s of STATUS) p.celula(`c${i}.${s}`, inteiro(f[s]));
    p.restricao(
      `c${i}.leads`,
      STATUS.map((s) => `c${i}.${s}`),
    );
    if (f.qualificados !== null && f.qualificados !== undefined)
      p.celula(`c${i}.qualificados`, inteiro(f.qualificados));
  });
  // O total de leads da coorte é publicado por /leads: protege a subtração entre respostas.
  for (const c of ["leads", ...STATUS])
    p.restricao(
      `coorte_total.${c}`,
      coorte.map((_, i) => `c${i}.${c}`),
    );

  const movimento = lista(bruto.movimento);
  movimento.forEach((f, i) => {
    p.celula(`m${i}.ganhos`, inteiro(f.ganhos));
    p.celula(`m${i}.perdidos`, inteiro(f.perdidos));
  });
  for (const c of ["ganhos", "perdidos"])
    p.restricao(
      `movimento_total.${c}`,
      movimento.map((_, i) => `m${i}.${c}`),
    );

  const tempos = lista(bruto.tempo_na_etapa);
  tempos.forEach((t, i) => p.celula(`t${i}.n`, inteiro(t.n)));

  let algumSemConfiguracao = false;
  const resposta: RespostaDeFunil = {
    regua: regua("movimento", bruto, [
      "conversao_por_etapa",
      "taxa_de_qualificacao",
      "taxa_de_fechamento",
      "taxa_de_perda",
      "tempo_em_cada_etapa",
    ]),
    passagem: {
      regua: "movimento",
      funis: passagem.map((f, i) => ({
        funil_id: String(f.funil_id),
        funil: String(f.funil),
        etapas: lista(f.etapas).map((e, j) => {
          const id = `p${i}.${j}`;
          return {
            etapa_id: String(e.etapa_id),
            etapa: String(e.etapa),
            posicao: num(e.posicao),
            proxima_etapa_id: e.proxima_etapa_id ? String(e.proxima_etapa_id) : null,
            entraram: p.valor(`${id}.entraram`),
            passaram: p.valor(`${id}.passaram`),
            taxa_de_passagem: e.proxima_etapa_id
              ? p.taxa(`${id}.passaram`, [`${id}.entraram`])
              : ausente("nao_aplicavel", "denominador_zero"),
            desvios: p.valor(`${id}.desvios`),
            saidas_sem_entrada_na_janela: p.valor(`${id}.sem_entrada`),
          };
        }),
      })),
    },
    coorte: {
      regua: "coorte",
      funis: coorte.map((f, i) => {
        const configurado = f.qualificados !== null && f.qualificados !== undefined;
        if (!configurado) algumSemConfiguracao = true;
        return {
          funil_id: String(f.funil_id),
          funil: String(f.funil),
          leads: p.valor(`c${i}.leads`),
          ganhos: p.valor(`c${i}.ganhos`),
          perdidos: p.valor(`c${i}.perdidos`),
          abertos: p.valor(`c${i}.abertos`),
          taxa_de_fechamento_entre_encerrados: p.taxa(`c${i}.ganhos`, [
            `c${i}.ganhos`,
            `c${i}.perdidos`,
          ]),
          ganhos_sobre_leads_da_coorte: p.taxa(`c${i}.ganhos`, [`c${i}.leads`]),
          ainda_abertos: p.taxa(`c${i}.abertos`, [`c${i}.leads`]),
          qualificados: configurado
            ? p.valor(`c${i}.qualificados`)
            : ausente("indisponivel", "configuracao_ausente"),
          taxa_de_qualificacao: configurado
            ? p.taxa(`c${i}.qualificados`, [`c${i}.leads`])
            : ausente("indisponivel", "configuracao_ausente"),
        };
      }),
    },
    fechamentos_no_periodo: {
      regua: "movimento",
      funis: movimento.map((f, i) => ({
        funil_id: String(f.funil_id),
        funil: String(f.funil),
        ganhos: p.valor(`m${i}.ganhos`),
        perdidos: p.valor(`m${i}.perdidos`),
        taxa_de_fechamento: p.taxa(`m${i}.ganhos`, [`m${i}.ganhos`, `m${i}.perdidos`]),
      })),
    },
    tempo_na_etapa: {
      regua: "movimento",
      etapas: tempos.map((t, i) => {
        const n = inteiro(t.n);
        const escondida = p.suprimida(`t${i}.n`);
        return {
          funil_id: String(t.funil_id),
          etapa_id: String(t.etapa_id),
          etapa: String(t.etapa),
          saidas: p.valor(`t${i}.n`),
          mediana_horas: escondida
            ? ausente("suprimido", "protecao_de_amostra")
            : percentilProtegido(numeroOuNulo(t.mediana_horas), n, "p50"),
          p90_horas: escondida
            ? ausente("suprimido", "protecao_de_amostra")
            : percentilProtegido(numeroOuNulo(t.p90_horas), n, "p90"),
        };
      }),
    },
    avisos: [],
  };
  const abertos = coorte.reduce((s, f) => s + inteiro(f.abertos), 0);
  const leads = coorte.reduce((s, f) => s + inteiro(f.leads), 0);
  resposta.avisos = [
    ...avisosDaJanela(bruto),
    ...avisoDeMaturidade(abertos, leads),
    ...(algumSemConfiguracao ? ["qualificacao_nao_configurada_em_algum_funil"] : []),
  ];
  return resposta;
}

// ─── /perdas ────────────────────────────────────────────────────────────────

const SEM_CATEGORIA = "sem_categoria";
const OUTRO = "__outro__";

export interface RespostaDePerdas {
  regua: Regua;
  total_perdidos: Contagem;
  por_categoria: Array<{
    categoria: string;
    perdidos: Contagem;
    valor: Array<{ moeda: string | null; valor_cents: number | Ausencia; perdidos: Contagem }>;
  }>;
  por_motivo: Array<{ motivo: string; categoria: string; perdidos: Contagem }>;
  por_etapa_de_origem: Array<{ etapa_id: string | null; etapa: string | null; perdidos: Contagem }>;
  avisos: string[];
}

export function montarPerdas(bruto: Bruto): RespostaDePerdas {
  const funis = new Map<string, unknown>();
  for (const f of lista(bruto.funis))
    funis.set(String(f.funil_id), { lost_reasons: f.lost_reasons });

  const linhas = lista(bruto.linhas).map((l) => {
    const motivo = String(l.motivo);
    const categoria =
      motivo === OUTRO
        ? SEM_CATEGORIA
        : (categoriaDoMotivo(motivo, funis.get(String(l.funil_id))) ?? SEM_CATEGORIA);
    return {
      motivo,
      categoria,
      etapaId: l.etapa_de_origem_id ? String(l.etapa_de_origem_id) : null,
      etapa: l.etapa_de_origem ? String(l.etapa_de_origem) : null,
      moeda: l.moeda ? String(l.moeda) : null,
      n: inteiro(l.n),
      valor: Math.round(num(l.valor_cents)),
    };
  });

  const soma = <K extends string>(chave: (l: (typeof linhas)[number]) => K) => {
    const m = new Map<K, { n: number; valor: number }>();
    for (const l of linhas) {
      const k = chave(l);
      const atual = m.get(k) ?? { n: 0, valor: 0 };
      atual.n += l.n;
      atual.valor += l.valor;
      m.set(k, atual);
    }
    return [...m.entries()].sort(
      (a, b) => b[1].n - a[1].n || String(a[0]).localeCompare(String(b[0])),
    );
  };

  const p = new Planilha();
  const total = linhas.reduce((s, l) => s + l.n, 0);
  p.celula("total", total);

  const categorias = soma((l) => l.categoria);
  categorias.forEach(([c, v]) => p.celula(`cat.${c}`, v.n));
  p.restricao(
    "total",
    categorias.map(([c]) => `cat.${c}`),
  );
  const porCatMoeda = new Map<string, Array<[string, { n: number; valor: number }]>>();
  for (const [c] of categorias) {
    const moedas = soma((l) => (l.categoria === c ? (l.moeda ?? "") : "__x__")).filter(
      ([m]) => m !== "__x__",
    );
    porCatMoeda.set(c, moedas);
    moedas.forEach(([m, v]) => p.celula(`cat.${c}.moeda.${m}`, v.n));
    p.restricao(
      `cat.${c}`,
      moedas.map(([m]) => `cat.${c}.moeda.${m}`),
    );
  }

  const motivos = soma((l) => l.motivo);
  motivos.forEach(([m, v]) => p.celula(`mot.${m}`, v.n));
  p.restricao(
    "total",
    motivos.map(([m]) => `mot.${m}`),
  );

  const etapas = soma((l) => l.etapaId ?? "");
  etapas.forEach(([e, v]) => p.celula(`eta.${e}`, v.n));
  p.restricao(
    "total",
    etapas.map(([e]) => `eta.${e}`),
  );
  // O total de perdidos no período também sai de /funil (fechamentos_no_periodo).

  const nomeDaEtapa = new Map<string, string | null>();
  for (const l of linhas) if (l.etapaId) nomeDaEtapa.set(l.etapaId, l.etapa);

  return {
    regua: regua("movimento", bruto, ["motivos_de_perda"]),
    total_perdidos: p.valor("total"),
    por_categoria: categorias.map(([c]) => ({
      categoria: c,
      perdidos: p.valor(`cat.${c}`),
      valor: (porCatMoeda.get(c) ?? []).map(([m, v]) => ({
        moeda: m || null,
        perdidos: p.valor(`cat.${c}.moeda.${m}`),
        valor_cents: p.acompanha(`cat.${c}.moeda.${m}`, v.valor),
      })),
    })),
    por_motivo: motivos.map(([m]) => ({
      motivo: m === OUTRO ? "fora_da_lista" : m,
      categoria:
        m === OUTRO
          ? SEM_CATEGORIA
          : (linhas.find((l) => l.motivo === m)?.categoria ?? SEM_CATEGORIA),
      perdidos: p.valor(`mot.${m}`),
    })),
    por_etapa_de_origem: etapas.map(([e]) => ({
      etapa_id: e || null,
      etapa: e ? (nomeDaEtapa.get(e) ?? null) : null,
      perdidos: p.valor(`eta.${e}`),
    })),
    avisos: avisosDaJanela(bruto),
  };
}

// ─── /atendimento/tempos ────────────────────────────────────────────────────

export interface RespostaDeTempos {
  regua: Regua;
  conversas: Contagem;
  por_respondente: Array<{
    respondente: string;
    conversas: Contagem;
    mediana_segundos: number | Ausencia;
    p90_segundos: number | Ausencia;
  }>;
  por_hora: Array<{
    hora: number;
    conversas: Contagem;
    respondidas: Contagem;
    mediana_segundos: number | Ausencia;
  }>;
  avisos: string[];
}

export function montarTempos(bruto: Bruto): RespostaDeTempos {
  const p = new Planilha();
  const total = inteiro(bruto.conversas);
  p.celula("total", total);
  const resp = lista(bruto.por_respondente);
  resp.forEach((r, i) => p.celula(`r${i}`, inteiro(r.n)));
  p.restricao(
    "total",
    resp.map((_, i) => `r${i}`),
  );
  const horas = lista(bruto.por_hora);
  horas.forEach((h, i) => {
    p.celula(`h${i}`, inteiro(h.conversas));
    p.celula(`h${i}.resp`, inteiro(h.respondidas));
    p.celula(`h${i}.sem`, inteiro(h.conversas) - inteiro(h.respondidas));
    p.restricao(`h${i}`, [`h${i}.resp`, `h${i}.sem`]);
  });
  p.restricao(
    "total",
    horas.map((_, i) => `h${i}`),
  );

  return {
    regua: regua("coorte", bruto, ["tempo_de_primeira_resposta"]),
    conversas: p.valor("total"),
    por_respondente: resp.map((r, i) => {
      const n = inteiro(r.n);
      const escondida = p.suprimida(`r${i}`);
      const semResposta = r.respondente === "sem_resposta";
      return {
        respondente: String(r.respondente),
        conversas: p.valor(`r${i}`),
        mediana_segundos: semResposta
          ? ausente("nao_aplicavel", "denominador_zero")
          : escondida
            ? ausente("suprimido", "protecao_de_amostra")
            : percentilProtegido(numeroOuNulo(r.mediana_segundos), n, "p50"),
        p90_segundos: semResposta
          ? ausente("nao_aplicavel", "denominador_zero")
          : escondida
            ? ausente("suprimido", "protecao_de_amostra")
            : percentilProtegido(numeroOuNulo(r.p90_segundos), n, "p90"),
      };
    }),
    por_hora: horas.map((h, i) => ({
      hora: inteiro(h.hora),
      conversas: p.valor(`h${i}`),
      respondidas: p.valor(`h${i}.resp`),
      mediana_segundos: p.suprimida(`h${i}.resp`)
        ? ausente("suprimido", "protecao_de_amostra")
        : percentilProtegido(numeroOuNulo(h.mediana_segundos), inteiro(h.respondidas), "p50"),
    })),
    avisos: avisosDaJanela(bruto),
  };
}

// ─── /followup ──────────────────────────────────────────────────────────────

const DESFECHOS = [
  "convertidas",
  "responderam",
  "esgotadas",
  "pediram_para_sair",
  "passaram_para_humano",
] as const;
const SITUACOES = ["em_andamento", "concluidas", "canceladas", "com_falha"] as const;

export interface RespostaDeFollowup {
  regua: Regua;
  fluxos: Array<
    { fluxo_id: string; fluxo: string | null; inscricoes: Contagem } & Record<
      (typeof SITUACOES)[number],
      Contagem
    > & {
        com_desfecho: Contagem;
        desfechos: Record<(typeof DESFECHOS)[number], Contagem>;
        taxa_de_conversao_entre_com_desfecho: Taxa;
      }
  >;
  fluxos_omitidos: number;
  avisos: string[];
}

export function montarFollowup(bruto: Bruto): RespostaDeFollowup {
  const p = new Planilha();
  const fluxos = lista(bruto.fluxos);
  fluxos.forEach((f, i) => {
    p.celula(`f${i}`, inteiro(f.inscricoes));
    for (const s of SITUACOES) p.celula(`f${i}.${s}`, inteiro(f[s]));
    p.restricao(
      `f${i}`,
      SITUACOES.map((s) => `f${i}.${s}`),
    );
    const d = (f.desfechos ?? {}) as Bruto;
    for (const x of DESFECHOS) p.celula(`f${i}.d.${x}`, inteiro(d[x]));
    p.celula(
      `f${i}.com_desfecho`,
      DESFECHOS.reduce((s, x) => s + inteiro(d[x]), 0),
    );
    p.restricao(
      `f${i}.com_desfecho`,
      DESFECHOS.map((x) => `f${i}.d.${x}`),
    );
  });
  return {
    regua: regua("coorte", bruto, ["followup_por_desfecho"]),
    fluxos: fluxos.map((f, i) => ({
      fluxo_id: String(f.fluxo_id),
      fluxo: f.fluxo === null || f.fluxo === undefined ? null : String(f.fluxo),
      inscricoes: p.valor(`f${i}`),
      em_andamento: p.valor(`f${i}.em_andamento`),
      concluidas: p.valor(`f${i}.concluidas`),
      canceladas: p.valor(`f${i}.canceladas`),
      com_falha: p.valor(`f${i}.com_falha`),
      com_desfecho: p.valor(`f${i}.com_desfecho`),
      desfechos: Object.fromEntries(DESFECHOS.map((x) => [x, p.valor(`f${i}.d.${x}`)])) as Record<
        (typeof DESFECHOS)[number],
        Contagem
      >,
      taxa_de_conversao_entre_com_desfecho: p.taxa(`f${i}.d.convertidas`, [`f${i}.com_desfecho`]),
    })),
    fluxos_omitidos: inteiro(bruto.fluxos_omitidos),
    avisos: avisosDaJanela(bruto),
  };
}

// ─── /pendencias ────────────────────────────────────────────────────────────

const FAIXAS = ["ate_1h", "de_1h_a_4h", "de_4h_a_24h", "mais_de_24h"] as const;

export interface RespostaDePendencias {
  regua: Regua;
  dias_parado: number;
  conversas: {
    abertas: Contagem;
    aguardando_resposta: Contagem;
    faixas_de_espera: Record<(typeof FAIXAS)[number], Contagem>;
  };
  leads_por_etapa: Array<{
    funil_id: string;
    etapa_id: string;
    etapa: string;
    abertos: Contagem;
    parados: Contagem;
    prazo_da_etapa_horas: number | null;
    acima_do_prazo: Contagem | Ausencia;
  }>;
  avisos: string[];
}

export function montarPendencias(bruto: Bruto): RespostaDePendencias {
  const p = new Planilha();
  const c = (bruto.conversas ?? {}) as Bruto;
  p.celula("abertas", inteiro(c.abertas));
  p.celula("aguardando", inteiro(c.aguardando_resposta));
  for (const f of FAIXAS) p.celula(`f.${f}`, inteiro(c[f]));
  p.restricao(
    "aguardando",
    FAIXAS.map((f) => `f.${f}`),
  );
  p.celula("respondidas_ou_sem_mensagem", inteiro(c.abertas) - inteiro(c.aguardando_resposta));
  p.restricao("abertas", ["aguardando", "respondidas_ou_sem_mensagem"]);

  const etapas = lista(bruto.leads_por_etapa);
  etapas.forEach((e, i) => {
    p.celula(`e${i}.abertos`, inteiro(e.abertos));
    p.celula(`e${i}.parados`, inteiro(e.parados));
    if (e.acima_do_prazo !== null && e.acima_do_prazo !== undefined)
      p.celula(`e${i}.acima`, inteiro(e.acima_do_prazo));
  });

  return {
    regua: { ...regua("fotografia", bruto, ["leads_sem_atendimento", "leads_sem_acompanhamento"]) },
    dias_parado: inteiro(bruto.dias_parado),
    conversas: {
      abertas: p.valor("abertas"),
      aguardando_resposta: p.valor("aguardando"),
      faixas_de_espera: Object.fromEntries(FAIXAS.map((f) => [f, p.valor(`f.${f}`)])) as Record<
        (typeof FAIXAS)[number],
        Contagem
      >,
    },
    leads_por_etapa: etapas.map((e, i) => ({
      funil_id: String(e.funil_id),
      etapa_id: String(e.etapa_id),
      etapa: String(e.etapa),
      abertos: p.valor(`e${i}.abertos`),
      parados: p.valor(`e${i}.parados`),
      prazo_da_etapa_horas: numeroOuNulo(e.prazo_da_etapa_horas),
      acima_do_prazo:
        e.acima_do_prazo === null || e.acima_do_prazo === undefined
          ? ausente("indisponivel", "configuracao_ausente")
          : p.valor(`e${i}.acima`),
    })),
    avisos: [],
  };
}

// ─── /matriculas ────────────────────────────────────────────────────────────

const STATUS_DA_PRE = [
  "novas",
  "em_atendimento",
  "matriculas_registradas",
  "desistencias",
] as const;

export interface RespostaDeMatriculas {
  regua: Regua;
  pre_matriculas: Contagem;
  por_status: Record<(typeof STATUS_DA_PRE)[number], Contagem>;
  por_quem_registrou: { agente_de_ia: Contagem; equipe: Contagem };
  matriculas_registradas_manualmente: Contagem;
  matriculas_pagas: Ausencia;
  por_origem_do_lead: Array<{
    origem_do_lead: string;
    pre_matriculas: Contagem;
    matriculas_registradas: Contagem;
  }>;
  observacoes: string[];
  avisos: string[];
}

export function montarMatriculas(bruto: Bruto): RespostaDeMatriculas {
  const p = new Planilha();
  const t = (bruto.total ?? {}) as Bruto;
  p.celula("total", inteiro(t.pre_matriculas));
  for (const s of STATUS_DA_PRE) p.celula(`s.${s}`, inteiro(t[s]));
  p.restricao(
    "total",
    STATUS_DA_PRE.map((s) => `s.${s}`),
  );
  p.celula("agente", inteiro(t.registradas_pelo_agente));
  p.celula("equipe", inteiro(t.registradas_pela_equipe));
  p.restricao("total", ["agente", "equipe"]);
  const origens = lista(bruto.por_origem_do_lead);
  origens.forEach((o, i) => {
    p.celula(`o${i}`, inteiro(o.pre_matriculas));
    p.celula(`o${i}.reg`, inteiro(o.matriculas_registradas));
    p.celula(`o${i}.resto`, inteiro(o.pre_matriculas) - inteiro(o.matriculas_registradas));
    p.restricao(`o${i}`, [`o${i}.reg`, `o${i}.resto`]);
  });
  p.restricao(
    "total",
    origens.map((_, i) => `o${i}`),
  );
  p.restricao(
    "s.matriculas_registradas",
    origens.map((_, i) => `o${i}.reg`),
  );

  return {
    regua: regua("coorte", bruto, ["matriculas_registradas", "matriculas_pagas"]),
    pre_matriculas: p.valor("total"),
    por_status: Object.fromEntries(STATUS_DA_PRE.map((s) => [s, p.valor(`s.${s}`)])) as Record<
      (typeof STATUS_DA_PRE)[number],
      Contagem
    >,
    por_quem_registrou: { agente_de_ia: p.valor("agente"), equipe: p.valor("equipe") },
    matriculas_registradas_manualmente: p.valor("s.matriculas_registradas"),
    matriculas_pagas: ausente("inexistente", "integracao_escolar_inexistente"),
    por_origem_do_lead: origens.map((o, i) => ({
      origem_do_lead: String(o.origem_do_lead),
      pre_matriculas: p.valor(`o${i}`),
      matriculas_registradas: p.valor(`o${i}.reg`),
    })),
    observacoes: [
      "pre_matricula_nao_e_matricula",
      "matricula_registrada_e_marcada_a_mao_pela_equipe_e_nao_comprova_pagamento",
      "lead_ganho_e_evento_purchase_nao_comprovam_pagamento",
      "o_status_e_o_atual_e_a_data_e_a_da_pre_matricula",
    ],
    avisos: avisosDaJanela(bruto),
  };
}

// ─── /saude ─────────────────────────────────────────────────────────────────

export interface DadosDeSaude {
  medido_em: string;
  ultima_mensagem_recebida: { em: string | null; minutos_desde: number | null };
  fila_de_eventos: { pendentes: number; atraso_segundos: number };
  cobertura: {
    janela_dias: number;
    leads_com_origem: Taxa;
    leads_meta_ads_com_ad_id: Taxa;
    leads_meta_ads_com_ctwa_clid: Taxa;
  };
  atribuicao_por_anuncio: { liberada_para_uso: boolean; motivo: string | null };
}

export function montarSaude(bruto: Bruto): DadosDeSaude {
  const p = new Planilha()
    .celula("leads", inteiro(bruto.leads_90d))
    .celula("com_origem", inteiro(bruto.leads_com_origem_90d))
    .celula("meta", inteiro(bruto.leads_meta_ads_90d))
    .celula("meta_ad", inteiro(bruto.leads_meta_ads_com_ad_id_90d))
    .celula("meta_clid", inteiro(bruto.leads_meta_ads_com_ctwa_clid_90d));
  const medido = String(bruto.medido_em);
  const ultima = bruto.ultima_mensagem_recebida ? String(bruto.ultima_mensagem_recebida) : null;
  const fila = (bruto.fila_de_eventos ?? {}) as Bruto;
  return {
    medido_em: medido,
    ultima_mensagem_recebida: {
      em: ultima,
      minutos_desde: ultima
        ? Math.max(0, Math.floor((Date.parse(medido) - Date.parse(ultima)) / 60_000))
        : null,
    },
    fila_de_eventos: {
      pendentes: inteiro(fila.pendentes),
      atraso_segundos: inteiro(fila.atraso_segundos),
    },
    cobertura: {
      janela_dias: inteiro(bruto.janela_de_cobertura_dias),
      leads_com_origem: p.taxa("com_origem", ["leads"]),
      leads_meta_ads_com_ad_id: p.taxa("meta_ad", ["meta"]),
      leads_meta_ads_com_ctwa_clid: p.taxa("meta_clid", ["meta"]),
    },
    atribuicao_por_anuncio: ATRIBUICAO_POR_ANUNCIO_VALIDADA
      ? { liberada_para_uso: true, motivo: null }
      : { liberada_para_uso: false, motivo: "aguardando_validacao_r1" },
  };
}
