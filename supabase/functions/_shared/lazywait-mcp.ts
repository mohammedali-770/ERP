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
 *   ONLY FIVE TOOLS are ever called: `list_branches`, `get_top_items` and, for the staff and
 *   supplier syncs and the raw-material review list (ADR-0121, ADR-0140, ADR-0141),
 *   `search_employees`, `list_suppliers` and `get_stock_levels`. All are marked read-only by the
 *   server. Nothing here can
 *   name another tool (ONLY_TOOLS), so a write cannot be reached however Lazywait's grant reads.
 *
 *   NO FLOAT REACHES THE DATABASE. Lazywait states money in riyals as JSON numbers; one is
 *   taken only when it has at most two decimal places and is below 2^53 halalas, and is moved
 *   to halalas through its decimal text. Anything else is an answer this edge cannot read.
 *
 * Every failure is one of 0120's words (`PullFailure`), never Lazywait's text, so nothing
 * Lazywait says reaches the database or a person unchecked.
 */
import type {
  PulledBranch, PulledEmployee, PulledItem, PulledMenuItem, PulledRawMaterial, PulledSupplier, PullFailure,
} from './lazywait-db.ts';

export const LAZYWAIT_ORIGIN = 'https://apiv2.lazywait.com';
export const MCP_URL = `${LAZYWAIT_ORIGIN}/mcp`;
const PROTOCOL = '2025-06-18';

/** The tools this edge may call. */
export const ONLY_TOOLS = [
  'list_branches', 'get_top_items', 'search_employees', 'list_suppliers', 'get_stock_levels', 'search_menu_items',
] as const;
type Tool = typeof ONLY_TOOLS[number];

/** get_top_items answers at most 50 items; a branch that sold more cannot be read whole. */
export const ITEM_LIMIT = 50;

/** The staff sync reads at most this many employees, 100 to a page (0160's bound). */
export const STAFF_LIMIT = 5000;
const STAFF_PAGE = 100;

/** The supplier sync reads at most this many active suppliers, 100 to a page (0200's bound). */
export const SUPPLIER_LIMIT = 2000;

/** The raw-material read takes at most this many raw materials (0210's bound)... */
export const RAW_MATERIAL_LIMIT = 5000;
/** ...from at most this many pages of get_stock_levels, one row per raw material per place. */
export const RAW_MATERIAL_PAGES = 200;

/** search_menu_items answers at most this many items, with no next page (ADR-0146 §2)... */
export const MENU_PAGE = 100;
/** ...so a full answer is followed by one search per category it names, at most this many. */
export const MENU_CATEGORIES = 200;
/** The menu read keeps at most this many items (0240's bound). */
export const MENU_LIMIT = 5000;

export type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

/** A failure in 0120's words. */
export class LazywaitFailure extends Error {
  readonly reason: PullFailure | 'too_many_staff' | 'too_many_suppliers' | 'too_many_raw_materials';
  constructor(reason: PullFailure | 'too_many_staff' | 'too_many_suppliers' | 'too_many_raw_materials') {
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

  /**
   * Every current employee the signed-in person may see, page by page, read whole or not at all
   * (ADR-0121 §2): a list cut short would switch off whoever was on the pages not read.
   */
  async staff(): Promise<PulledEmployee[]> {
    const all: PulledEmployee[] = [];
    let cursor: string | null = null;
    for (;;) {
      const args: Record<string, unknown> = { limit: STAFF_PAGE };
      if (cursor !== null) args['cursor'] = cursor;
      const s = await this.tool('search_employees', args);
      const list = s['employees'] ?? s['items'] ?? s['results'];
      if (!Array.isArray(list) || s['truncated'] === true) throw unreadable();
      for (const e of list) all.push(employeeOf(e));
      if (all.length > STAFF_LIMIT) throw new LazywaitFailure('too_many_staff');
      const next = s['next_cursor'];
      if (next === undefined || next === null || next === '') break;
      if (typeof next !== 'string' || next.length > 512 || next === cursor || list.length === 0) throw unreadable();
      cursor = next;
    }
    // One employee listed on two pages is read once; two different ones under one id cannot be told apart.
    const seen = new Map<string, PulledEmployee>();
    for (const e of all) {
      const before = seen.get(e.lazywait_employee_id);
      if (before !== undefined && JSON.stringify(before) !== JSON.stringify(e)) throw unreadable();
      seen.set(e.lazywait_employee_id, e);
    }
    return [...seen.values()];
  }

  /**
   * Every ACTIVE supplier, page by page, read whole or not at all (ADR-0140 §2): a list cut short
   * would retire whichever suppliers were on the pages not read.
   */
  async suppliers(): Promise<PulledSupplier[]> {
    const all: PulledSupplier[] = [];
    let cursor: string | null = null;
    for (;;) {
      const args: Record<string, unknown> = { approval_status: 'active', limit: STAFF_PAGE };
      if (cursor !== null) args['cursor'] = cursor;
      const s = await this.tool('list_suppliers', args);
      const list = s['suppliers'] ?? s['items'] ?? s['results'];
      if (!Array.isArray(list) || s['truncated'] === true) throw unreadable();
      for (const x of list) {
        const supplier = supplierOf(x);
        if (supplier !== null) all.push(supplier);
      }
      if (all.length > SUPPLIER_LIMIT) throw new LazywaitFailure('too_many_suppliers');
      const next = s['next_cursor'];
      if (next === undefined || next === null || next === '') break;
      if (typeof next !== 'string' || next.length > 512 || next === cursor || list.length === 0) throw unreadable();
      cursor = next;
    }
    const seen = new Map<string, PulledSupplier>();
    for (const x of all) {
      const before = seen.get(x.lazywait_supplier_id);
      if (before !== undefined && JSON.stringify(before) !== JSON.stringify(x)) throw unreadable();
      seen.set(x.lazywait_supplier_id, x);
    }
    return [...seen.values()];
  }

  /**
   * Every raw material, read from get_stock_levels page by page, whole or not at all (ADR-0141
   * §2). The tool answers one row per raw material per branch or stock location; rows of one raw
   * material count once, its first names and unit kept.
   */
  async rawMaterials(): Promise<PulledRawMaterial[]> {
    const seen = new Map<string, PulledRawMaterial>();
    let cursor: string | null = null;
    for (let page = 1; ; page++) {
      if (page > RAW_MATERIAL_PAGES) throw new LazywaitFailure('too_many_raw_materials');
      const args: Record<string, unknown> = { level: 'raw_material', limit: STAFF_PAGE };
      if (cursor !== null) args['cursor'] = cursor;
      const s = await this.tool('get_stock_levels', args);
      const list = s['stock_levels'] ?? s['levels'] ?? s['stock'] ?? s['items'] ?? s['rows'] ?? s['results'];
      if (!Array.isArray(list) || s['truncated'] === true) throw unreadable();
      for (const x of list) {
        const m = rawMaterialOf(x);
        if (m === null) continue;
        const before = seen.get(m.lazywait_raw_material_id);
        seen.set(m.lazywait_raw_material_id, before === undefined ? m : {
          lazywait_raw_material_id: m.lazywait_raw_material_id, name_en: before.name_en ?? m.name_en,
          name_ar: before.name_ar ?? m.name_ar, unit_name: before.unit_name ?? m.unit_name,
        });
      }
      if (seen.size > RAW_MATERIAL_LIMIT) throw new LazywaitFailure('too_many_raw_materials');
      const next = s['next_cursor'];
      if (next === undefined || next === null || next === '') break;
      if (typeof next !== 'string' || next.length > 512 || next === cursor || list.length === 0) throw unreadable();
      cursor = next;
    }
    return [...seen.values()];
  }

  /**
   * As much of the menu as search_menu_items gives (ADR-0146 §2): 100 items with no filter, and
   * where that answer is full, 100 of each category those items name. `capped` says an answer
   * was full, the first one included, so an item may have been missed; a night never reads a
   * missed item as gone.
   */
  async menu(): Promise<{ items: PulledMenuItem[]; capped: boolean }> {
    const seen = new Map<string, PulledMenuItem>();
    const categories: string[] = [];
    let capped = false;
    const read = async (args: Record<string, unknown>): Promise<void> => {
      const s = await this.tool('search_menu_items', { ...args, limit: MENU_PAGE });
      const list = s['items'] ?? s['menu_items'] ?? s['results'];
      if (!Array.isArray(list) || list.length > MENU_PAGE) throw unreadable();
      if (list.length === MENU_PAGE || s['truncated'] === true) capped = true;
      for (const x of list) {
        const m = menuItemOf(x);
        if (m === null) continue;
        if (m.category_id !== null && !categories.includes(m.category_id)) categories.push(m.category_id);
        const key = m.item.menu_item_id.toLowerCase();
        if (!seen.has(key)) seen.set(key, m.item);
      }
      if (seen.size > MENU_LIMIT) throw unreadable();
    };
    await read({});
    // A full first answer stays capped whatever follows: a category none of its 100 named cannot
    // be searched, so the night cannot say it read the whole menu.
    if (capped) {
      for (const category_id of categories.slice(0, MENU_CATEGORIES)) await read({ category_id });
    }
    return { items: [...seen.values()], capped };
  }
}

/** Text of at most `max` characters, trimmed, or null where Lazywait gives none. */
function textOrNull(value: unknown, max: number): string | null {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return String(value);
  if (typeof value !== 'string') return null;
  const t = value.trim();
  return t === '' ? null : t.slice(0, max);
}

/** One employee as search_employees lists them: ids and names only (ADR-0121 §3). */
export function employeeOf(e: unknown): PulledEmployee {
  if (typeof e !== 'object' || e === null) throw unreadable();
  const x = e as Record<string, unknown>;
  const rawId = x['employee_id'] ?? x['id'];
  const id = typeof rawId === 'number' && Number.isSafeInteger(rawId) ? String(rawId) : rawId;
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw unreadable();
  const branch = textOrNull(x['branch_id'], 64);
  return {
    lazywait_employee_id: id,
    employee_number: textOrNull(x['employee_number'] ?? x['employee_no'], 64),
    name_en: textOrNull(x['name_en'] ?? x['name'], 200),
    name_ar: textOrNull(x['name_ar'], 200),
    lazywait_branch_id: branch !== null && /^[A-Za-z0-9_-]{1,64}$/.test(branch) ? branch : null,
  };
}

/**
 * One supplier as list_suppliers lists it: its id, names and terms only (ADR-0140 §3). Contacts,
 * rating and the rest are dropped here. A row that says it is not active is not this list's,
 * whatever the filter asked: null.
 */
export function supplierOf(s: unknown): PulledSupplier | null {
  if (typeof s !== 'object' || s === null) throw unreadable();
  const x = s as Record<string, unknown>;
  const rawId = x['supplier_id'] ?? x['id'];
  const id = typeof rawId === 'number' && Number.isSafeInteger(rawId) ? String(rawId) : rawId;
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw unreadable();
  const status = x['approval_status'] ?? x['status'];
  if (typeof status === 'string' && status.trim().toLowerCase() !== 'active') return null;
  return {
    lazywait_supplier_id: id,
    name_en: textOrNull(x['name_en'] ?? x['name'], 160),
    name_ar: textOrNull(x['name_ar'], 160),
    payment_terms_days: termsDays(x['payment_terms_days'] ?? x['payment_terms']),
  };
}

/**
 * One raw material as get_stock_levels lists it: its id, its names and its unit's name only
 * (ADR-0141 §2). Quantities, alert levels and places are dropped here. A row of another level
 * is not this list's: null.
 */
export function rawMaterialOf(r: unknown): PulledRawMaterial | null {
  if (typeof r !== 'object' || r === null) throw unreadable();
  const x = r as Record<string, unknown>;
  const level = x['level'];
  if (typeof level === 'string' && level !== 'raw_material') return null;
  const rawId = x['raw_material_id'] ?? x['source_id'] ?? x['id'];
  const id = typeof rawId === 'number' && Number.isSafeInteger(rawId) ? String(rawId) : rawId;
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw unreadable();
  const unit = x['unit_name'] ?? x['unit'] ?? x['uom'];
  const unitName = typeof unit === 'object' && unit !== null
    ? (unit as Record<string, unknown>)['name_en'] ?? (unit as Record<string, unknown>)['name'] : unit;
  return {
    lazywait_raw_material_id: id,
    name_en: textOrNull(x['name_en'] ?? x['name'], 160),
    name_ar: textOrNull(x['name_ar'], 160),
    unit_name: typeof unitName === 'string' ? textOrNull(unitName, 40) : null,
  };
}

/**
 * One menu item as search_menu_items lists it: its id, names, category and price only (ADR-0146
 * §2), with its category's id to search by. Sizes, pictures and the rest are dropped here. A row
 * that is no menu item's, with no id the tills could use as a code, is skipped: null.
 */
export function menuItemOf(r: unknown): { item: PulledMenuItem; category_id: string | null } | null {
  if (typeof r !== 'object' || r === null) throw unreadable();
  const x = r as Record<string, unknown>;
  const rawId = x['menu_item_id'] ?? x['item_id'] ?? x['id'];
  const id = typeof rawId === 'number' && Number.isSafeInteger(rawId) && rawId >= 0 ? String(rawId) : rawId;
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(id)) return null;
  const category = x['category'];
  const c = typeof category === 'object' && category !== null ? category as Record<string, unknown> : null;
  const categoryName = x['category_name'] ?? (c !== null ? c['name_en'] ?? c['name'] : category);
  const categoryId = textOrNull(x['category_id'] ?? (c !== null ? c['category_id'] ?? c['id'] : null), 64);
  // Lazywait states both names under `names` ({en, ar}) beside `name`, and a price per size
  // under `prices` ([{price_id, size, price}]), as seen on staging's first night (2026-12-18).
  const names = typeof x['names'] === 'object' && x['names'] !== null ? x['names'] as Record<string, unknown> : {};
  const sizes = Array.isArray(x['prices']) ? x['prices'] : null;
  const onlySize = sizes !== null && sizes.length === 1 && typeof sizes[0] === 'object' && sizes[0] !== null
    ? (sizes[0] as Record<string, unknown>)['price'] : undefined;
  return {
    item: {
      menu_item_id: id,
      name_en: textOrNull(x['name_en'] ?? names['en'] ?? x['name'], 200),
      name_ar: textOrNull(x['name_ar'] ?? names['ar'], 200),
      category_name: typeof categoryName === 'string' ? textOrNull(categoryName, 120) : null,
      // One size, one price; an item sold in several sizes has no one menu price and shows none.
      price_minor: menuPrice(x['price'] ?? x['base_price'] ?? onlySize),
    },
    category_id: categoryId !== null && /^[A-Za-z0-9_-]{1,64}$/.test(categoryId) ? categoryId : null,
  };
}

/**
 * A menu price in whole halalas, from riyals as a number or as decimal text with at most two
 * places, 0 to 1,000,000 riyals; null where it is anything else, as an item priced only by its
 * sizes is. A price is shown, never counted, so one not read is left out rather than refused.
 */
export function menuPrice(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
    try {
      const minor = halalas(value);
      return minor <= 100_000_000 ? minor : null;
    } catch {
      return null;
    }
  }
  if (typeof value !== 'string') return null;
  const m = /^(\d{1,7})(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (m === null) return null;
  const minor = Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
  return minor <= 100_000_000 ? minor : null;
}

/** Payment terms as whole days 0 to 365, read from a whole number or text such as "Net 30"; else null. */
export function termsDays(value: unknown): number | null {
  let n: number | null = null;
  if (typeof value === 'number' && Number.isSafeInteger(value)) n = value;
  else if (typeof value === 'string') {
    const m = /^\s*(?:net\s*)?(\d{1,3})\s*(?:days?)?\s*$/i.exec(value);
    if (m !== null) n = Number(m[1]);
  }
  return n !== null && n >= 0 && n <= 365 ? n : null;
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
