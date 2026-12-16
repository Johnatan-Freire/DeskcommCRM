/**
 * Uma medida da API Analytics é um NÚMERO ou uma AUSÊNCIA EXPLICADA.
 *
 * Zero é zero: o evento foi contado e não aconteceu. Ausência é outra coisa, e
 * cada uma tem o seu nome, para que nenhum consumidor some "sem dado" como se
 * fosse "nada aconteceu":
 *
 *  - `suprimido`     — havia dado, mas a amostra é menor que k (reidentificação);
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
  | "amostra_menor_que_k"
  | "sem_eventos_no_periodo"
  | "fonte_nao_implementada"
  | "denominador_zero"
  | "fora_da_retencao";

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
  if (n > 0 && n < kEfetivo(k)) return ausente("suprimido", "amostra_menor_que_k");
  return n;
}

/**
 * Taxa com supressão pelo DENOMINADOR: denominador zero não é taxa zero
 * (`nao_aplicavel`), e denominador menor que k é suprimido — uma taxa de 1/2
 * revela tanto quanto a contagem 1.
 */
export function taxaProtegida(numerador: number, denominador: number, k?: number): Taxa {
  if (denominador === 0) return ausente("nao_aplicavel", "denominador_zero");
  if (denominador < kEfetivo(k)) return ausente("suprimido", "amostra_menor_que_k");
  return { valor: Math.round((numerador / denominador) * 10_000) / 10_000, n: denominador };
}
