/**
 * Detalhe da campanha: métricas indisponíveis não viram zero (upstream #5787).
 *
 * Porte do original: o arquivo de lá também cobre a campanha de e-mail, que o
 * fork não tem — só os casos das métricas vieram.
 */
import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Metricas } from "@/hooks/campanhas/useCampanhas";

import { DetalheDaCampanha } from "./_client";

const estado = vi.hoisted(() => ({
  status: "ready" as string,
  metricas: undefined as unknown,
  erroDeMetricas: false,
  tentarMetricas: vi.fn(),
}));

const campanha = vi.hoisted(() => ({
  data: {
    id: "c1",
    name: "Newsletter de novembro",
    status: "ready",
    channel_session_id: null as string | null,
    channel_session_ids: [] as string[],
    snapshot_total: 3,
    snapshot_eligible: 3,
    snapshot_excluded: 0,
    scheduled_at: null,
    started_at: null,
    completed_at: null,
    cancelled_at: null,
    created_at: "2026-11-30T00:00:00Z",
    created_by: null,
    message_mode: "text",
    description: null,
    message_body: "Oi {{nome}}",
    email_subject: "Novidades do mês",
    base_legal: "consent",
    lia_ref: null,
    audience_filter: {},
    content_version: 1,
    prepared_at: null,
    paused_at: null,
    failure_code: null,
    intervalo_segundos: null,
    janela_inicio_hora: null,
    janela_fim_hora: null,
    teto_diario: null,
    teto_horario: null,
    modo_de_teste: null,
  },
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (chave: string) => chave }));
vi.mock("@/hooks/campanhas/useCampanhas", () => ({
  useCampanha: () => ({
    data: { ...campanha.data, status: estado.status },
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  }),
  useMetricasDaCampanha: () => ({ data: estado.metricas, isError: estado.erroDeMetricas, refetch: estado.tentarMetricas }),
  useDestinatarios: () => ({ data: { pages: [] }, isLoading: false, hasNextPage: false }),
  useAcaoDeCampanha: () => ({ mutate: vi.fn(), isPending: false }),
  useEditarCampanha: () => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false }),
  useModelosDaCampanha: () => ({ data: undefined, isLoading: false }),
}));
vi.mock("@/hooks/channels/useChannelSessions", () => ({
  useChannelSessions: () => ({ data: [], isLoading: false }),
  channelLabel: (c: { display_name?: string | null }) => c.display_name ?? "Número sem nome",
}));
vi.mock("@/hooks/campanhas/useDestinoDaCampanha", () => ({
  useFunis: () => ({ data: [], isLoading: false }),
  useEtapas: () => ({ data: [], isLoading: false }),
  useAgentesPublicados: () => ({ data: [], isLoading: false }),
}));
vi.mock("@/hooks/contacts/useContactList", () => ({
  useContactList: () => ({ data: { pages: [] }, isLoading: false }),
}));

/** Fila parada e NADA enviado — o estado em que o card de Progresso acusa. */
const PARADA: Metricas = {
  contagem: {
    total: 8,
    elegiveis: 8,
    excluidos: 0,
    pendentes: 8,
    naFila: 8,
    enviando: 0,
    enviados: 0,
    entregues: 0,
    lidos: 0,
    responderam: 0,
    falharam: 0,
    cancelados: 0,
    optOut: 0,
  },
  taxas: { entrega: null, leitura: null, resposta: null, falha: null, optOut: null },
  progresso: 0,
  parcial: false,
};

afterEach(() => {
  estado.status = "ready";
  estado.metricas = undefined;
  estado.erroDeMetricas = false;
  estado.tentarMetricas.mockClear();
});

describe("campaign delivery metrics", () => {
  it("leaves unavailable counts blank and can retry after a metrics error", () => {
    estado.erroDeMetricas = true;
    render(<DetalheDaCampanha id="c1" />);

    const sent = screen.getByText("Enviadas", { selector: "p" }).parentElement!;
    expect(within(sent).getByText("—")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Não foi possível atualizar as métricas da campanha.");
    fireEvent.click(screen.getByRole("button", { name: "Tentar novamente" }));
    expect(estado.tentarMetricas).toHaveBeenCalledOnce();
  });

  it("keeps the last readable counts if an automatic refresh fails", () => {
    estado.erroDeMetricas = true;
    estado.metricas = {
      ...PARADA,
      contagem: { ...PARADA.contagem, enviados: 4 },
    };
    render(<DetalheDaCampanha id="c1" />);

    const sent = screen.getByText("Enviadas", { selector: "p" }).parentElement!;
    expect(within(sent).getByText("4")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Não foi possível atualizar as métricas da campanha.");
  });
});
