/**
 * Tool consolidada `get_lead_context` pós-fusão: o payload CURADO (contato +
 * últimas N mensagens) agora vem de LEITURA DIRETA das tabelas canônicas do CRM
 * (contacts/conversations/messages — mesmo banco), não mais de tools MCP.
 *
 * Garantias preservadas do design original:
 *   - org-scoped: TODA query filtra organization_id + contact_id de fonte
 *     confiável (closure do job — regra dura nº 1), nunca de payload;
 *   - erro vira MENSAGEM DE ENSINO pt-br pro modelo, nunca stack cru;
 *   - determinístico: mesmo input ⇒ mesmo payload byte-a-byte (truncamento é
 *     função pura do conteúdo);
 *   - is_blocked lido DIRETO da fonte (contacts) — não existe mais cache.
 */
import type { Queryable } from '../../queue/queue';
import type { CrmEdgeConfig } from './mcp-client';
import { deriveLgpdFromContact, type LgpdInput } from '../../guardrails/lgpd/legal-basis';
import { isoLocalComOffset } from '@/lib/tempo/agora';
import { nomeDoContato } from '@/lib/contacts/rotulo-do-contato';
import { frameMediaBody, INICIO_DA_MOLDURA_DE_MIDIA } from './moldura-de-midia';

/**
 * Heurística conservadora de contagem: ~3,5 chars/token para pt-br (BPE real fica
 * entre 3,5 e 4; dividir por menos SUPERESTIMA tokens — erra pro lado seguro).
 */
export const CHARS_PER_TOKEN = 3.5;

export function countPayloadTokens(serialized: string): number {
  return Math.ceil(serialized.length / CHARS_PER_TOKEN);
}

/** Knobs do payload (env LEAD_CONTEXT_*; defaults documentados no .env.example). */
export interface LeadContextKnobs {
  /** Últimas N mensagens do histórico incluídas (default 20). */
  historyLimit: number;
  /** Teto do payload serializado, contado por countPayloadTokens (default 1000). */
  maxTokens: number;
}

/** Uma mensagem do histórico, já curada. */
export interface LeadContextMessage {
  direction: 'inbound' | 'outbound';
  /**
   * QUEM mandou o lado outbound — `undefined` em inbound (não se aplica).
   * Sem isto, uma mensagem que um atendente digitou manualmente do celular
   * chega ao modelo indistinguível de algo que ELE MESMO teria dito antes:
   * caso real desta VPS, o dono respondeu pessoalmente "Te amo" numa
   * conversa de teste, e o agente — lendo isso como fala própria — decidiu
   * sozinho passar o atendimento pra um humano, turno após turno, porque
   * "eu já disse algo estranho aqui" é sinal forte demais pra qualquer
   * instrução de prompt sobrepor.
   */
  sender_kind?: 'ai' | 'human_agent';
  /** Corpo textual; mídia usa o derivado (transcrição/visão/pdf) ou marcador [tipo]. */
  body: string;
  /**
   * ISO 8601 no FUSO DA ORGANIZAÇÃO, com o offset real daquele instante
   * (`2026-09-02T15:45:38-03:00`) — nunca UTC cru. Um agente instruído a ler o
   * horário de cada mensagem para decidir se a loja está aberta precisa da hora
   * de PAREDE do tenant, a mesma que o bloco `## Agora` do turno usa; entregar
   * aqui o `+00` do fuso da sessão do Postgres foi o defeito medido em produção
   * que `isoLocalComOffset` (lib/tempo/agora.ts) existe para consertar. Ainda
   * parseável por `Date.parse` (o offset preserva o instante exato).
   */
  sent_at: string;
  /** Metadados de mídia (Onda 3): presentes só em mensagens com mídia. */
  type?: string;
  media_storage_path?: string | null;
  media_mime?: string | null;
}

/**
 * A última decisão HUMANA sobre a próxima ação que o agente propôs.
 *
 * Sem isto, gravar a recusa não servia para nada: a Wave 4 mostrava a decisão ao
 * humano e a escondia de quem precisava dela — evento sem consumer, e o agente
 * reproporia o que já foi negado. A promessa do épico é que o que o humano
 * decide vira contexto que a IA usa para retomar.
 *
 * `action` viaja junto porque "aprovado" sem dizer O QUÊ não serve ao próximo
 * turno.
 */
export interface UltimaDecisaoHumana {
  action: string;
  decision: 'approved' | 'dismissed';
  at: string;
}

/** Payload curado que o modelo recebe. */
export interface LeadContext {
  /** ⚠️ É o id do CONTATO, não de um lead do funil. Ver `contact_id` abaixo. */
  lead_id: string;
  /**
   * O mesmo valor de `lead_id`, com o nome verdadeiro (issue #509).
   *
   * OPCIONAL no tipo, e não por preguiça: exigir o campo obrigaria a editar
   * fixtures em `tests/invariants/**`, que é CONGELADO pelo hook de governança
   * (`loop/hooks/freeze-invariants.sh` — invariante existente não se edita). A
   * produção sempre o preenche; quem constrói contexto à mão num teste não
   * precisa dele.
   */
  contact_id?: string;
  contact: {
    name: string | null;
    phone: string | null;
    email: string | null;
    tags: string[];
    /** contacts.is_blocked lido NESTE turno (fonte da verdade do gate 1). */
    is_blocked: boolean;
  };
  conversation_id: string | null;
  previous_service?: { label: string; outcomes: string[] };
  /**
   * `null` quando nenhum humano decidiu nada sobre propostas deste contato.
   *
   * OBRIGATÓRIO, e a interrogação já foi tentada e revertida: com `?:` o
   * compilador fica calado sobre um `LeadContext` que nasce cego, e o próximo
   * a montar um esquece a decisão sem ninguém perceber — a cegueira silenciosa
   * que esta wave existe para matar. `get-lead-context-decisao.test.ts` cobre o
   * PRODUTOR; o tipo cobre todo mundo que constrói um contexto. São camadas
   * diferentes, não alternativas.
   */
  last_human_decision: UltimaDecisaoHumana | null;
  /** Últimas N mensagens, da mais antiga para a mais nova. */
  messages: LeadContextMessage[];
}

export type LeadContextErrorCode = 'lead_not_found' | 'crm_error' | 'crm_unavailable';

/**
 * Resultado da tool. `ok:false` é a mensagem de ensino pro modelo — pt-br,
 * instrutiva, sem stack e sem credencial.
 */
export type LeadContextResult =
  | { ok: true; context: LeadContext; tokenCount: number; lgpd: LgpdInput }
  | { ok: false; error: { code: LeadContextErrorCode; message: string } };

function teach(code: LeadContextErrorCode, message: string): LeadContextResult {
  return { ok: false, error: { code, message } };
}

interface ContactRow {
  name: string | null;
  display_name: string | null;
  email: string | null;
  phone_number: string | null;
  tags: string[] | null;
  is_blocked: boolean;
  source: string | null;
  consent: Record<string, unknown> | null;
  is_anonymized: boolean;
}

interface DecisionRow {
  type: string;
  payload: Record<string, unknown> | null;
  reason: string | null;
  performed_at: string;
}

/**
 * O texto vem do `payload.next_action`, não do `reason`.
 *
 * `reason` é a frase legível do humano ("Aprovou: ligar para o Carlos") e serve
 * à TELA; o payload guarda a ação crua, que é o que o próximo turno precisa
 * comparar com a proposta atual. Usar o reason obrigaria o modelo a desfazer o
 * prefixo em português — parsing de frase para recuperar dado que já existe
 * estruturado ao lado.
 */
function paraDecisao(row: DecisionRow): UltimaDecisaoHumana | null {
  const acao =
    typeof row.payload?.next_action === 'string' ? row.payload.next_action.trim() : '';
  if (acao === '') return null; // sem O QUÊ, dizer "aprovado" não ajuda ninguém.
  return {
    action: acao,
    decision: row.type === 'next_action_approved' ? 'approved' : 'dismissed',
    at: row.performed_at,
  };
}

interface HistoryRow {
  direction: 'inbound' | 'outbound';
  type: string;
  body: string | null;
  media_url: string | null;
  media_storage_path: string | null;
  media_mime: string | null;
  media_derived_text: string | null;
  sent_at: Date;
  sent_via: string | null;
}

export async function getLeadContext(
  db: Queryable,
  _cfg: CrmEdgeConfig,
  input: { tenantId: string; leadId: string; conversationId?: string | null; fuso: string },
  knobs: LeadContextKnobs,
): Promise<LeadContextResult> {
  const { rows: contactRows } = await db.query<ContactRow>(
    `select name, display_name, email, phone_number, tags, is_blocked, source, consent, is_anonymized
     from contacts where organization_id = $1 and id = $2`,
    [input.tenantId, input.leadId],
  );
  const contact = contactRows[0];
  if (!contact) {
    return teach(
      'lead_not_found',
      'não encontrei esse lead nesta organização — confira o lead antes de continuar; se o problema persistir, peça handoff humano.',
    );
  }

  // Conversa: a do job quando informada (fonte confiável); senão a 1:1 mais
  // recente do contato. Grupos NUNCA (regra dura nº 12).
  let conversationId = input.conversationId ?? null;
  if (conversationId === null) {
    const { rows } = await db.query<{ id: string }>(
      `select id from conversations
       where organization_id = $1 and contact_id = $2 and is_group = false
       order by last_message_at desc nulls last limit 1`,
      [input.tenantId, input.leadId],
    );
    conversationId = rows[0]?.id ?? null;
  }

  // A decisão vem do BARRAMENTO (crm_lead_activities), não de coluna nova: a
  // timeline já é a memória compartilhada entre humano e agente, e foi para isso
  // que a Wave 3 a construiu. Outra fonte seria o segundo funil que este épico
  // existe para acabar.
  //
  // Filtra por `contact_id` porque deste lado da casa `leadId` é o CONTATO —
  // e é assim que a decisão chega mesmo que o negócio tenha mudado de mãos.
  const { rows: decisaoRows } = await db.query<DecisionRow>(
    `select type, payload, reason, performed_at::text as performed_at
     from crm_lead_activities
     where organization_id = $1
       and contact_id = $2
       and type in ('next_action_approved', 'next_action_dismissed')
     order by performed_at desc, id desc
     limit 1`,
    [input.tenantId, input.leadId],
  );
  const lastHumanDecision = decisaoRows[0] ? paraDecisao(decisaoRows[0]) : null;

  // O EPISÓDIO de atendimento: inbound pela revisão carimbada na persistência;
  // outbound pelo início do episódio — por `sent_at` OU por `created_at`.
  //
  // Só `sent_at` cortava a mensagem que ABRE a conversa quando o humano inicia
  // pelo celular: o episódio nasce na PERSISTÊNCIA dessa mensagem
  // (`service_started_at`), 1,5–2,4s DEPOIS do horário real do WhatsApp dela.
  // Medido em produção (2026-09-26): 18 de 18 mensagens cortadas eram essa
  // abertura ("Olá Fulano… informações do curso"), e o agente respondia ao lead
  // sem saber o que o humano tinha oferecido. Todas foram persistidas depois do
  // início do episódio (0,2–0,6s); mensagem de episódio ENCERRADO foi
  // persistida antes da reabertura e continua fora — a regra de
  // `tests/invariants/service-boundary.test.ts` ("memória operacional deixa o
  // diálogo antigo") segue valendo.
  const history: HistoryRow[] = conversationId
    ? (
        await db.query<HistoryRow>(
          `select direction, type, body, media_url, media_storage_path, media_mime,
                  media_derived_text, sent_at, sent_via
           from messages
           where organization_id = $1 and conversation_id = $2
             and direction in ('inbound', 'outbound')
             and exists(select 1 from conversations c where c.organization_id=$1 and c.id=$2
               and ((messages.direction='inbound' and messages.service_revision=c.service_revision
                 and messages.demanda_id is not distinct from c.current_demanda_id)
                 or (messages.direction='outbound' and (messages.sent_at >= c.service_started_at
                   or messages.created_at >= c.service_started_at))))
           order by sent_at desc, id desc
           limit $3`,
          [input.tenantId, conversationId, knobs.historyLimit],
        )
      ).rows.reverse()
    : [];

  // LGPD: base legal derivada DIRETO do contato (fonte da verdade, mesmo banco).
  // isProspecting=false: o MVP é inbound + follow-up — ambos respondem a lead que
  // já engajou, nunca 1º toque frio (o veto de is_anonymized vale SEMPRE).
  const lgpd = deriveLgpdFromContact(
    {
      source: contact.source,
      consent: contact.consent,
      is_anonymized: contact.is_anonymized,
    },
    false,
  );

  const { rows: previousOutcomes } = await db.query<{ desfecho: string }>(
    `select distinct d.desfecho from demandas d join demanda_conversas dc on dc.demanda_id=d.id and dc.organization_id=d.organization_id
     where d.organization_id=$1 and dc.conversation_id=$2 and d.fechada_em is not null limit 5`,
    [input.tenantId, conversationId]);

  const context = fitToBudget(
    {
      previous_service: { label: 'Histórico encerrado. Desfechos anteriores não são tarefas ou compromissos pendentes.', outcomes: previousOutcomes.map((d) => d.desfecho) },
      // ⚠️ `lead_id` aqui é, e sempre foi, o id do CONTATO (ver o comentário da
      // consulta acima e `inbound-turn.ts:1121`). O nome mente, e o modelo
      // acreditava: passava este valor ao parâmetro `lead_id` das ferramentas
      // de agenda, que espera um NEGÓCIO do funil. (issue #509)
      //
      // O campo antigo fica — ele circula por follow-up, case-reply e escalação,
      // e por invariantes congelados; trocar o nome custa uma wave inteira e
      // somar o certo custa uma linha. `contact_id` é a porta para o modelo
      // acertar; as descrições das ferramentas apontam para ela.
      lead_id: input.leadId,
      contact_id: input.leadId,
      contact: {
        name: nomeDoContato(contact),
        phone: contact.phone_number,
        email: contact.email,
        tags: contact.tags ?? [],
        is_blocked: contact.is_blocked,
      },
      conversation_id: conversationId,
      last_human_decision: lastHumanDecision,
    },
    history,
    knobs.maxTokens,
    input.fuso,
  );
  return { ok: true, context, tokenCount: countPayloadTokens(JSON.stringify(context)), lgpd };
}

/** As colunas do CRM de que o corpo de UMA mensagem depende. */
export interface CorpoDaMensagemRow {
  type: string;
  body: string | null;
  media_url: string | null;
  media_storage_path: string | null;
  media_derived_text: string | null;
}

/**
 * O corpo de UMA mensagem como o prompt o lê — UMA composição, DOIS leitores.
 *
 * O histórico (`fitToBudget`, logo abaixo) sempre compôs o corpo da linha. A
 * linha canônica do job (`inbound-turn.ts:loadInboundBodyForJob`) lia a coluna
 * `body` CRUA — as duas leem a MESMA linha por caminhos diferentes, e a
 * divergência não é teórica: áudio e foto chegam sem legenda, isto é, com `body`
 * NULL (o ingest do transporte devolve cedo quando a mensagem não tem texto,
 * nem URL de mídia, nem mídia), e o conteúdo é o derivado (transcrição/visão,
 * gravado DEPOIS pelo
 * `media-derive-worker` — a corrida) ou o marcador `[tipo]`. Lido cru, um áudio
 * transcrito valia `''` enquanto o texto do cliente estava no histórico logo
 * abaixo: a abertura anunciava "não há texto utilizável" sobre uma mensagem que
 * TEM texto, e a barreira do falso-vazio desarmava, porque
 * `claimsCurrentInboundIsEmpty` não arma sobre `''`. (issue #617)
 *
 * `@internal` só na intenção de não espalhar a receita: quem lê uma linha de
 * `messages` para o prompt passa por aqui, senão a composição volta a divergir.
 */
export function corpoDaMensagem(m: CorpoDaMensagemRow): string {
  const hasMedia = Boolean(m.media_storage_path || m.media_url);
  const derived = m.media_derived_text;
  // Onda 3: legenda e derivado (transcrição/visão/pdf) COEXISTEM, e o derivado
  // vem ENQUADRADO (frameMediaBody) — sem isso o agente caía no reflexo
  // "não consigo ver mídia" mesmo tendo o conteúdo. Sem derivado, marcador [tipo].
  return derived
    ? frameMediaBody(m.type, m.body, derived)
    : (m.body ?? (hasMedia ? `[${m.type}]` : ''));
}

/**
 * Encaixa o payload no orçamento (determinístico):
 *   1. mensagens mais ANTIGAS caem primeiro;
 *   2. restando uma única mensagem que ainda estoura, o corpo é cortado ao meio
 *      repetidamente até caber. Nunca erro fatal.
 */
function fitToBudget(
  base: Omit<LeadContext, 'messages'>,
  history: HistoryRow[],
  maxTokens: number,
  fuso: string,
): LeadContext {
  let messages: LeadContextMessage[] = history.map((m) => {
    const hasMedia = Boolean(m.media_storage_path || m.media_url);
    // A composição do corpo é UMA só, exportada logo acima: a linha canônica do
    // job passa pela mesma função. Duas receitas para a mesma linha foi o defeito
    // da #617 — o histórico mostrava o texto do áudio e a abertura dizia vazio.
    const body = corpoDaMensagem(m);
    return {
      direction: m.direction,
      // inbound não tem sender_kind (é sempre o lead); outbound é 'ai' só
      // quando o próprio agente mandou — qualquer outro valor de sent_via
      // (external_device, crm, user, automation, system) foi um humano/outro
      // emissor, não o modelo.
      ...(m.direction === 'outbound'
        ? { sender_kind: m.sent_via === 'ai' ? ('ai' as const) : ('human_agent' as const) }
        : {}),
      body,
      // Hora de PAREDE do tenant, não UTC cru — ver o comentário de `sent_at` na
      // interface acima e o cabeçalho de `isoLocalComOffset`.
      sent_at: isoLocalComOffset(m.sent_at, fuso),
      ...(hasMedia ? { type: m.type, media_storage_path: m.media_storage_path, media_mime: m.media_mime } : {}),
    };
  });
  const build = (msgs: LeadContextMessage[]): LeadContext => ({ ...base, messages: msgs });
  const over = (msgs: LeadContextMessage[]): boolean =>
    countPayloadTokens(JSON.stringify(build(msgs))) > maxTokens;

  while (messages.length > 1 && over(messages)) {
    messages = messages.slice(1);
  }
  while (messages.length === 1 && messages[0]!.body.length > 0 && over(messages)) {
    messages = [{ ...messages[0]!, body: messages[0]!.body.slice(0, Math.floor(messages[0]!.body.length / 2)) }];
  }
  return build(messages);
}

// A moldura e o seu desembrulho moram juntos em `moldura-de-midia.ts` (o cartão
// da passagem precisa ler a mesma moldura de volta). Reexportado aqui porque é
// por este módulo que o motor e os testes sempre a importaram.
export { frameMediaBody };

/**
 * O que o CLIENTE digitou na última mensagem dele, e nada que o sistema compôs
 * em volta — `''` quando ela é mídia (porte do upstream, usado pela consulta
 * obrigatória à base, #4358/#5727).
 *
 * O `body` de uma mídia no contexto é COMPOSTO (`frameMediaBody`): transcrição,
 * descrição da imagem ou texto do PDF, e a moldura de instrução do agente. A
 * moldura é conferida além do `type` porque o derivado sobrevive à mídia
 * apagada (a anonimização zera a mídia, não ele).
 *
 * Diferença do upstream: o fork não tem a citação da bolha (#2474) no corpo, então
 * não há o que tirar antes de conferir a moldura.
 */
export function textoDoClienteNaUltimaMensagem(messages: readonly LeadContextMessage[]): string {
  const ultima = messages.findLast((m) => m.direction === 'inbound');
  if (!ultima || ultima.type !== undefined) return '';
  return ultima.body.startsWith(INICIO_DA_MOLDURA_DE_MIDIA) ? '' : ultima.body;
}

/** @internal exposto p/ teste — não usar fora de testes. */
export const __test_fitToBudget = fitToBudget;
