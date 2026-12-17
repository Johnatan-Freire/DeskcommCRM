/**
 * Coalescência de rajada inbound — a janela que junta as mensagens de UM contato
 * em UM turno.
 *
 * Morava inline no `drain.ts`; saiu para cá com teste próprio (issue #1390)
 * porque o comportamento carrega duas leis que se cruzam — a janela de debounce
 * e a exclusão do job em HOLD — e as duas precisam de régua própria.
 *
 * Contrato:
 *   - mensagem que chega enquanto há job PENDING **do mesmo contato** com a
 *     janela ainda aberta (`run_after > now()`) viaja de carona nele: o turno lê
 *     o histórico completo e responde a todas as mensagens do lote;
 *   - mensagem que chega fora da janela abre janela nova;
 *   - `debounceMs = 0` desliga a coalescência: job imediato, zero consulta.
 *
 * A janela é ANCORADA no primeiro job, não deslizante: mensagens que chegam
 * dentro dela não empurram o `run_after` para frente (nada aqui faz update de
 * `run_after`). Quem mede o pior caso com contato falante é
 * `debounce.medicao.test.ts`.
 */
import type pg from 'pg';

/**
 * Job pendente do contato cuja janela ainda não venceu — a carona desta
 * mensagem.
 *
 * ⚠️ `run_after > now()` sozinho casa com um job em HOLD (`enforceHolds`,
 * session-watchdog.ts), que usa `run_after = 'infinity'` como marcador, e
 * 'infinity' É maior que `now()`. Um job em hold por sessão MORTA (WhatsApp
 * reconectado, sessão antiga arquivada) nunca libera — a condição de liberação
 * exige a MESMA sessão antiga voltar a 'WORKING', o que não acontece nunca.
 * Sem esta exclusão, TODA mensagem nova do mesmo contato — inclusive na sessão
 * NOVA — coalescia nesse job morto para sempre: o cliente escrevia, o evento
 * saía "done" sem erro nenhum, e nenhum turno rodava. Medido em produção
 * (2026-09-14): 6 mensagens ao longo de 7h, zero resposta, zero job novo — só o
 * coalescing silencioso repetido no mesmo job com `held_run_after` no payload.
 *
 * ⚠️ A carona fica ANOTADA no job (`carona_inbound_message_ids`). O turno é
 * pinado na PRIMEIRA mensagem da rajada, e a guarda de mensagem superada
 * (`inboundMessageSuperseded`, inbound-turn.ts) descarta o turno quando há
 * inbound mais novo — supondo que ele tem turno próprio. A carona NÃO tem: sem
 * a anotação, o turno se descartava por causa das mensagens que ele mesmo
 * carregava, e ninguém respondia. Medido em produção (2026-12-17): três
 * mensagens em 14 s, a 2ª e a 3ª de carona, turno pulado como "superado", job
 * `done` sem erro, lead sem resposta — 5 rajadas assim em 30 dias.
 *
 * Achar e anotar é UM comando (`update ... returning`), com `skip locked`: se o
 * claim estiver segurando a linha, a mensagem não pega carona e abre turno
 * próprio, em vez de anotar num job que já começou a rodar.
 */
export const SQL_JOB_PARA_COALESCER = `update job_queue j
   set payload = case
         when $3::text is null then j.payload
         else jsonb_set(j.payload, '{carona_inbound_message_ids}',
                        coalesce(j.payload->'carona_inbound_message_ids', '[]'::jsonb) || to_jsonb($3::text))
       end
 where j.id = (select id from job_queue
                where organization_id = $1 and contact_id = $2
                  and kind = 'inbound_turn' and status = 'pending' and run_after > now()
                  and not (payload ? 'held_run_after')
                limit 1
                for update skip locked)
 returning j.id`;

/** O que fazer com a mensagem que acabou de chegar. */
export type DecisaoDeRajada =
  | { tipo: 'coalescido'; jobId: string }
  | { tipo: 'enfileirar'; runAfter: Date | undefined };

/** De quem é a rajada, e qual mensagem chegou agora (anotada como carona). */
export interface AlvoDaRajada {
  organizationId: string;
  contactId: string;
  inboundMessageId?: string | null;
}

/** Job pendente do contato que pode receber a mensagem de carona — e a anota nele. */
export async function buscarJobParaCoalescer(
  pool: pg.Pool,
  alvo: AlvoDaRajada,
): Promise<string | undefined> {
  const { rows } = await pool.query<{ id: string }>(SQL_JOB_PARA_COALESCER, [
    alvo.organizationId,
    alvo.contactId,
    alvo.inboundMessageId ?? null,
  ]);
  return rows[0]?.id;
}

/**
 * Janela da rajada aberta por esta mensagem: `undefined` quando não há debounce
 * (o job nasce claimável agora).
 *
 * `agora` é injetável porque a janela é aritmética — o teste prende o número
 * sem depender do relógio.
 */
export function janelaDeRajada(debounceMs: number, agora: number = Date.now()): Date | undefined {
  return debounceMs > 0 ? new Date(agora + debounceMs) : undefined;
}

/**
 * Teto da janela de rajada configurável por agente (#1856): não deixar ninguém
 * travar o atendimento sem querer. Vale também como default de tela/UX.
 */
export const TETO_DEBOUNCE_MS = 60_000;

/**
 * Janela de rajada EFETIVA de um agente.
 *
 * `null`/`undefined` (campo vazio na versão) = o `INBOUND_DEBOUNCE_MS` da
 * instalação — regressão zero para quem nunca mexeu no campo. O valor
 * configurado é CLAMPADO em [0, TETO_DEBOUNCE_MS]: 0 desliga a coalescência e
 * valores acima do teto (dado sujo que entrou por fora da validação) caem para
 * 60s em vez de travar o atendimento.
 */
export function debounceEfetivo(
  configurado: number | null | undefined,
  padraoInstalacao: number,
): number {
  if (configurado === null || configurado === undefined) return padraoInstalacao;
  return Math.min(Math.max(0, configurado), TETO_DEBOUNCE_MS);
}

/** Decide entre carona em job existente e janela nova. */
export async function decidirRajada(
  pool: pg.Pool,
  alvo: AlvoDaRajada,
  debounceMs: number,
  agora: number = Date.now(),
): Promise<DecisaoDeRajada> {
  if (debounceMs > 0) {
    const jobId = await buscarJobParaCoalescer(pool, alvo);
    if (jobId !== undefined) return { tipo: 'coalescido', jobId };
  }
  return { tipo: 'enfileirar', runAfter: janelaDeRajada(debounceMs, agora) };
}
