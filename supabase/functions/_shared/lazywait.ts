/**
 * The lazywait function: connecting Lazywait, matching its branches, and the night's pull
 * (ADR-0120).
 *
 *   GET   /lazywait/status                       erp.lazywait_status()
 *   POST  /lazywait/connect/start                registers a client with Lazywait; answers where to sign in
 *   POST  /lazywait/connect                      the code back from the sign-in → erp.connect_lazywait()
 *   POST  /lazywait/disconnect                   erp.disconnect_lazywait()
 *   GET   /lazywait/branches?brand_id            erp.lazywait_branches(), beside Lazywait's own list
 *   POST  /lazywait/branches/{lazywait_branch_id} erp.set_lazywait_branch()
 *   GET   /lazywait/pulls?brand_id[&before][&limit] erp.lazywait_pulls()
 *   GET   /lazywait/staff-syncs?brand_id[&before][&limit] erp.lazywait_staff_syncs() (ADR-0121)
 *   GET   /lazywait/staff-syncs/{sync_id}/lines   erp.lazywait_staff_lines() (ADR-0121)
 *   GET   /lazywait/supplier-syncs?brand_id[&before][&limit] erp.lazywait_supplier_syncs() (ADR-0140)
 *   GET   /lazywait/supplier-syncs/{sync_id}/lines erp.lazywait_supplier_lines() (ADR-0140)
 *   GET   /lazywait/raw-materials?brand_id         erp.lazywait_raw_materials(), the review list (ADR-0141)
 *   GET   /lazywait/raw-material-syncs?brand_id[&before][&limit] erp.lazywait_raw_material_syncs() (ADR-0141)
 *   POST  /lazywait/raw-materials/{id}/review    erp.review_lazywait_raw_material() (ADR-0141)
 *   POST  /lazywait/pull                         the night's pull: no session, a secret header;
 *                                                yesterday's till sales, then the staff list, the
 *                                                supplier list and the raw materials
 *
 * The console's routes are as every module's: THE ACTOR is the token's person, through
 * withSession (ADR-0025), and no body names one; SHAPE ONLY is checked here, and every rule
 * is 0120's; THE DECISION IDS are minted by the console (I-1), and a retry is 409
 * already_recorded on lazywait_connection_decision_pkey or lazywait_branch_decision_pkey.
 *
 * THREE THINGS OF ITS OWN:
 *
 *   A TOKEN NEVER LEAVES THIS FUNCTION. The code the sign-in sends back is exchanged here, and
 *   the tokens are sealed (./lazywait-seal.ts) before the database sees them. No answer
 *   carries one.
 *
 *   THE NIGHT'S ROUTE TAKES NO SESSION. It is called by the scheduler with
 *   `x-lazywait-pull-secret`, compared in constant time with LAZYWAIT_PULL_SECRET; unset, the
 *   route answers 404 as if it were not there. It pulls YESTERDAY IN RIYADH (L2), for every
 *   brand 0120 says may be pulled, as by whoever connected it (L1).
 *
 *   ONLY READ-ONLY TOOLS are called (./lazywait-mcp.ts's ONLY_TOOLS).
 */
import { endpoint, type Deps, type Endpoint, type Reply } from './http.ts';
import type { Session } from './handlers.ts';
import { form, listLimit, Malformed, noSuchRoute, ok, routeOf, shaped, text, uuid, type Source } from './fields.ts';
import { Refusal } from './refusal.ts';
import type {
  LazywaitDb, MenuFailure, PullFailure, PullTarget, PulledItem, RawMaterialFailure, RawMaterialItem, RawMaterialOutcome, StaffFailure,
  SupplierFailure,
} from './lazywait-db.ts';
import {
  authorizeUrl, exchangeCode, LazywaitFailure, LazywaitSession, refresh, registerClient, type Fetch, type Granted,
} from './lazywait-mcp.ts';
import { open, SealBroken, seal, type SealKey } from './lazywait-seal.ts';

export interface LazywaitConfig {
  readonly db: LazywaitDb;
  readonly fetch: Fetch;
  /** LAZYWAIT_TOKEN_KEY, imported. */
  readonly key: SealKey;
  /** LAZYWAIT_PULL_SECRET, or null: then nothing may start a pull. */
  readonly pullSecret: string | null;
  readonly now: () => Date;
  readonly mint: () => string;
  /** Waits before a credential is read again after a refresh was refused; a test waits not at all. */
  readonly wait?: (ms: number) => Promise<void>;
}

/** How often, and how far apart, a credential is read again after its refresh was refused. */
const REREAD_TRIES = 3;
const REREAD_MS = 2000;

/** An access token this close to running out is refreshed first. */
const REFRESH_MARGIN_MS = 5 * 60 * 1000;

const B64URL = /^[A-Za-z0-9_-]+$/;

// ---------------------------------------------------------------------------
// Ids and days
// ---------------------------------------------------------------------------

/** RFC 9562 UUIDv7, as the console's ids.ts mints them (ADR-0005). */
export function uuidv7(now: number = Date.now()): string {
  const b = crypto.getRandomValues(new Uint8Array(16));
  let t = now;
  for (let i = 5; i >= 0; i--) {
    b[i] = t % 256;
    t = Math.floor(t / 256);
  }
  b[6] = 0x70 | (b[6]! & 0x0f);
  b[8] = 0x80 | (b[8]! & 0x3f);
  const hex = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Yesterday in Riyadh, as 'YYYY-MM-DD' (L2). Riyadh keeps no daylight saving: UTC+3 all year. */
export function riyadhYesterday(now: Date): string {
  const riyadh = new Date(now.getTime() + 3 * 3600 * 1000);
  riyadh.setUTCDate(riyadh.getUTCDate() - 1);
  return riyadh.toISOString().slice(0, 10);
}

/** Two strings compared without leaking where they differ. */
export function sameSecret(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

// ---------------------------------------------------------------------------
// Fields
// ---------------------------------------------------------------------------

/** Where the sign-in returns: an https page (or http on localhost) of an origin this edge admits. */
function redirectUri(source: Source, deps: Deps): string {
  const v = source['redirect_uri'];
  if (typeof v !== 'string' || v.length > 512) throw new Malformed('redirect_uri');
  let url: URL;
  try {
    url = new URL(v);
  } catch {
    throw new Malformed('redirect_uri');
  }
  const local = url.protocol === 'http:' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1');
  if ((url.protocol !== 'https:' && !local) || !deps.allowedOrigins.has(url.origin) || url.hash !== ''
      || url.username !== '' || url.password !== '') {
    throw new Malformed('redirect_uri');
  }
  return v;
}

function b64url(source: Source, field: string, min: number, max: number): string {
  const v = source[field];
  if (typeof v !== 'string' || v.length < min || v.length > max || !B64URL.test(v)) throw new Malformed(field);
  return v;
}

function clientId(source: Source): string {
  const v = source['client_id'];
  if (typeof v !== 'string' || !/^[A-Za-z0-9_.:-]{1,128}$/.test(v)) throw new Malformed('client_id');
  return v;
}

function lazywaitBranchId(segment: string | undefined): string {
  if (segment === undefined || !/^[A-Za-z0-9_-]{1,64}$/.test(segment)) throw new Malformed('lazywait_branch_id');
  return segment;
}

/** A uuid, or null stated as null. Absent is a 400, never read as either. */
function stated(source: Source, field: string): string | null {
  if (!Object.hasOwn(source, field)) throw new Malformed(field);
  return source[field] === null ? null : uuid(source, field);
}

function nameAr(source: Source): string | null {
  if (!Object.hasOwn(source, 'name_ar')) throw new Malformed('name_ar');
  const v = source['name_ar'];
  if (v === null) return null;
  if (typeof v !== 'string' || v.length > 200) throw new Malformed('name_ar');
  return v;
}

function lazywaitId(segment: string | undefined, field: string): string {
  if (segment === undefined || !/^[A-Za-z0-9_-]{1,64}$/.test(segment)) throw new Malformed(field);
  return segment;
}

const OUTCOMES: readonly RawMaterialOutcome[] = ['added', 'linked', 'skipped', 'reopened'];

function reviewOutcome(source: Source): RawMaterialOutcome {
  const v = source['outcome'];
  if (typeof v !== 'string' || !(OUTCOMES as readonly string[]).includes(v)) throw new Malformed('outcome');
  return v as RawMaterialOutcome;
}

/** Text, or null stated as null. Absent is a 400, never read as none. */
function statedText(source: Source, field: string, max: number): string | null {
  if (!Object.hasOwn(source, field)) throw new Malformed(field);
  return source[field] === null ? null : text(source, field, max);
}

/** Up to six decimal places, as erp.item_unit.factor holds, and as text: never a JSON number. */
const FACTOR = /^\d{1,12}(\.\d{1,6})?$/;

/** An added item, whole: 0012's fields, and a pack with its size or neither, both stated. */
function reviewedItem(source: Source): RawMaterialItem {
  const pack = statedText(source, 'pack_unit_key', 24);
  if (!Object.hasOwn(source, 'pack_factor')) throw new Malformed('pack_factor');
  const f = source['pack_factor'];
  if (f !== null && (typeof f !== 'string' || !FACTOR.test(f))) throw new Malformed('pack_factor');
  return {
    code: text(source, 'code', 24), itemKind: text(source, 'item_kind', 32), baseUnitKey: text(source, 'base_unit_key', 24),
    nameEn: text(source, 'name_en', 120), nameAr: text(source, 'name_ar', 120), packUnitKey: pack, packFactor: f as string | null,
  };
}

function beforeSeq(query: Source): string | null {
  const v = query['before'];
  if (v === undefined) return null;
  if (typeof v !== 'string' || !/^[1-9]\d{0,18}$/.test(v) || BigInt(v) > 9223372036854775807n) {
    throw new Malformed('before');
  }
  return v;
}

// The reason in `detail` too, where the console's Failure keeps it (apps/console/src/api.ts).
const lazywaitDown = (reason: string): Reply => ({ http: 502, body: { status: 'lazywait_failed', reason, detail: reason } });

// ---------------------------------------------------------------------------
// Tokens
// ---------------------------------------------------------------------------

/**
 * A brand's access token, refreshed first when it is about to run out. A refresh replaces the
 * refresh token too, so the new pair is stored before it is used: one lost would sign the ERP
 * out of Lazywait.
 */
async function accessFor(config: LazywaitConfig, target: PullTarget): Promise<string> {
  let tokens;
  try {
    tokens = await open(config.key, target.brand_id, target.token_sealed);
  } catch (error) {
    if (error instanceof SealBroken) throw new LazywaitFailure('signed_out');
    throw error;
  }
  const now = config.now();
  if (Date.parse(tokens.access_expires_at) - now.getTime() > REFRESH_MARGIN_MS) return tokens.access_token;
  let granted;
  try {
    granted = await refresh(config.fetch, target.client_id, tokens.refresh_token, now);
  } catch (error) {
    if (!(error instanceof LazywaitFailure) || error.reason !== 'signed_out') throw error;
    // Lazywait replaces the refresh token on every refresh, so when two requests refresh one
    // expired credential at once — the night's pull and an accountant opening the branches —
    // the one that loses is refused. The winner stores the new pair; read it again before
    // giving up, so the night is not recorded signed_out with good tokens kept.
    const fresh = await storedSince(config, target);
    if (fresh === null) throw error;
    return fresh;
  }
  await config.db.storeLazywaitTokens({
    brandId: target.brand_id, connectionDecisionId: target.connection_decision_id,
    tokenSealed: await seal(config.key, target.brand_id, granted), accessExpiresAt: granted.access_expires_at,
  });
  return granted.access_token;
}

/** The access token another request stored after this one read its credential, or null. */
async function storedSince(config: LazywaitConfig, target: PullTarget): Promise<string | null> {
  const wait = config.wait ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  for (let i = 0; i < REREAD_TRIES; i++) {
    await wait(REREAD_MS);
    const again = (await config.db.lazywaitPullTargets()).find((t) => t.brand_id === target.brand_id);
    if (again === undefined || again.connection_decision_id !== target.connection_decision_id) return null;
    if (again.token_sealed === target.token_sealed) continue;
    let tokens;
    try {
      tokens = await open(config.key, again.brand_id, again.token_sealed);
    } catch (error) {
      if (error instanceof SealBroken) return null;
      throw error;
    }
    return Date.parse(tokens.access_expires_at) - config.now().getTime() > REFRESH_MARGIN_MS ? tokens.access_token : null;
  }
  return null;
}

async function sessionFor(config: LazywaitConfig, target: PullTarget): Promise<LazywaitSession> {
  const session = new LazywaitSession(config.fetch, await accessFor(config, target));
  await session.open();
  return session;
}

// ---------------------------------------------------------------------------
// The night's pull (L1, L2)
// ---------------------------------------------------------------------------

export interface BrandPull {
  readonly brand_id: string;
  readonly outcome: string;
  readonly import_decision_id?: string | null;
  readonly reason?: string;
}

/** Pulls one brand's day. Every way it ends is recorded, unless the day was pulled already. */
export async function pullBrand(config: LazywaitConfig, target: PullTarget, salesDay: string): Promise<BrandPull> {
  const pullId = config.mint();
  const base = {
    pullId, brandId: target.brand_id, connectionDecisionId: target.connection_decision_id, salesDay,
  };
  try {
    const session = await sessionFor(config, target);
    const branches = await session.branches();
    const items: PulledItem[] = [];
    for (const b of branches) items.push(...await session.itemsSold(b.lazywait_branch_id, salesDay));
    const answer = await config.db.pullLazywaitDay({
      ...base, importDecisionId: config.mint(),
      branches: branches.map((b) => ({ lazywait_branch_id: b.lazywait_branch_id, name_en: b.name_en })), items,
    });
    return { brand_id: target.brand_id, ...answer };
  } catch (error) {
    if (error instanceof Refusal && error.constraint === 'ux_lazywait_pull_day_once') {
      return { brand_id: target.brand_id, outcome: 'already_pulled' };
    }
    let reason: PullFailure;
    if (error instanceof LazywaitFailure) reason = error.reason === 'too_many_staff' || error.reason === 'too_many_suppliers'
      || error.reason === 'too_many_raw_materials' ? 'lazywait_answer_unreadable' : error.reason;
    else if (error instanceof Refusal) reason = 'refused_by_import';
    else throw error;
    console.error(`lazywait: the pull of ${salesDay} for brand ${target.brand_id} failed: ${reason}`);
    try {
      await config.db.recordLazywaitPullFailure({ ...base, reason });
    } catch (recording) {
      // Disconnected or connected again since the night began: nothing of this connection to record.
      if (!(recording instanceof Refusal)) throw recording;
    }
    return { brand_id: target.brand_id, outcome: 'failed', reason };
  }
}

export interface BrandStaff {
  readonly brand_id: string;
  readonly outcome: 'synced' | 'failed';
  readonly reason?: string;
  readonly added?: number;
  readonly linked?: number;
  readonly switched_off?: number;
  readonly switched_on?: number;
  readonly skipped?: number;
}

/**
 * Brings one brand's staff into step with Lazywait's list (ADR-0121). The list is read whole
 * first: a page that fails fails the night, and nothing is sent, so nobody is switched off for a
 * page not read. Every way it ends is recorded.
 */
export async function syncStaffBrand(config: LazywaitConfig, target: PullTarget): Promise<BrandStaff> {
  const syncId = config.mint();
  const base = { syncId, brandId: target.brand_id, connectionDecisionId: target.connection_decision_id };
  try {
    const staff = await (await sessionFor(config, target)).staff();
    const answer = await config.db.syncLazywaitStaff({ ...base, staff });
    return { brand_id: target.brand_id, ...answer };
  } catch (error) {
    let reason: StaffFailure;
    if (error instanceof LazywaitFailure) reason = error.reason === 'too_many_items' || error.reason === 'refused_by_import'
      || error.reason === 'too_many_suppliers' || error.reason === 'too_many_raw_materials'
      ? 'lazywait_answer_unreadable' : error.reason;
    else if (error instanceof Refusal) reason = 'refused_by_identity';
    else throw error;
    console.error(`lazywait: the staff sync for brand ${target.brand_id} failed: ${reason}`);
    try {
      await config.db.recordLazywaitStaffFailure({ ...base, reason });
    } catch (recording) {
      if (!(recording instanceof Refusal)) throw recording;
    }
    return { brand_id: target.brand_id, outcome: 'failed', reason };
  }
}

export interface BrandSuppliers {
  readonly brand_id: string;
  readonly outcome: 'synced' | 'failed';
  readonly reason?: string;
  readonly added?: number;
  readonly linked?: number;
  readonly retired?: number;
  readonly reinstated?: number;
  readonly skipped?: number;
}

/**
 * Brings one brand's suppliers into step with Lazywait's list of active suppliers (ADR-0140).
 * Read whole first, as the staff list is, so nothing is retired for a page not read. Every way
 * it ends is recorded.
 */
export async function syncSuppliersBrand(config: LazywaitConfig, target: PullTarget): Promise<BrandSuppliers> {
  const syncId = config.mint();
  const base = { syncId, brandId: target.brand_id, connectionDecisionId: target.connection_decision_id };
  try {
    const suppliers = await (await sessionFor(config, target)).suppliers();
    const answer = await config.db.syncLazywaitSuppliers({ ...base, suppliers });
    return { brand_id: target.brand_id, ...answer };
  } catch (error) {
    let reason: SupplierFailure;
    if (error instanceof LazywaitFailure) {
      reason = error.reason === 'too_many_suppliers' || error.reason === 'signed_out' || error.reason === 'lazywait_unreachable'
          || error.reason === 'lazywait_refused' || error.reason === 'lazywait_answer_unreadable'
        ? error.reason : 'lazywait_answer_unreadable';
    } else if (error instanceof Refusal) reason = 'refused_by_suppliers';
    else throw error;
    console.error(`lazywait: the supplier sync for brand ${target.brand_id} failed: ${reason}`);
    try {
      await config.db.recordLazywaitSupplierFailure({ ...base, reason });
    } catch (recording) {
      if (!(recording instanceof Refusal)) throw recording;
    }
    return { brand_id: target.brand_id, outcome: 'failed', reason };
  }
}

export interface BrandRawMaterials {
  readonly brand_id: string;
  readonly outcome: 'synced' | 'failed';
  readonly reason?: string;
  readonly new?: number;
  readonly changed?: number;
  readonly gone?: number;
  readonly back?: number;
}

/**
 * Brings one brand's review list of raw materials into step with Lazywait's (ADR-0141). Read
 * whole first, as the other lists are. Nothing here touches an item; every way it ends is recorded.
 */
export async function syncRawMaterialsBrand(config: LazywaitConfig, target: PullTarget): Promise<BrandRawMaterials> {
  const syncId = config.mint();
  const base = { syncId, brandId: target.brand_id, connectionDecisionId: target.connection_decision_id };
  try {
    const materials = await (await sessionFor(config, target)).rawMaterials();
    const answer = await config.db.syncLazywaitRawMaterials({ ...base, materials });
    return { brand_id: target.brand_id, ...answer };
  } catch (error) {
    let reason: RawMaterialFailure;
    if (error instanceof LazywaitFailure) {
      reason = error.reason === 'too_many_raw_materials' || error.reason === 'signed_out'
          || error.reason === 'lazywait_unreachable' || error.reason === 'lazywait_refused'
        ? error.reason : 'lazywait_answer_unreadable';
    } else if (error instanceof Refusal) reason = 'lazywait_answer_unreadable';
    else throw error;
    console.error(`lazywait: the raw-material read for brand ${target.brand_id} failed: ${reason}`);
    try {
      await config.db.recordLazywaitRawMaterialFailure({ ...base, reason });
    } catch (recording) {
      if (!(recording instanceof Refusal)) throw recording;
    }
    return { brand_id: target.brand_id, outcome: 'failed', reason };
  }
}

export interface BrandMenu {
  readonly brand_id: string;
  readonly outcome: 'synced' | 'failed';
  readonly reason?: string;
  readonly new?: number;
  readonly changed?: number;
  readonly products_added?: number;
  readonly capped?: boolean;
}

/**
 * Brings one brand's menu items in as till products ready to map (ADR-0146). As much of the menu
 * as Lazywait gives; nothing here maps or retires anything; every way it ends is recorded.
 */
export async function syncMenuBrand(config: LazywaitConfig, target: PullTarget): Promise<BrandMenu> {
  const syncId = config.mint();
  const base = { syncId, brandId: target.brand_id, connectionDecisionId: target.connection_decision_id };
  try {
    const { items, capped } = await (await sessionFor(config, target)).menu();
    const answer = await config.db.syncLazywaitMenu({ ...base, items, capped });
    return { brand_id: target.brand_id, ...answer, capped };
  } catch (error) {
    let reason: MenuFailure;
    if (error instanceof LazywaitFailure) {
      reason = error.reason === 'signed_out' || error.reason === 'lazywait_unreachable' || error.reason === 'lazywait_refused'
        ? error.reason : 'lazywait_answer_unreadable';
    } else if (error instanceof Refusal) reason = 'lazywait_answer_unreadable';
    else throw error;
    console.error(`lazywait: the menu read for brand ${target.brand_id} failed: ${reason}`);
    try {
      await config.db.recordLazywaitMenuFailure({ ...base, reason });
    } catch (recording) {
      if (!(recording instanceof Refusal)) throw recording;
    }
    return { brand_id: target.brand_id, outcome: 'failed', reason };
  }
}

async function pullNight(request: Request, config: LazywaitConfig): Promise<Reply> {
  const given = request.headers.get('x-lazywait-pull-secret');
  if (config.pullSecret === null) return noSuchRoute;
  if (given === null || !sameSecret(given, config.pullSecret)) return { http: 401, body: { status: 'unauthenticated' } };
  const day = riyadhYesterday(config.now());
  const pulls: BrandPull[] = [];
  for (const target of await config.db.lazywaitPullTargets()) pulls.push(await pullBrand(config, target, day));
  // Read again: a pull may have stored a refreshed pair, which the staff sync must use.
  const staff: BrandStaff[] = [];
  for (const target of await config.db.lazywaitPullTargets()) staff.push(await syncStaffBrand(config, target));
  const suppliers: BrandSuppliers[] = [];
  for (const target of await config.db.lazywaitPullTargets()) suppliers.push(await syncSuppliersBrand(config, target));
  const raw_materials: BrandRawMaterials[] = [];
  for (const target of await config.db.lazywaitPullTargets()) raw_materials.push(await syncRawMaterialsBrand(config, target));
  const menu: BrandMenu[] = [];
  for (const target of await config.db.lazywaitPullTargets()) menu.push(await syncMenuBrand(config, target));
  return ok({ sales_day: day, pulls, staff, suppliers, raw_materials, menu });
}

// ---------------------------------------------------------------------------
// The console's routes
// ---------------------------------------------------------------------------

function dispatch(config: LazywaitConfig) {
  return async (request: Request, s: Session, deps: Deps): Promise<Reply> => {
    const path = routeOf(request, 'lazywait');
    const actor = s.personId;
    const db = config.db;
    const q = Object.fromEntries(new URL(request.url).searchParams);

    if (request.method === 'GET') {
      if (path.length === 1 && path[0] === 'status') return ok({ brands: await db.lazywaitStatus(actor) });
      if (path.length === 1 && path[0] === 'branches') {
        const brandId = uuid(q, 'brand_id');
        // 0120 asks the reader's right first; Lazywait is asked only for someone who may read.
        const decided = await db.lazywaitBranches(actor, brandId);
        const target = (await db.lazywaitPullTargets()).find((t) => t.brand_id === brandId);
        if (target === undefined) return ok({ connected: false, lazywait: [], decided });
        try {
          const lazywait = await (await sessionFor(config, target)).branches();
          return ok({ connected: true, lazywait, decided });
        } catch (error) {
          if (error instanceof LazywaitFailure) return lazywaitDown(error.reason);
          throw error;
        }
      }
      if (path.length === 1 && path[0] === 'pulls') {
        const limit = listLimit(q);
        const pulls = await db.lazywaitPulls(actor, { brandId: uuid(q, 'brand_id'), beforeSeq: beforeSeq(q), limit });
        const last = pulls[pulls.length - 1];
        return ok({ pulls, next_before: pulls.length === limit && last !== undefined ? last.seq : null });
      }
      if (path.length === 1 && path[0] === 'staff-syncs') {
        const limit = listLimit(q);
        const syncs = await db.lazywaitStaffSyncs(actor, { brandId: uuid(q, 'brand_id'), beforeSeq: beforeSeq(q), limit });
        const last = syncs[syncs.length - 1];
        return ok({ syncs, next_before: syncs.length === limit && last !== undefined ? last.seq : null });
      }
      if (path.length === 3 && path[0] === 'staff-syncs' && path[2] === 'lines') {
        const syncId = uuid({ sync_id: path[1] }, 'sync_id');
        return ok({ lines: await db.lazywaitStaffLines(actor, syncId) });
      }
      if (path.length === 1 && path[0] === 'supplier-syncs') {
        const limit = listLimit(q);
        const syncs = await db.lazywaitSupplierSyncs(actor, { brandId: uuid(q, 'brand_id'), beforeSeq: beforeSeq(q), limit });
        const last = syncs[syncs.length - 1];
        return ok({ syncs, next_before: syncs.length === limit && last !== undefined ? last.seq : null });
      }
      if (path.length === 3 && path[0] === 'supplier-syncs' && path[2] === 'lines') {
        const syncId = uuid({ sync_id: path[1] }, 'sync_id');
        return ok({ lines: await db.lazywaitSupplierLines(actor, syncId) });
      }
      if (path.length === 1 && path[0] === 'raw-materials') {
        return ok({ raw_materials: await db.lazywaitRawMaterials(actor, uuid(q, 'brand_id')) });
      }
      if (path.length === 1 && path[0] === 'menu-syncs') {
        const limit = listLimit(q);
        const syncs = await db.lazywaitMenuSyncs(actor, { brandId: uuid(q, 'brand_id'), beforeSeq: beforeSeq(q), limit });
        const last = syncs[syncs.length - 1];
        return ok({ syncs, next_before: syncs.length === limit && last !== undefined ? last.seq : null });
      }
      if (path.length === 1 && path[0] === 'raw-material-syncs') {
        const limit = listLimit(q);
        const syncs = await db.lazywaitRawMaterialSyncs(actor, { brandId: uuid(q, 'brand_id'), beforeSeq: beforeSeq(q), limit });
        const last = syncs[syncs.length - 1];
        return ok({ syncs, next_before: syncs.length === limit && last !== undefined ? last.seq : null });
      }
      return noSuchRoute;
    }

    // POST. The route is resolved before any field is read.
    if (path.length === 2 && path[0] === 'connect' && path[1] === 'start') {
      const b = await form(request);
      const redirect = redirectUri(b, deps);
      const state = b64url(b, 'state', 16, 128);
      const challenge = b64url(b, 'code_challenge', 43, 128);
      // Only someone who may see the connection starts one: 0120 refuses anyone else here.
      await db.lazywaitStatus(actor);
      try {
        const id = await registerClient(config.fetch, redirect);
        return ok({ client_id: id, authorize_url: authorizeUrl(id, redirect, state, challenge) });
      } catch (error) {
        if (error instanceof LazywaitFailure) return lazywaitDown(error.reason);
        throw error;
      }
    }
    if (path.length === 1 && path[0] === 'connect') {
      const b = await form(request);
      const decisionId = uuid(b, 'decision_id');
      const brandId = uuid(b, 'brand_id');
      const client = clientId(b);
      const code = text(b, 'code', 512);
      const verifier = b64url(b, 'code_verifier', 43, 128);
      const redirect = redirectUri(b, deps);
      // A retry whose first answer was lost is answered as one BEFORE the code is spent again:
      // Lazywait takes a code once, so exchanging it twice would answer signed_out for a
      // connection that was recorded. The connection in force names the decision that made it.
      const brands = await db.lazywaitStatus(actor);
      if (brands.some((row) => row.as_of_decision_id === decisionId)) {
        throw new Refusal('23505', 'this Lazywait connection is already recorded',
          'lazywait_connection_decision_pkey', null, null);
      }
      let granted: Granted;
      let branchCount: number;
      try {
        granted = await exchangeCode(config.fetch, client, code, verifier, redirect, config.now());
        // Proved before it is kept: the tokens open a session that lists branches.
        const session = new LazywaitSession(config.fetch, granted.access_token);
        await session.open();
        branchCount = (await session.branches()).length;
      } catch (error) {
        if (error instanceof LazywaitFailure) return lazywaitDown(error.reason);
        throw error;
      }
      await db.connectLazywait(actor, {
        decisionId, brandId, clientId: client, tokenSealed: await seal(config.key, brandId, granted),
        accessExpiresAt: granted.access_expires_at,
      });
      return ok({ decision_id: decisionId, branch_count: branchCount });
    }
    if (path.length === 1 && path[0] === 'disconnect') {
      const b = await form(request);
      const decisionId = uuid(b, 'decision_id');
      await db.disconnectLazywait(actor, { decisionId, brandId: uuid(b, 'brand_id') });
      return ok({ decision_id: decisionId });
    }
    if (path.length === 2 && path[0] === 'branches') {
      const id = lazywaitBranchId(path[1]);
      const b = await form(request);
      const decisionId = uuid(b, 'decision_id');
      await db.setLazywaitBranch(actor, {
        decisionId, brandId: uuid(b, 'brand_id'), lazywaitBranchId: id, nameEn: text(b, 'name_en', 200),
        nameAr: nameAr(b), facilityId: stated(b, 'facility_id'), expectedDecisionId: stated(b, 'expected_decision_id'),
      });
      return ok({ decision_id: decisionId });
    }
    if (path.length === 3 && path[0] === 'raw-materials' && path[2] === 'review') {
      const id = lazywaitId(path[1], 'lazywait_raw_material_id');
      const b = await form(request);
      const decisionId = uuid(b, 'decision_id');
      const outcome = reviewOutcome(b);
      // Only an added item's fields pass, and only a link or an addition names an item.
      const itemId = outcome === 'added' || outcome === 'linked' ? uuid(b, 'item_id') : null;
      await db.reviewLazywaitRawMaterial(actor, {
        decisionId, brandId: uuid(b, 'brand_id'), lazywaitRawMaterialId: id,
        expectedDecisionId: stated(b, 'expected_decision_id'), outcome, itemId,
        item: outcome === 'added' ? reviewedItem(b) : null, reason: statedText(b, 'reason', 500),
      });
      return ok({ decision_id: decisionId });
    }
    return noSuchRoute;
  };
}

/** The function, over its configuration: the night's route without a session, every other with one. */
export function lazywait(config: LazywaitConfig): Endpoint {
  const signedIn = shaped(dispatch(config));
  return endpoint(['GET', 'POST'], async (request, deps) => {
    const path = routeOf(request, 'lazywait');
    if (request.method === 'POST' && path.length === 1 && path[0] === 'pull') return pullNight(request, config);
    return signedIn(request, deps);
  });
}
