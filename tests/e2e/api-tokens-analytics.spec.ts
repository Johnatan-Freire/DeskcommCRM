import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import AxeBuilder from "@axe-core/playwright";
import { createClient } from "@supabase/supabase-js";

import { expect, test, type Page } from "./helpers/test";

/**
 * Configurações › API Tokens — o token de ANALYTICS pela tela, como o dono de
 * uma instalação fresca o emitiria (DSK-INT-02).
 *
 * Banco e auth reais, sem interceptar a API da feature — com UMA exceção
 * declarada: o passo 3 reescreve o corpo de um POST para provar que, se a tela
 * deixasse passar a mistura (aba antiga, cliente próprio), o SERVIDOR recusa e
 * a pessoa lê o motivo no aviso. A resposta continua sendo a do servidor real.
 *
 * O plaintext `dsk_…` nunca é gravado: o trace é pausado enquanto ele está na
 * tela ou num cabeçalho, e o screenshot do diálogo mascara o bloco do token.
 */
test.use({ locale: "pt-BR" });

const EVID = process.env.QA_EVIDENCIA_DIR ?? "";

function evid(testInfo: { outputPath: (n: string) => string }, nome: string): string {
  if (EVID) {
    mkdirSync(EVID, { recursive: true });
    return join(EVID, nome);
  }
  return testInfo.outputPath(nome);
}

async function axe(page: Page, nome: string, testInfo: { outputPath: (n: string) => string }, incluir?: string) {
  let b = new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]);
  if (incluir) b = b.include(incluir);
  const r = await b.analyze();
  const resumo = r.violations.map((v) => ({
    id: v.id,
    impact: v.impact,
    help: v.help,
    nodes: v.nodes.map((n) => ({ target: n.target, html: n.html.slice(0, 300), summary: n.failureSummary })),
  }));
  writeFileSync(evid(testInfo, `axe-${nome}.json`), JSON.stringify(resumo, null, 2));
  return resumo;
}

test("dono emite token de analytics, vê o prazo de 90 dias, não consegue misturar escopos e não revê o plaintext", async ({
  page,
  context,
}, testInfo) => {
  test.setTimeout(180_000);
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  if (!["localhost", "127.0.0.1"].includes(new URL(url).hostname)) throw new Error("Somente Supabase local");
  const admin = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!);

  // A instalação fresca: o dono que o install.sh cria (bootstrap-owner.ts).
  const sufixo = randomUUID().slice(0, 8);
  const email = `tokens-${sufixo}@example.test`;
  const senha = `E2e-${randomUUID()}!`;
  const orgNome = `tokens-${sufixo}`;
  execFileSync("pnpm", ["exec", "tsx", "scripts/bootstrap-owner.ts"], {
    env: { ...process.env, OWNER_EMAIL: email, OWNER_PASSWORD: senha, OWNER_ORG_NAME: orgNome },
    stdio: "pipe",
  });
  const { data: org } = await admin.from("organizations").select("id").eq("slug", orgNome).single();
  const orgId = org!.id as string;
  // O onboarding é provado pela vps-fresh-onboarding; aqui o dono já passou por ele.
  await admin.from("organizations").update({ onboarded_at: new Date().toISOString() }).eq("id", orgId);

  // Trace manual só na coleta de evidência (QA_EVIDENCIA_DIR, rodar com
  // `--trace off`): no CI o config já liga o trace e um segundo start lança.
  // ⚠️ Mesmo pausado, o recorder pode anexar a resposta do POST (com o
  // plaintext) ao trecho seguinte — medido em 2026-12-24. Redija os .zip antes
  // de guardá-los.
  const traceManual = EVID !== "";
  if (traceManual) await context.tracing.start({ screenshots: true, snapshots: true, sources: true });
  const tracePartes: string[] = [];
  let parte = 0;
  const pausarTrace = async () => {
    if (!traceManual) return;
    const p = evid(testInfo, `trace-parte-${++parte}.zip`);
    await context.tracing.stopChunk({ path: p });
    tracePartes.push(p);
  };

  // ── 1. Chegar à tela pela navegação ──────────────────────────────────────
  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(senha);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await page.waitForURL(/\/app/);
  await page.getByRole("link", { name: "Configurações" }).first().click();
  await page.waitForURL(/\/app\/settings$/);
  const cartao = page.getByRole("link", { name: /API Tokens/ }).first();
  await expect(cartao).toBeVisible();
  await page.screenshot({ path: evid(testInfo, "01-hub-configuracoes.png"), fullPage: true });
  await cartao.click();
  await page.waitForURL(/\/app\/settings\/api-tokens$/);
  await expect(page.getByRole("heading", { name: "API Tokens" })).toBeVisible();
  await expect(page.getByText("Nenhum token criado ainda.")).toBeVisible();
  await page.screenshot({ path: evid(testInfo, "02-tela-vazia.png"), fullPage: true });
  const axeTela = await axe(page, "tela-vazia", testInfo);

  // ── 2. Emitir token de analytics com os quatro escopos ───────────────────
  await page.getByRole("button", { name: "Criar token" }).click();
  const dialogo = page.getByRole("dialog", { name: "Criar novo token" });
  await expect(dialogo).toBeVisible();
  await dialogo.getByRole("textbox", { name: "Nome" }).fill("Painel de métricas");
  const escopo = (id: string) => dialogo.getByRole("button", { name: new RegExp(`^${id.replace(":", "\\:")} — `) });
  for (const id of ["analytics:leads", "analytics:funil", "analytics:atendimento", "analytics:atribuicao"]) {
    await escopo(id).click();
  }
  await expect(dialogo.getByText("Analytics (somente leitura de números agregados)")).toBeVisible();
  await expect(
    dialogo.getByText("Token de analytics não pode ter outros escopos e expira em até 90 dias."),
  ).toBeVisible();
  const prazo = dialogo.getByLabel("Expira em (dias) — opcional");
  await expect(prazo).toHaveAttribute("placeholder", "90");
  await expect(prazo).toHaveAttribute("max", "90");
  // Os escopos comuns ficam desabilitados enquanto houver analytics marcado.
  for (const id of ["mcp:read", "mcp:write", "role:manager", "role:admin", "config:read", "config:write", "messages:on_behalf"]) {
    await expect(escopo(id)).toBeDisabled();
  }
  const medidaDesabilitado = await escopo("mcp:read").evaluate((el) => {
    const cs = getComputedStyle(el);
    return { opacity: cs.opacity, cursor: cs.cursor };
  });
  const medidaMarcado = await escopo("analytics:leads").evaluate((el) => {
    const cs = getComputedStyle(el);
    return { borderColor: cs.borderColor, backgroundColor: cs.backgroundColor, ariaPressed: el.getAttribute("aria-pressed") };
  });
  // O estado marcado não pode ficar só na cor (WCAG 4.1.2 / 1.4.1).
  await expect(escopo("analytics:leads")).toHaveAttribute("aria-pressed", "true");
  await expect(escopo("analytics:atendentes")).toHaveAttribute("aria-pressed", "false");
  const medidaNaoMarcado = await escopo("analytics:atendentes").evaluate((el) => {
    const cs = getComputedStyle(el);
    return { borderColor: cs.borderColor, backgroundColor: cs.backgroundColor };
  });
  const caixa = await dialogo.boundingBox();
  const viewport = page.viewportSize();
  const rolagem = await dialogo.evaluate((el) => ({ scrollHeight: el.scrollHeight, clientHeight: el.clientHeight }));
  await page.screenshot({ path: evid(testInfo, "03-dialogo-analytics-marcado.png"), fullPage: true });
  const axeDialogo = await axe(page, "dialogo-criar", testInfo, '[role="dialog"]');

  // Prazo acima de 90: o próprio formulário barra, sem POST.
  let postsDeEmissao = 0;
  page.on("request", (r) => {
    if (r.method() === "POST" && r.url().endsWith("/api/v1/settings/api-tokens")) postsDeEmissao++;
  });
  await prazo.fill("120");
  await dialogo.getByRole("button", { name: "Criar", exact: true }).click();
  const acima = await prazo.evaluate((el: HTMLInputElement) => ({
    rangeOverflow: el.validity.rangeOverflow,
    msg: el.validationMessage,
  }));
  expect(acima.rangeOverflow).toBe(true);
  await page.waitForTimeout(500);
  expect(postsDeEmissao).toBe(0);
  await prazo.fill("");

  // O plaintext vai aparecer: o trace para aqui.
  await pausarTrace();
  const resposta = page.waitForResponse(
    (r) => r.request().method() === "POST" && r.url().endsWith("/api/v1/settings/api-tokens"),
  );
  await dialogo.getByRole("button", { name: "Criar", exact: true }).click();
  const r201 = await resposta;
  expect(r201.status()).toBe(201);
  const criado = page.getByRole("dialog", { name: "Token criado" });
  await expect(criado).toBeVisible();
  await expect(criado.getByText("Copie e guarde agora — não conseguiremos exibir novamente.")).toBeVisible();
  await expect(criado.getByText("Salve este token agora — ele não será mostrado novamente.")).toBeVisible();
  const bloco = criado.locator("code");
  const plaintext = ((await bloco.textContent()) ?? "").trim();
  expect(plaintext).toMatch(/^dsk_[0-9a-f]{8}_[A-Za-z0-9_-]{40,}$/);
  await page.screenshot({
    path: evid(testInfo, "04-token-criado-plaintext-mascarado.png"),
    mask: [bloco],
    maskColor: "#222",
    fullPage: true,
  });
  await criado.getByRole("button", { name: "Fechar" }).first().click();
  await expect(criado).toBeHidden();

  // ── 5 (opcional). /saude com o bearer emitido — só o status ──────────────
  const saude = await page.request.get("/api/v1/analytics/saude", {
    headers: { Authorization: `Bearer ${plaintext}` },
  });
  const saudeStatus = saude.status();
  const saudeCorpo = (await saude.json().catch(() => null)) as { error?: { code?: string } } | null;
  // Atrás do proxy TLS da VPS (Caddy/Traefik escrevem x-forwarded-proto): é
  // assim que a chamada chega ao app em produção.
  const saudeViaProxy = await page.request.get("/api/v1/analytics/saude", {
    headers: { Authorization: `Bearer ${plaintext}`, "X-Forwarded-Proto": "https" },
  });
  const saudeProxyStatus = saudeViaProxy.status();
  const saudeProxyCorpo = (await saudeViaProxy.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null;
  // E o mesmo token NÃO abre porta fora de analytics.
  const foraDaFinalidade = await page.request.get("/api/v1/contacts", {
    headers: { Authorization: `Bearer ${plaintext}` },
  });
  const foraStatus = foraDaFinalidade.status();
  const foraCorpo = (await foraDaFinalidade.json().catch(() => null)) as { error?: { code?: string } } | null;
  if (traceManual) await context.tracing.startChunk();

  // ── 4. Lista com a expiração; recarregar não mostra o plaintext ───────────
  const linha = page.getByRole("row", { name: /Painel de métricas/ });
  await expect(linha).toBeVisible();
  for (const id of ["analytics:leads", "analytics:funil", "analytics:atendimento", "analytics:atribuicao"]) {
    await expect(linha.getByText(id, { exact: true })).toBeVisible();
  }
  await expect(linha.getByText("Ativo")).toBeVisible();
  const { data: noBanco } = await admin
    .from("api_tokens")
    .select("id, scopes, created_at, expires_at")
    .eq("organization_id", orgId)
    .single();
  const dias = (Date.parse(noBanco!.expires_at as string) - Date.parse(noBanco!.created_at as string)) / 86_400_000;
  expect(Math.round(dias)).toBe(90);
  const dataEsperada = new Date(noBanco!.expires_at as string).toLocaleDateString("pt-BR");
  await expect(linha.getByText(dataEsperada)).toBeVisible();
  const { data: auditoria } = await admin
    .from("api_audit_log")
    .select("action, metadata")
    .eq("organization_id", orgId)
    .eq("action", "token.created");
  const finalidadeAuditada = (auditoria?.[0]?.metadata as { finalidade?: string } | undefined)?.finalidade;
  expect(finalidadeAuditada).toBe("analytics");
  await page.screenshot({ path: evid(testInfo, "05-lista-com-expiracao.png"), fullPage: true });

  await page.reload();
  await expect(page.getByRole("row", { name: /Painel de métricas/ })).toBeVisible();
  expect(await page.content()).not.toContain(plaintext);
  expect(await page.content()).not.toMatch(/dsk_[0-9a-f]{8}_[A-Za-z0-9_-]{20,}/);
  await page.screenshot({ path: evid(testInfo, "06-apos-recarregar-sem-plaintext.png"), fullPage: true });
  const axeLista = await axe(page, "tela-com-token", testInfo);

  // ── 3. Misturar escopo comum com analytics ───────────────────────────────
  await page.getByRole("button", { name: "Criar token" }).click();
  await expect(dialogo).toBeVisible();
  await dialogo.getByRole("textbox", { name: "Nome" }).fill("Misto");
  await escopo("mcp:read").click();
  for (const id of ["analytics:leads", "analytics:funil", "analytics:atendimento", "analytics:atribuicao", "analytics:atendentes"]) {
    await expect(escopo(id)).toBeDisabled();
  }
  await expect(prazo).toHaveAttribute("max", "365");
  await page.screenshot({ path: evid(testInfo, "07-misto-analytics-desabilitado.png"), fullPage: true });

  // Se a tela deixasse passar (aba antiga, cliente próprio), o servidor recusa
  // e a pessoa lê o motivo. Só o CORPO é reescrito; a resposta é a real.
  await page.route("**/api/v1/settings/api-tokens", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    const corpo = route.request().postDataJSON() as { scopes: string[] };
    await route.fallback({ postData: JSON.stringify({ ...corpo, scopes: [...corpo.scopes, "analytics:leads"] }) });
  });
  const recusa = page.waitForResponse(
    (r) => r.request().method() === "POST" && r.url().endsWith("/api/v1/settings/api-tokens"),
  );
  await dialogo.getByRole("button", { name: "Criar", exact: true }).click();
  const r422 = await recusa;
  const corpo422 = (await r422.json()) as { error: { code: string; message: string } };
  expect(r422.status()).toBe(422);
  expect(corpo422.error.code).toBe("api_token_escopos_mistos");
  const aviso = page.getByText(/Um token de analytics só pode ter escopos analytics/);
  await expect(aviso).toBeVisible();
  await page.screenshot({ path: evid(testInfo, "08-servidor-recusa-mistura.png"), fullPage: true });
  await page.unroute("**/api/v1/settings/api-tokens");
  await expect(dialogo).toBeVisible(); // o diálogo segue aberto para corrigir
  await dialogo.getByRole("button", { name: "Cancelar" }).click();

  // O mesmo, direto no servidor (diagnóstico): mistura e prazo > 90.
  const misto = await page.request.post("/api/v1/settings/api-tokens", {
    data: { name: "Misto direto", scopes: ["mcp:read", "analytics:funil"] },
  });
  const prazoLongo = await page.request.post("/api/v1/settings/api-tokens", {
    data: { name: "Prazo longo", scopes: ["analytics:funil"], expires_in_days: 120 },
  });
  const mistoCode = ((await misto.json()) as { error: { code: string } }).error.code;
  const prazoCode = ((await prazoLongo.json()) as { error: { code: string } }).error.code;
  expect(misto.status()).toBe(422);
  expect(mistoCode).toBe("api_token_escopos_mistos");
  expect(prazoLongo.status()).toBe(422);
  expect(prazoCode).toBe("api_token_prazo_excedido");

  // Limpeza pela tela: revogar.
  await page.getByRole("row", { name: /Painel de métricas/ }).getByRole("button", { name: "Revogar" }).click();
  await expect(page.getByRole("row", { name: /Painel de métricas/ }).getByText("Revogado")).toBeVisible();
  await page.screenshot({ path: evid(testInfo, "09-revogado.png"), fullPage: true });
  await pausarTrace();
  if (traceManual) await context.tracing.stop();

  writeFileSync(
    evid(testInfo, "medidas.json"),
    JSON.stringify(
      {
        viewport,
        dialogoCriar: { caixa, rolagem },
        botaoDesabilitado: medidaDesabilitado,
        botaoAnalyticsMarcado: medidaMarcado,
        botaoAnalyticsNaoMarcado: medidaNaoMarcado,
        prazoAcimaDe90: acima,
        postsComPrazoAcimaDe90: 0,
        emissao: { status: 201 },
        expiraEmDias: dias,
        finalidadeAuditada,
        saude: { status: saudeStatus, code: saudeCorpo?.error?.code ?? null },
        saudeViaProxyHttps: {
          status: saudeProxyStatus,
          code: saudeProxyCorpo?.error?.code ?? null,
          message: saudeProxyCorpo?.error?.message ?? null,
        },
        contactsComTokenDeAnalytics: { status: foraStatus, code: foraCorpo?.error?.code ?? null },
        recusaPelaTela: { status: 422, code: corpo422.error.code, message: corpo422.error.message },
        diretoNoServidor: {
          misto: { status: misto.status(), code: mistoCode },
          prazo120: { status: prazoLongo.status(), code: prazoCode },
        },
        axe: {
          telaVazia: axeTela.map((v) => `${v.impact} ${v.id}`),
          dialogo: axeDialogo.map((v) => `${v.impact} ${v.id}`),
          telaComToken: axeLista.map((v) => `${v.impact} ${v.id}`),
        },
        traces: tracePartes,
      },
      null,
      2,
    ),
  );
});
