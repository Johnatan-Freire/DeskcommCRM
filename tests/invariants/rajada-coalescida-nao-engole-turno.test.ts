import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { inboundMessageSuperseded } from "@/lib/agent-engine/agent/inbound-turn";
import { decidirRajada } from "@/lib/agent-engine/edge/crm/debounce";

import { GOV_CONTACT_1, GOV_CONV_UNASSIGNED, GOV_ORG, GOV_SESSION, seedGov, sql } from "./gov-helpers";

/**
 * Rajada coalescida não pode engolir o turno.
 *
 * Produção, 2026-12-17: o lead mandou "Internet", "Quero curso de inglês" e
 * "Tbm" em 14 s. A 2ª e a 3ª chegaram dentro da janela de rajada e o drain as
 * pôs DE CARONA no job da 1ª (`decidirRajada`, debounce.ts) — sem turno
 * próprio, de propósito: o turno lê a conversa inteira. Quando o job rodou, a
 * guarda de mensagem superada (`inboundMessageSuperseded`) viu inbound mais
 * novo, supôs que ele tinha turno próprio e pulou. Job `done`, sem erro, e o
 * lead sem resposta nenhuma — 5 rajadas assim em 30 dias.
 *
 * Este invariante roda as DUAS peças de verdade contra Postgres real: a carona
 * fica anotada no job, e a guarda não conta a carona — mas segue contando o
 * que de fato resolve a conversa por outro caminho.
 */

const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT ?? 54329}/postgres`,
});
afterAll(() => pool.end());

const CV = GOV_CONV_UNASSIGNED;
const CT = GOV_CONTACT_1;
const M1 = "dddddddd-0000-4000-8000-000000000001";
const M2 = "dddddddd-0000-4000-8000-000000000002";
const M3 = "dddddddd-0000-4000-8000-000000000003";
const M4 = "dddddddd-0000-4000-8000-000000000004";
const JOB = "dddddddd-1111-4000-8000-000000000001";

function inserirMensagem(id: string, segundos: number, direcao = "inbound", via = "ai"): void {
  sql(`insert into public.messages
        (id, organization_id, conversation_id, channel_session_id, contact_id,
         type, direction, status, sent_via, body, sent_at, created_at)
       values ('${id}', '${GOV_ORG}', '${CV}', '${GOV_SESSION}', '${CT}',
               'text', '${direcao}', 'received', '${via}', 'rajada',
               now() + interval '${segundos} seconds', now() + interval '${segundos} seconds');`);
}

async function jobCriadoEm(): Promise<Date> {
  const { rows } = await pool.query<{ created_at: Date }>("select created_at from job_queue where id = $1", [JOB]);
  return rows[0]!.created_at;
}

async function caronas(): Promise<string[]> {
  const { rows } = await pool.query<{ ids: string[] | null }>(
    "select array(select jsonb_array_elements_text(payload->'carona_inbound_message_ids')) as ids from job_queue where id = $1",
    [JOB],
  );
  return rows[0]?.ids ?? [];
}

beforeEach(() => {
  seedGov();
  sql(`delete from public.job_queue where contact_id = '${CT}';
       delete from public.messages where conversation_id = '${CV}';`);
  inserirMensagem(M1, 0);
  // O job da 1ª mensagem, ainda dentro da janela de 8 s — como o drain o deixa.
  sql(`insert into public.job_queue (id, organization_id, contact_id, kind, status, run_after, payload)
       values ('${JOB}', '${GOV_ORG}', '${CT}', 'inbound_turn', 'pending', now() + interval '8 seconds',
               jsonb_build_object('conversation_id', '${CV}', 'contact_id', '${CT}',
                                  'channel_session_id', '${GOV_SESSION}', 'inbound_message_id', '${M1}',
                                  'crm_event_id', '${JOB}'));`);
});

describe("rajada coalescida: a carona é do turno, não o supera", () => {
  it("a mensagem que pega carona fica anotada no job", async () => {
    const alvo = { organizationId: GOV_ORG, contactId: CT };
    expect(await decidirRajada(pool, { ...alvo, inboundMessageId: M2 }, 8_000)).toEqual({ tipo: "coalescido", jobId: JOB });
    expect(await decidirRajada(pool, { ...alvo, inboundMessageId: M3 }, 8_000)).toEqual({ tipo: "coalescido", jobId: JOB });
    expect(await caronas()).toEqual([M2, M3]);
  });

  it("o caso de produção: 3 mensagens, 2 de carona — o turno NÃO é pulado", async () => {
    const alvo = { organizationId: GOV_ORG, contactId: CT };
    await decidirRajada(pool, { ...alvo, inboundMessageId: M2 }, 8_000);
    await decidirRajada(pool, { ...alvo, inboundMessageId: M3 }, 8_000);
    inserirMensagem(M2, 12);
    inserirMensagem(M3, 14);

    const res = await inboundMessageSuperseded(pool, GOV_ORG, CV, M1, await jobCriadoEm(), await caronas());
    expect(res).toBeNull();
  });

  it("controle: sem a anotação, a mesma rajada é pulada — o teste morde", async () => {
    inserirMensagem(M2, 12);
    inserirMensagem(M3, 14);

    const res = await inboundMessageSuperseded(pool, GOV_ORG, CV, M1, await jobCriadoEm(), []);
    expect(res?.supersededBy).toBe("newer_message");
  });

  it("inbound mais novo que NÃO veio de carona (tem turno próprio) segue superando", async () => {
    await decidirRajada(pool, { organizationId: GOV_ORG, contactId: CT, inboundMessageId: M2 }, 8_000);
    inserirMensagem(M2, 12);
    inserirMensagem(M4, 60);

    const res = await inboundMessageSuperseded(pool, GOV_ORG, CV, M1, await jobCriadoEm(), await caronas());
    expect(res?.supersededBy).toBe("newer_message");
  });

  it("resposta de humano depois da rajada segue superando", async () => {
    await decidirRajada(pool, { organizationId: GOV_ORG, contactId: CT, inboundMessageId: M2 }, 8_000);
    inserirMensagem(M2, 12);
    inserirMensagem(M4, 20, "outbound", "user");

    const res = await inboundMessageSuperseded(pool, GOV_ORG, CV, M1, await jobCriadoEm(), await caronas());
    expect(res?.supersededBy).toBe("newer_message");
  });

  it("job em hold não recebe carona nem anotação", async () => {
    sql(`update public.job_queue set run_after = 'infinity',
           payload = payload || jsonb_build_object('held_run_after', now()) where id = '${JOB}';`);

    const decisao = await decidirRajada(pool, { organizationId: GOV_ORG, contactId: CT, inboundMessageId: M2 }, 8_000);
    expect(decisao.tipo).toBe("enfileirar");
    expect(await caronas()).toEqual([]);
  });
});
