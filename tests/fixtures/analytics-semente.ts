/**
 * Semente determinística da API Analytics (Fase 2) — FICTÍCIA do começo ao fim.
 *
 * Usada por `tests/invariants/analytics-agregadores.test.ts` (isolamento,
 * réguas, equivalência com as telas, supressão) e pelo gerador das fixtures do
 * contrato (`docs/specs/analytics-v1-fixtures/`). Dois tenants:
 *
 *  - ORG_A: o caso rico — funil com qualificação configurada, ganhos, perdas,
 *    lead reaberto, movimentos repetidos, conversas, follow-up, pré-matrículas;
 *  - ORG_B: volume e números DIFERENTES de propósito (30 leads, todos ganhos),
 *    para que qualquer vazamento entre organizações mude uma contagem de A.
 *
 * Armadilhas de junção entre organizações, todas gravadas em A apontando para B:
 *  - atividade `stage_changed` de um lead de A cujo destino é etapa de B;
 *  - pré-matrícula de A ligada a lead de B;
 *  - `settings.qualificacao.stage_id` de um funil de A apontando para etapa de B
 *    (funil A2: a qualificação tem de ficar "não configurada", nunca "de B").
 *
 * Textos pessoais-isca: todo marcador de `MARCADORES_PESSOAIS` está gravado em
 * algum campo livre (nome, telefone, e-mail, título, descrição, motivo livre,
 * corpo de mensagem, nome completo, curso) e não pode aparecer em saída nenhuma.
 * O nome da etapa de B ('OrgB-Etapa-Proibida') é marcador de ISOLAMENTO, não pessoal:
 * pode sair nas respostas de B e nunca nas de A.
 *
 * Janela de referência: [2026-11-01, 2026-12-01) no fuso America/Sao_Paulo.
 * Instantes em UTC explícito; `now()` só nas linhas de FOTOGRAFIA (pendências).
 * Gatilhos desligados com `session_replication_role = replica` (como superusuário):
 * a semente grava o estado final que quer, sem os carimbos de `now()` dos gatilhos.
 */

export const ORG_A = "0a000000-0000-4000-8000-000000000001";
export const ORG_B = "0b000000-0000-4000-8000-000000000001";
export const FUNIL_A = "0a000000-0000-4000-8000-0000000000f1";
export const FUNIL_A2 = "0a000000-0000-4000-8000-0000000000f2";
export const FUNIL_B = "0b000000-0000-4000-8000-0000000000f1";
export const ETAPA = {
  A1: "0a000000-0000-4000-8000-0000000000a1",
  A2: "0a000000-0000-4000-8000-0000000000a2",
  A3: "0a000000-0000-4000-8000-0000000000a3",
  AW: "0a000000-0000-4000-8000-0000000000a4",
  AL: "0a000000-0000-4000-8000-0000000000a5",
  X1: "0a000000-0000-4000-8000-0000000000c1",
  B1: "0b000000-0000-4000-8000-0000000000b1",
  B2: "0b000000-0000-4000-8000-0000000000b2",
  B3: "0b000000-0000-4000-8000-0000000000b3",
} as const;

export const JANELA = { de: "2026-11-01", ate: "2026-12-01" } as const;

/** Nada disto pode sair em resposta nenhuma. */
export const MARCADORES_PESSOAIS = [
  "Fulano Sigiloso",
  "61999990000",
  "sigilo@exemplo.com",
  "Negocio Sigiloso",
  "Observacao sigilosa",
  "desistiu por motivo pessoal",
  "123.456.789-00",
  "Curso Secreto XYZ",
  "Beltrana Reservada",
] as const;

export const SEMENTE_SQL = String.raw`
set session_replication_role = replica;

insert into public.organizations (id, slug, legal_name, display_name, timezone) values
  ('${ORG_A}', 'analytics-a', 'Escola A Ltda', 'Escola A', 'America/Sao_Paulo'),
  ('${ORG_B}', 'analytics-b', 'Escola B Ltda', 'Escola B', 'America/Sao_Paulo');

insert into public.crm_pipelines (id, organization_id, name, slug, position, settings) values
  ('${FUNIL_A}', '${ORG_A}', 'Comercial', 'comercial', 1,
   jsonb_build_object('qualificacao', jsonb_build_object('stage_id', '${ETAPA.A2}'),
                      'lost_reasons', jsonb_build_array(jsonb_build_object('label','Preco alto','categoria','Nos')))),
  ('${FUNIL_A2}', '${ORG_A}', 'Secundario', 'secundario', 2,
   jsonb_build_object('qualificacao', jsonb_build_object('stage_id', '${ETAPA.B2}'))),
  ('${FUNIL_B}', '${ORG_B}', 'Funil B', 'funil-b', 1, '{}'::jsonb);

insert into public.crm_stages (id, organization_id, pipeline_id, name, slug, position, is_won, is_lost, expected_duration_hours) values
  ('${ETAPA.A1}', '${ORG_A}', '${FUNIL_A}', 'Novo', 'novo', 1, false, false, null),
  ('${ETAPA.A2}', '${ORG_A}', '${FUNIL_A}', 'Qualificado', 'qualificado', 2, false, false, null),
  ('${ETAPA.A3}', '${ORG_A}', '${FUNIL_A}', 'Proposta', 'proposta', 3, false, false, 24),
  ('${ETAPA.AW}', '${ORG_A}', '${FUNIL_A}', 'Ganho', 'ganho', 4, true, false, null),
  ('${ETAPA.AL}', '${ORG_A}', '${FUNIL_A}', 'Perdido', 'perdido', 5, false, true, null),
  ('${ETAPA.X1}', '${ORG_A}', '${FUNIL_A2}', 'Entrada', 'entrada', 1, false, false, null),
  ('${ETAPA.B1}', '${ORG_B}', '${FUNIL_B}', 'OrgB-Etapa-Proibida', 'b1', 1, false, false, null),
  ('${ETAPA.B2}', '${ORG_B}', '${FUNIL_B}', 'B Dois', 'b2', 2, false, false, null),
  ('${ETAPA.B3}', '${ORG_B}', '${FUNIL_B}', 'B Tres', 'b3', 3, true, false, null);

-- ── Contatos de A (9 na janela, 1 fundido) e de B ──────────────────────────
insert into public.contacts (id, organization_id, name, phone_number, email, created_at, is_merged_into)
select md5('A-contato-' || i)::uuid, '${ORG_A}',
       case when i = 1 then 'Fulano Sigiloso' else 'Contato ' || i end,
       case when i = 1 then '+5561999990000' else '+55610000000' || i end,
       case when i = 1 then 'sigilo@exemplo.com' else null end,
       timestamptz '2026-11-02 15:00Z' + (i || ' hours')::interval,
       null
from generate_series(1, 9) i;
insert into public.contacts (id, organization_id, name, created_at, is_merged_into) values
  (md5('A-contato-fundido')::uuid, '${ORG_A}', 'Beltrana Reservada', timestamptz '2026-11-02 18:00Z', md5('A-contato-1')::uuid);
insert into public.contacts (id, organization_id, name, created_at)
select md5('B-contato-' || i)::uuid, '${ORG_B}', 'Beltrana Reservada ' || i, timestamptz '2026-11-04 12:00Z'
from generate_series(1, 30) i;

-- ── Leads de A: 20 na coorte ────────────────────────────────────────────────
--  1..6  ganhos (fechados 20/11)          7..11 perdidos (fechados 21/11)
--  12    reaberto (perdido e voltou)      13..20 abertos
--  fontes: 1..8 meta_ads (1..6 com ctwa_clid), 9..14 site (utm), 15..20 manual
insert into public.crm_leads (id, organization_id, pipeline_id, stage_id, title, description, status,
  source, source_metadata, value_cents, currency, created_at, closed_at, lost_reason, lost_from_stage_id, stage_changed_at)
select md5('A-lead-' || i)::uuid, '${ORG_A}', '${FUNIL_A}',
       case when i <= 6 then '${ETAPA.AW}'::uuid when i <= 11 then '${ETAPA.AL}'::uuid
            when i in (12, 13, 14) then '${ETAPA.A3}'::uuid else '${ETAPA.A1}'::uuid end,
       'Negocio Sigiloso ' || i, 'Observacao sigilosa do lead ' || i,
       case when i <= 6 then 'won' when i <= 11 then 'lost' else 'open' end,
       case when i <= 8 then 'meta_ads' when i <= 14 then 'site' else 'manual' end,
       case when i <= 6 then jsonb_build_object('ad_id', '12000000000000' || (i % 2), 'ad_source_id', 'clid-' || i)
            when i <= 8 then jsonb_build_object('ad_id', '12000000000000' || (i % 2))
            when i <= 14 then jsonb_build_object('utm_campaign', 'matricula_2027')
            else '{}'::jsonb end,
       150000, 'BRL',
       timestamptz '2026-11-03 12:00Z' + (i || ' hours')::interval,
       case when i <= 6 then timestamptz '2026-11-20 15:00Z' when i <= 11 then timestamptz '2026-11-21 15:00Z' end,
       case when i in (7, 8) then 'Preco alto' when i in (9, 10) then 'price'
            when i = 11 then 'Fulano Sigiloso desistiu por motivo pessoal' end,
       case when i between 7 and 11 then '${ETAPA.A3}'::uuid end,
       timestamptz '2026-11-16 12:00Z'
from generate_series(1, 20) i;

-- Antes da janela, encerrados nela (movimento); e um depois da janela.
insert into public.crm_leads (id, organization_id, pipeline_id, stage_id, title, status, source, value_cents, currency,
  created_at, closed_at, stage_changed_at)
select md5('A-antigo-' || i)::uuid, '${ORG_A}', '${FUNIL_A}', '${ETAPA.AW}', 'Negocio Sigiloso antigo', 'won', 'manual',
       90000, 'BRL', timestamptz '2026-10-10 12:00Z', timestamptz '2026-11-15 12:00Z', timestamptz '2026-11-15 12:00Z'
from generate_series(1, 3) i;
insert into public.crm_leads (id, organization_id, pipeline_id, stage_id, title, status, source, created_at)
values (md5('A-futuro')::uuid, '${ORG_A}', '${FUNIL_A}', '${ETAPA.A1}', 'Negocio Sigiloso futuro', 'open', 'site',
        timestamptz '2026-12-05 12:00Z');
-- Funil secundário: 2 leads abertos, qualificação apontando para B (armadilha).
insert into public.crm_leads (id, organization_id, pipeline_id, stage_id, title, status, source, created_at, stage_changed_at)
select md5('A2-lead-' || i)::uuid, '${ORG_A}', '${FUNIL_A2}', '${ETAPA.X1}', 'Negocio Sigiloso A2', 'open', 'manual',
       timestamptz '2026-11-10 12:00Z', timestamptz '2026-11-10 12:00Z'
from generate_series(1, 2) i;

-- ── Leads de B: 30, todos ganhos, todos meta_ads ────────────────────────────
insert into public.crm_leads (id, organization_id, pipeline_id, stage_id, title, status, source, source_metadata,
  created_at, closed_at, stage_changed_at)
select md5('B-lead-' || i)::uuid, '${ORG_B}', '${FUNIL_B}', '${ETAPA.B3}', 'Negocio Sigiloso B', 'won', 'meta_ads',
       jsonb_build_object('ad_id', '99999999', 'ad_source_id', 'clid-b'),
       timestamptz '2026-11-04 12:00Z', timestamptz '2026-11-06 12:00Z', timestamptz '2026-11-06 12:00Z'
from generate_series(1, 30) i;

-- ── Atividades stage_changed ────────────────────────────────────────────────
create temporary table _ativ (lead uuid, org uuid, de uuid, para uuid, quando timestamptz) on commit drop;
insert into _ativ
  select md5('A-lead-' || i)::uuid, '${ORG_A}'::uuid, '${ETAPA.A1}'::uuid, '${ETAPA.A2}'::uuid, timestamptz '2026-11-05 12:00Z' + (i || ' minutes')::interval
  from generate_series(1, 14) i
  union all
  select md5('A-lead-' || i)::uuid, '${ORG_A}', '${ETAPA.A2}', '${ETAPA.A3}', timestamptz '2026-11-08 12:00Z' + (i || ' minutes')::interval
  from generate_series(1, 11) i
  union all
  select md5('A-lead-' || i)::uuid, '${ORG_A}', '${ETAPA.A3}', '${ETAPA.AW}', timestamptz '2026-11-20 15:00Z'
  from generate_series(1, 6) i
  union all
  select md5('A-lead-' || i)::uuid, '${ORG_A}', '${ETAPA.A3}', '${ETAPA.AL}', timestamptz '2026-11-21 15:00Z'
  from generate_series(7, 11) i
  union all
  -- lead 12: perdido e reaberto, depois vai e volta (A3→A2→A3)
  select md5('A-lead-12')::uuid, '${ORG_A}', '${ETAPA.A3}', '${ETAPA.AL}', timestamptz '2026-11-10 12:00Z'
  union all select md5('A-lead-12')::uuid, '${ORG_A}', '${ETAPA.AL}', '${ETAPA.A3}', timestamptz '2026-11-12 12:00Z'
  union all select md5('A-lead-12')::uuid, '${ORG_A}', '${ETAPA.A3}', '${ETAPA.A2}', timestamptz '2026-11-14 12:00Z'
  union all select md5('A-lead-12')::uuid, '${ORG_A}', '${ETAPA.A2}', '${ETAPA.A3}', timestamptz '2026-11-16 12:00Z'
  union all
  -- antigo 1: já estava em A3 antes da janela, sai dentro dela
  select md5('A-antigo-1')::uuid, '${ORG_A}', '${ETAPA.A3}', '${ETAPA.AW}', timestamptz '2026-11-15 12:00Z'
  union all
  -- lead 14 movido pela IA: grafia { de, para } (a tela lê as duas)
  select md5('A-lead-14')::uuid, '${ORG_A}', null, null, timestamptz '2026-11-09 12:00Z'
  union all
  -- ARMADILHA: lead de A movido para etapa de B
  select md5('A-lead-13')::uuid, '${ORG_A}', '${ETAPA.A3}', '${ETAPA.B1}', timestamptz '2026-11-25 12:00Z'
  union all
  select md5('B-lead-' || i)::uuid, '${ORG_B}', '${ETAPA.B1}', '${ETAPA.B2}', timestamptz '2026-11-05 12:00Z'
  from generate_series(1, 30) i;

insert into public.crm_lead_activities (id, organization_id, lead_id, source_module, type, actor_kind, payload, performed_at)
select md5('ativ-' || lead || '-' || quando)::uuid, org, lead, 'crm', 'stage_changed', 'system',
       jsonb_build_object('from_stage_id', de, 'to_stage_id', para, 'note', 'Observacao sigilosa'), quando
from _ativ where para is not null;
insert into public.crm_lead_activities (id, organization_id, lead_id, source_module, type, actor_kind, payload, performed_at)
values (md5('ativ-A-lead-14-ia')::uuid, '${ORG_A}', md5('A-lead-14')::uuid, 'agent', 'stage_changed', 'system',
        jsonb_build_object('de', '${ETAPA.A2}', 'para', '${ETAPA.A3}'), timestamptz '2026-11-09 12:00Z');

-- ── Conversas e mensagens de A ──────────────────────────────────────────────
insert into public.channel_sessions (id, organization_id, provider, waha_session_name, webhook_secret_encrypted, status)
values (md5('A-canal')::uuid, '${ORG_A}', 'waha', 'analytics-a', '\x00'::bytea, 'WORKING'),
       (md5('B-canal')::uuid, '${ORG_B}', 'waha', 'analytics-b', '\x00'::bytea, 'WORKING');

-- conv 1..5: IA responde em 30·k s; 6: humano em 600 s; 7: sem resposta (aguardando há 2h,
-- fotografia); 8: grupo (fora); 9: só histórico (fora).
insert into public.conversations (id, organization_id, contact_id, channel_session_id, status, is_group,
  last_inbound_at, last_outbound_at)
select md5('A-conv-' || k)::uuid, '${ORG_A}', md5('A-contato-' || k)::uuid, md5('A-canal')::uuid,
       'open', k = 8,
       case when k = 7 then now() - interval '2 hours' else timestamptz '2026-11-10 13:00Z' end,
       case when k <= 6 then timestamptz '2026-11-10 14:00Z' end
from generate_series(1, 9) k;

insert into public.messages (id, organization_id, conversation_id, channel_session_id, contact_id, type, direction,
  sent_via, origem, body, sent_at)
select md5('A-msg-in-' || k)::uuid, '${ORG_A}', md5('A-conv-' || k)::uuid, md5('A-canal')::uuid,
       md5('A-contato-' || k)::uuid, 'text', 'inbound', 'crm',
       case when k = 9 then 'historico' else 'ao_vivo' end,
       'Meu CPF e 123.456.789-00, sou Fulano Sigiloso',
       timestamptz '2026-11-10 13:00Z' + (k || ' hours')::interval
from generate_series(1, 9) k;
insert into public.messages (id, organization_id, conversation_id, channel_session_id, contact_id, type, direction,
  sent_via, origem, body, status, sent_at)
select md5('A-msg-out-' || k)::uuid, '${ORG_A}', md5('A-conv-' || k)::uuid, md5('A-canal')::uuid,
       md5('A-contato-' || k)::uuid, 'text', 'outbound',
       case when k <= 5 then 'ai' else 'user' end, 'ao_vivo', 'Ola Fulano Sigiloso', 'sent',
       timestamptz '2026-11-10 13:00Z' + (k || ' hours')::interval
         + case when k <= 5 then (30 * k || ' seconds')::interval else interval '600 seconds' end
from generate_series(1, 6) k;
-- B: 10 conversas respondidas em 1 s (vazamento mudaria a mediana de A).
insert into public.conversations (id, organization_id, contact_id, channel_session_id, status, last_inbound_at)
select md5('B-conv-' || k)::uuid, '${ORG_B}', md5('B-contato-' || k)::uuid, md5('B-canal')::uuid, 'open',
       now() - interval '30 hours'
from generate_series(1, 10) k;
insert into public.messages (id, organization_id, conversation_id, channel_session_id, contact_id, type, direction,
  sent_via, body, sent_at)
select md5('B-msg-' || k || '-' || d)::uuid, '${ORG_B}', md5('B-conv-' || k)::uuid, md5('B-canal')::uuid,
       md5('B-contato-' || k)::uuid, 'text', d, case when d = 'outbound' then 'ai' else 'crm' end, 'Beltrana Reservada',
       timestamptz '2026-11-11 12:00Z' + case when d = 'outbound' then interval '1 second' else interval '0' end
from generate_series(1, 10) k, unnest(array['inbound', 'outbound']) d;

-- ── Follow-up de A: 8 inscrições na janela ──────────────────────────────────
insert into public.followup_flow_pointers (id, organization_id, name) values
  (md5('A-fluxo')::uuid, '${ORG_A}', 'Reengajamento'),
  (md5('B-fluxo')::uuid, '${ORG_B}', 'Fluxo B');
insert into public.followup_flow_versions (id, organization_id, pointer_id, graph) values
  (md5('A-fluxo-v1')::uuid, '${ORG_A}', md5('A-fluxo')::uuid, '{}'::jsonb),
  (md5('B-fluxo-v1')::uuid, '${ORG_B}', md5('B-fluxo')::uuid, '{}'::jsonb);
insert into public.followup_enrollments (id, organization_id, pointer_id, version_id, contact_id, current_node_id,
  status, outcome, started_at)
select md5('A-insc-' || i)::uuid, '${ORG_A}', md5('A-fluxo')::uuid, md5('A-fluxo-v1')::uuid,
       md5('A-contato-' || (1 + (i % 7)))::uuid, 'n1',
       case when i <= 5 then 'completed' when i = 6 then 'cancelled' else 'active' end,
       case when i <= 3 then 'converted' when i <= 5 then 'replied' when i = 6 then 'opted_out' end,
       timestamptz '2026-11-12 12:00Z' + (i || ' minutes')::interval
from generate_series(1, 8) i;
insert into public.followup_enrollments (id, organization_id, pointer_id, version_id, contact_id, current_node_id,
  status, outcome, started_at)
select md5('B-insc-' || i)::uuid, '${ORG_B}', md5('B-fluxo')::uuid, md5('B-fluxo-v1')::uuid,
       md5('B-contato-' || i)::uuid, 'n1', 'completed', 'converted', timestamptz '2026-11-12 12:00Z'
from generate_series(1, 20) i;

-- ── Pré-matrículas de A: 7 na janela (uma ligada a lead de B — armadilha) ───
insert into public.pre_matriculas (id, organization_id, contact_id, lead_id, nome_completo, email, telefone, curso, turno,
  consentimento_em, consentimento_texto, status, origem, created_at)
select md5('A-pre-' || i)::uuid, '${ORG_A}', md5('A-contato-' || i)::uuid,
       case when i = 7 then md5('B-lead-1')::uuid when i <= 5 then md5('A-lead-' || i)::uuid end,
       'Fulano Sigiloso ' || i, 'sigilo@exemplo.com', '+5561999990000', 'Curso Secreto XYZ', 'noite',
       timestamptz '2026-11-15 12:00Z', 'Aceito',
       case when i <= 2 then 'nova' when i = 3 then 'em_atendimento' when i <= 6 then 'matriculado' else 'desistiu' end,
       case when i <= 4 then 'agente_ia' else 'equipe' end,
       timestamptz '2026-11-15 12:00Z' + (i || ' minutes')::interval
from generate_series(1, 7) i;
insert into public.pre_matriculas (id, organization_id, contact_id, nome_completo, email, telefone, curso, turno,
  consentimento_em, consentimento_texto, status, created_at)
select md5('B-pre-' || i)::uuid, '${ORG_B}', md5('B-contato-' || i)::uuid, 'Beltrana Reservada', 'b@exemplo.com',
       '+5561888880000', 'Curso B', 'manha', timestamptz '2026-11-15 12:00Z', 'Aceito', 'matriculado',
       timestamptz '2026-11-15 12:00Z'
from generate_series(1, 25) i;

set session_replication_role = origin;
`;
