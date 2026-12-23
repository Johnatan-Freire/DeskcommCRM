/**
 * GET /api/v1/analytics/funil — Passagem entre etapas, coorte por funil, fechamentos e tempo em cada etapa.
 *
 * Escopo `analytics:funil`, custo 5, cache 300 s. A ordem de
 * segurança (token → cota → parâmetros → cache → cálculo → auditoria) é de
 * `executarLeitura`; a organização é a do token. O número sai da função
 * agregadora (`lib/analytics/banco.ts`) e só é publicado depois da supressão
 * (`lib/analytics/respostas.ts`). Régua e limitações: `/definicoes`.
 */
import type { NextRequest } from "next/server";
import { z } from "zod";

import { agregar } from "@/lib/analytics/banco";
import {
  avisosDaJanelaCanonica,
  calcularEmPassos,
  resolverJanela,
} from "@/lib/analytics/janela-canonica";
import { conferirJanela, funilId, periodo } from "@/lib/analytics/parametros";
import { montarFunil, type RespostaDeFunil } from "@/lib/analytics/respostas";
import { executarLeitura } from "@/lib/analytics/rota";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest): Promise<Response> {
  return executarLeitura(req, {
    nome: "funil",
    escopo: "analytics:funil",
    custo: 5,
    parametros: z
      .object({ ...periodo, funil_id: funilId })
      .strict()
      .superRefine(conferirJanela),
    leDadosDoTenant: true,
    cacheSeg: 300,
    async calcular(ctx) {
      const p = ctx.parametros;
      const janela = resolverJanela(p, ctx.agora, undefined, "so_mes_fechado");
      // 0.3.0: a resposta com `funil_id` é um RECORTE da resposta sem filtro —
      // a mesma supressão, nunca uma supressão própria (que mostraria o que a
      // outra escondeu para proteger um funil vizinho). A chamada filtrada só
      // confere que o funil existe nesta organização (404 igual ao de antes).
      if (p.funil_id) {
        await agregar("funil", ctx.organizationId, [janela.de, janela.ate, p.funil_id]);
      }
      const r = await calcularEmPassos(
        janela,
        (ate) => agregar("funil", ctx.organizationId, [janela.de, ate, null]),
        (bruto, protecao) => montarFunil(bruto, protecao),
      );
      const avisos = [...r.avisos, ...avisosDaJanelaCanonica(janela)];
      return p.funil_id ? { ...recortarFunil(r, p.funil_id), avisos } : { ...r, avisos };
    },
  });
}

function recortarFunil(r: RespostaDeFunil, funil: string): RespostaDeFunil {
  return {
    ...r,
    passagem: { ...r.passagem, funis: r.passagem.funis.filter((f) => f.funil_id === funil) },
    coorte: { ...r.coorte, funis: r.coorte.funis.filter((f) => f.funil_id === funil) },
    fechamentos_no_periodo: {
      ...r.fechamentos_no_periodo,
      funis: r.fechamentos_no_periodo.funis.filter((f) => f.funil_id === funil),
    },
    tempo_na_etapa: {
      ...r.tempo_na_etapa,
      etapas: r.tempo_na_etapa.etapas.filter((e) => e.funil_id === funil),
    },
  };
}
