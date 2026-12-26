import { auditar, type PassoAuditavel } from "./auditor";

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
 *  4. EXATA (0.3.0): a decisão é do auditor (`lib/analytics/auditor.ts`), que
 *     vê o que as regras 1 e 2 não veem — duas restrições combinadas, e os
 *     passos anteriores do mesmo mês. Nenhuma célula de 1 a k−1 fica deduzível
 *     por qualquer combinação de somas e subtrações do que sai à mostra. A
 *     regra 2 continua sendo o caso mais comum do que ele faz.
 *  5. Falha fechada: se não houver mais o que esconder e ainda houver
 *     vazamento, a resposta inteira sai `suprimido`.
 *
 * O que NÃO garante: anonimização absoluta. Dentro da 0.3.0 as janelas são
 * canônicas (um mês do calendário, cortado em blocos fechados — ver
 * `lib/analytics/janela-canonica.ts`) e as publicações anteriores da mesma
 * janela entram como restrição; o que sobra está escrito em `/definicoes`
 * (o número de uma coorte muda com o tempo, e duas leituras em dias diferentes
 * do mesmo mês podem diferir por um encerramento).
 */
export interface Restricao {
  total: string;
  partes: readonly string[];
}

export interface OpcoesDaPlanilha {
  /**
   * Decisão já tomada pelo auditor para esta resposta (chaves escondidas), quando
   * ela é o último passo de uma sequência (`calcularEmPassos`). Ausente, a
   * planilha audita a si mesma, sozinha.
   */
  decisao?: { escondidas: ReadonlySet<string>; inviavel: boolean };
  /** Recebe a estrutura (valores, restrições) para a auditoria da sequência. */
  capturar?: (estrutura: PassoAuditavel) => void;
}

export class Planilha {
  private readonly valores = new Map<string, number>();
  private readonly chaves = new Map<string, string>();
  private readonly implicitas = new Set<string>();
  private readonly ocultas = new Set<string>();
  private readonly restricoes: Restricao[] = [];
  private escondidas: Set<string> | null = null;
  private inviavel = false;
  private readonly k: number;
  private readonly opcoes: OpcoesDaPlanilha;

  constructor(k: number = K_MINIMO, opcoes: OpcoesDaPlanilha = {}) {
    this.k = k;
    this.opcoes = opcoes;
  }

  /** `chave` = nome ESTÁVEL entre respostas (padrão: o próprio id). */
  celula(id: string, n: number, chave: string = id): this {
    if (!Number.isInteger(n) || n < 0) throw new RangeError(`contagem inválida em ${id}: ${n}`);
    if (this.valores.has(id)) throw new Error(`célula repetida: ${id}`);
    for (const [outro, c] of this.chaves) if (c === chave) throw new Error(`chave repetida: ${chave} (${outro}, ${id})`);
    this.valores.set(id, n);
    this.chaves.set(id, chave);
    this.escondidas = null;
    return this;
  }

  /**
   * Declara `total = soma(partes)`. Total ausente da planilha é um total publicado alhures.
   *
   * `incompleta`: a lista de partes pode ter sido CORTADA pelo banco (top-N sem
   * linha de "outros"). Aí a soma é falsa — e `total − soma das partes` é o
   * resto cortado, que pode ser de 1 a 4. A relação não é declarada (o auditor
   * não pode raciocinar com uma identidade falsa) e as partes nunca saem.
   */
  restricao(total: string, partes: readonly string[], opcoes: { incompleta?: boolean } = {}): this {
    if (opcoes.incompleta) {
      for (const p of partes) this.ocultar(p);
      return this;
    }
    if (!this.valores.has(total)) {
      this.valores.set(total, partes.reduce((s, p) => s + this.n(p), 0));
      this.chaves.set(total, total);
      this.implicitas.add(total);
    }
    this.restricoes.push({ total, partes });
    this.escondidas = null;
    return this;
  }

  /** A célula nunca sai, decida o auditor o que decidir. */
  ocultar(id: string): this {
    this.n(id);
    this.ocultas.add(id);
    this.escondidas = null;
    return this;
  }

  /** Falha fechada: nenhuma célula da planilha sai. */
  ocultarTodas(): this {
    for (const id of this.valores.keys()) this.ocultas.add(id);
    this.escondidas = null;
    return this;
  }

  private n(id: string): number {
    const v = this.valores.get(id);
    if (v === undefined) throw new Error(`célula desconhecida: ${id}`);
    return v;
  }

  /** A planilha como o auditor a vê: tudo por CHAVE. */
  estrutura(): PassoAuditavel {
    const ch = (id: string) => this.chaves.get(id)!;
    return {
      valores: new Map([...this.valores].map(([id, n]) => [ch(id), n])),
      restricoes: this.restricoes.map((r) => ({ total: ch(r.total), partes: r.partes.map(ch) })),
      implicitas: new Set([...this.implicitas].map(ch)),
      ocultas: new Set([...this.ocultas].map(ch)),
    };
  }

  private estado(): Set<string> {
    if (this.escondidas) return this.escondidas;
    const d = this.opcoes.decisao ?? (() => {
      const r = auditar([this.estrutura()], { k: kEfetivo(this.k) });
      return { escondidas: r.escondidas[0]!, inviavel: r.inviavel };
    })();
    this.inviavel = d.inviavel;
    this.escondidas = new Set(
      [...this.chaves].filter(([id, c]) => d.escondidas.has(c) || this.ocultas.has(id)).map(([id]) => id),
    );
    return this.escondidas;
  }

  suprimida(id: string): boolean {
    if (!this.valores.has(id)) throw new Error(`célula desconhecida: ${id}`);
    const s = this.estado();
    return this.inviavel || s.has(id);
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

  /** Entrega a estrutura a quem pediu (`opcoes.capturar`). Chamada pelo montador ao fim. */
  publicar(): void {
    this.opcoes.capturar?.(this.estrutura());
  }
}
