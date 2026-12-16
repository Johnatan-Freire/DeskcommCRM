/**
 * Uma medida da API Analytics é um NÚMERO ou uma AUSÊNCIA EXPLICADA.
 *
 * Zero é zero: o evento foi contado e não aconteceu. Ausência é outra coisa, e
 * cada uma tem o seu nome, para que nenhum consumidor some "sem dado" como se
 * fosse "nada aconteceu":
 *
 *  - `suprimido`     — havia dado, mas a amostra é menor que k, ou a célula foi
 *                      escondida para que uma vizinha pequena não fosse deduzida
 *                      por subtração (supressão complementar). As duas saem com
 *                      o MESMO motivo de propósito: motivos distintos diriam ao
 *                      consumidor quais células escondidas têm k ou mais;
 *  - `indisponivel`  — a fonte existe, mas não pôde ser lida agora, ou o cálculo
 *                      ainda não foi implementado (`fonte_nao_implementada`);
 *  - `inexistente`   — o produto não registra este dado (ex.: matrícula paga);
 *  - `nao_aplicavel` — a conta não tem sentido (denominador zero).
 *
 * As funções de proteção ficam aqui, e não espalhadas pelos endpoints, para
 * que o piso k seja o mesmo em todos — e nunca menor que 5 nesta versão (D5).
 */

/** Piso da supressão de amostra pequena nesta versão (decisão D5). Não configurável para baixo. */
export const K_MINIMO = 5;

export type Disponibilidade = "suprimido" | "indisponivel" | "inexistente" | "nao_aplicavel";

export type MotivoDaAusencia =
  | "protecao_de_amostra"
  | "fonte_nao_implementada"
  | "denominador_zero"
  | "configuracao_ausente"
  | "aguardando_validacao_r1"
  | "integracao_escolar_inexistente";

export const MOTIVOS_DA_AUSENCIA: readonly MotivoDaAusencia[] = [
  "protecao_de_amostra",
  "fonte_nao_implementada",
  "denominador_zero",
  "configuracao_ausente",
  "aguardando_validacao_r1",
  "integracao_escolar_inexistente",
];

export interface Ausencia {
  valor: null;
  disponibilidade: Disponibilidade;
  motivo: MotivoDaAusencia;
}

export type Contagem = number | Ausencia;

export type Taxa = { valor: number; n: number } | Ausencia;

export function ausente(disponibilidade: Disponibilidade, motivo: MotivoDaAusencia): Ausencia {
  return { valor: null, disponibilidade, motivo };
}

/** k efetivo: o pedido, mas nunca abaixo do piso. */
export function kEfetivo(k?: number): number {
  return Math.max(K_MINIMO, Math.floor(k ?? K_MINIMO));
}

/**
 * Contagem com supressão: 1 a k−1 viram `suprimido`. Zero é mostrado — contar
 * zero não expõe ninguém —, e negativo ou não-inteiro é defeito de quem chamou.
 */
export function contagemProtegida(n: number, k?: number): Contagem {
  if (!Number.isInteger(n) || n < 0) throw new RangeError(`contagem inválida: ${n}`);
  if (n > 0 && n < kEfetivo(k)) return ausente("suprimido", "protecao_de_amostra");
  return n;
}

/**
 * Taxa com supressão pelo DENOMINADOR: denominador zero não é taxa zero
 * (`nao_aplicavel`), e denominador menor que k é suprimido — uma taxa de 1/2
 * revela tanto quanto a contagem 1.
 */
export function taxaProtegida(numerador: number, denominador: number, k?: number): Taxa {
  if (denominador === 0) return ausente("nao_aplicavel", "denominador_zero");
  if (denominador < kEfetivo(k)) return ausente("suprimido", "protecao_de_amostra");
  return { valor: Math.round((numerador / denominador) * 10_000) / 10_000, n: denominador };
}

/** Amostra mínima de cada percentil. p90 com poucas medidas é o maior valor individual. */
export const AMOSTRA_MINIMA_DO_PERCENTIL = { p50: K_MINIMO, p90: 20 } as const;

/** Percentil só sai com amostra suficiente; valor ausente na fonte é indisponível. */
export function percentilProtegido(
  valor: number | null | undefined,
  n: number,
  qual: keyof typeof AMOSTRA_MINIMA_DO_PERCENTIL,
): number | Ausencia {
  if (n === 0) return ausente("nao_aplicavel", "denominador_zero");
  if (n < AMOSTRA_MINIMA_DO_PERCENTIL[qual]) return ausente("suprimido", "protecao_de_amostra");
  if (valor === null || valor === undefined || !Number.isFinite(valor)) {
    return ausente("indisponivel", "fonte_nao_implementada");
  }
  return valor;
}

/**
 * SUPRESSÃO PRIMÁRIA E COMPLEMENTAR NUMA TABELA DE CONTAGENS.
 *
 * Suprimir a célula pequena não basta quando a resposta também publica o total:
 * `total − (soma das outras)` devolve exatamente o número escondido. Por isso
 * cada resposta declara as suas RESTRIÇÕES — "esta célula é a soma destas" — e
 * o motor esconde mais células até que nenhuma restrição tenha exatamente UMA
 * célula escondida (com uma só, a conta acima a revela).
 *
 * Regras:
 *  1. Primária: 1 a k−1 é suprimido. Zero aparece (contar zero não expõe ninguém).
 *  2. Complementar: numa restrição com exatamente uma célula suprimida, esconde
 *     a MENOR outra parte não nula ainda visível; sem parte não nula disponível,
 *     esconde o total. Repete até estabilizar (cada passo só acrescenta, então
 *     termina).
 *  3. Uma restrição pode declarar um total que a resposta NÃO publica, mas que
 *     outro endpoint publica (ex.: o total de leads de /leads, que é a soma dos
 *     funis de /funil). Declarar é conservador: protege contra a subtração entre
 *     respostas diferentes.
 *
 * O que NÃO garante: anonimização absoluta. Várias consultas com períodos e
 * filtros que se sobrepõem podem, por diferença, isolar células pequenas que
 * cada resposta sozinha esconde. A API reduz essa superfície (dias inteiros,
 * filtros fechados, um agrupamento por vez, cota e auditoria de toda leitura),
 * mas não a elimina — e o contrato diz isso.
 */
export interface Restricao {
  total: string;
  partes: readonly string[];
}

export class Planilha {
  private readonly valores = new Map<string, number>();
  private readonly restricoes: Restricao[] = [];
  private suprimidas: Set<string> | null = null;

  constructor(private readonly k: number = K_MINIMO) {}

  celula(id: string, n: number): this {
    if (!Number.isInteger(n) || n < 0) throw new RangeError(`contagem inválida em ${id}: ${n}`);
    if (this.valores.has(id)) throw new Error(`célula repetida: ${id}`);
    this.valores.set(id, n);
    this.suprimidas = null;
    return this;
  }

  /** Declara `total = soma(partes)`. Total ausente da planilha é um total publicado alhures. */
  restricao(total: string, partes: readonly string[]): this {
    if (!this.valores.has(total)) this.valores.set(total, partes.reduce((s, p) => s + this.n(p), 0));
    this.restricoes.push({ total, partes });
    this.suprimidas = null;
    return this;
  }

  private n(id: string): number {
    const v = this.valores.get(id);
    if (v === undefined) throw new Error(`célula desconhecida: ${id}`);
    return v;
  }

  private calcular(): Set<string> {
    const k = kEfetivo(this.k);
    const s = new Set<string>();
    for (const [id, n] of this.valores) if (n > 0 && n < k) s.add(id);
    let mudou = true;
    while (mudou) {
      mudou = false;
      for (const r of this.restricoes) {
        const membros = [r.total, ...r.partes];
        const escondidas = membros.filter((m) => s.has(m));
        if (escondidas.length !== 1) continue;
        const candidatas = r.partes
          .filter((p) => !s.has(p) && this.n(p) > 0)
          .sort((a, b) => this.n(a) - this.n(b) || a.localeCompare(b));
        const alvo = candidatas[0] ?? (s.has(r.total) ? undefined : r.total);
        if (alvo !== undefined) {
          s.add(alvo);
          mudou = true;
        }
      }
    }
    return s;
  }

  suprimida(id: string): boolean {
    this.suprimidas ??= this.calcular();
    return this.suprimidas.has(id);
  }

  valor(id: string): Contagem {
    const n = this.n(id);
    return this.suprimida(id) ? ausente("suprimido", "protecao_de_amostra") : n;
  }

  /**
   * Taxa entre células da planilha. Se o numerador ou qualquer parcela do
   * denominador estiver escondida, a taxa também fica — senão `taxa × n`
   * devolveria o número escondido.
   */
  taxa(numerador: string, denominador: readonly string[]): Taxa {
    const den = denominador.reduce((s, id) => s + this.n(id), 0);
    if (den === 0) return ausente("nao_aplicavel", "denominador_zero");
    if (this.suprimida(numerador) || denominador.some((id) => this.suprimida(id))) {
      return ausente("suprimido", "protecao_de_amostra");
    }
    return taxaProtegida(this.n(numerador), den, this.k);
  }

  /** Valor monetário que acompanha uma contagem: some junto com ela. */
  acompanha(id: string, valor: number): number | Ausencia {
    return this.suprimida(id) ? ausente("suprimido", "protecao_de_amostra") : valor;
  }
}
