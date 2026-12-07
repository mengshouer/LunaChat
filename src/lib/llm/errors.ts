const CONTEXT_OVERFLOW_PATTERN =
  /(?:context[_\s-]*length[_\s-]*exceeded|maximum[_\s-]*context[_\s-]*length|context[_\s-]*(?:window|limit)[\s\S]{0,96}(?:exceed|overflow|too|maximum|limit)|(?:prompt|input)[\s\S]{0,32}too[_\s-]*long|too[_\s-]*many[_\s-]*tokens|token[_\s-]*limit)/i;

export class ProviderError extends Error {
  readonly status?: number;
  readonly contextOverflow: boolean;

  constructor(
    message: string,
    options: { status?: number; contextOverflow?: boolean } = {},
  ) {
    super(message);
    this.name = "ProviderError";
    this.status = options.status;
    this.contextOverflow =
      options.contextOverflow !== undefined
        ? options.contextOverflow
        : options.status === 413 || CONTEXT_OVERFLOW_PATTERN.test(message);
  }
}

export function providerErrorFromResponse(
  provider: string,
  status: number,
  body: string,
): ProviderError {
  const message = body.trim() || `${provider} API error ${status}`;
  return new ProviderError(message, {
    status,
    contextOverflow: status === 413 || CONTEXT_OVERFLOW_PATTERN.test(message),
  });
}

export function isContextOverflowError(error: unknown): boolean {
  if (error instanceof ProviderError) return error.contextOverflow;
  if (!(error instanceof Error)) return false;
  return CONTEXT_OVERFLOW_PATTERN.test(error.message);
}
