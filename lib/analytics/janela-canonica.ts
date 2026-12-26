/**
 * JANELAS CANÔNICAS (contrato 0.3.0) — o que impede a diferença entre consultas.
 *
 * A 0.2.0 aceitava qualquer `[de, ate)` de 1 a 366 dias. Com isso, duas
 * consultas que diferem por um dia (`[d, d+31)` menos `[d+1, d+31)`) entregam o
 * número daquele dia — inclusive quando ele é 1 a 4 e cada resposta, sozinha, o
 * esconderia. A supressão complementar protege DENTRO de uma resposta; nada
 * protegia ENTRE respostas.
 *
 * Regras desta versão:
 *
 *  1. Toda janela é UM mês do calendário: `de` = dia 1, `ate` = dia 1 do mês
 *     seguinte. Sem os dois, vale o mês corrente (ou o anterior, se o corrente
 *     ainda não tem bloco fechado). Não há janela de vários meses: quem quer
 *     três meses pede os três, e soma só o que saiu à mostra.
 *
 *  2. O mês é cortado em BLOCOS FIXOS: dias 1–15 e 16–fim (quinzenas). O mês
 *     corrente sai só até o fim do último bloco FECHADO — nunca "até hoje",
 *     porque um total que cresce todo dia entrega, pela diferença de um dia
 *     para o outro, o número de cada dia.
 *
 *  3. Bloco fechado é bloco cujo dia seguinte já começou em QUALQUER fuso
 *     (UTC−12). Assim a regra não depende de ler o fuso da organização: no
 *     pior caso (São Paulo) o bloco é liberado até 9 horas depois da meia-noite.
 *
 *  4. Cada recorte publicado do mês (até o dia 15 e o mês inteiro) é um
 *     PASSO. A resposta de um passo é decidida pelo auditor exato
 *     (`auditor.ts`), levando em conta tudo o que os passos anteriores do mesmo
 *     mês publicaram: se alguma combinação de números à mostra revelaria um
 *     número de 1 a k−1, a célula do passo novo é escondida. Os passos são recalculados a cada
 *     chamada, na ordem, a partir dos dados — não há memória a guardar.
 *
 *  5. Meses que fecharam ANTES de a API ter sido ligada com dados reais nunca
 *     tiveram passo parcial publicado; para eles só o mês inteiro conta. Esse
 *     marco é `ANALYTICS_PASSOS_DESDE` (`AAAA-MM`). Vazia, TODO mês é tratado
 *     como se os passos tivessem saído — mais supressão, nunca menos.
 */
import { ErroDaFonte } from "./banco";
import { auditar, type PassoAuditavel } from "./auditor";
import { K_MINIMO, type OpcoesDaPlanilha } from "./medida";

/** Último dia (exclusivo) de cada bloco, como dia do mês; o último bloco vai até o fim. */
/**
 * Quinzenas, e não semanas: medido com volumes de uma escola (~200 leads/mês),
 * blocos de 7 dias deixavam só ~20% dos totais do mês à mostra — o acréscimo
 * semanal de um status costuma ser de 1 a 4, e a diferença entre dois passos o
 * revelaria. Com quinzenas, ≥ 90% (teste `analytics-inferencia-entre-consultas`).
 */
export const FRONTEIRAS_DOS_BLOCOS = [16] as const;

const DIA = /^(\d{4})-(\d{2})-(\d{2})$/;

function iso(ano: number, mes: number, dia: number): string {
  return new Date(Date.UTC(ano, mes - 1, dia)).toISOString().slice(0, 10);
}

function primeiroDoMesSeguinte(mes: string): string {
  const [a, m] = mes.split("-").map(Number) as [number, number];
  return iso(a, m + 1, 1);
}

function primeiroDoMesAnterior(mes: string): string {
  const [a, m] = mes.split("-").map(Number) as [number, number];
  return iso(a, m - 1, 1);
}

/** A data que já começou em todos os fusos: a de UTC−12. */
export function diaJaComecadoEmTodoFuso(agora: Date): string {
  return new Date(agora.getTime() - 12 * 3_600_000).toISOString().slice(0, 10);
}

export interface Bloco {
  /** Primeiro dia do bloco. */
  de: string;
  /** Dia seguinte ao último (exclusivo). */
  ate: string;
}

export interface JanelaCanonica {
  /** Primeiro dia do mês. */
  mes: string;
  de: string;
  /** Fim EFETIVO (exclusivo): o fim do último bloco fechado. */
  ate: string;
  /** Fim do mês do calendário (exclusivo). */
  fimDoMes: string;
  /** O mês ainda não terminou: a resposta vai só até o último bloco fechado. */
  parcial: boolean;
  /** Blocos fechados, em ordem. */
  blocos: Bloco[];
  /**
   * Os passos a calcular, em ordem: o `ate` de cada recorte publicado. O último
   * é sempre `ate`. Mês anterior ao marco tem um passo só.
   */
  passos: string[];
}

function blocosDoMes(mes: string): Bloco[] {
  const [a, m] = mes.split("-").map(Number) as [number, number];
  const cortes = [mes, ...FRONTEIRAS_DOS_BLOCOS.map((d) => iso(a, m, d)), primeiroDoMesSeguinte(mes)];
  return cortes.slice(0, -1).map((de, i) => ({ de, ate: cortes[i + 1]! }));
}

/** Lê `AAAA-MM`; inválido ou vazio = sem marco (conservador). */
export function lerMarcoDosPassos(bruto: string | undefined): string | null {
  const v = (bruto ?? "").trim();
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(v)) return null;
  return `${v}-01`;
}

function erro(motivo: string): never {
  throw new ErroDaFonte("parametro", motivo);
}

/**
 * Validação ESTÁTICA (sem relógio) da forma da janela: os dois ou nenhum, `de`
 * no dia 1, `ate` no dia 1 do mês seguinte. Devolve o motivo ou `null`.
 */
export function motivoDeJanelaInvalida(de?: string, ate?: string): string | null {
  if (de === undefined && ate === undefined) return null;
  if (de === undefined || ate === undefined) return "informe_de_e_ate_juntos";
  if (!DIA.test(de) || !DIA.test(ate)) return "data_invalida";
  if (!de.endsWith("-01") || !ate.endsWith("-01")) return "janela_nao_canonica";
  if (primeiroDoMesSeguinte(de) !== ate) return "janela_nao_canonica";
  return null;
}

/**
 * Resolve a janela com o relógio. Erros saem como `ErroDaFonte("parametro")`,
 * que o pipeline transforma em 400 com o motivo.
 */
export function resolverJanela(
  pedido: { de?: string; ate?: string },
  agora: Date,
  marco: string | null = lerMarcoDosPassos(process.env.ANALYTICS_PASSOS_DESDE),
  modo: "mes_em_curso_em_blocos" | "so_mes_fechado" = "mes_em_curso_em_blocos",
): JanelaCanonica {
  const invalida = motivoDeJanelaInvalida(pedido.de, pedido.ate);
  if (invalida) erro(invalida);

  const comecado = diaJaComecadoEmTodoFuso(agora);
  const mesCorrente = `${comecado.slice(0, 7)}-01`;

  let mes: string;
  if (pedido.de) {
    mes = pedido.de;
    if (mes > mesCorrente) erro("periodo_futuro");
    if (modo === "so_mes_fechado" && primeiroDoMesSeguinte(mes) > comecado)
      erro("mes_em_curso_so_em_leads_e_matriculas");
  } else {
    mes = mesCorrente;
    // Mês corrente ainda sem bloco fechado (ou endpoint só de mês fechado): o mês anterior.
    if (modo === "so_mes_fechado" || blocosDoMes(mes).every((b) => b.ate > comecado))
      mes = primeiroDoMesAnterior(mes);
  }

  const fimDoMes = primeiroDoMesSeguinte(mes);
  const blocos = blocosDoMes(mes).filter((b) => b.ate <= comecado);
  if (blocos.length === 0) erro("mes_corrente_sem_bloco_fechado");
  const ate = blocos[blocos.length - 1]!.ate;

  // Mês só de mês fechado nunca teve passo parcial publicado; mês fechado antes
  // do marco também não.
  const antesDoMarco = marco !== null && fimDoMes <= marco;
  const passos = antesDoMarco || modo === "so_mes_fechado" ? [ate] : blocos.map((b) => b.ate);

  return { mes, de: mes, ate, fimDoMes, parcial: ate < fimDoMes, blocos, passos };
}

// ─── Passos ─────────────────────────────────────────────────────────────────

/**
 * Lê cada passo UMA vez, audita a sequência inteira (`lib/analytics/auditor.ts`)
 * e monta a resposta do ÚLTIMO passo com a decisão. `montar` tem de repassar
 * `protecao` à planilha (e a planilha chama `capturar` ao publicar).
 */
export async function calcularEmPassos<B, R>(
  janela: JanelaCanonica,
  ler: (ate: string) => Promise<B>,
  montar: (bruto: B, protecao: OpcoesDaPlanilha, ate: string) => R,
  opcoes: { blocoDaChave?: (chave: string) => number | null } = {},
): Promise<R> {
  const brutos: B[] = [];
  const estruturas: PassoAuditavel[] = [];
  for (const ate of janela.passos) {
    const bruto = await ler(ate);
    brutos.push(bruto);
    let estrutura: PassoAuditavel | undefined;
    montar(bruto, { decisao: { escondidas: new Set(), inviavel: false }, capturar: (e) => (estrutura = e) }, ate);
    if (!estrutura) throw new Error("montador não publicou a planilha (falta p.publicar())");
    estruturas.push(estrutura);
  }
  const d = auditar(estruturas, { k: K_MINIMO, blocoDaChave: opcoes.blocoDaChave });
  const ultimo = janela.passos.length - 1;
  return montar(
    brutos[ultimo]!,
    { decisao: { escondidas: d.escondidas[ultimo]!, inviavel: d.inviavel } },
    janela.passos[ultimo]!,
  );
}

/** Aviso que acompanha a resposta de um mês ainda em curso. */
export function avisosDaJanelaCanonica(janela: JanelaCanonica): string[] {
  return janela.parcial ? ["mes_em_curso_ate_o_ultimo_bloco_fechado"] : [];
}

/**
 * Soma a série DIÁRIA de `/leads` nos blocos fechados. Cada linha de saída leva
 * `periodo` (início do bloco) e `fim` (exclusivo).
 */
export function somarEmBlocos(
  serieDiaria: ReadonlyArray<Record<string, unknown>>,
  blocos: readonly Bloco[],
  campos: readonly string[],
): Array<Record<string, unknown>> {
  return blocos.map((b) => {
    const linha: Record<string, unknown> = { periodo: b.de, fim: b.ate };
    for (const c of campos) linha[c] = 0;
    for (const d of serieDiaria) {
      const dia = String(d.periodo);
      if (dia < b.de || dia >= b.ate) continue;
      for (const c of campos) linha[c] = (linha[c] as number) + Math.max(0, Math.round(Number(d[c]) || 0));
    }
    return linha;
  });
}
