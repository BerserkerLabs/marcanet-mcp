import { VERSION } from '../version.js';
import { ImpiError } from './errors.js';

const ORIGIN = 'https://marcanet2.impi.gob.mx';
const API_PATH = '/ApiBusquedaMarcas';
const MAX_CONCURRENCY = 3;
export const DEFAULT_TIMEOUT_MS = 30_000;
/** Image, specialized and export requests routinely take 5 to 25 seconds. */
export const SLOW_TIMEOUT_MS = 120_000;

export interface RawResponse {
  status: number;
  contentType: string;
  disposition: string | null;
  bytes: Uint8Array;
}

/** Cookie session, CSRF token, concurrency limit and error mapping for the Marcanet 2.0 website. */
export class ImpiHttp {
  private readonly cookies = new Map<string, string>();
  private session: Promise<void> | null = null;
  private active = 0;
  private readonly queue: Array<() => void> = [];

  constructor(private readonly fetchFn: typeof fetch) {}

  async get(path: string, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<RawResponse> {
    return assertOk(path, await this.send(API_PATH + path, undefined, timeoutMs));
  }

  /** Public data files served next to the website. */
  async asset(path: string): Promise<RawResponse> {
    const response = await this.send(path, undefined, DEFAULT_TIMEOUT_MS);
    // The file host answers 403 for files that do not exist.
    if (response.status === 403 && response.contentType.includes('xml')) {
      throw new ImpiError('HTTP', `IMPI no longer serves ${path}; the site may have changed.`);
    }
    return assertOk(path, response);
  }

  async post(path: string, body: string, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<RawResponse> {
    const session = (this.session ??= this.openSession());
    await session;
    let response = await this.send(API_PATH + path, body, timeoutMs);
    if (looksLikeCsrfRejection(response)) {
      // Concurrent rejections share a single refresh.
      if (this.session === session) this.session = this.openSession();
      await this.session;
      response = await this.send(API_PATH + path, body, timeoutMs);
    }
    return assertOk(path, response);
  }

  private async openSession(): Promise<void> {
    try {
      await this.get('/antiforgery/token');
      if (!this.cookies.has('XSRF-TOKEN')) {
        throw new ImpiError('UNEXPECTED_RESPONSE', 'IMPI did not issue a session token; the site may have changed.');
      }
    } catch (error) {
      this.session = null;
      throw error;
    }
  }

  private async send(path: string, body: string | undefined, timeoutMs: number): Promise<RawResponse> {
    await this.acquire();
    try {
      const headers: Record<string, string> = { 'user-agent': `marcanet-mcp/${VERSION}` };
      if (this.cookies.size) headers.cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
      if (body !== undefined) {
        headers['content-type'] = 'application/json';
        headers['x-xsrf-token'] = safeDecode(this.cookies.get('XSRF-TOKEN') ?? '');
      }
      const response = await this.fetchFn(ORIGIN + path, {
        method: body === undefined ? 'GET' : 'POST',
        headers,
        body,
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
      });
      for (const cookie of response.headers.getSetCookie()) {
        const pair = cookie.split(';', 1)[0]!;
        const at = pair.indexOf('=');
        if (at > 0) this.cookies.set(pair.slice(0, at).trim(), pair.slice(at + 1));
      }
      return {
        status: response.status,
        contentType: response.headers.get('content-type') ?? '',
        disposition: response.headers.get('content-disposition'),
        bytes: new Uint8Array(await response.arrayBuffer()),
      };
    } catch (error) {
      if (error instanceof Error && error.name === 'TimeoutError') {
        throw new ImpiError('TIMEOUT', `IMPI did not answer within ${timeoutMs / 1000} seconds.`, { cause: error });
      }
      throw new ImpiError('NETWORK', 'Could not reach marcanet2.impi.gob.mx.', { cause: error });
    } finally {
      this.release();
    }
  }

  private async acquire(): Promise<void> {
    if (this.active < MAX_CONCURRENCY) {
      this.active++;
      return;
    }
    // The releasing request hands its slot over, so `active` stays unchanged.
    await new Promise<void>((resolve) => this.queue.push(resolve));
  }

  private release(): void {
    const next = this.queue.shift();
    if (next) next();
    else this.active--;
  }
}

/**
 * A bad token gets a bare 400 problem document. Validation failures are also 400s
 * but carry an `errors` object, so retrying those would be pointless.
 */
function looksLikeCsrfRejection(response: RawResponse): boolean {
  if (response.status !== 400 && response.status !== 403) return false;
  try {
    const problem = parseJson('', response);
    return typeof problem === 'object' && problem !== null && !('errors' in problem);
  } catch {
    return false;
  }
}

function assertOk(path: string, response: RawResponse): RawResponse {
  const { status, contentType } = response;
  if (
    status === 429 ||
    status === 403 ||
    (contentType.includes('html') && /captcha|request blocked|access denied/i.test(decode(response)))
  ) {
    throw new ImpiError(
      'BLOCKED',
      `IMPI refused the request (HTTP ${status}). Wait before retrying, or use ${ORIGIN} in a browser.`,
    );
  }
  if (status < 200 || status >= 300) {
    throw new ImpiError('HTTP', `IMPI answered HTTP ${status} for ${path}${validationDetail(response)}.`);
  }
  return response;
}

function validationDetail(response: RawResponse): string {
  try {
    const { errors, Mensaje } = parseJson('', response) as { errors?: Record<string, string[]>; Mensaje?: string };
    const detail = Mensaje ?? Object.values(errors ?? {}).flat().join(' ');
    return detail ? `: ${detail}` : '';
  } catch {
    return '';
  }
}

export function parseJson(path: string, response: RawResponse): unknown {
  try {
    return JSON.parse(decode(response));
  } catch (error) {
    throw unexpected(path, error);
  }
}

export function unexpected(path: string, cause: unknown): ImpiError {
  return new ImpiError('UNEXPECTED_RESPONSE', `IMPI returned an unexpected response for ${path}; the site may have changed.`, {
    cause,
  });
}

function decode(response: RawResponse): string {
  return new TextDecoder().decode(response.bytes);
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}
