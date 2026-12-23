/**
 * O pipeline de TODA leitura da API Analytics — a ordem é o contrato de segurança.
 *
 *   1. HTTPS (só em produção, ver `exigeHttps`)
 *   2. token de analytics + escopo do endpoint     → 401 / 403
 *   3. cota por token e por organização, com custo → 429 / 503 (fail-closed)
 *   4. parâmetros: lista fechada por endpoint; organização nunca vem do cliente → 400
 *   5. cache (chave começa pela organização DO TOKEN; lido só depois do passo 2)
 *   6. cálculo — falha da fonte vira 503/404/400 explícito, nunca número zerado,
 *      e nunca é gravada no cache
 *   7. auditoria `analytics.read`, sem dado pessoal, sem IP (também na falha)
 *
 * Um endpoint novo declara escopo, custo, parâmetros e o cálculo; não escolhe a
 * ordem. É o que impede a fase 2 de, por exemplo, servir cache antes de conferir
 * a revogação, ou ler o banco antes de cobrar a cota.
 */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";
import type { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import type { EscopoDeAnalytics } from "@/lib/auth/escopos-de-token";

import { resolverTokenDeAnalytics } from "./auth";
import { ErroDaFonte } from "./banco";
import { chaveDoCache, gravarNoCache, lerDoCache } from "./cache";
import { VERSAO_DAS_DEFINICOES } from "./definicoes";
import { consumirCota } from "./limite";

/**
 * Nomes que pedem uma organização. A organização é a do token, sempre; um
 * desses no request é recusado com o motivo escrito, em vez de ignorado — quem
 * manda acha que está escolhendo, e precisa saber que não está.
 */
const PARAMETROS_DE_ORGANIZACAO =
  /^(organization_?id|organizationid|org|org_?id|organizacao|organizacao_?id|tenant|tenant_?id|empresa|empresa_?id)$/i;

export interface ContextoDaLeitura<P> {
  organizationId: string;
  apiTokenId: string;
  escopos: EscopoDeAnalytics[];
  expiraEm: string | null;
  parametros: P;
  requestId: string;
  agora: Date;
}

export interface EndpointAnalytics<P, R, S = R> {
  /** Nome curto, igual ao caminho depois de `/api/v1/analytics/`. Vai para a auditoria. */
  nome: string;
  /** `null` = qualquer token de analytics (só `saude` e `definicoes`). */
  escopo: EscopoDeAnalytics | null;
  /** Unidades de cota gastas por chamada (`lib/analytics/limite.ts`). */
  custo: number;
  /** Objeto Zod ESTRITO: parâmetro desconhecido é 400, nunca ignorado. */
  parametros: z.ZodType<P>;
  /** Lê dados do tenant com service role? Vai para `bypassed_rls` da auditoria (decisão D1). */
  leDadosDoTenant: boolean;
  /** TTL do cache em segundos; ausente = sem cache. */
  cacheSeg?: number;
  /** A parte da resposta que é da ORGANIZAÇÃO e pode ser cacheada. */
  calcular(ctx: ContextoDaLeitura<P>): Promise<R>;
  /** Acrescenta o que é do TOKEN (nunca cacheado entre tokens). */
  montar?(resultado: R, ctx: ContextoDaLeitura<P>): S;
}

/**
 * HTTPS atrás de proxy confiável.
 *
 * A instalação termina TLS no proxy (Caddy do kit, ou Traefik/Nginx da
 * hospedagem), e o proxy é quem escreve `x-forwarded-proto` — Caddy e Traefik
 * sobrescrevem o valor recebido do cliente por padrão. O cabeçalho é lido aqui
 * SÓ para RECUSAR (`http`), nunca para conceder: um cliente que forjasse
 * `https` numa conexão em texto puro só enfraqueceria o próprio transporte, sem
 * ganhar acesso a nada. O que esta checagem evita é a integração mal
 * configurada mandando o token em claro sem que ninguém perceba.
 *
 * Fora de produção não se aplica (desenvolvimento e testes rodam em http).
 */
export function exigeHttps(req: NextRequest): boolean {
  if (process.env.NODE_ENV !== "production") return true;
  const proto = (req.headers.get("x-forwarded-proto") ?? "").split(",")[0]?.trim().toLowerCase();
  return proto === "https";
}

export async function executarLeitura<P, R, S = R>(
  req: NextRequest,
  endpoint: EndpointAnalytics<P, R, S>,
): Promise<Response> {
  const requestId = randomUUID();
  const inicio = Date.now();

  if (!exigeHttps(req)) {
    return fail("https_obrigatorio", "The analytics API is served only over HTTPS.", 403, { requestId });
  }

  const auth = await resolverTokenDeAnalytics(req, { requestId, escopo: endpoint.escopo });
  if (!auth.ok) {
    if (auth.tokenId && auth.organizationId) {
      void audit({
        action: "analytics.denied",
        actorApiTokenId: auth.tokenId,
        organizationId: auth.organizationId,
        resourceType: "analytics",
        requestId,
        ip: null,
        userAgent: null,
        metadata: { endpoint: endpoint.nome, motivo: "escopo_ausente", escopo_exigido: endpoint.escopo },
      });
    }
    return auth.response;
  }

  const cota = await consumirCota({
    tokenId: auth.apiTokenId,
    organizationId: auth.organizationId,
    custo: endpoint.custo,
  });
  if (cota.status === "indisponivel") {
    return fail(
      "analytics_limite_indisponivel",
      "The shared rate-limit store is unavailable; analytics reads are refused until it returns.",
      503,
      { requestId, headers: { "Retry-After": "30" } },
    );
  }
  if (cota.status === "excedido") {
    return fail(
      "rate_limited",
      cota.alvo === "token" ? "Too many requests for this token." : "Too many requests for this organization.",
      429,
      { requestId, headers: cota.headers },
    );
  }

  const url = new URL(req.url);
  const bruto: Record<string, string> = {};
  for (const nome of new Set(url.searchParams.keys())) {
    if (PARAMETROS_DE_ORGANIZACAO.test(nome)) {
      return fail(
        "validation_failed",
        "The organization is taken from the token and cannot be chosen by parameter.",
        400,
        { requestId, headers: cota.headers, details: { parametro: nome, motivo: "organizacao_vem_da_credencial" } },
      );
    }
    const valores = url.searchParams.getAll(nome);
    if (valores.length > 1) {
      return fail("validation_failed", `Parameter '${nome}' was sent more than once.`, 400, {
        requestId,
        headers: cota.headers,
        details: { parametro: nome, motivo: "repetido" },
      });
    }
    bruto[nome] = valores[0]!;
  }
  const lidos = endpoint.parametros.safeParse(bruto);
  if (!lidos.success) {
    return fail("validation_failed", "Invalid query parameters.", 400, {
      requestId,
      headers: cota.headers,
      details: {
        problemas: lidos.error.issues.map((i) => ({
          caminho: i.path.join("."),
          codigo: i.code,
          // Regra própria (janela canônica, limiar fixo): o motivo diz qual.
          ...(i.code === "custom" ? { motivo: i.message } : {}),
        })),
      },
    });
  }

  const ctx: ContextoDaLeitura<P> = {
    organizationId: auth.organizationId,
    apiTokenId: auth.apiTokenId,
    escopos: auth.escopos,
    expiraEm: auth.expiraEm,
    parametros: lidos.data,
    requestId,
    agora: new Date(),
  };

  let resultado: R;
  let cache: "hit" | "miss" | "desligado" = "desligado";
  const auditar = (extra: Record<string, unknown>) =>
    void audit({
      action: "analytics.read",
      actorApiTokenId: auth.apiTokenId,
      organizationId: auth.organizationId,
      resourceType: "analytics",
      requestId,
      ip: null,
      userAgent: null,
      bypassedRls: endpoint.leDadosDoTenant,
      metadata: {
        endpoint: endpoint.nome,
        parametros: lidos.data as Record<string, unknown>,
        custo: endpoint.custo,
        cache,
        duracao_ms: Date.now() - inicio,
        versao_definicoes: VERSAO_DAS_DEFINICOES,
        ...extra,
      },
    });
  try {
    if (endpoint.cacheSeg) {
      const chave = chaveDoCache(auth.organizationId, endpoint.nome, lidos.data);
      const guardado = await lerDoCache(chave);
      if (guardado !== undefined) {
        resultado = guardado as R;
        cache = "hit";
      } else {
        resultado = await endpoint.calcular(ctx);
        cache = "miss";
        await gravarNoCache(chave, resultado, endpoint.cacheSeg);
      }
    } else {
      resultado = await endpoint.calcular(ctx);
    }
  } catch (err) {
    if (!(err instanceof ErroDaFonte)) throw err;
    auditar({ resultado: `erro:${err.tipo}` });
    const base = { requestId, headers: cota.headers };
    switch (err.tipo) {
      case "nao_encontrado":
        return fail("not_found", "Not found.", 404, base);
      case "parametro":
        return fail("validation_failed", "Invalid query parameters.", 400, {
          ...base,
          details: { motivo: err.detalhe ?? "parametro_invalido" },
        });
      case "tempo_esgotado":
        return fail(
          "analytics_consulta_excedeu_tempo",
          "The aggregation exceeded its time limit and was cancelled by the database.",
          503,
          { requestId, headers: { ...cota.headers, "Retry-After": "60" } },
        );
      case "ocupado":
        return fail("analytics_ocupado", "Analytics capacity is busy; retry shortly.", 503, {
          requestId,
          headers: { ...cota.headers, "Retry-After": "5" },
        });
      default:
        return fail("analytics_fonte_indisponivel", "The analytics data source is unavailable.", 503, {
          requestId,
          headers: { ...cota.headers, "Retry-After": "30" },
        });
    }
  }

  const corpo = endpoint.montar ? endpoint.montar(resultado, ctx) : resultado;

  // Só o que o schema do endpoint aceitou entra na auditoria: valores validados,
  // nunca o texto cru da URL. Sem IP e sem user agent (decisão D10).
  auditar({ resultado: "ok" });

  return ok(corpo, { requestId, headers: { ...cota.headers, "Cache-Control": "no-store" } });
}
