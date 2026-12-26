/**
 * O armazenamento compartilhado da API Analytics: contador de cota e cache.
 *
 * É o MESMO Redis do resto do produto (`redisCompartilhado`), mas com uma
 * política diferente: aqui não existe fallback em memória. Sem armazenamento
 * compartilhado, o contador por processo deixaria a leitura analítica sem teto
 * real (cada réplica, e cada reinício, zera a conta) — e leitura analítica é o
 * tipo de carga que disputa o banco com o atendimento. Quem decide o que fazer
 * com `null` é `lib/analytics/limite.ts`, que responde 503.
 *
 * Interface pequena de propósito: os testes trocam o armazém inteiro por um
 * dublê em memória, sem simular o SDK do Upstash.
 */
import { redisCompartilhado } from "@/lib/ai/dispatcher/rate-limit";

export interface Armazem {
  /** Soma `custo` à chave e devolve o total. A chave nasce com validade `ttlSeg`. */
  incrementar(chave: string, custo: number, ttlSeg: number): Promise<number>;
  ler(chave: string): Promise<string | null>;
  gravar(chave: string, valor: string, ttlSeg: number): Promise<void>;
}

export function obterArmazem(): Armazem | null {
  const redis = redisCompartilhado();
  if (!redis) return null;
  return {
    async incrementar(chave, custo, ttlSeg) {
      const total = await redis.incrby(chave, custo);
      // Só quem CRIOU a chave arma a validade: a chave embute a janela, então
      // re-armar a cada chamada só estenderia uma janela que já está acabando.
      if (total === custo) await redis.expire(chave, ttlSeg);
      return total;
    },
    async ler(chave) {
      const valor = await redis.get<string | Record<string, unknown>>(chave);
      if (valor == null) return null;
      // O SDK do Upstash desserializa JSON sozinho; devolvemos sempre texto.
      return typeof valor === "string" ? valor : JSON.stringify(valor);
    },
    async gravar(chave, valor, ttlSeg) {
      await redis.set(chave, valor, { ex: ttlSeg });
    },
  };
}
