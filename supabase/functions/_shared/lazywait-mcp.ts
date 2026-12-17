/**
 * Lazywait's MCP server, as the ERP asks it (ADR-0120).
 *
 * The one place the ERP talks to Lazywait. Plain `fetch`, JSON-RPC over MCP's streamable
 * HTTP, so no dependency: a handful of calls, each checked on the way in.
 *
 *   ACCESS is OAuth as the MCP specification has it: a client registered once per connection
 *   (dynamic client registration), PKCE, and a refresh token kept going. The server lets no
 *   program in without a person signing in once (ADR-0120, Context).
 *
 *   ONLY TWO TOOLS are ever called: `list_branches` and `get_top_items`. Both are marked
 *   read-only by the server. Nothing here can name another tool (ONLY_TOOLS), so a write
 *   cannot be reached however Lazywait's grant reads.
 *
 *   NO FLOAT REACHES THE DATABASE. Lazywait states money in riyals as JSON numbers; one is
 *   taken only when it has at most two decimal places and is below 2^53 halalas, and is moved
 *   to halalas through its decimal text. Anything else is an answer this edge cannot read.
 *
 * Every failure is one of 0120's words (`PullFailure`), never Lazywait's text, so nothing
 * Lazywait says reaches the database or a person unchecked.
 */
import type { PulledBranch, PulledItem, PullFailure } from './lazywait-db.ts';

export const LAZYWAIT_ORIGIN = 'https://apiv2.lazywait.com';
export const MCP_URL = `${LAZYWAIT_ORIGIN}/mcp`;
const PROTOCOL = '2025-06-18';

/** The tools this edge may call. */
export const ONLY_TOOLS = ['list_branches', 'get_top_items'] as const;
type Tool = typeof ONLY_TOOLS[number];

/** get_top_items answers at most 50 items; a branch that sold more cannot be read whole. */
export const ITEM_LIMIT = 50;

export type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

/** A failure in 0120's words. */
export class LazywaitFailure extends Error {
  readonly reason: PullFailure;
  constructor(reason: PullFailure) {
    super(`lazywait: ${reason}`);
    this.name = 'LazywaitFailure';
    this.reason = reason;
  }
}

const unreadable = () => new LazywaitFailure('lazywait_answer_unreadable');

async function call(fetcher: Fetch, url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetcher(url, { ...init, signal: AbortSignal.timeout(30_000) });
  } catch {
    throw new LazywaitFailure('lazywait_unreachable');
  }
}

async function jsonOf(response: Response): Promise<Record<string, unknown>> {
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw unreadable();
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw unreadable();
  return body as Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// OAuth
// ---------------------------------------------------------------------------

/** A client registered for one connection, sent back to the console to start the sign-in. */
export async function registerClient(fetcher: Fetch, redirectUri: string): Promise<string> {
  const response = await call(fetcher, `${LAZYWAIT_ORIGIN}/oauth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      client_name: 'First Taste ERP', redirect_uris: [redirectUri], grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'], token_endpoint_auth_method: 'none', scope: 'read',
    }),
  });
  if (!response.ok) throw new LazywaitFailure('lazywait_refused');
  const body = await jsonOf(response);
  const id = body['client_id'];
  if (typeof id !== 'string' || !/^[A-Za-z0-9_.:-]{1,128}$/.test(id)) throw unreadable();
  return id;
}

/** Where the console sends the administrator to sign in. */
export function authorizeUrl(clientId: string, redirectUri: string, state: string, codeChallenge: string): string {
  const q = new URLSearchParams({
    response_type: 'code', client_id: clientId, redirect_uri: redirectUri, scope: 'read', state,
    code_challenge: codeChallenge, code_challenge_method: 'S256', resource: MCP_URL,
  });
  return `${LAZYWAIT_ORIGIN}/oauth/authorize?${q.toString()}`;
}

export interface Granted {
  readonly access_token: string;
  readonly refresh_token: string;
  /** With its offset. */
  readonly access_expires_at: string;
}

async function token(fetcher: Fetch, form: Record<string, string>, now: Date): Promise<Granted> {
  const response = await call(fetcher, `${LAZYWAIT_ORIGIN}/oauth/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ ...form, resource: MCP_URL }).toString(),
  });
  // A refresh token refused is a sign-in that has lapsed: the administrator connects again.
  if (response.status === 400 || response.status === 401) throw new LazywaitFailure('signed_out');
  if (!response.ok) throw new LazywaitFailure('lazywait_refused');
  const body = await jsonOf(response);
  const access = body['access_token'];
  const refresh = body['refresh_token'];
  const expiresIn = body['expires_in'];
  if (typeof access !== 'string' || access.length < 1 || access.length > 2048
      || typeof refresh !== 'string' || refresh.length < 1 || refresh.length > 2048
      || !Number.isSafeInteger(expiresIn) || (expiresIn as number) < 60 || (expiresIn as number) > 31_536_000) {
    throw unreadable();
  }
  return {
    access_token: access, refresh_token: refresh,
    access_expires_at: new Date(now.getTime() + (expiresIn as number) * 1000).toISOString(),
  };
}

/** The first tokens, for the code the sign-in sent back and the verifier only the console held. */
export function exchangeCode(fetcher: Fetch, clientId: string, code: string, codeVerifier: string, redirectUri: string,
                             now: Date): Promise<Granted> {
  return token(fetcher, {
    grant_type: 'authorization_code', client_id: clientId, code, code_verifier: codeVerifier, redirect_uri: redirectUri,
  }, now);
}

/** Fresh tokens. Lazywait replaces the refresh token too, so both are stored again. */
export function refresh(fetcher: Fetch, clientId: string, refreshToken: string, now: Date): Promise<Granted> {
  return token(fetcher, { grant_type: 'refresh_token', client_id: clientId, refresh_token: refreshToken }, now);
}

// ---------------------------------------------------------------------------
// MCP
// ---------------------------------------------------------------------------

/** One MCP session, opened with `initialize`, asked only ONLY_TOOLS. */
export class LazywaitSession {
  private sessionId: string | null = null;
  private nextId = 1;
  private readonly fetcher: Fetch;
  private readonly accessToken: string;

  constructor(fetcher: Fetch, accessToken: string) {
    this.fetcher = fetcher;
    this.accessToken = accessToken;
  }

  private async rpc(method: string, params: Record<string, unknown> | undefined, notify = false): Promise<unknown> {
    const headers: Record<string, string> = {
      'content-type': 'application/json', accept: 'application/json, text/event-stream',
      authorization: `Bearer ${this.accessToken}`, 'mcp-protocol-version': PROTOCOL,
    };
    if (this.sessionId !== null) headers['mcp-session-id'] = this.sessionId;
    const id = this.nextId++;
    const response = await call(this.fetcher, MCP_URL, {
      method: 'POST', headers,
      body: JSON.stringify(notify ? { jsonrpc: '2.0', method, params } : { jsonrpc: '2.0', id, method, params }),
    });
    if (response.status === 401) throw new LazywaitFailure('signed_out');
    if (!response.ok && !(notify && response.status === 202)) throw new LazywaitFailure('lazywait_refused');
    const sid = response.headers.get('mcp-session-id');
    if (sid !== null && /^[\x21-\x7e]{1,256}$/.test(sid)) this.sessionId = sid;
    if (notify) return null;
    const type = response.headers.get('content-type') ?? '';
    let message: unknown;
    if (type.includes('text/event-stream')) {
      const text = await response.text();
      for (const line of text.split(/\r?\n/)) {
        if (!line.startsWith('data:')) continue;
        try {
          const m = JSON.parse(line.slice(5)) as Record<string, unknown>;
          if (m['id'] === id) message = m;
        } catch {
          throw unreadable();
        }
      }
    } else {
      message = await jsonOf(response);
    }
    if (typeof message !== 'object' || message === null) throw unreadable();
    const m = message as Record<string, unknown>;
    if (m['error'] !== undefined) throw new LazywaitFailure('lazywait_refused');
    return m['result'];
  }

  async open(): Promise<void> {
    await this.rpc('initialize', {
      protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: 'first-taste-erp', version: '1' },
    });
    await this.rpc('notifications/initialized', undefined, true);
  }

  private async tool(name: Tool, args: Record<string, unknown>): Promise<Record<string, unknown>> {
    const result = await this.rpc('tools/call', { name, arguments: args });
    if (typeof result !== 'object' || result === null) throw unreadable();
    const r = result as Record<string, unknown>;
    if (r['isError'] === true) throw new LazywaitFailure('lazywait_refused');
    const structured = r['structuredContent'];
    if (typeof structured !== 'object' || structured === null || Array.isArray(structured)) throw unreadable();
    return structured as Record<string, unknown>;
  }

  /** Every branch the signed-in person may see. */
  async branches(): Promise<(PulledBranch & { name_ar: string | null })[]> {
    const s = await this.tool('list_branches', {});
    const list = s['branches'];
    if (!Array.isArray(list) || list.length > 500 || s['truncated'] === true) throw unreadable();
    return list.map((b: unknown) => {
      if (typeof b !== 'object' || b === null) throw unreadable();
      const x = b as Record<string, unknown>;
      const id = x['branch_id'];
      const en = typeof x['name_en'] === 'string' && x['name_en'].trim() !== '' ? x['name_en'] : x['name'];
      const ar = x['name_ar'];
      if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw unreadable();
      if (typeof en !== 'string' || en.trim().length < 1 || en.trim().length > 200) throw unreadable();
      return {
        lazywait_branch_id: id, name_en: en.trim(),
        name_ar: typeof ar === 'string' && ar.trim().length >= 1 && ar.trim().length <= 200 ? ar.trim() : null,
      };
    });
  }

  /** What one branch sold on a day, per item, before VAT (ADR-0120 §2). */
  async itemsSold(lazywaitBranchId: string, day: string): Promise<PulledItem[]> {
    const s = await this.tool('get_top_items', { from: day, to: day, branch_id: lazywaitBranchId, limit: ITEM_LIMIT });
    const items = s['items'];
    if (!Array.isArray(items)) throw unreadable();
    if (s['currency'] !== undefined && s['currency'] !== null && s['currency'] !== 'SAR') throw unreadable();
    // Fifty answered may be fifty of more: the day cannot be read whole (ADR-0120 §8).
    if (items.length >= ITEM_LIMIT) throw new LazywaitFailure('too_many_items');
    return items.map((it: unknown) => {
      if (typeof it !== 'object' || it === null) throw unreadable();
      const x = it as Record<string, unknown>;
      const code = x['menu_item_id'];
      const name = x['name'];
      const units = x['units'];
      if (typeof code !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(code)) throw unreadable();
      if (!Number.isSafeInteger(units)) throw unreadable();
      return {
        lazywait_branch_id: lazywaitBranchId, code,
        name: typeof name === 'string' && name.trim() !== '' ? name.trim().slice(0, 200) : code,
        quantity: String(units), amount_minor: halalas(x['net_sales']),
      };
    });
  }
}

/** Riyals as Lazywait states them, in whole halalas, read through their decimal text. */
export function halalas(riyals: unknown): number {
  if (typeof riyals !== 'number' || !Number.isFinite(riyals)) throw unreadable();
  const text = riyals.toFixed(2);
  // A value with a third decimal place does not survive its own two-place text.
  if (Number(text) !== riyals) throw unreadable();
  const m = /^(-?)(\d+)\.(\d{2})$/.exec(text);
  if (m === null) throw unreadable();
  const minor = BigInt(m[2]!) * 100n + BigInt(m[3]!);
  if (minor > BigInt(Number.MAX_SAFE_INTEGER)) throw unreadable();
  return Number(m[1] === '-' ? -minor : minor);
}
