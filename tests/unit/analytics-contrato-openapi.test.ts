/**
 * O CONTRATO OPENAPI DA API ANALYTICS DIZ A VERDADE SOBRE O CÓDIGO.
 *
 * Contrato que diverge do servidor é pior que nenhum: o MCP de marketing é
 * gerado a partir dele. Esta suíte confere, sem validador externo:
 *
 *  - é OpenAPI 3.1 com a mesma versão de `VERSAO_DA_API_ANALYTICS`;
 *  - `paths` lista EXATAMENTE os endpoints implementados — cada um tem rota em
 *    `app/api/v1/analytics/` e entrada em `public-paths`; os planejados ficam
 *    em `x-planejados` e NÃO são alcançáveis pelo proxy;
 *  - todo `$ref` resolve; todo `operationId` é único; toda operação declara
 *    401, 403, 429 e 503;
 *  - os códigos de erro do contrato existem em `ApiErrorCodes`;
 *  - o vocabulário de ausência e os escopos são os mesmos do código;
 *  - (0.3.0) os parâmetros de cada operação são EXATAMENTE os que o objeto Zod
 *    da rota aceita, e as listas fechadas (granularidade, agrupar_por,
 *    dias_parado) e os motivos de 400 da janela canônica são os do código.
 *
 * O contrato é JSON, não YAML: o projeto não tem parser YAML como dependência
 * direta (ver `tests/unit/workflows-tem-permissions.test.ts`), e OpenAPI 3.1
 * aceita os dois formatos.
 *
 * O que NÃO se mede aqui: validação contra o meta-schema oficial do OpenAPI 3.1
 * (não há validador como dependência direta do projeto). Ela foi feita à parte,
 * com `npx @redocly/cli lint`, e o resultado está no relatório da fase 2.
 */
import { existsSync, readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { motivoDeJanelaInvalida, resolverJanela } from "@/lib/analytics/janela-canonica";
import { MOTIVOS_DA_AUSENCIA } from "@/lib/analytics/medida";
import { DIAS_PARADO, granularidade } from "@/lib/analytics/parametros";
import { ENDPOINTS_IMPLEMENTADOS, VERSAO_DA_API_ANALYTICS } from "@/lib/analytics/versao";
import { ApiErrorCodes } from "@/lib/api/errors";
import { ESCOPOS_DE_ANALYTICS } from "@/lib/auth/escopos-de-token";
import { isPublicPath } from "@/lib/auth/public-paths";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- documento OpenAPI percorrido livremente
type Doc = Record<string, any>;
const doc = JSON.parse(readFileSync("docs/specs/analytics-v1.openapi.json", "utf8")) as Doc;

function resolver(ref: string): unknown {
  expect(ref.startsWith("#/"), `ref externo: ${ref}`).toBe(true);
  return ref
    .slice(2)
    .split("/")
    .reduce<unknown>((no, parte) => (no as Record<string, unknown> | undefined)?.[parte], doc);
}

function refs(no: unknown, saida: string[] = []): string[] {
  if (Array.isArray(no)) no.forEach((n) => refs(n, saida));
  else if (no && typeof no === "object") {
    for (const [k, v] of Object.entries(no)) {
      if (k === "$ref" && typeof v === "string") saida.push(v);
      else refs(v, saida);
    }
  }
  return saida;
}

describe("contrato OpenAPI da API Analytics", () => {
  it("é OpenAPI 3.1 com a versão do código e segurança bearer global", () => {
    expect(doc.openapi).toBe("3.1.0");
    expect(String(doc.info.version)).toBe(VERSAO_DA_API_ANALYTICS);
    expect(doc.components.securitySchemes.tokenDeAnalytics).toMatchObject({ type: "http", scheme: "bearer" });
    expect(doc.security).toEqual([{ tokenDeAnalytics: [] }]);
    expect(doc.servers[0].url.startsWith("https://")).toBe(true);
  });

  it("paths = implementados: rota existe e o proxy deixa o bearer chegar", () => {
    const caminhos = Object.keys(doc.paths).sort();
    expect(caminhos).toEqual([...ENDPOINTS_IMPLEMENTADOS].sort());
    for (const c of caminhos) {
      expect(existsSync(`app/api/v1/analytics${c}/route.ts`), c).toBe(true);
      expect(isPublicPath(`/api/v1/analytics${c}`), c).toBe(true);
      for (const op of Object.values(doc.paths[c]) as Doc[]) expect(op["x-estado"]).toBe("implementado");
    }
  });

  it("planejados ficam fora de paths, sem rota e sem passagem pelo proxy", () => {
    expect(doc["x-planejados"].length).toBeGreaterThan(0);
    for (const p of doc["x-planejados"] as Doc[]) {
      expect(doc.paths[p.caminho], p.caminho).toBeUndefined();
      expect(existsSync(`app/api/v1/analytics${p.caminho}/route.ts`), p.caminho).toBe(false);
      expect(isPublicPath(`/api/v1/analytics${p.caminho}`), p.caminho).toBe(false);
      expect(ESCOPOS_DE_ANALYTICS as readonly string[]).toContain(p.escopo);
    }
    expect(doc["x-indisponiveis"].length).toBeGreaterThan(0);
  });

  it("todo $ref resolve e todo operationId é único", () => {
    for (const r of refs(doc)) expect(resolver(r), r).toBeDefined();
    const ids = Object.values(doc.paths).flatMap((p) => Object.values(p as Doc).map((op) => (op as Doc).operationId));
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("toda operação declara 200, 400, 401, 403, 429 e 503", () => {
    for (const [c, p] of Object.entries(doc.paths)) {
      for (const op of Object.values(p as Doc) as Doc[]) {
        for (const s of ["200", "400", "401", "403", "429", "503"]) expect(op.responses[s], `${c} ${s}`).toBeDefined();
      }
    }
  });

  it("os códigos de erro do contrato existem no código", () => {
    const codigos = doc.components.schemas.Erro.properties.error.properties.code.enum as string[];
    for (const c of codigos) expect(Object.values(ApiErrorCodes) as string[], c).toContain(c);
  });

  it("vocabulário de ausência e escopos iguais aos do código", async () => {
    const aus = doc.components.schemas.Ausencia.properties;
    expect(aus.disponibilidade.enum.sort()).toEqual(["indisponivel", "inexistente", "nao_aplicavel", "suprimido"]);
    expect([...aus.motivo.enum].sort()).toEqual([...MOTIVOS_DA_AUSENCIA].sort());
    expect(doc.components.schemas.EscopoDeAnalytics.enum).toEqual([...ESCOPOS_DE_ANALYTICS]);
  });

  it("toda operação de dado declara escopo, custo, cache e régua; o exemplo de sucesso é a fixture", () => {
    for (const [c, p] of Object.entries(doc.paths)) {
      if (c === "/saude" || c === "/definicoes") continue;
      const op = (p as Doc).get as Doc;
      expect(ESCOPOS_DE_ANALYTICS as readonly string[], c).toContain(op["x-escopo"]);
      expect(op["x-custo"], c).toBeGreaterThan(0);
      expect(op["x-cache-segundos"], c).toBeGreaterThan(0);
      for (const ex of Object.values(op.responses["200"].content["application/json"].examples) as Doc[]) {
        expect(ex.value.data.regua.k_minimo, c).toBe(5);
      }
    }
  });

  it("atribuição por anúncio e matrícula paga não são anunciadas como disponíveis", () => {
    const texto = JSON.stringify(doc);
    expect(texto).toContain("aguardando_validacao_r1");
    expect(texto).toContain("integracao_escolar_inexistente");
    const exemplo = doc.paths["/leads"].get.responses["200"].content["application/json"].examples.anuncio_aguardando_r1.value;
    expect(exemplo.data.agrupamento).toMatchObject({ disponibilidade: "indisponivel", motivo: "aguardando_validacao_r1" });
    const mat = doc.paths["/matriculas"].get.responses["200"].content["application/json"].examples.sucesso.value;
    expect(mat.data.matriculas_pagas).toMatchObject({ disponibilidade: "inexistente" });
  });

  it("parâmetros de cada operação = chaves do objeto Zod da rota", () => {
    for (const [c, p] of Object.entries(doc.paths)) {
      const declarados = (((p as Doc).get.parameters ?? []) as Doc[])
        .map((x) => (x.$ref ? (resolver(x.$ref) as Doc).name : x.name) as string)
        .sort();
      const fonte = readFileSync(`app/api/v1/analytics${c}/route.ts`, "utf8")
        .replace(/\/\/.*$/gm, "")
        .replace(/\/\*[\s\S]*?\*\//g, "");
      const corpo = /parametros:\s*z\s*\.object\(\{([\s\S]*?)\}\)/.exec(fonte);
      expect(corpo, `objeto de parâmetros não achado em ${c}`).not.toBeNull();
      const aceitos = corpo![1]!
        .replace(/z\.enum\(\[[^\]]*\]\)[^,]*/g, "")
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean)
        .flatMap((t) => (t === "...periodo" ? ["de", "ate"] : [t.split(":")[0]!.trim()]))
        .sort();
      expect(declarados, c).toEqual(aceitos);
    }
  });

  it("listas fechadas iguais às do código", () => {
    const P = doc.components.parameters as Doc;
    expect(P.Granularidade.schema.enum).toEqual([...granularidade.unwrap().options]);
    expect(P.Granularidade.schema.default).toBe(granularidade.parse(undefined));
    expect(P.DiasParado.schema.enum).toEqual([...DIAS_PARADO]);
    const leads = readFileSync("app/api/v1/analytics/leads/route.ts", "utf8");
    const agrupar = /agrupar_por:\s*z\.enum\(\[([^\]]*)\]\)/.exec(leads);
    expect(agrupar).not.toBeNull();
    expect(P.AgruparPor.schema.enum).toEqual(agrupar![1]!.split(",").map((x) => x.trim().replace(/"/g, "")));
  });

  it("motivos de 400 da janela canônica: o contrato lista exatamente os que o código produz", () => {
    const produzidos = new Set<string>(["dias_parado_fora_da_lista"]);
    for (const [de, ate] of [
      ["2026-11-01", undefined],
      ["2026-11-xx", "2026-12-01"],
      ["2026-11-02", "2026-12-01"],
      ["2026-10-01", "2026-12-01"],
    ] as const) {
      const m = motivoDeJanelaInvalida(de, ate);
      if (m) produzidos.add(m);
    }
    const tentar = (pedido: { de?: string; ate?: string }, agora: string, modo: "mes_em_curso_em_blocos" | "so_mes_fechado") => {
      try {
        resolverJanela(pedido, new Date(agora), null, modo);
      } catch (e) {
        const d = (e as { detalhe?: string }).detalhe;
        if (d) produzidos.add(d);
      }
    };
    tentar({ de: "2027-01-01", ate: "2027-02-01" }, "2026-12-23T15:00:00Z", "mes_em_curso_em_blocos");
    tentar({ de: "2026-12-01", ate: "2027-01-01" }, "2026-12-23T15:00:00Z", "so_mes_fechado");
    tentar({ de: "2026-12-01", ate: "2027-01-01" }, "2026-12-01T13:00:00Z", "mes_em_curso_em_blocos");
    const doContrato = doc.components.schemas.MotivoDeParametroInvalido.enum as string[];
    expect([...doContrato].sort()).toEqual([...produzidos].sort());
  });
});
