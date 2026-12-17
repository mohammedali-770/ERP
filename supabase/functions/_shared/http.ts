/**
 * The HTTP edge every function shares: origins, methods, the bearer token, and the one
 * place a handler's answer becomes a Response.
 *
 * Handlers return a `Reply` rather than a Response, so headers are added in exactly one
 * place and no handler can forget `no-store` on a response that carries a token.
 */
import type { Db } from './db.ts';
import { Refusal, refusalReply } from './refusal.ts';

export interface Deps {
  readonly db: Db;
  /** Browser origins admitted, exactly as a browser sends them. Never `*` (ADR-0025). */
  readonly allowedOrigins: ReadonlySet<string>;
  /**
   * The keyed hash of the address a sign-in came from (0171, Q-24): HMAC-SHA-256 under
   * SIGN_IN_SOURCE_KEY, as 64 lower-case hex characters. Absent when the key is not set,
   * and then sign-in answers 503 and signs nobody in. Only sign-in reads it.
   */
  readonly signInSource?: (request: Request) => Promise<string>;
}

/** SIGN_IN_SOURCE_KEY's least length: 32 characters, as LAZYWAIT_PULL_SECRET's. */
export const SIGN_IN_SOURCE_KEY_MIN = 32;

/**
 * The address a request came from, as the platform's proxy states it: the first entry of
 * `x-forwarded-for`, trimmed. A request that states none shares one bucket, '', with every
 * other such request, so leaving the header off never escapes the limit.
 */
export function requestAddress(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded === null) return '';
  return (forwarded.split(',')[0] ?? '').trim();
}

/**
 * The sign-in source hasher for a key, or undefined when the key is unset or shorter than
 * SIGN_IN_SOURCE_KEY_MIN. The address itself is never kept or passed on: only its HMAC.
 */
export async function signInSourceHasher(
  key: string | undefined,
): Promise<((request: Request) => Promise<string>) | undefined> {
  if (key === undefined || key.length < SIGN_IN_SOURCE_KEY_MIN) return undefined;
  const hmac = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'],
  );
  return async (request) => {
    const mac = new Uint8Array(await crypto.subtle.sign('HMAC', hmac, new TextEncoder().encode(requestAddress(request))));
    return Array.from(mac, (b) => b.toString(16).padStart(2, '0')).join('');
  };
}

export interface Reply {
  readonly http: number;
  readonly body: Readonly<Record<string, unknown>>;
}

export type Handler = (request: Request, deps: Deps) => Promise<Reply>;
export type Endpoint = (request: Request, deps: Deps) => Promise<Response>;

/** A token as `erp.sign_in()` issues it: 32 bytes, lowercase hex. */
const TOKEN = /^[0-9a-f]{64}$/;

/**
 * `ERP_ALLOWED_ORIGINS`, comma-separated. Each entry must be an exact origin — scheme,
 * host and port, nothing else — so a typo fails the function at start rather than
 * admitting something unintended. Unset or empty admits no browser at all; a caller that
 * sends no Origin header (a till's native shell, a test) is unaffected.
 */
export function parseAllowedOrigins(raw: string | undefined): ReadonlySet<string> {
  const origins = new Set<string>();
  for (const entry of (raw ?? '').split(',').map((s) => s.trim()).filter(Boolean)) {
    let origin: string;
    try {
      origin = new URL(entry).origin;
    } catch {
      throw new Error(`ERP_ALLOWED_ORIGINS: "${entry}" is not an origin`);
    }
    if (origin !== entry || origin === 'null') {
      throw new Error(`ERP_ALLOWED_ORIGINS: "${entry}" is not an exact origin (expected "${origin}")`);
    }
    origins.add(origin);
  }
  return origins;
}

/**
 * The token from `Authorization: Bearer <token>`, or null. A value that is not shaped
 * like a token is null too, so it never reaches the database.
 */
export function bearerToken(request: Request): string | null {
  const header = request.headers.get('authorization');
  if (header === null) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  const token = match?.[1];
  return token !== undefined && TOKEN.test(token) ? token : null;
}

/** A JSON object body read with a byte limit: the object, or why there is none. */
export type JsonBody =
  | { readonly kind: 'object'; readonly value: Record<string, unknown> }
  | { readonly kind: 'too_large' }
  | { readonly kind: 'malformed' };

/**
 * A JSON object body of at most `limit` bytes.
 *
 * Read chunk by chunk, and abandoned the moment it passes the limit: sign-in needs no
 * credential to call, so buffering the whole body first (as `request.text()` does) let
 * anyone make every call hold the platform's largest body in memory (found by Codex on
 * PR #31). A declared Content-Length over the limit is refused without reading at all.
 * Too large and malformed are told apart, so a caller sending a big import learns which.
 */
export async function readJsonBody(request: Request, limit: number): Promise<JsonBody> {
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > limit) return { kind: 'too_large' };
  if (request.body === null) return { kind: 'malformed' };

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      return { kind: 'too_large' };
    }
    chunks.push(value);
  }
  if (size === 0) return { kind: 'malformed' };

  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    const value: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? { kind: 'object', value: value as Record<string, unknown> }
      : { kind: 'malformed' };
  } catch {
    return { kind: 'malformed' };
  }
}

/** readJsonBody() for a caller that answers too large and malformed alike: the object, or null. */
export async function readJsonObject(request: Request, limit = 1024): Promise<Record<string, unknown> | null> {
  const body = await readJsonBody(request, limit);
  return body.kind === 'object' ? body.value : null;
}

/**
 * Wraps a handler with what every endpoint needs, in this order:
 *
 *   1. an Origin that is sent and not allowed is refused, before anything else runs;
 *   2. a preflight is answered;
 *   3. a method the endpoint does not take is refused;
 *   4. the handler runs. A database refusal it throws is answered by refusalReply(),
 *      with the message written for the person reading it (./refusal.ts). Anything else
 *      becomes a 500 that says nothing about why: the cause is logged, never returned.
 *
 * Every response is `no-store`: some carry a token, and none should be cached.
 */
export function endpoint(methods: readonly string[], handler: Handler): Endpoint {
  return async (request, deps) => {
    const origin = request.headers.get('origin');
    if (origin !== null && !deps.allowedOrigins.has(origin)) {
      return respond({ http: 403, body: { status: 'origin_refused' } }, null, methods);
    }
    if (request.method === 'OPTIONS') return respond(null, origin, methods);
    if (!methods.includes(request.method)) {
      return respond({ http: 405, body: { status: 'method_not_allowed' } }, origin, methods);
    }
    try {
      return respond(await handler(request, deps), origin, methods);
    } catch (error) {
      // A refusal is an answer the person can act on; anything else is a failure.
      if (error instanceof Refusal) return respond(refusalReply(error), origin, methods);
      console.error(`edge: ${request.method} ${new URL(request.url).pathname} failed:`, describe(error));
      return respond({ http: 500, body: { status: 'error' } }, origin, methods);
    }
  };
}

/** The error's kind and message only — never a stack with arguments in it. */
function describe(error: unknown): string {
  if (error instanceof Error) {
    const code = (error as { code?: unknown }).code;
    return `${error.name}${typeof code === 'string' ? ` ${code}` : ''}: ${error.message}`;
  }
  return typeof error;
}

function respond(reply: Reply | null, origin: string | null, methods: readonly string[]): Response {
  const headers = new Headers({ 'cache-control': 'no-store', vary: 'Origin' });
  if (origin !== null) {
    headers.set('access-control-allow-origin', origin);
    headers.set('access-control-allow-methods', [...methods, 'OPTIONS'].join(', '));
    headers.set('access-control-allow-headers', 'authorization, content-type');
    headers.set('access-control-max-age', '600');
  }
  if (reply === null) return new Response(null, { status: 204, headers });
  if (reply.http === 405) headers.set('allow', [...methods, 'OPTIONS'].join(', '));
  headers.set('content-type', 'application/json; charset=utf-8');
  return new Response(JSON.stringify(reply.body), { status: reply.http, headers });
}
