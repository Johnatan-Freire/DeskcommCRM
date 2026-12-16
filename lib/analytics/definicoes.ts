/**
 * Catálogo versionado das definições da API Analytics.
 *
 * Cada indicador declara a própria régua: de onde vem, se é COORTE (quem entrou
 * no período, acompanhado até hoje), MOVIMENTO (o que aconteceu no período) ou
 * FOTOGRAFIA (o estado no instante da consulta), qual é o denominador, o que fica
 * de fora e o que a medida não sabe. O consumidor (o MCP de marketing) lê este
 * catálogo antes de apresentar qualquer número — número sem régua não sai.
 *
 * `disponibilidade` diz a verdade sobre ESTA versão:
 *  - `implementado` — há endpoint que devolve o indicador;
 *  - `planejado`    — a fonte existe no banco; o endpoint vem numa fase seguinte;
 *  - `inexistente`  — o produto não registra o dado; precisa de implementação.
 *
 * Mudou uma régua? Suba `VERSAO_DAS_DEFINICOES`: ela entra na chave do cache
 * (`lib/analytics/cache.ts`) e no corpo de toda resposta, então número calculado
 * pela régua antiga nunca é servido como se fosse da nova.
 *
 * As réguas vêm do diagnóstico DSK-INT-01 (seção 3) e das armadilhas medidas em
 * `.agents/skills/deskcomm-metricas/references/regua-e-armadilhas.md`.
 */
import type { EscopoDeAnalytics } from "@/lib/auth/escopos-de-token";

export const VERSAO_DAS_DEFINICOES = "2026-12-16.1";

export type Regua = "coorte" | "movimento" | "fotografia";
export type DisponibilidadeDoIndicador = "implementado" | "planejado" | "inexistente";

export interface Definicao {
  indicador: string;
  titulo: string;
  versao_definicao: string;
  definicao: string;
  fonte: string[];
  regua: Regua[];
  denominador: string | null;
  exclusoes: string[];
  limitacoes: string[];
  disponibilidade: DisponibilidadeDoIndicador;
  /** Fase do plano em que o indicador passa a ter endpoint. */
  fase: number;
  escopo_necessario: EscopoDeAnalytics;
  /** Endpoint previsto, relativo a `/api/v1/analytics`. `null` enquanto não houver desenho. */
  endpoint_previsto: string | null;
}

/** Exclusões comuns a quase todo indicador. */
const EXCLUSOES_PADRAO = [
  "conversas de grupo (conversations.is_group = true)",
  "mensagens importadas do histórico (messages.origem = 'historico')",
];

const LIMITACAO_FUSO =
  "Dias e semanas são contados no fuso da organização (organizations.timezone, padrão America/Sao_Paulo); o fuso não é validado ao ser gravado — se for inválido, a API usa o padrão e avisa.";

const LIMITACAO_K = "Células com 1 a 4 registros são suprimidas (k = 5); taxas com denominador menor que 5 também.";

function def(d: Omit<Definicao, "versao_definicao">): Definicao {
  return { ...d, versao_definicao: VERSAO_DAS_DEFINICOES };
}

export const DEFINICOES: readonly Definicao[] = [
  def({
    indicador: "leads_por_periodo",
    titulo: "Leads por período",
    definicao: "Quantidade de negócios (crm_leads) criados no período.",
    fonte: ["crm_leads.created_at"],
    regua: ["coorte"],
    denominador: null,
    exclusoes: EXCLUSOES_PADRAO,
    limitacoes: [
      "Lead e negócio são a mesma linha (crm_leads); um contato pode ter vários leads (retomada: retomado_de_lead_id).",
      LIMITACAO_FUSO,
      LIMITACAO_K,
    ],
    disponibilidade: "planejado",
    fase: 2,
    escopo_necessario: "analytics:leads",
    endpoint_previsto: "/leads",
  }),
  def({
    indicador: "leads_por_origem",
    titulo: "Leads por origem",
    definicao: "Leads do período agrupados por crm_leads.source.",
    fonte: ["crm_leads.source", "crm_leads.source_metadata"],
    regua: ["coorte"],
    denominador: "leads do período",
    exclusoes: EXCLUSOES_PADRAO,
    limitacoes: [
      "Vocabulário aberto (sem CHECK no banco): valores desconhecidos são devolvidos como vieram.",
      LIMITACAO_K,
    ],
    disponibilidade: "planejado",
    fase: 2,
    escopo_necessario: "analytics:leads",
    endpoint_previsto: "/leads",
  }),
  def({
    indicador: "leads_por_campanha_e_anuncio",
    titulo: "Leads por campanha e anúncio (primeiro toque)",
    definicao:
      "Leads do período agrupados por ad_id (anúncio de clique para WhatsApp) ou por utm_campaign/utm_adset/utm_ad (site e formulário).",
    fonte: ["contacts.source_metadata", "crm_leads.source_metadata", "meta_ads_click_refs.utm"],
    regua: ["coorte"],
    denominador: "leads do período",
    exclusoes: EXCLUSOES_PADRAO,
    limitacoes: [
      "Só o PRIMEIRO toque do contato é registrado; remarketing não recebe crédito.",
      "A cobertura real do anúncio de clique para WhatsApp via WAHA/NOWEB não foi medida com dado de produção (ad_id e ctwa_clid são medidos separadamente).",
      "Nome de campanha e conjunto não é devolvido: a API entrega ad_id e o consumidor junta com os dados da Meta.",
      "Posicionamento não existe no clique para WhatsApp.",
      LIMITACAO_K,
    ],
    disponibilidade: "planejado",
    fase: 2,
    escopo_necessario: "analytics:atribuicao",
    endpoint_previsto: "/atribuicao",
  }),
  def({
    indicador: "conversao_por_etapa",
    titulo: "Conversão entre etapas do funil",
    definicao: "Proporção dos leads que entraram numa etapa e passaram à seguinte.",
    fonte: ["crm_lead_activities (type = 'stage_changed')", "crm_stages"],
    regua: ["coorte", "movimento"],
    denominador: "leads que entraram na etapa",
    exclusoes: EXCLUSOES_PADRAO,
    limitacoes: ["Leads movidos para trás ou que pulam etapa; etapas reordenadas ou arquivadas.", LIMITACAO_K],
    disponibilidade: "planejado",
    fase: 2,
    escopo_necessario: "analytics:funil",
    endpoint_previsto: "/funil",
  }),
  def({
    indicador: "taxa_de_qualificacao",
    titulo: "Taxa de qualificação",
    definicao: "Leads que alcançaram a etapa marcada como qualificação do funil ÷ leads do período.",
    fonte: ["crm_lead_activities (type = 'stage_changed')", "crm_pipelines.settings"],
    regua: ["coorte"],
    denominador: "leads do período",
    exclusoes: EXCLUSOES_PADRAO,
    limitacoes: [
      "Depende da marcação da etapa de qualificação POR FUNIL (decisão D4); funil sem marcação devolve 'indisponivel'.",
      "lead_state.stage = 'qualified' é o estado do agente de IA, não a etapa do funil, e não é usado aqui.",
      LIMITACAO_K,
    ],
    disponibilidade: "planejado",
    fase: 2,
    escopo_necessario: "analytics:funil",
    endpoint_previsto: "/funil",
  }),
  def({
    indicador: "taxa_de_fechamento",
    titulo: "Taxa de fechamento",
    definicao: "Ganhos ÷ (ganhos + perdidos).",
    fonte: ["crm_leads.status", "crm_leads.closed_at"],
    regua: ["coorte", "movimento"],
    denominador: "leads fechados (ganhos + perdidos)",
    exclusoes: EXCLUSOES_PADRAO,
    limitacoes: [
      "Na coorte, leads ainda abertos ficam fora do denominador e são declarados à parte (coorte imatura).",
      LIMITACAO_K,
    ],
    disponibilidade: "planejado",
    fase: 2,
    escopo_necessario: "analytics:funil",
    endpoint_previsto: "/funil",
  }),
  def({
    indicador: "taxa_de_perda",
    titulo: "Taxa de perda",
    definicao: "Perdidos ÷ (ganhos + perdidos).",
    fonte: ["crm_leads.status", "crm_leads.closed_at"],
    regua: ["coorte", "movimento"],
    denominador: "leads fechados (ganhos + perdidos)",
    exclusoes: EXCLUSOES_PADRAO,
    limitacoes: ["Mesma régua da taxa de fechamento.", LIMITACAO_K],
    disponibilidade: "planejado",
    fase: 2,
    escopo_necessario: "analytics:funil",
    endpoint_previsto: "/funil",
  }),
  def({
    indicador: "motivos_de_perda",
    titulo: "Motivos de perda",
    definicao: "Perdidos do período por categoria da lista de motivos do funil.",
    fonte: ["crm_leads.lost_reason", "crm_pipelines.settings.lost_reasons", "crm_leads.lost_from_stage_id"],
    regua: ["movimento"],
    denominador: "leads perdidos no período",
    exclusoes: EXCLUSOES_PADRAO,
    limitacoes: [
      "lost_reason é texto: o que não casa com a lista do funil vira 'outro'; o texto livre nunca é devolvido.",
      LIMITACAO_K,
    ],
    disponibilidade: "planejado",
    fase: 2,
    escopo_necessario: "analytics:funil",
    endpoint_previsto: "/perdas",
  }),
  def({
    indicador: "tempo_de_primeira_resposta",
    titulo: "Tempo de primeira resposta (mediana e percentil 90)",
    definicao:
      "Da primeira mensagem recebida da conversa até a primeira mensagem enviada, separado por respondente (IA, pessoa, celular, ninguém).",
    fonte: ["messages.direction", "messages.sent_via", "messages.sent_at"],
    regua: ["coorte"],
    denominador: "conversas com mensagem recebida no período",
    exclusoes: EXCLUSOES_PADRAO,
    limitacoes: [
      "Relógio corrido: não desconta horário de atendimento.",
      "A 'primeira mensagem' é a primeira dentro do período, não da vida da conversa.",
      "Percentil só é devolvido com n ≥ 20.",
      LIMITACAO_FUSO,
    ],
    disponibilidade: "planejado",
    fase: 2,
    escopo_necessario: "analytics:atendimento",
    endpoint_previsto: "/atendimento/tempos",
  }),
  def({
    indicador: "leads_sem_atendimento",
    titulo: "Leads sem atendimento",
    definicao: "Conversas abertas cuja última mensagem é do cliente, sem resposta há mais de N horas, por faixa.",
    fonte: ["conversations.last_inbound_at", "conversations.last_outbound_at"],
    regua: ["fotografia"],
    denominador: "conversas abertas",
    exclusoes: EXCLUSOES_PADRAO,
    limitacoes: ["Depende do instante da consulta: a resposta traz medido_em.", LIMITACAO_K],
    disponibilidade: "planejado",
    fase: 2,
    escopo_necessario: "analytics:atendimento",
    endpoint_previsto: "/pendencias",
  }),
  def({
    indicador: "leads_sem_acompanhamento",
    titulo: "Leads sem acompanhamento",
    definicao:
      "Leads abertos parados na etapa além do prazo esperado da etapa (crm_stages.expected_duration_hours) ou de N dias.",
    fonte: ["crm_leads.stage_changed_at", "crm_stages.expected_duration_hours", "crm_lead_risk_states"],
    regua: ["fotografia"],
    denominador: "leads abertos",
    exclusoes: EXCLUSOES_PADRAO,
    limitacoes: ["N é configuração do dono.", "Depende do instante da consulta.", LIMITACAO_K],
    disponibilidade: "planejado",
    fase: 2,
    escopo_necessario: "analytics:atendimento",
    endpoint_previsto: "/pendencias",
  }),
  def({
    indicador: "tempo_em_cada_etapa",
    titulo: "Tempo em cada etapa (mediana e percentil 90)",
    definicao: "Tempo entre entrar e sair da etapa, para as saídas ocorridas no período.",
    fonte: ["crm_lead_activities (type = 'stage_changed')"],
    regua: ["movimento"],
    denominador: "transições de saída da etapa no período",
    exclusoes: EXCLUSOES_PADRAO,
    limitacoes: [
      "Leads ainda na etapa ficam fora da conta (censura), o que puxa o tempo para baixo: por isso mediana, não média.",
      "Percentil só é devolvido com n ≥ 20.",
    ],
    disponibilidade: "planejado",
    fase: 2,
    escopo_necessario: "analytics:funil",
    endpoint_previsto: "/funil",
  }),
  def({
    indicador: "followup_por_desfecho",
    titulo: "Follow-up por desfecho",
    definicao: "Inscrições em fluxos de follow-up e seus desfechos (converteu, respondeu, esgotou, saiu, passou a humano).",
    fonte: ["followup_enrollments.outcome", "followup_enrollments.started_at"],
    regua: ["coorte"],
    denominador: "inscrições concluídas",
    exclusoes: [],
    limitacoes: [
      "Promessas de retorno do agente (cron_jobs) não gravam desfecho e ficam fora.",
      LIMITACAO_K,
    ],
    disponibilidade: "planejado",
    fase: 2,
    escopo_necessario: "analytics:atendimento",
    endpoint_previsto: "/followup",
  }),
  def({
    indicador: "desempenho_por_atendente",
    titulo: "Desempenho comercial por atendente",
    definicao: "Leads atribuídos, ganhos, perdidos, taxa de fechamento e primeira resposta humana, por atendente.",
    fonte: ["fn_attendant_metrics", "crm_leads.owner_user_id"],
    regua: ["movimento"],
    denominador: "leads fechados do atendente",
    exclusoes: ["leads cujo dono é o agente de IA (owner_kind = 'ai')"],
    limitacoes: [
      "Atendente identificado por pseudônimo por padrão (decisão D6).",
      LIMITACAO_K,
    ],
    disponibilidade: "planejado",
    fase: 3,
    escopo_necessario: "analytics:atendentes",
    endpoint_previsto: "/atendentes/desempenho",
  }),
  def({
    indicador: "objecoes_recorrentes",
    titulo: "Objeções comerciais recorrentes",
    definicao: "Frequência de objeções por categoria.",
    fonte: ["lead_checkpoints.objections (texto livre escrito pelo modelo)"],
    regua: ["coorte"],
    denominador: null,
    exclusoes: [],
    limitacoes: [
      "Não há categoria: o campo é texto livre gerado pelo modelo e pode conter dado pessoal.",
      "Depende da fase de análise de conversas, com redação de dado pessoal e autorização própria.",
    ],
    disponibilidade: "inexistente",
    fase: 5,
    escopo_necessario: "analytics:funil",
    endpoint_previsto: null,
  }),
  def({
    indicador: "oportunidades_de_recuperacao",
    titulo: "Oportunidades de recuperação de leads",
    definicao:
      "Perdidos com motivo recuperável, follow-ups esgotados e abertos parados, por categoria e prazo (referência inicial de 90 dias, decisão D7).",
    fonte: ["crm_leads", "followup_enrollments", "crm_lead_risk_states"],
    regua: ["fotografia"],
    denominador: null,
    exclusoes: EXCLUSOES_PADRAO,
    limitacoes: [
      "Na fase 2 só contagens agregadas; listas individuais pseudonimizadas só na fase 4, com nova autorização (D8).",
      LIMITACAO_K,
    ],
    disponibilidade: "planejado",
    fase: 2,
    escopo_necessario: "analytics:funil",
    endpoint_previsto: "/pendencias",
  }),
  def({
    indicador: "matriculas_registradas",
    titulo: "Pré-matrículas e matrículas registradas por origem",
    definicao: "Pré-matrículas e as marcadas como 'matriculado' pela equipe, pela origem do lead ligado.",
    fonte: ["pre_matriculas.status", "pre_matriculas.lead_id", "crm_leads.source_metadata"],
    regua: ["coorte"],
    denominador: "leads da origem",
    exclusoes: EXCLUSOES_PADRAO,
    limitacoes: [
      "'matriculado' é marcado à mão na tela de pré-matrículas: é matrícula REGISTRADA, não paga.",
      LIMITACAO_K,
    ],
    disponibilidade: "planejado",
    fase: 2,
    escopo_necessario: "analytics:atribuicao",
    endpoint_previsto: "/matriculas",
  }),
  def({
    indicador: "matriculas_pagas",
    titulo: "Matrículas pagas atribuídas ao marketing",
    definicao: "Matrículas com pagamento confirmado pelo sistema escolar, pela origem do lead.",
    fonte: [],
    regua: ["coorte"],
    denominador: "leads da origem",
    exclusoes: [],
    limitacoes: [
      "O sistema escolar ainda não informa matrícula e pagamento ao CRM (decisão D9: informará, por identificador interno de lead e pré-matrícula).",
    ],
    disponibilidade: "inexistente",
    fase: 4,
    escopo_necessario: "analytics:atribuicao",
    endpoint_previsto: "/matriculas",
  }),
];
