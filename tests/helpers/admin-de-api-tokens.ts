/**
 * Dublê do admin client que SÓ conhece `api_tokens` — e registra o resto.
 *
 * Serve às suítes de finalidade de token (DSK-INT-02): um token de analytics
 * apresentado a uma porta comum tem de ser recusado ANTES de qualquer efeito, e
 * o jeito de provar isso sem banco é contar o que a rota tentou tocar. Toda
 * tabela que não seja `api_tokens` vai para `acessosInesperados`, e toda
 * chamada a `rpc` também; o teste exige as duas listas vazias.
 *
 * O lookup é pelo HASH, como o real: o dublê guarda as linhas indexadas por
 * `\x<sha256 hex>` e responde ao `.eq("token_hash", …)`.
 */
import { createHash } from "node:crypto";

export interface LinhaDeToken {
  id: string;
  organization_id: string;
  scopes: string[];
  revoked_at: string | null;
  expires_at: string | null;
  created_by: string;
  created_at: string;
}

export interface RegistroDoAdmin {
  acessosInesperados: string[];
  usosRegistrados: string[];
}

export function hashDoToken(plaintext: string): string {
  return `\\x${createHash("sha256").update(plaintext).digest("hex")}`;
}

export function criarAdminDeTokens(tokens: Map<string, LinhaDeToken>, reg: RegistroDoAdmin) {
  const porHash = () => {
    const m = new Map<string, LinhaDeToken>();
    for (const [plain, linha] of tokens) m.set(hashDoToken(plain), linha);
    return m;
  };
  const inesperado = (nome: string) => {
    reg.acessosInesperados.push(nome);
    // Um builder que aceita qualquer encadeamento e nunca resolve com dado:
    // a rota que chegou até aqui já violou o contrato, e o teste reprova pela
    // lista, não por uma exceção que a rota poderia engolir.
    const builder: Record<string, unknown> = new Proxy(
      {},
      {
        get: (_alvo, prop) => {
          if (prop === "then") {
            return (resolver: (v: unknown) => unknown) => resolver({ data: null, error: { message: "inesperado" } });
          }
          return () => builder;
        },
      },
    );
    return builder;
  };
  return {
    from(tabela: string) {
      if (tabela !== "api_tokens") return inesperado(`from:${tabela}`);
      return {
        select() {
          let hash: string | undefined;
          const c: Record<string, unknown> = {};
          c.eq = (coluna: string, valor: unknown) => {
            if (coluna === "token_hash") hash = String(valor);
            return c;
          };
          c.maybeSingle = async () => ({ data: (hash && porHash().get(hash)) ?? null, error: null });
          return c;
        },
        update(valores: Record<string, unknown>) {
          const c: Record<string, unknown> = {};
          c.eq = (coluna: string, valor: unknown) => {
            if (coluna === "id" && "last_used_at" in valores) reg.usosRegistrados.push(String(valor));
            return c;
          };
          c.then = (resolver: (v: unknown) => unknown) => resolver({ error: null });
          return c;
        },
        insert: () => inesperado("insert:api_tokens"),
        delete: () => inesperado("delete:api_tokens"),
      };
    },
    rpc(nome: string) {
      return inesperado(`rpc:${nome}`);
    },
    storage: { from: (b: string) => inesperado(`storage:${b}`) },
    auth: { getUser: async () => ({ data: { user: null }, error: null }) },
  };
}

const UM_DIA = 86_400_000;

/** Linha de token viva, criada agora, com a validade pedida em dias (`null` = sem validade). */
export function linhaDeToken(
  patch: Partial<LinhaDeToken> & { id: string; organization_id: string; scopes: string[] },
  validadeDias: number | null = 30,
): LinhaDeToken {
  const criado = Date.now() - 1000;
  return {
    revoked_at: null,
    expires_at: validadeDias === null ? null : new Date(criado + validadeDias * UM_DIA).toISOString(),
    created_by: "cccccccc-3333-4333-8333-333333333333",
    created_at: new Date(criado).toISOString(),
    ...patch,
  };
}
