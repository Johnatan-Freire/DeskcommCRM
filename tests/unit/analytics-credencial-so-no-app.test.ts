import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = process.cwd();

/**
 * `ANALYTICS_DB_URL` é o login do papel `analytics_executor` (migration 8008):
 * executa as funções agregadoras de TODAS as organizações, recebendo a
 * organização como parâmetro. Quem precisa dela é só o processo que serve
 * `/api/v1/analytics/*` — o `app`.
 *
 * O `docker-compose.prod.yml` entrega o `.env` inteiro a todo serviço com
 * `env_file: .env`. Como em `env-ddl-fora-do-app.test.ts`, cada serviço que não
 * é o `app` a sobrescreve com vazio no `environment:`. São três cercas:
 *
 * 1. só a declaração (`lib/env.ts`) e o cliente (`lib/analytics/banco.ts`)
 *    nomeiam a chave;
 * 2. todo serviço com `env_file`, exceto o `app`, a neutraliza — um serviço
 *    novo sem a linha voltaria a receber a credencial calado;
 * 3. o `app` NÃO a neutraliza — senão a API inteira responde 503.
 */
const RAIZES = ["app", "components", "lib", "workers", "hooks"];
const QUEM_PODE_NOMEAR = ["lib/env.ts", "lib/analytics/banco.ts"];

function arquivosVarridos(dir: string): string[] {
  const alvos: string[] = [];
  for (const entrada of fs.readdirSync(path.join(RAIZ, dir), { withFileTypes: true })) {
    const rel = path.posix.join(dir, entrada.name);
    if (entrada.isDirectory()) alvos.push(...arquivosVarridos(rel));
    else if ((rel.endsWith(".ts") || rel.endsWith(".tsx")) && !/\.test\.tsx?$/.test(rel)) alvos.push(rel);
  }
  return alvos;
}

/** Blocos de serviço do compose, no molde de `env-ddl-fora-do-app.test.ts` (sem comentários). */
function lerServicos(yaml: string): Map<string, string[]> {
  const servicos = new Map<string, string[]>();
  let dentroDeServices = false;
  let atual: string | null = null;
  for (const linha of yaml.split("\n")) {
    if (/^\s*#/.test(linha)) continue;
    if (/^services:\s*$/.test(linha)) {
      dentroDeServices = true;
      continue;
    }
    if (!dentroDeServices) continue;
    if (/^\S/.test(linha)) {
      dentroDeServices = false;
      continue;
    }
    const cabecalho = linha.match(/^ {2}([a-z0-9_-]+):\s*$/i);
    if (cabecalho) {
      atual = cabecalho[1] ?? null;
      if (atual) servicos.set(atual, []);
      continue;
    }
    if (atual) servicos.get(atual)?.push(linha);
  }
  return servicos;
}

function linhasDoEnvironment(bloco: string[]): string[] {
  const inicio = bloco.findIndex((l) => /^ {4}environment:\s*$/.test(l));
  if (inicio < 0) return [];
  const linhas: string[] = [];
  for (const linha of bloco.slice(inicio + 1)) {
    if (linha.trim() === "") continue;
    if (!/^ {6}/.test(linha)) break;
    linhas.push(linha);
  }
  return linhas;
}

const NEUTRALIZA = /^ {6}ANALYTICS_DB_URL: ""\s*$/;

describe("a credencial da API Analytics não sai do código que a usa", () => {
  const alvos = RAIZES.flatMap(arquivosVarridos);
  const citam = alvos.filter((f) => fs.readFileSync(path.join(RAIZ, f), "utf8").includes("ANALYTICS_DB_URL"));

  it("a varredura enxerga a chave onde ela está (controle positivo)", () => {
    expect(citam).toEqual(expect.arrayContaining(QUEM_PODE_NOMEAR));
  });

  it("nenhum outro arquivo de produção nomeia ANALYTICS_DB_URL", () => {
    expect(citam.filter((f) => !QUEM_PODE_NOMEAR.includes(f))).toEqual([]);
  });
});

describe("só o app recebe ANALYTICS_DB_URL no compose de produção", () => {
  const servicos = lerServicos(fs.readFileSync(path.join(RAIZ, "docker-compose.prod.yml"), "utf8"));
  const recebemEnv = [...servicos].filter(([, bloco]) => bloco.some((l) => /^ {4}env_file:/.test(l)));

  it("a sonda enxerga os serviços que recebem o .env", () => {
    expect(recebemEnv.map(([nome]) => nome)).toEqual(expect.arrayContaining(["app", "worker"]));
  });

  it("todo serviço com env_file, exceto o app, sobrescreve ANALYTICS_DB_URL com vazio", () => {
    const semNeutralizar = recebemEnv
      .filter(([nome]) => nome !== "app")
      .filter(([, bloco]) => !linhasDoEnvironment(bloco).some((l) => NEUTRALIZA.test(l)))
      .map(([nome]) => nome);
    expect(semNeutralizar, 'serviço com env_file: .env sem `ANALYTICS_DB_URL: ""` no environment').toEqual([]);
  });

  it("o app não neutraliza a credencial (sem ela a API responde 503)", () => {
    const app = servicos.get("app");
    expect(app, "o compose deixou de declarar o serviço app").toBeTruthy();
    expect(linhasDoEnvironment(app ?? []).some((l) => /^ {6}ANALYTICS_DB_URL:/.test(l))).toBe(false);
  });
});
