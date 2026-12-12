export interface ApiSuccess<T> {
  data: T;
  meta?: { cursor?: string; has_more?: boolean; total?: number; request_id?: string };
}

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    details?: Record<string, unknown>;
    request_id?: string;
  };
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    public readonly details: Record<string, unknown> | undefined,
    public readonly requestId: string,
    message?: string,
    /**
     * A resposta NÃO veio no envelope da casa (`{ error: { code, message } }`):
     * corpo cru de proxy, HTML de erro, texto solto. Aí `message` é esse corpo
     * cru, e a tela não deve mostrá-lo como frase da rota (upstream #4214/#5779).
     */
    public readonly semEnvelope: boolean = false,
  ) {
    super(message ?? code);
    this.name = "ApiError";
  }
}
