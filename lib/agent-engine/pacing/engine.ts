/**
 * Motor de pacing anti-ban (F2-11) — decisão PURA: dado (relógio, knobs, estado
 * de envios do número, limite diário do CRM, rng) devolve {allow, waitMs} ou
 * {veto, nextAllowedAt, reason pt-br instrutivo}. Roda ANTES de chamar o CRM
 * (regra dura nº 3); a integração na cadeia de envio é da F2-13 — aqui não há
 * I/O nenhum. Clock e RNG são injetáveis (testes com clock fake e jitter
 * determinístico); em produção o chamador passa `new Date()` e omite o rng.
 *
 * Ordem de avaliação: janela horária (tz do tenant, domingo conforme `allowSunday`) → caps
 * diários (warm-up por idade do número; limite do CRM injetado) → throttle+jitter.
 */
// `PACING_DEFAULTS` por VALOR: é o fallback do teto do follow-up quando o knob
// chega montado à mão sem o campo (#4063).
import { PACING_DEFAULTS, type PacingKnobs, type WarmupStep } from './defaults';
import { relogioEm, instanteDoRelogio, type RelogioLocal } from '../../tempo/relogio-local';

export interface PacingState {
  /** Último envio deste número (qualquer dia) — base do throttle. */
  lastSentAt: Date | null;
  /**
   * DISPAROS deste número desde a meia-noite LOCAL do tenant (1ª mensagem,
   * follow-up, campanha). Resposta a quem escreveu não entra (`pacing_ledger.resposta`).
   */
  sentToday: number;
  /**
   * ABORDAGENS deste número desde a meia-noite local — só as 1ª mensagens a
   * pessoa nova (`pacing_ledger.abordagem` sem `resposta`). É a contagem que o
   * teto usa quando o canal liga `tetoSoAbordagem`.
   *
   * Opcional porque `PacingState` montado à mão (testes, chamadores futuros)
   * não tem de conhecer o ledger: ausente cai em `sentToday`, que é >= ela e
   * portanto falha FECHADO (barra mais cedo, nunca mais tarde).
   */
  abordagensToday?: number;
  /** Ativação do número (channel_knobs.number_activated_at); null = idade 0 (conservador). */
  numberActivatedAt: Date | null;
}

export interface PacingInput {
  now: Date;
  knobs: PacingKnobs;
  state: PacingState;
  /**
   * channel_sessions.daily_message_limit (fonte única do cap diário absoluto) —
   * mesmo banco agora: o chamador lê por query direta, não por edge HTTP.
   * null = sem limite conhecido. O Deskcomm também tem channel_sessions
   * warmup_started_at/warmup_completed_at/is_warmup_complete, mas o warm-up DESTE
   * motor é o cálculo próprio por idade (channel_knobs.number_activated_at +
   * degraus) — não os campos do CRM.
   */
  crmDailyLimit: number | null;
  /**
   * O canal tem risco de BANIMENTO por volume/padrão? (capability do provider).
   * `false` desarma SÓ o que é anti-ban (warm-up, cap diário, throttle+jitter);
   * janela horária/domingo/fuso são CORTESIA e continuam valendo em todo canal
   * (doutrina `docs/doctrine/restricao-de-canal.md`, invariante 3).
   * Omitir = `true`: nenhum chamador existente muda de comportamento.
   */
  banRisk?: boolean;
  /**
   * Esta decisão é para a RESPOSTA do agente (o cliente escreveu e espera
   * resposta) ou para o DISPARO (envio em massa / retomada de conversa parada)?
   *
   * ⚠️ `true` (resposta) lê `resposta*`; `false`/omitido (disparo) lê
   * `window*`. Default `false` porque TODO chamador existente é disparo ou
   * não-POSTO — o `pacingGate` precisa declarar a resposta explicitamente para
   * a separação valer, e é o que a torna visível numa revisão de código.
   *
   * Responder e disparar são riscos diferentes: 50 mensagens de madrugada
   * levam o número ao banimento; uma resposta para quem escreveu às 3h é o serviço.
   */
  resposta?: boolean;
  /**
   * Este envio é a 1ª mensagem a uma PESSOA NOVA (abordagem)? (#3851/#4063)
   *
   * Só importa quando o canal liga `knobs.tetoSoAbordagem`: aí o teto conta e
   * barra a abordagem e deixa passar o follow-up de quem já foi abordado. Com o
   * knob desligado (default) o campo é ignorado — a régua é a de sempre.
   *
   * Omitir = `true`, a direção CONSERVADORA: quem chama sem saber (campanha,
   * teste) continua contando no teto. Quem SABE que a pessoa já foi abordada — o
   * gate de envio, que lê `send_ledger` — declara `false` explicitamente.
   */
  abordagem?: boolean;
  /** [0,1) — injetável nos testes; default Math.random. */
  rng?: () => number;
}

/**
 * `followup_cap` (#4063) é o teto PRÓPRIO do follow-up, e só ele: nasce quando a
 * opção `tetoSoAbordagem` está ligada e os follow-ups do dia chegaram a
 * `followupDailyCap`. Código separado de `warmup_cap`/`daily_cap` de propósito —
 * quem lê o trace precisa saber qual régua bateu, e a saída (amanhã) é a mesma.
 */
export type PacingVetoCode = 'outside_window' | 'warmup_cap' | 'daily_cap' | 'followup_cap';

/**
 * Os vetos de TETO DO DIA — o turno vetado por um deles é ADIADO até
 * `nextAllowedAt`, nunca encerrado sem mensagem (inbound-turn, bloco
 * `pacingCapVeto`). `Record` exaustivo de propósito: código novo em
 * `PacingVetoCode` não compila sem alguém decidir se ele adia o turno.
 * `outside_window` fica `false` porque a janela tem caminho próprio de adiamento.
 */
const ADIA_O_TURNO: Record<PacingVetoCode, boolean> = {
  outside_window: false,
  warmup_cap: true,
  daily_cap: true,
  followup_cap: true,
};

export function eTetoDoDia(code: string): boolean {
  return Object.hasOwn(ADIA_O_TURNO, code) && ADIA_O_TURNO[code as PacingVetoCode];
}

export type PacingDecision =
  | { allow: true; waitMs: number }
  | { allow: false; code: PacingVetoCode; nextAllowedAt: Date; reason: string };

const DAY_MS = 86_400_000;

export function decidePacing(input: PacingInput): PacingDecision {
  const { now, knobs, state, crmDailyLimit } = input;
  const rng = input.rng ?? Math.random;
  const banRisk = input.banRisk ?? true; // default preserva o comportamento atual
  const resposta = input.resposta ?? false; // default = disparo (janela restritiva)
  const wall = wallClock(now, knobs.timezone);
  // Resposta lê `resposta*`, disparo lê `window*`. Coluna vazia já chega aqui
  // preenchida com a de disparo (`loadChannelKnobs`, 0495).
  const janela = janelaDoPacing(knobs, resposta);

  if (!insideWindow(wall, knobs, janela)) {
    const nextAllowedAt = addMs(nextWindowOpen(now, knobs, janela), jitterOf(rng, knobs));
    return {
      allow: false,
      code: 'outside_window',
      nextAllowedAt,
      reason:
        `fora da janela de ${resposta ? 'resposta' : 'envio'} (${janela.start}h-${janela.end}h` +
        `${knobs.allowSunday ? '' : ', sem domingo'}, ${knobs.timezone}); ` +
        `agende para ${formatInTz(nextAllowedAt, knobs.timezone)} (abertura da janela + jitter)`,
    };
  }

  // Daqui para baixo tudo é ANTI-BAN (warm-up, cap diário, throttle+jitter): só
  // arma onde há risco de banimento. A janela horária acima é CORTESIA e roda
  // SEMPRE — desarmar as duas juntas acordaria cliente às 3h (invariante 3).
  if (!banRisk) return { allow: true, waitMs: 0 };

  // RESPOSTA não passa pelo teto do dia. O teto (warm-up e limite do CRM) mede
  // quantas pessoas o número ABORDA — 1ª mensagem e follow-up —, e é isso que
  // leva a banimento. Quem escreveu está esperando: segurar a resposta até
  // amanhã porque a prospecção do dia acabou perde o lead e não protege o
  // número. Por isso a resposta também não entra na conta (`recordSend` grava
  // `resposta`, `loadPacingState` só conta disparo). O espaçamento continua.
  // (Fork: sem o campo `prospeccao` do upstream — no fork a prospecção não
  // declara `resposta`, então ela segue contando como disparo.)
  if (resposta) return { allow: true, waitMs: throttleWaitMs(now, state, knobs, rng) };

  // OPÇÃO POR CANAL — `tetoSoAbordagem` (issue #3851): o teto conta só a
  // ABORDAGEM. Quem já foi abordado e recebe um follow-up não gasta nem espera
  // o teto: o que leva a banimento é o número falar com gente NOVA em volume, e
  // segurar quem já está na conversa não protege o número — só perde o lead.
  //
  // A abordagem continua contando e sendo barrada (o teto não virou fumaça), e
  // o espaçamento abaixo continua valendo para TODO envio: a opção tira o teto,
  // não o anti-ban. Desligada (default), nada muda: o `abordagem` nem é lido.
  const soAbordagem = knobs.tetoSoAbordagem === true;
  // (Fork: sem a prospecção do upstream — ver a nota acima.)
  if (soAbordagem && input.abordagem === false) {
    // ─── O FOLLOW-UP NÃO FICA SEM TETO (#4063) ────────────────────────────────
    //
    // A opção acima tira o teto de ABORDAGEM do follow-up — e é isso que se
    // queria. O que ela fazia junto era deixar o follow-up sem teto NENHUM: com
    // a chave ligada, 200, 300, 400 follow-ups no mesmo dia saíam todos, porque
    // a única régua que os media era a que a opção desliga. Medido antes: 380
    // follow-ups num dia, zero vetos.
    //
    // O teto DAQUI é outro número, com outro nome e outro motivo: segurança de
    // VOLUME do que já está em conversa. `knobs.followupDailyCap` vem do mesmo
    // lugar que os demais limites do canal (`channel_knobs`), e `??` cobre quem
    // monta `PacingKnobs` à mão (testes, chamadores antigos) — nesse caso vale o
    // default conservador, nunca "sem teto".
    //
    // A conta sai do estado que já desceu na MESMA consulta: `sentToday` conta
    // todo disparo do dia (resposta não entra, 9061) e `abordagensToday` o recorte
    // que é abordagem; a diferença é o follow-up. Sem `abordagensToday` (estado
    // montado à mão) o recorte vale 0, ou seja, conta tudo como follow-up: falha
    // FECHADO, como no `contagemDoTeto` abaixo.
    const tetoDoFollowup = knobs.followupDailyCap ?? PACING_DEFAULTS.followupDailyCap;
    const followupsHoje = Math.max(0, state.sentToday - (state.abordagensToday ?? 0));
    if (followupsHoje >= tetoDoFollowup) {
      const nextAllowedAt = addMs(nextDayOpen(now, knobs), jitterOf(rng, knobs));
      return {
        allow: false,
        code: 'followup_cap',
        nextAllowedAt,
        reason:
          `teto diário de follow-up atingido (${tetoDoFollowup}/dia, teto próprio de segurança do ` +
          `número); agende para ${formatInTz(nextAllowedAt, knobs.timezone)} (próxima abertura + jitter)`,
      };
    }
    return { allow: true, waitMs: throttleWaitMs(now, state, knobs, rng) };
  }

  // Clamp em >= 0: number_activated_at no futuro (typo do admin / clock skew
  // daemon↔DB) cai no degrau MAIS conservador — warm-up falha FECHADO, nunca
  // vira "número formado" por idade negativa.
  const ageDays = state.numberActivatedAt
    ? Math.max(0, Math.floor((now.getTime() - state.numberActivatedAt.getTime()) / DAY_MS))
    : 0;
  const wCap = warmupCapFor(ageDays, knobs.warmupDailyCaps);
  const effectiveCap = Math.min(wCap ?? Infinity, crmDailyLimit ?? Infinity);
  // Com a opção ligada, a régua é a contagem de ABORDAGENS: os follow-ups que a
  // opção deixou sair continuam no ledger (para o espaçamento e para quem
  // desligar a opção depois), mas não empurram a próxima pessoa nova para amanhã.
  const contagemDoTeto = soAbordagem ? (state.abordagensToday ?? state.sentToday) : state.sentToday;
  if (contagemDoTeto >= effectiveCap) {
    const nextAllowedAt = addMs(nextDayOpen(now, knobs), jitterOf(rng, knobs));
    const isWarmup = wCap !== null && wCap < (crmDailyLimit ?? Infinity);
    const nota = soAbordagem ? ', contando só abordagem' : '';
    return {
      allow: false,
      code: isWarmup ? 'warmup_cap' : 'daily_cap',
      nextAllowedAt,
      reason: isWarmup
        ? `cap de warm-up atingido (${wCap}/dia para número com ${ageDays} dia(s) de idade${nota}); ` +
          `agende para ${formatInTz(nextAllowedAt, knobs.timezone)} (próxima abertura + jitter)`
        : `cap diário do número atingido (${effectiveCap}/dia, limite do CRM${nota}); ` +
          `agende para ${formatInTz(nextAllowedAt, knobs.timezone)} (próxima abertura + jitter)`,
    };
  }

  return { allow: true, waitMs: throttleWaitMs(now, state, knobs, rng) };
}

/** Espera restante do espaçamento (throttle + jitter) desde o último envio do número. */
function throttleWaitMs(
  now: Date,
  state: PacingState,
  knobs: PacingKnobs,
  rng: () => number,
): number {
  if (!state.lastSentAt) return 0;
  const requiredGapMs = knobs.throttleMs + jitterOf(rng, knobs);
  return Math.max(0, requiredGapMs - (now.getTime() - state.lastSentAt.getTime()));
}

/**
 * Degrau vigente para a idade (degraus ordenados por minAgeDays crescente).
 * Falha FECHADO: idade aquém do primeiro degrau usa o cap do PRIMEIRO degrau
 * (o mais conservador) — configuração com furo nunca vira "sem cap".
 *
 * Exportada para a TELA poder dizer ao operador qual é o teto de hoje. A regra
 * tem de ser esta mesma função: uma segunda cópia na UI é a receita para a tela
 * prometer um número e o motor aplicar outro.
 */
export function warmupCapFor(ageDays: number, steps: WarmupStep[]): number | null {
  let cap: number | null = steps[0]?.cap ?? null;
  for (const step of steps) {
    if (ageDays >= step.minAgeDays) cap = step.cap;
  }
  return cap;
}

function jitterOf(rng: () => number, knobs: PacingKnobs): number {
  return Math.floor(rng() * (knobs.jitterMaxMs + 1));
}

function addMs(d: Date, ms: number): Date {
  return new Date(d.getTime() + ms);
}

// ---------------------------------------------------------------------------
// Relógio de parede na tz do tenant — lib/tempo/relogio-local.ts (compartilhado
// com lib/escalacao/proxima-abertura.ts, que precisa da MESMA conta tz-aware).

type Wall = RelogioLocal;
const wallClock = relogioEm;
const instantFromWall = (y: number, mo: number, d: number, h: number, timezone: string): Date =>
  instanteDoRelogio(y, mo, d, h, 0, timezone);

/** Meia-noite LOCAL do tenant contendo `instant` — o corte do "hoje" dos caps diários. */
export function dayStartInTz(instant: Date, timezone: string): Date {
  const w = wallClock(instant, timezone);
  return instantFromWall(w.y, w.mo, w.d, 0, timezone);
}

/**
 * A janela horária está aberta agora? Exportada para quem precisa da pergunta
 * ANTES de ter uma mensagem para enviar — hoje o turno inbound, que adia o job
 * inteiro em vez de gastar uma chamada de modelo cujo texto o gate vetaria na
 * saída (ver `inbound-turn.ts`). O gate de envio continua sendo o que decide de
 * verdade: isto é só o atalho barato, sem tocar em caps nem em throttle.
 *
 * `resposta` separa as janelas: o turno inbound é RESPOSTA (lê `resposta*`) e
 * o disparo/retomada é `false` (lê `window*`). Omitir = disparo, que é o
 * comportamento de todo chamador anterior a 0495.
 */
export function janelaDeEnvioAberta(
  now: Date,
  knobs: PacingKnobs,
  resposta = false,
): boolean {
  return insideWindow(wallClock(now, knobs.timezone), knobs, janelaDoPacing(knobs, resposta));
}

/** Próxima abertura da janela + jitter — o instante para o qual se adia. */
export function proximaAberturaDaJanela(
  now: Date,
  knobs: PacingKnobs,
  resposta = false,
  rng: () => number = Math.random,
): Date {
  return addMs(
    nextWindowOpen(now, knobs, janelaDoPacing(knobs, resposta)),
    jitterOf(rng, knobs),
  );
}

/** Qual janela de [start, end) vale para esta decisão: a da RESPOSTA ou a do DISPARO (0495). */
function janelaDoPacing(
  knobs: PacingKnobs,
  resposta: boolean,
): { start: number; end: number } {
  if (!resposta) return { start: knobs.windowStartHour, end: knobs.windowEndHour };
  return { start: knobs.respostaStartHour, end: knobs.respostaEndHour };
}

function insideWindow(
  wall: Wall,
  knobs: PacingKnobs,
  janela: { start: number; end: number },
): boolean {
  if (!knobs.allowSunday && wall.dow === 0) return false;
  const { start, end } = janela;
  // start < end: janela comum (ex.: 7h-22h). start > end: cruza a meia-noite
  // (ex.: 22h-7h) — "dentro" é h >= start OU h < end, não AND. `windowIsValid`
  // só barra start === end (janela de comprimento zero/ambígua); os outros
  // dois casos chegam aqui de propósito.
  return start < end ? wall.h >= start && wall.h < end : wall.h >= start || wall.h < end;
}

/** Próxima abertura de janela ESTRITAMENTE depois de `now` (pula domingo se evitado). */
function nextWindowOpen(
  now: Date,
  knobs: PacingKnobs,
  janela: { start: number; end: number } = { start: knobs.windowStartHour, end: knobs.windowEndHour },
): Date {
  const w = wallClock(now, knobs.timezone);
  for (let add = 0; ; add += 1) {
    // Date.UTC normaliza overflow de dia/mês em instantFromWall.
    const candidate = instantFromWall(w.y, w.mo, w.d + add, janela.start, knobs.timezone);
    if (candidate.getTime() <= now.getTime()) continue;
    if (!knobs.allowSunday && wallClock(candidate, knobs.timezone).dow === 0) continue;
    return candidate;
  }
}

/**
 * Abertura do PRÓXIMO dia permitido (cap diário reseta na meia-noite local).
 *
 * Usa a janela de DISPARO, não a de resposta, de propósito: cap diário é
 * proteção anti-ban e vale para qualquer envio. Se o cap for atingido às 3h por
 * causa de uma resposta a quem escreveu, o "amanhã" que se anuncia é o
 * reaparecimento do número às 7h, e isso é a única coisa que faz sentido
 * dizer a quem pagou.
 */
function nextDayOpen(now: Date, knobs: PacingKnobs): Date {
  const w = wallClock(now, knobs.timezone);
  for (let add = 1; ; add += 1) {
    const candidate = instantFromWall(w.y, w.mo, w.d + add, knobs.windowStartHour, knobs.timezone);
    if (!knobs.allowSunday && wallClock(candidate, knobs.timezone).dow === 0) continue;
    return candidate;
  }
}

/** Render local legível para a mensagem de veto (pt-br vê hora do SEU fuso). */
function formatInTz(instant: Date, timezone: string): string {
  // sv-SE rende 'YYYY-MM-DD HH:mm:ss' — ISO-like, sem dependência.
  return `${new Intl.DateTimeFormat('sv-SE', {
    timeZone: timezone,
    dateStyle: 'short',
    timeStyle: 'medium',
  }).format(instant)} (${timezone})`;
}
