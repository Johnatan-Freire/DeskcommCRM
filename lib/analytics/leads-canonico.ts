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
  granularidade: "total" | "semana";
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
      granularidade: "semana",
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

  // Agrupamento pedido e liberado → mostra a origem; anúncio/campanha antes da
  // R1 → "indisponível"; sem pedido → sem agrupamento. A decisão é a mesma.
  const liberado = agrupamentoLiberado(opcoes.agruparPor);
  const base = bases[ultimo]!;
  const r = montarLeads(opcoes.agruparPor && liberado ? base : { ...base, grupos: null }, {
    granularidade: "semana",
    agruparPor: opcoes.agruparPor,
    protecao: { decisao: { escondidas: decisao.escondidas[j]!, inviavel: decisao.inviavel } },
  });
  return {
    ...r,
    serie: opcoes.granularidade === "semana" ? r.serie : null,
    avisos: [...r.avisos, ...avisosDaJanelaCanonica(janela)],
  };
}
