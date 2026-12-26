import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

/**
 * `grant <papel> to current_user;` (a forma LITERAL, com a palavra-chave)
 * derruba o servidor na imagem supabase/postgres 15.8.1.085: signal 11, o
 * Postgres entra em recovery e o install.sh aborta. Medido em 24/12/2026 na
 * migration 8008, com controle: `grant x to postgres` e a forma dinâmica
 * `execute format('grant x to %I', current_user)` funcionam no mesmo servidor.
 * O `update.sh` aplica o baseline SEM `ON_ERROR_STOP`, então derrubaria o banco
 * de produção no meio da atualização.
 *
 * O `test:db` usa Postgres puro, onde a forma literal funciona: só esta
 * varredura vê o problema antes do Supabase real.
 */
const PROIBIDA = /^\s*grant\s+[a-z_][a-z0-9_]*\s+to\s+(current_user|session_user|current_role)\s*;/im;

function sqlDe(dir: string): string[] {
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .map((f) => path.join(dir, f));
}

describe("concessão de papel nunca usa current_user literal", () => {
  const raiz = process.cwd();
  const arquivos = [path.join(raiz, "supabase/baseline.sql"), ...sqlDe(path.join(raiz, "supabase/migrations"))];

  it("a sonda reconhece a forma proibida e aceita a dinâmica (controle)", () => {
    expect(PROIBIDA.test("grant analytics_leitor to current_user;")).toBe(true);
    expect(PROIBIDA.test("  execute format('grant analytics_leitor to %I', current_user);")).toBe(false);
    expect(arquivos.length).toBeGreaterThan(100);
  });

  it("nenhum .sql do baseline ou das migrations usa a forma literal", () => {
    const infratores = arquivos.filter((f) => PROIBIDA.test(fs.readFileSync(f, "utf8")));
    expect(infratores.map((f) => path.relative(raiz, f))).toEqual([]);
  });
});
