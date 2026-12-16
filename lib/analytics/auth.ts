/**
 * Quem pode ler `/api/v1/analytics/*` — só um token de analytics, e só pelo header.
 *
 * Diferenças deliberadas para `lib/api/auth-dual.ts`:
 *
 *  - NÃO aceita sessão de navegador. A API é de integração; sem bearer é 401,
 *    mesmo com cookie válido.
 *  - Exige a FINALIDADE analytics (`resolveApiToken(…, { finalidade: "analytics" })`):
 *    token comum, token misto ou token sem prazo de até 90 dias recebem 403.
 *  - Não deriva papel. `role:*` nem pode existir num token de analytics, e o
 *    que autoriza cada endpoint é o escopo `analytics:<dominio>`.
 *  - Credencial em query string é recusada (400) em vez de ignorada: quem a pôs
 *    lá já a vazou para os logs do proxy e precisa saber.
 *
 * O teto de falhas de token (`lib/auth/rate-limit.ts`) é o mesmo do MCP: o
 * chute custa igual por qualquer porta.
 */
import type { NextRequest } from "next/server";

import { fail } from "@/lib/api/wrappers";
import type { EscopoDeAnalytics } from "@/lib/auth/escopos-de-token";
import { registrarFalhaDeToken, tokenFailureLimited } from "@/lib/auth/rate-limit";
import { ApiTokenError, extractBearer, resolveApiToken } from "@/lib/mcp/auth";

export type AuthAnalytics =
  | {
      ok: true;
      organizationId: string;
      apiTokenId: string;
      escopos: EscopoDeAnalytics[];
      expiraEm: string | null;
    }
  | { ok: false; response: Response; tokenId?: string; organizationId?: string };

/** Nomes de parâmetro que denunciam credencial na URL. */
const CREDENCIAL_NA_QUERY = /^(access_?token|token|api_?key|apikey|key|authorization|bearer|secret)$/i;

export function credencialNaQuery(url: URL): boolean {
  for (const [nome, valor] of url.searchParams) {
    if (CREDENCIAL_NA_QUERY.test(nome) || valor.trim().startsWith("dsk_")) return true;
  }
  return false;
}

export async function resolverTokenDeAnalytics(
  req: NextRequest,
  { requestId, escopo }: { requestId: string; escopo: EscopoDeAnalytics | null },
): Promise<AuthAnalytics> {
  if (credencialNaQuery(new URL(req.url))) {
    return {
      ok: false,
      response: fail(
        "auth_in_query_forbidden",
        "Send the token only in the Authorization header. A token placed in the URL must be considered leaked: revoke it.",
        400,
        { requestId },
      ),
    };
  }

  const plaintext = extractBearer(req.headers.get("authorization"));
  if (!plaintext) {
    await registrarFalhaDeToken(null);
    return {
      ok: false,
      response: fail(
        "unauthenticated",
        "This API accepts only `Authorization: Bearer dsk_…` with an analytics token.",
        401,
        { requestId },
      ),
    };
  }

  if (await tokenFailureLimited(plaintext)) {
    return {
      ok: false,
      response: fail("rate_limited", "Too many failed token attempts. Wait a few minutes.", 429, {
        requestId,
        headers: { "Retry-After": "300" },
      }),
    };
  }

  let token;
  try {
    token = await resolveApiToken(plaintext, { finalidade: "analytics" });
  } catch (err) {
    if (!(err instanceof ApiTokenError)) throw err;
    switch (err.reason) {
      case "malformed":
      case "not_found":
        await registrarFalhaDeToken(plaintext, { contaNoIp: true });
        return { ok: false, response: fail("unauthenticated", "Token not recognized.", 401, { requestId }) };
      case "revoked":
        await registrarFalhaDeToken(plaintext, { contaNoIp: false });
        return { ok: false, response: fail("token_revoked", "Token revoked.", 401, { requestId }) };
      case "expired":
        await registrarFalhaDeToken(plaintext, { contaNoIp: false });
        return { ok: false, response: fail("token_expired", "Token expired.", 401, { requestId }) };
      case "finalidade_incompativel":
        return {
          ok: false,
          response: fail("token_finalidade_incompativel", err.message, 403, { requestId }),
        };
      case "lookup_failed":
        return {
          ok: false,
          response: fail("internal_error", "Token lookup failed.", 500, { requestId }),
        };
    }
  }

  const escopos = token.scopes as EscopoDeAnalytics[];
  if (escopo && !escopos.includes(escopo)) {
    return {
      ok: false,
      tokenId: token.id,
      organizationId: token.organizationId,
      response: fail("forbidden", `Token missing required scope '${escopo}'.`, 403, { requestId }),
    };
  }

  return {
    ok: true,
    organizationId: token.organizationId,
    apiTokenId: token.id,
    escopos,
    expiraEm: token.expiresAt,
  };
}
