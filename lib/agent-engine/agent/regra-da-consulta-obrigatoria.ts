/**
 * A RÉGUA DA CONSULTA OBRIGATÓRIA — a chave por agente (#4358, saída 3).
 *
 * Módulo PURO de propósito: a tela (`BasesDoAgente.tsx`, client component) e o
 * turno (`lib/agent-engine/agent/inbound-turn.ts`) leem a MESMA chave pela MESMA
 * função. A régua não pode morar em `consulta-obrigatoria.ts` porque aquele
 * arquivo importa `search-knowledge` (embedding/provedor) e levaria o servidor
 * inteiro para o bundle do cliente.
 *
 * ─── O defeito que isto fecha ───────────────────────────────────────────────
 *
 * A busca da base é a ferramenta `search_knowledge`, e quem decide chamá-la é o
 * MODELO, a cada mensagem: não há `toolChoice` em lugar nenhum do harness. Quem
 * lê a tela do agente e marca o material espera que a resposta SAIA do material;
 * quando o modelo acha que sabe, ele responde de memória, e o acervo inteiro fica
 * decorativo. As saídas 1 e 2 da issue foram entregues no #4414 do upstream (texto honesto e
 * seletor do modo de leitura; o fork não as tem). Esta é a 3: uma chave POR AGENTE que obriga a
 * consulta antes de responder.
 */

/**
 * O plano de conhecimento do turno, na parte que esta régua lê.
 *
 * Porte para o fork Capital Code: o fork NÃO tem `modo-de-conhecimento.ts`
 * (#4133) — só existe o modo de busca. O `montaBusca` aqui é o que o upstream
 * calcula no modo `busca`: há material para buscar (lista de materiais do
 * agente ou a KB legada). Sem `leitura_direta`, não há outro caso.
 */
export interface PlanoDaConsulta {
  /** Monta a busca neste turno? No fork: o agente tem material. */
  montaBusca: boolean;
}

/** `montaBusca` do fork: a mesma régua de `temBase` do upstream. */
export function planoDaConsultaDoFork(ctx: {
  knowledgeSourceIds: readonly string[];
  activeKbVersionId: string | null;
}): PlanoDaConsulta {
  return { montaBusca: ctx.knowledgeSourceIds.length > 0 || ctx.activeKbVersionId != null };
}

/** O nome da chave em `ai_agents.config` — a tela grava aqui e o turno lê daqui. */
export const CHAVE_DA_CONSULTA_OBRIGATORIA = 'consultar_base_sempre';

/**
 * Lê `ai_agents.config.consultar_base_sempre` com a direção segura: só o literal
 * `true` liga. Config ausente, `"sim"`, `1` ou qualquer outra coisa mantém o
 * comportamento de hoje — a opção não se liga por acidente.
 */
export function lerConsultaObrigatoria(config: unknown): boolean {
  if (config === null || typeof config !== 'object') return false;
  return (config as Record<string, unknown>)[CHAVE_DA_CONSULTA_OBRIGATORIA] === true;
}

/**
 * A decisão do turno: a chave precisa estar ligada E o plano do turno precisa
 * montar a busca. Sem material (`montaBusca: false`) não há o que consultar.
 * (No upstream, o `leitura_direta` também desliga; o fork não tem esse modo.)
 */
export function deveConsultarAntesDeResponder(entrada: {
  config: unknown;
  plano: PlanoDaConsulta;
}): boolean {
  if (!lerConsultaObrigatoria(entrada.config)) return false;
  return entrada.plano.montaBusca;
}
