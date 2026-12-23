export type ImpiErrorCode = 'NETWORK' | 'TIMEOUT' | 'BLOCKED' | 'HTTP' | 'API' | 'UNEXPECTED_RESPONSE';

export class ImpiError extends Error {
  constructor(
    readonly code: ImpiErrorCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'ImpiError';
  }
}

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
