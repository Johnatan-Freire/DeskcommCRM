/**
 * Catálogo versionado das definições da API Analytics.
 *
 * Cada indicador declara a própria régua: de onde vem, se é COORTE (quem entrou
 * no período, acompanhado até hoje — o número MUDA enquanto houver abertos),
 * MOVIMENTO (o que aconteceu no período) ou FOTOGRAFIA (o estado no instante da
 * consulta), qual é o denominador, o que fica de fora, o que a medida não sabe e
 * se ela bate com alguma tela do CRM. O consumidor (o MCP de marketing) lê este
 * catálogo antes de apresentar qualquer número — número sem régua não sai.
 *
 * `disponibilidade` diz a verdade sobre ESTA versão:
 *  - `implementado`           — há endpoint que devolve o indicador;
 *  - `aguardando_validacao`   — o cálculo e o contrato existem, mas o uso real
 *                               depende de validação (atribuição por anúncio: R1);
 *  - `planejado`              — a fonte existe no banco; o endpoint vem depois;
 *  - `inexistente`            — o produto não registra o dado.
 *
 * Mudou uma régua? Suba `VERSAO_DAS_DEFINICOES`: ela entra na chave do cache
 * (`lib/analytics/cache.ts`) e no corpo de toda resposta, então número calculado
 * pela régua antiga nunca é servido como se fosse da nova.
 *
 * Entidades que a API NÃO confunde: CONTATO (a pessoa, `contacts`), LEAD (o
 * negócio — no Deskcomm lead e oportunidade são a MESMA linha, `crm_leads`; um
 * contato pode ter vários), CONVERSA (`conversations`, o canal com o contato) e
 * PRÉ-MATRÍCULA (`pre_matriculas`, que não é matrícula).
 */
import type { EscopoDeAnalytics } from "@/lib/auth/escopos-de-token";

import { FRONTEIRAS_DOS_BLOCOS } from "./janela-canonica";

export const VERSAO_DAS_DEFINICOES = "2026-12-23.2";

export type Regua = "coorte" | "movimento" | "fotografia";
export type DisponibilidadeDoIndicador = "implementado" | "aguardando_validacao" | "planejado" | "inexistente";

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
  /** Bate com alguma tela do CRM? Quando a régua é a mesma, diz qual; quando não, diz por quê. */
  comparabilidade: string;
  disponibilidade: DisponibilidadeDoIndicador;
  fase: number;
  escopo_necessario: EscopoDeAnalytics;
  /** Endpoint, relativo a `/api/v1/analytics`. `null` enquanto não houver. */
  endpoint: string | null;
  /** Onde o indicador aparece na resposta. */
  campo: string | null;
}

const GRUPOS = "conversas de grupo (conversations.is_group = true)";
const HISTORICO = "mensagens importadas do histórico (messages.origem = 'historico')";

/**
 * O corte do mês sai de `FRONTEIRAS_DOS_BLOCOS` (`lib/analytics/janela-canonica.ts`),
 * nunca escrito à mão aqui: o corte já mudou uma vez (semanas → quinzenas) e
 * texto com os dias copiados envelhece em silêncio. Mudou o corte? Suba
 * `VERSAO_DAS_DEFINICOES` — o texto desta régua muda junto.
 */
function emLista(itens: readonly string[]): string {
  return itens.length < 2 ? (itens[0] ?? "") : `${itens.slice(0, -1).join(", ")} e ${itens[itens.length - 1]}`;
}

function blocosDoMesPorExtenso(): string {
  const inicios = [1, ...FRONTEIRAS_DOS_BLOCOS];
  return emLista(inicios.map((d, i) => (i === inicios.length - 1 ? `${d}–fim` : `${d}–${inicios[i + 1]! - 1}`)));
}

function passosDoMesPorExtenso(): string {
  return emLista([...FRONTEIRAS_DOS_BLOCOS.map((d) => `até o dia ${d - 1}`), "o mês inteiro"]);
}

const LIMITACAO_FUSO = `Janela canônica (0.3.0): um mês do calendário por consulta (de = dia 1, ate = dia 1 do mês seguinte, informados juntos; sem os dois, o mês mais recente que o endpoint aceita). O mês é cortado em blocos fixos (${blocosDoMesPorExtenso()}); um bloco fecha quando o dia seguinte já começou em todo fuso (UTC−12; em Brasília, até 9 h depois da meia-noite). Só /leads e /matriculas respondem o mês em curso, e só até o fim do último bloco fechado (aviso mes_em_curso_ate_o_ultimo_bloco_fechado); /funil, /perdas, /atendimento/tempos e /followup respondem só mês já encerrado (o mês em curso é 400 mes_em_curso_so_em_leads_e_matriculas). Os dias são contados no fuso da organização (organizations.timezone, padrão America/Sao_Paulo); fuso inválido usa o padrão e a resposta avisa (fuso_invalido_usado_padrao).`;

const LIMITACAO_K = `Contagens de 1 a 4 são suprimidas (k = 5). A decisão é de um auditor exato (lib/analytics/auditor.ts): nenhuma célula de 1 a 4 fica deduzível por qualquer combinação de somas e subtrações dos números à mostra na resposta — a supressão complementar das vizinhas é o caso mais comum disso. Taxa some junto com qualquer célula que a compõe. Entre consultas (0.3.0): só existem janelas canônicas; em /leads e /matriculas, que respondem o mês em curso, cada recorte publicado do mês (${passosDoMesPorExtenso()}) é decidido levando em conta o que os recortes anteriores do mesmo mês publicaram. Lista que chega ao teto do banco (constantes CORTE_* de lib/analytics/respostas.ts: funis da coorte e dos fechamentos em /funil, origens em /matriculas, linhas em /perdas) tem as partes suprimidas e o total à mostra, porque o total menos as partes revelaria o resto cortado; em /perdas, tudo sai suprimido. Em /leads por origem, se o grupo __outros__ aparecer em qualquer recorte do mês, nenhuma origem sai daquele recorte em diante. Falha fechada: se esconder mais não bastar, a resposta inteira sai suprimida. Suprimido não é zero. Não é anonimização absoluta: a coorte muda com o tempo (um lead fechado depois), e duas leituras do mesmo mês em dias diferentes podem diferir por um encerramento.`;

const LIMITACAO_COORTE =
  "Coorte não fica imutável quando o período termina: os leads continuam ganhando, perdendo e sendo reabertos, e o número muda. A resposta traz abertos e o aviso coorte_imatura quando mais de 20% ainda estão abertos.";

const LIMITACAO_PERCENTIL = "Mediana só sai com 5 medidas ou mais; p90, com 20 ou mais.";

function def(d: Omit<Definicao, "versao_definicao">): Definicao {
  return { ...d, versao_definicao: VERSAO_DAS_DEFINICOES };
}

export const DEFINICOES: readonly Definicao[] = [
  def({
    indicador: "leads_por_periodo",
    titulo: "Leads por período",
    definicao:
      "Negócios (crm_leads) criados na janela [de, ate), com o status ATUAL de cada um (ganho, perdido, aberto). contatos_novos conta contatos criados na janela, sem os fundidos.",
    fonte: ["crm_leads.created_at", "crm_leads.status", "contacts.created_at"],
    regua: ["coorte"],
    denominador: null,
    exclusoes: ["contatos fundidos em outro (contacts.is_merged_into)"],
    limitacoes: [
      "Um contato pode ter vários leads (retomada: retomado_de_lead_id); leads ≠ pessoas.",
      "Lead reaberto conta pelo status atual: volta a ser aberto na coorte e sai dos fechamentos do período.",
      LIMITACAO_COORTE,
      LIMITACAO_FUSO,
      LIMITACAO_K,
    ],
    comparabilidade:
      "Não há tela com a mesma régua: o quadro mostra o estado atual, não a coorte de criação. A soma das linhas de coorte de /funil é igual ao total daqui.",
    disponibilidade: "implementado",
    fase: 2,
    escopo_necessario: "analytics:leads",
    endpoint: "/leads",
    campo: "total, serie, contatos_novos",
  }),
  def({
    indicador: "leads_por_origem",
    titulo: "Leads por origem",
    definicao: "Leads da coorte agrupados por crm_leads.source.",
    fonte: ["crm_leads.source"],
    regua: ["coorte"],
    denominador: "total de leads da coorte",
    exclusoes: [],
    limitacoes: [
      "Vocabulário aberto: só valores com forma de código (a-z, 0-9, _) saem como vieram; qualquer outro texto vira 'outra', e vazio vira 'sem_origem'.",
      "Até 20 grupos; o resto soma em '__outros__' (grupos_somados diz quantos).",
      "Primeiro toque: uma origem nova não sobrescreve a anterior.",
      LIMITACAO_K,
    ],
    comparabilidade:
      "Equivale à matriz origem × status de Desempenho › Funil (calcularOrigem) apenas quando a janela é a mesma e todo lead da janela foi criado nela.",
    disponibilidade: "implementado",
    fase: 2,
    escopo_necessario: "analytics:leads",
    endpoint: "/leads",
    campo: "agrupamento (agrupar_por=origem)",
  }),
  def({
    indicador: "leads_por_campanha_e_anuncio",
    titulo: "Leads por campanha e anúncio",
    definicao:
      "Leads da coorte agrupados por source_metadata.ad_id (CTWA, só leads meta_ads) ou por source_metadata.utm_campaign (site e formulário).",
    fonte: ["crm_leads.source_metadata.ad_id", "crm_leads.source_metadata.utm_campaign"],
    regua: ["coorte"],
    denominador: "total de leads da coorte",
    exclusoes: [],
    limitacoes: [
      "AGUARDA A VALIDAÇÃO R1: não está provado que o provedor do WhatsApp entrega ad_id e ctwa_clid de forma consistente. Até lá o endpoint responde indisponivel / aguardando_validacao_r1. A medida para a R1 sai agregada em /saude (cobertura.leads_meta_ads_com_ad_id e _com_ctwa_clid).",
      "Só primeiro toque. Sem nome de campanha ou conjunto: o MCP da Meta junta pelo ad_id.",
      "ad_id só sai se for numérico; utm_campaign só com letras, números, ponto, hífen e sublinhado (até 80).",
    ],
    comparabilidade: "Sem tela equivalente nesta versão.",
    disponibilidade: "aguardando_validacao",
    fase: 2,
    escopo_necessario: "analytics:leads",
    endpoint: "/leads",
    campo: "agrupamento (agrupar_por=anuncio | campanha)",
  }),
  def({
    indicador: "conversao_por_etapa",
    titulo: "Passagem entre etapas",
    definicao:
      "Para cada etapa: entraram = leads distintos que nasceram nela ou foram movidos para ela DENTRO da janela; passaram = desses, os que foram para a etapa SEGUINTE por posição; taxa = passaram ÷ entraram. Saltos e retrocessos saem em desvios; o primeiro movimento de quem já estava na etapa antes da janela sai em saidas_sem_entrada_na_janela.",
    fonte: [
      "crm_lead_activities (type = stage_changed: payload.from_stage_id, payload.to_stage_id, performed_at)",
      "crm_stages.position",
    ],
    regua: ["movimento"],
    denominador: "entraram (da própria etapa)",
    exclusoes: [],
    limitacoes: [
      "Movimentos repetidos (A→B→A→B) contam o lead uma vez por etapa e por par.",
      "Etapa reordenada ou arquivada depois dos movimentos muda quem é a 'seguinte'.",
      "Até 20 funis e 60 etapas por funil.",
      LIMITACAO_K,
    ],
    comparabilidade:
      "MESMA régua de Desempenho › Funil (lib/metrics/funil.ts, calcularConversao): entraram, passaram e desvios batem por construção — provado em tests/invariants/analytics-agregadores.test.ts.",
    disponibilidade: "implementado",
    fase: 2,
    escopo_necessario: "analytics:funil",
    endpoint: "/funil",
    campo: "passagem",
  }),
  def({
    indicador: "taxa_de_qualificacao",
    titulo: "Taxa de qualificação",
    definicao:
      "Leads da coorte que chegaram à etapa de qualificação CONFIGURADA no funil (settings.qualificacao.stage_id) ou a uma etapa de posição maior que não seja de perda — agora ou em qualquer momento do histórico — ou que foram ganhos, ÷ leads da coorte do funil.",
    fonte: [
      "crm_pipelines.settings.qualificacao.stage_id",
      "crm_stages.position",
      "crm_lead_activities (stage_changed)",
      "crm_leads.status",
    ],
    regua: ["coorte"],
    denominador: "leads da coorte no funil",
    exclusoes: [],
    limitacoes: [
      "Nunca pelo nome da etapa. Funil sem etapa configurada responde indisponivel / configuracao_ausente (e a resposta avisa).",
      "Não usa o estado interno do agente (lead_state.stage = 'qualified').",
      LIMITACAO_COORTE,
      LIMITACAO_K,
    ],
    comparabilidade: "Sem tela equivalente.",
    disponibilidade: "implementado",
    fase: 2,
    escopo_necessario: "analytics:funil",
    endpoint: "/funil",
    campo: "coorte.funis[].taxa_de_qualificacao",
  }),
  def({
    indicador: "taxa_de_fechamento",
    titulo: "Taxa de fechamento entre encerrados",
    definicao:
      "Ganhos ÷ (ganhos + perdidos). Em coorte: dos leads criados na janela que já encerraram. Em movimento: dos encerramentos (closed_at) ocorridos na janela.",
    fonte: ["crm_leads.status", "crm_leads.closed_at"],
    regua: ["coorte", "movimento"],
    denominador: "negócios encerrados (ganhos + perdidos)",
    exclusoes: ["leads abertos (fora do denominador, publicados à parte)"],
    limitacoes: [
      "NÃO é a conversão de todos os leads captados: os abertos ficam fora. Para isso, use ganhos_sobre_leads_da_coorte, que divide pelos leads da coorte e cresce enquanto ela amadurece.",
      "Taxa de perda = 1 − esta taxa, com o mesmo denominador.",
      "Lead reaberto deixa de contar como encerrado.",
      LIMITACAO_COORTE,
      LIMITACAO_K,
    ],
    comparabilidade:
      "Não equivale a Desempenho › Atendentes (fn_attendant_metrics), que exclui leads de dono IA e a transferência de funil.",
    disponibilidade: "implementado",
    fase: 2,
    escopo_necessario: "analytics:funil",
    endpoint: "/funil",
    campo: "coorte.funis[].taxa_de_fechamento_entre_encerrados, fechamentos_no_periodo",
  }),
  def({
    indicador: "taxa_de_perda",
    titulo: "Taxa de perda entre encerrados",
    definicao: "Perdidos ÷ (ganhos + perdidos) — o complemento da taxa de fechamento.",
    fonte: ["crm_leads.status", "crm_leads.closed_at"],
    regua: ["coorte", "movimento"],
    denominador: "negócios encerrados",
    exclusoes: ["leads abertos"],
    limitacoes: ["Publicada pelas contagens de ganhos e perdidos de /funil; não há campo próprio.", LIMITACAO_K],
    comparabilidade: "Ver taxa_de_fechamento.",
    disponibilidade: "implementado",
    fase: 2,
    escopo_necessario: "analytics:funil",
    endpoint: "/funil",
    campo: "coorte.funis[].perdidos, fechamentos_no_periodo",
  }),
  def({
    indicador: "motivos_de_perda",
    titulo: "Motivos de perda",
    definicao:
      "Leads perdidos com closed_at na janela, por categoria, por motivo e por etapa de origem (lost_from_stage_id), com o valor somado por moeda.",
    fonte: [
      "crm_leads.lost_reason",
      "crm_pipelines.settings.lost_reasons",
      "crm_leads.lost_from_stage_id",
      "crm_leads.value_cents",
    ],
    regua: ["movimento"],
    denominador: "perdidos na janela",
    exclusoes: [],
    limitacoes: [
      "O texto livre NUNCA sai: só motivos cadastrados no funil ou canônicos do produto; o resto vira 'fora_da_lista' e 'sem_categoria'.",
      "A transferência de funil (moved_to_another_pipeline) aparece como motivo, como na tela.",
      "Valor somado por moeda, nunca convertido; valor de célula suprimida é suprimido.",
      LIMITACAO_K,
    ],
    comparabilidade:
      "MESMA régua do painel Perdas (lib/metrics/perdas.ts, agruparPerdas) nas categorias e nas etapas de origem — provado em tests/invariants/analytics-agregadores.test.ts. Difere só onde o painel mostra o texto livre.",
    disponibilidade: "implementado",
    fase: 2,
    escopo_necessario: "analytics:funil",
    endpoint: "/perdas",
    campo: "por_categoria, por_motivo, por_etapa_de_origem",
  }),
  def({
    indicador: "tempo_de_primeira_resposta",
    titulo: "Tempo até a primeira resposta",
    definicao:
      "Conversas cuja PRIMEIRA mensagem recebida caiu na janela; tempo até a primeira mensagem enviada depois dela, classificada por quem respondeu (ia, humano, celular, automacao) ou sem_resposta. Mediana e p90 em segundos; também por hora do dia da primeira mensagem.",
    fonte: ["messages.direction", "messages.sent_via", "messages.sent_at"],
    regua: ["coorte"],
    denominador: "conversas da coorte (por respondente)",
    exclusoes: [GRUPOS, HISTORICO, "mensagens de sistema (sent_via = 'system')"],
    limitacoes: [
      "Relógio corrido: não desconta horário comercial nem feriados.",
      "Mede a PRIMEIRA resposta da conversa, não de cada retomada.",
      LIMITACAO_PERCENTIL,
      LIMITACAO_FUSO,
      LIMITACAO_K,
    ],
    comparabilidade:
      "NÃO equivale a Desempenho › Canais (fn_channel_metrics): a tela mede só a primeira resposta HUMANA, na régua de atribuição (assigned_at), com MÉDIA; aqui é por respondente, pela primeira mensagem recebida, com mediana e p90.",
    disponibilidade: "implementado",
    fase: 2,
    escopo_necessario: "analytics:atendimento",
    endpoint: "/atendimento/tempos",
    campo: "por_respondente, por_hora",
  }),
  def({
    indicador: "leads_sem_atendimento",
    titulo: "Conversas aguardando resposta",
    definicao:
      "No instante da consulta: conversas abertas (open, pending, claimed, ai_handling) cuja última mensagem é do cliente, por faixa de espera (até 1h, 1h–4h, 4h–24h, mais de 24h).",
    fonte: ["conversations.status", "conversations.last_inbound_at", "conversations.last_outbound_at"],
    regua: ["fotografia"],
    denominador: "conversas abertas",
    exclusoes: [GRUPOS],
    limitacoes: ["Fotografia: depende do instante (medido_em).", "Relógio corrido.", LIMITACAO_K],
    comparabilidade: "Próximo da fila do Inbox, que ordena por espera mas não agrega.",
    disponibilidade: "implementado",
    fase: 2,
    escopo_necessario: "analytics:atendimento",
    endpoint: "/pendencias",
    campo: "conversas",
  }),
  def({
    indicador: "leads_sem_acompanhamento",
    titulo: "Leads parados por etapa",
    definicao:
      "No instante da consulta: leads abertos por etapa; desses, os sem mudar de etapa há mais de dias_parado dias (padrão 7; aceitos 7, 14, 30, 60 e 90 — limiares fixos para que a diferença entre dois limiares vizinhos não isole poucos leads) e os acima do prazo esperado da etapa (crm_stages.expected_duration_hours).",
    fonte: ["crm_leads.stage_changed_at (ou created_at)", "crm_stages.expected_duration_hours"],
    regua: ["fotografia"],
    denominador: "leads abertos na etapa",
    exclusoes: [],
    limitacoes: [
      "Não olha mensagens: lead que recebeu mensagem mas não mudou de etapa conta como parado.",
      "Etapa sem prazo configurado responde acima_do_prazo indisponivel / configuracao_ausente.",
      LIMITACAO_K,
    ],
    comparabilidade: "O quadro mostra o tempo na etapa card a card; não há tela agregada.",
    disponibilidade: "implementado",
    fase: 2,
    escopo_necessario: "analytics:atendimento",
    endpoint: "/pendencias",
    campo: "leads_por_etapa",
  }),
  def({
    indicador: "tempo_em_cada_etapa",
    titulo: "Tempo em cada etapa",
    definicao:
      "Para as SAÍDAS de etapa ocorridas na janela: horas entre a entrada (a última passagem para a etapa antes da saída; sem ela, a criação do lead) e a saída. Mediana e p90.",
    fonte: ["crm_lead_activities (stage_changed)", "crm_leads.created_at"],
    regua: ["movimento"],
    denominador: "saídas da etapa na janela",
    exclusoes: [],
    limitacoes: [
      "Censura à direita: quem ainda está na etapa não entra, o que puxa o tempo para baixo — por isso mediana, não média.",
      "Histórico de etapas anterior às atividades stage_changed pode faltar.",
      LIMITACAO_PERCENTIL,
      LIMITACAO_K,
    ],
    comparabilidade:
      "NÃO equivale ao 'tempo na etapa' do quadro (lib/metrics/tempo-da-etapa.ts), que mede quem ESTÁ na etapa agora (fotografia).",
    disponibilidade: "implementado",
    fase: 2,
    escopo_necessario: "analytics:funil",
    endpoint: "/funil",
    campo: "tempo_na_etapa",
  }),
  def({
    indicador: "followup_por_desfecho",
    titulo: "Follow-up por desfecho",
    definicao:
      "Inscrições em fluxos de follow-up iniciadas na janela (started_at), por fluxo: situação atual (em andamento, concluídas, canceladas, com falha) e desfecho registrado (convertidas, responderam, esgotadas, pediram para sair, passaram para humano).",
    fonte: [
      "followup_enrollments.started_at",
      "followup_enrollments.status",
      "followup_enrollments.outcome",
      "followup_flow_pointers.name",
    ],
    regua: ["coorte"],
    denominador: "inscrições com desfecho registrado (taxa de conversão)",
    exclusoes: [],
    limitacoes: [
      "As promessas de retorno do agente (cron_jobs) não gravam desfecho e não entram.",
      "'Convertida' é o desfecho que o fluxo registra, não matrícula nem pagamento.",
      "Até 30 fluxos; fluxos_omitidos diz quantos ficaram de fora.",
      LIMITACAO_COORTE,
      LIMITACAO_K,
    ],
    comparabilidade: "Equivale às contagens de inscrições da tela de Follow-up quando a janela é a mesma.",
    disponibilidade: "implementado",
    fase: 2,
    escopo_necessario: "analytics:atendimento",
    endpoint: "/followup",
    campo: "fluxos",
  }),
  def({
    indicador: "desempenho_por_atendente",
    titulo: "Desempenho por atendente",
    definicao: "Leads atribuídos, ganhos, perdidos, taxa e primeira resposta humana por atendente, com pseudônimo.",
    fonte: ["fn_attendant_metrics"],
    regua: ["movimento"],
    denominador: "leads do atendente",
    exclusoes: ["leads de dono IA"],
    limitacoes: ["Atendente é titular de dado pessoal: pseudônimo por padrão (D6). Fora do escopo desta fase."],
    comparabilidade: "Será a régua de Desempenho › Atendentes.",
    disponibilidade: "planejado",
    fase: 3,
    escopo_necessario: "analytics:atendentes",
    endpoint: null,
    campo: null,
  }),
  def({
    indicador: "objecoes_recorrentes",
    titulo: "Objeções recorrentes",
    definicao: "Frequência de objeções por categoria.",
    fonte: ["lead_checkpoints.objections (texto livre do LLM)"],
    regua: [],
    denominador: null,
    exclusoes: [],
    limitacoes: [
      "Texto livre, sem categoria, possivelmente com dado pessoal. Depende da fase de conversas; não será exposto como texto.",
    ],
    comparabilidade: "—",
    disponibilidade: "inexistente",
    fase: 5,
    escopo_necessario: "analytics:funil",
    endpoint: null,
    campo: null,
  }),
  def({
    indicador: "oportunidades_de_recuperacao",
    titulo: "Oportunidades de recuperação",
    definicao: "Perdidos com motivo recuperável dentro do prazo, follow-ups esgotados e abertos parados.",
    fonte: ["crm_leads", "followup_enrollments"],
    regua: ["fotografia"],
    denominador: null,
    exclusoes: [],
    limitacoes: [
      "Lista individual exige pseudônimo e nova autorização (D7, D8). Os agregados de parados já saem em /pendencias.",
    ],
    comparabilidade: "—",
    disponibilidade: "planejado",
    fase: 4,
    escopo_necessario: "analytics:funil",
    endpoint: null,
    campo: null,
  }),
  def({
    indicador: "pre_matriculas",
    titulo: "Pré-matrículas",
    definicao:
      "Pré-matrículas criadas na janela, pelo status ATUAL (nova, em atendimento, matriculado, desistiu), por quem registrou (agente de IA ou equipe) e pela origem do lead ligado.",
    fonte: [
      "pre_matriculas.created_at",
      "pre_matriculas.status",
      "pre_matriculas.origem",
      "pre_matriculas.lead_id → crm_leads.source",
    ],
    regua: ["coorte"],
    denominador: "pré-matrículas da coorte",
    exclusoes: [],
    limitacoes: [
      "Pré-matrícula NÃO é matrícula.",
      "Não há data da mudança de status: a coorte é pela criação da pré-matrícula.",
      "Curso e turno são texto livre e não saem.",
      LIMITACAO_K,
    ],
    comparabilidade: "Equivale às contagens da tela de Pré-matrículas filtrada pelo mesmo período de criação.",
    disponibilidade: "implementado",
    fase: 2,
    escopo_necessario: "analytics:atribuicao",
    endpoint: "/matriculas",
    campo: "pre_matriculas, por_status, por_quem_registrou, por_origem_do_lead",
  }),
  def({
    indicador: "matriculas_registradas",
    titulo: "Matrículas registradas manualmente",
    definicao: "Pré-matrículas da coorte com status 'matriculado' — marcado À MÃO pela equipe na tela.",
    fonte: ["pre_matriculas.status = 'matriculado'"],
    regua: ["coorte"],
    denominador: "pré-matrículas da coorte",
    exclusoes: [],
    limitacoes: [
      "NÃO comprova pagamento. Lead ganho e evento Purchase também não comprovam.",
      "Não há sincronização com o sistema escolar.",
      LIMITACAO_K,
    ],
    comparabilidade: "Equivale ao filtro 'matriculado' da tela de Pré-matrículas.",
    disponibilidade: "implementado",
    fase: 2,
    escopo_necessario: "analytics:atribuicao",
    endpoint: "/matriculas",
    campo: "matriculas_registradas_manualmente",
  }),
  def({
    indicador: "matriculas_pagas",
    titulo: "Matrículas pagas",
    definicao: "Matrículas com pagamento confirmado pelo sistema escolar.",
    fonte: [],
    regua: [],
    denominador: null,
    exclusoes: [],
    limitacoes: [
      "INEXISTENTE: o CRM não recebe pagamento do sistema escolar. Depende da integração D9 (IDs internos de lead e pré-matrícula, nunca telefone ou CPF como chave). Até lá, /matriculas responde inexistente / integracao_escolar_inexistente.",
    ],
    comparabilidade: "—",
    disponibilidade: "inexistente",
    fase: 6,
    escopo_necessario: "analytics:atribuicao",
    endpoint: "/matriculas",
    campo: "matriculas_pagas",
  }),
];
