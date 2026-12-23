/**
 * O cálculo de `/leads` na 0.3.0, separado da rota para que o teste de
 * inferência (`tests/unit/analytics-inferencia-entre-consultas.test.ts`) rode
 * exatamente o mesmo código que a rota.
 *
 * Uma TABELA por passo, sempre a mesma: total, blocos fechados e origem. A
 * resposta mostra o que foi pedido (com ou sem série, com ou sem agrupamento),
 * mas a decisão do que esconder é tomada sobre a tabela inteira — assim a
 * resposta sem agrupamento e a agrupada nunca discordam, e o auditor vê de uma
 * vez tudo o que qualquer combinação de pedidos publicaria.
 */
import { auditar, type PassoAuditavel } from "./auditor";
import {
  avisosDaJanelaCanonica,
  type JanelaCanonica,
  somarEmBlocos,
} from "./janela-canonica";
import { K_MINIMO } from "./medida";
import {
  type AgruparLeadsPor,
  agrupamentoLiberado,
  montarLeads,
  type RespostaDeLeads,
} from "./respostas";

const CAMPOS = ["leads", "ganhos", "perdidos", "abertos"] as const;

/** Lê a série DIÁRIA de [de, ate) agrupada por origem (a tabela inteira). */
export type LerLeads = (de: string, ate: string) => Promise<Record<string, unknown>>;

export interface OpcoesDeLeadsCanonico {
  granularidade: "total" | "quinzena";
  agruparPor?: AgruparLeadsPor;
  /** SÓ para o teste-controle de inferência: cada passo auditado sozinho (sem memória). */
  semProtecaoEntreConsultas?: boolean;
}

export async function calcularLeadsCanonico(
  janela: JanelaCanonica,
  ler: LerLeads,
  opcoes: OpcoesDeLeadsCanonico,
): Promise<RespostaDeLeads> {
  const bases: Array<Record<string, unknown>> = [];
  const estruturas: PassoAuditavel[] = [];
  for (const ate of janela.passos) {
    const bruto = await ler(janela.de, ate);
    const base = {
      ...bruto,
      serie: somarEmBlocos(
        Array.isArray(bruto.serie) ? (bruto.serie as Array<Record<string, unknown>>) : [],
        janela.blocos.filter((b) => b.ate <= ate),
        CAMPOS,
      ),
    };
    bases.push(base);
    let e: PassoAuditavel | undefined;
    montarLeads(base, {
      granularidade: "quinzena",
      agruparPor: "origem",
      protecao: { decisao: { escondidas: new Set(), inviavel: false }, capturar: (x) => (e = x) },
    });
    estruturas.push(e!);
  }

  const inicioDoBloco = new Map(janela.blocos.map((b, i) => [b.de, i + 1]));
  const blocoDaChave = (chave: string) => {
    const m = /^bloco:(\d{4}-\d{2}-\d{2})\./.exec(chave);
    return m ? (inicioDoBloco.get(m[1]!) ?? null) : null;
  };
  const ultimo = janela.passos.length - 1;
  const decisao = opcoes.semProtecaoEntreConsultas
    ? auditar([estruturas[ultimo]!], { k: K_MINIMO })
    : auditar(estruturas, { k: K_MINIMO, blocoDaChave });
  const j = opcoes.semProtecaoEntreConsultas ? 0 : ultimo;

  // O banco corta em 20 grupos e soma o resto em `__outros__` — a CADA leitura.
  // Quem entra em "outros" pode mudar de um passo para o outro, e o auditor
  // trata a chave como a mesma quantidade em todos os passos. Para não confiar
  // num modelo falso: do primeiro passo com `__outros__` em diante, nenhuma
  // célula por origem sai. Esconder a mais é sempre seguro (o que o atacante vê
  // só diminui) e o total do mês não depende disto.
  const primeiroComOutros = estruturas.findIndex((e) => e.valores.has("origem:__outros__.leads"));
  if (primeiroComOutros >= 0) {
    for (let p = primeiroComOutros; p < estruturas.length; p++) {
      const alvo = opcoes.semProtecaoEntreConsultas ? (p === ultimo ? 0 : -1) : p;
      if (alvo < 0) continue;
      for (const chave of estruturas[p]!.valores.keys()) if (chave.startsWith("origem:")) decisao.escondidas[alvo]!.add(chave);
    }
  }

  // Agrupamento pedido e liberado → mostra a origem; anúncio/campanha antes da
  // R1 → "indisponível"; sem pedido → sem agrupamento. A decisão é a mesma.
  const liberado = agrupamentoLiberado(opcoes.agruparPor);
  const base = bases[ultimo]!;
  const r = montarLeads(opcoes.agruparPor && liberado ? base : { ...base, grupos: null }, {
    granularidade: "quinzena",
    agruparPor: opcoes.agruparPor,
    protecao: { decisao: { escondidas: decisao.escondidas[j]!, inviavel: decisao.inviavel } },
  });
  return {
    ...r,
    serie: opcoes.granularidade === "quinzena" ? r.serie : null,
    avisos: [...r.avisos, ...avisosDaJanelaCanonica(janela)],
  };
}
