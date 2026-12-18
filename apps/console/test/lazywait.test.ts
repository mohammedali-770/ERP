import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createApi, type Fetch, type LazywaitBranchesAnswer, type ViewerFacility } from '../src/api.ts';
import { STRINGS } from '../src/i18n.ts';
import { failureMessage } from '../src/messages.ts';
import { NAVIGATION, itemIsVisible, itemIsWritable } from '../src/navigation.ts';
import { formatRoute, navIdOf, parseRoute, type Route } from '../src/route.ts';
import {
  brandBranches, branchBody, branchRows, holdsBranchDecision, holdsConnection, LAZYWAIT, lazywaitFailureText, lazywaitRights,
  newPkce, NO_LAZYWAIT_RIGHTS, outcomeText, PENDING_KEY, PULL_OUTCOMES, PULL_REASONS, reasonText, redirectUriOf, savePending,
  signInReturnHash, STAFF_OUTCOMES, STAFF_REASONS, staffOutcomeText, staffReasonText, suggestBranch, SUPPLIER_OUTCOMES,
  SUPPLIER_REASONS, supplierOutcomeText, supplierReasonText, takeSignInReturn,
  addProblem, holdsReview, ITEM_CODE, PACK_FACTOR, RAW_MATERIAL_KINDS, RAW_REASONS, RAW_STATES, rawReasonText, rawStateText,
  reviewBody, suggestBaseUnit, suggestItemCode, MENU_REASONS, menuReasonText,
  type StorageLike,
} from '../src/lazywait.ts';
import type { LazywaitRawMaterialRow, ViewerUnit } from '../src/api.ts';
import { toViewer } from '../src/viewer.ts';

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const MIGRATION = read('supabase/migrations/20261217001000_lazywait_pull.sql');
const STAFF_MIGRATION = read('supabase/migrations/20261217005000_lazywait_staff.sql');
// 0360 widens the line's reasons; the last definition of a constraint is the one in force.
const STAFF_NUMBERS_MIGRATION = read('supabase/migrations/20261219610000_lazywait_staff_numbers.sql');
const SCREEN = read('apps/console/src/screens/Lazywait.tsx');
const APP = read('apps/console/src/App.tsx');

const BRAND = '01936f00-0000-7000-8000-000000000201';
const OTHER_BRAND = '01936f00-0000-7000-8000-000000000202';
const D = '01936f00-0000-7000-8000-0000000c1001';
const D2 = '01936f00-0000-7000-8000-0000000c1002';
const ENTRY = NAVIGATION.flatMap((g) => g.items).find((i) => i.id === 'lazywait')!;

function viewerWith(perms: string[], state = 'pilot', preview = false) {
  const v = toViewer({
    person: { person_id: 'p', employee_number: '1', full_name_en: 'x', full_name_ar: 'س' }, facility_id: null, org_wide: true, facilities: [],
    permissions: perms, states: { 'sales.lazywait': state }, brands: [], units: [],
  } as never);
  return { ...v, preview };
}
const rights = (facilityId: string | null, perms: string[], state = 'pilot', preview = false) =>
  lazywaitRights(facilityId, viewerWith(perms, state, preview), ENTRY, itemIsVisible, itemIsWritable);
const ADMIN = ['sales.lazywait:read', 'sales.lazywait:write'];

function memory(): StorageLike & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return { map, getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v), removeItem: (k) => void map.delete(k) };
}

const facility = (id: string, code: string, en: string, ar: string, brand = BRAND, type = 'branch'): ViewerFacility =>
  ({ facility_id: id, code, facility_type: type, name_en: en, name_ar: ar, brand_id: brand });
const JESH = facility('01936f00-0000-7000-8000-000000000401', 'BR-001', 'Al Jesh', 'الجش');
const AWJAM = facility('01936f00-0000-7000-8000-000000000402', 'BR-002', 'Al-Awjam', 'العوامية');
const TWIN = facility('01936f00-0000-7000-8000-000000000404', 'BR-004', 'Al Jesh', 'الجش ٢');
const ELSEWHERE = facility('01936f00-0000-7000-8000-000000000405', 'BR-005', 'Jarodeyah', 'الجارودية', OTHER_BRAND);
const STORE = facility('01936f00-0000-7000-8000-000000000403', 'WH-001', 'Jarodeyah', 'الجارودية', BRAND, 'warehouse');

// --- rights and place ---------------------------------------------------------------

test('CONTROL: the connection is the administrator\'s, read and changed organisation-wide only', () => {
  assert.equal(ENTRY.capability, LAZYWAIT);
  assert.equal(ENTRY.action, 'read');
  // 0120 grants sales.lazywait to the administrator alone, and asks it with no facility.
  assert.match(MIGRATION, /'sales\.lazywait', 'write', null\);/);
  assert.deepEqual(rights(null, ADMIN), { holds: true, sees: true, connects: true });
  assert.deepEqual(rights(null, ['sales.lazywait:read']), { holds: true, sees: true, connects: false });
  assert.deepEqual(rights(JESH.facility_id, ADMIN), { ...NO_LAZYWAIT_RIGHTS, holds: true });
  assert.deepEqual(rights(null, ADMIN, 'pilot', true), { holds: true, sees: true, connects: false }, 'a preview connects nothing');
  assert.deepEqual(rights(null, ADMIN, 'hidden'), NO_LAZYWAIT_RIGHTS);
  assert.deepEqual(rights(null, []), NO_LAZYWAIT_RIGHTS);
  assert.match(APP, /lazywait: lazywaitRights\(facilityId, viewer, LAZYWAIT, itemIsVisible, itemIsWritable\),/);
  assert.match(APP, /if \(!ctx\.lazywait\.holds\) return <Notice tone="info" text=\{t\(lang, 'refusal_forbidden'\)\} \/>;\s+if \(!ctx\.lazywait\.sees\) return <Notice tone="info" text=\{t\(lang, 'lw_choose_org'\)\} \/>;/);
  // Matching is the accountant's till sales write, as 0120 asks (L3); connecting the administrator's.
  assert.match(MIGRATION, /'sales\.till_sales', 'write', null\);/);
  assert.match(SCREEN, /\{ctx\.tillSales\.imports && r\.live\s+\? <BranchForm /);
  assert.match(SCREEN, /\{!ctx\.lazywait\.connects \? null : r\.status === 'connected'/);
  assert.match(SCREEN, /returned\?\.kind === 'code' && ctx\.lazywait\.connects/);
});

test('the routes are the Lazywait page and till sales\' own Lazywait tab, and name nothing else', () => {
  const routes: Route[] = [{ screen: 'lazywait' }, { screen: 'till_sales_lazywait' }];
  for (const r of routes) assert.deepEqual(parseRoute(formatRoute(r)), r);
  assert.equal(navIdOf({ screen: 'lazywait' }), 'lazywait');
  assert.equal(navIdOf({ screen: 'till_sales_lazywait' }), 'till_sales');
  assert.equal(parseRoute('#lazywait/anything').screen, parseRoute('#nowhere').screen);
});

// --- the sign-in -------------------------------------------------------------------

test('a PKCE pair is a 43-character verifier and its S256 challenge, with a state of its own', async () => {
  const p = await newPkce();
  assert.match(p.verifier, /^[A-Za-z0-9_-]{43}$/);
  assert.match(p.state, /^[A-Za-z0-9_-]{22}$/);
  assert.equal(p.challenge, createHash('sha256').update(p.verifier).digest('base64url'));
  const q = await newPkce();
  assert.notEqual(p.verifier, q.verifier);
  assert.notEqual(p.state, q.state);
});

test('the sign-in returns to this page, without its hash or query', () => {
  assert.equal(redirectUriOf({ origin: 'https://erp.example.test', pathname: '/' }), 'https://erp.example.test/');
  assert.match(SCREEN, /redirectUriOf\(window\.location\)/);
});

test('CONTROL: a code is taken once, only for the state this tab kept, and the pending sign-in is forgotten whatever came back', () => {
  const pending = { state: 'st8', verifier: 'v'.repeat(43), client_id: 'lwmcpc_x', brand_id: BRAND, decision_id: D, redirect_uri: 'https://e.test/' };
  let s = memory();
  savePending(s, pending);
  assert.deepEqual(takeSignInReturn('?code=abc&state=st8', s), { kind: 'code', code: 'abc', pending });
  assert.equal(s.map.has(PENDING_KEY), false, 'forgotten once taken');
  assert.deepEqual(takeSignInReturn('?code=abc&state=st8', s), { kind: 'problem', problem: 'state' }, 'never sent twice');

  s = memory();
  savePending(s, pending);
  assert.deepEqual(takeSignInReturn('?code=abc&state=other', s), { kind: 'problem', problem: 'state' }, 'another tab\'s or a forged state');
  assert.equal(s.map.has(PENDING_KEY), false);

  s = memory();
  savePending(s, pending);
  assert.deepEqual(takeSignInReturn('?error=access_denied&state=st8', s), { kind: 'problem', problem: 'denied' });

  s = memory();
  savePending(s, pending);
  assert.equal(takeSignInReturn('', s), null, 'an ordinary visit takes nothing');
  assert.equal(takeSignInReturn('?state=st8', s), null);
  assert.equal(s.map.has(PENDING_KEY), true, 'and keeps what is pending');
  s.setItem(PENDING_KEY, '{"state":"st8"}');
  assert.deepEqual(takeSignInReturn('?code=abc&state=st8', s), { kind: 'problem', problem: 'state' }, 'a half-kept sign-in is none');
});

test('the tab comes back to the Lazywait page only for a sign-in it started', () => {
  const s = memory();
  assert.equal(signInReturnHash('?code=abc&state=st8', s), null, 'nothing pending: wherever the hash says');
  savePending(s, { state: 'st8', verifier: 'v'.repeat(43), client_id: 'c', brand_id: BRAND, decision_id: D, redirect_uri: 'https://e.test/' });
  assert.equal(signInReturnHash('?code=abc&state=st8', s), '#lazywait');
  assert.equal(signInReturnHash('', s), null);
  assert.equal(signInReturnHash('?code=abc&state=st8', null), null);
  assert.equal(s.map.has(PENDING_KEY), true, 'it takes nothing');
  assert.match(APP, /parseRoute\(signInReturnHash\(window\.location\.search, storage\('sessionStorage'\)\) \?\? window\.location\.hash\)/);
});

test('no token reaches the console: what the tab keeps and what it sends hold none', () => {
  assert.doesNotMatch(read('apps/console/src/lazywait.ts'), /access_token|refresh_token/);
  assert.doesNotMatch(SCREEN, /access_token|refresh_token/);
});

// --- branches ----------------------------------------------------------------------

test('a branch is suggested by its English or Arabic name, without case, among the brand\'s branches alone', () => {
  const ours = brandBranches([JESH, AWJAM, ELSEWHERE, STORE], BRAND);
  assert.deepEqual(ours.map((b) => b.code), ['BR-001', 'BR-002'], 'another brand\'s branch and a warehouse are never offered');
  assert.equal(suggestBranch({ name_en: ' al jesh ', name_ar: null }, ours), JESH.facility_id);
  assert.equal(suggestBranch({ name_en: 'Awjam', name_ar: 'العوامية' }, ours), AWJAM.facility_id, 'by the Arabic name');
  assert.equal(suggestBranch({ name_en: 'Jarodeyah', name_ar: null }, ours), null, 'no branch of the brand has it');
  assert.equal(suggestBranch({ name_en: 'Al Jesh', name_ar: null }, [JESH, TWIN]), null, 'two have it: the person chooses');
});

const ANSWER: LazywaitBranchesAnswer = {
  connected: true,
  lazywait: [{ lazywait_branch_id: 'lwA', name_en: 'Al Jesh', name_ar: 'الجش' }, { lazywait_branch_id: 'lwB', name_en: 'Nasserah', name_ar: null }],
  decided: [
    { lazywait_branch_id: 'lwA', name_en: 'Al Jesh', name_ar: 'الجش', facility_id: JESH.facility_id, facility_code: 'BR-001',
      facility_name_en: 'Al Jesh', facility_name_ar: 'الجش', as_of_decision_id: D, decided_at: '2026-12-17T05:00:00Z' },
    { lazywait_branch_id: 'lwGone', name_en: 'Old Mall', name_ar: null, facility_id: null, facility_code: null,
      facility_name_en: null, facility_name_ar: null, as_of_decision_id: D2, decided_at: '2026-12-16T05:00:00Z' },
  ],
};

test('Lazywait\'s list stands beside the decisions, and one Lazywait no longer lists is kept, marked', () => {
  const rows = branchRows(ANSWER);
  assert.deepEqual(rows.map((r) => [r.lazywait_branch_id, r.live, r.decided?.as_of_decision_id ?? null]),
    [['lwA', true, D], ['lwB', true, null], ['lwGone', false, D2]]);
});

test('CONTROL: a branch decision states its facility, null for left out, and the stamp it read, null for none; it names no actor', () => {
  const [matched, never] = branchRows(ANSWER);
  const left = branchBody({ decision_id: D2 }, BRAND, matched!, { kind: 'left_out' });
  assert.deepEqual(left, { decision_id: D2, brand_id: BRAND, name_en: 'Al Jesh', name_ar: 'الجش', facility_id: null, expected_decision_id: D });
  const first = branchBody({ decision_id: D2 }, BRAND, never!, { kind: 'branch', facilityId: AWJAM.facility_id });
  assert.equal(first.facility_id, AWJAM.facility_id);
  assert.equal(first.expected_decision_id, null);
  assert.ok(Object.hasOwn(first, 'expected_decision_id') && Object.hasOwn(left, 'facility_id'), 'stated, never left out');
  for (const k of Object.keys(first)) assert.doesNotMatch(k, /actor|person|lazywait_branch_id/, 'the branch is the path; the actor the token');
});

test('a lost decision is known by its own id when the record is read again', () => {
  assert.equal(holdsBranchDecision(ANSWER, D), true);
  assert.equal(holdsBranchDecision(ANSWER, '01936f00-0000-7000-8000-0000000c1003'), false);
  assert.equal(holdsBranchDecision(null, D), false);
  const status = [{ brand_id: BRAND, as_of_decision_id: D }];
  assert.equal(holdsConnection(status, D), true);
  assert.equal(holdsConnection(status, D2), false);
});

test('the console calls the lazywait function by its routes, the branch in the path and no facility anywhere', async () => {
  const sent: { url: string; method: string; body: unknown }[] = [];
  const fetch: Fetch = async (url, init) => {
    sent.push({ url, method: init?.method ?? 'GET', body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined });
    return new Response(JSON.stringify({ status: 'ok', brands: [], decision_id: D, branch_count: 2, client_id: 'c', authorize_url: 'u',
      connected: true, lazywait: [], decided: [], pulls: [], next_before: null }), { status: 200 });
  };
  const api = createApi({ base: 'https://edge.test/functions/v1', fetch, token: () => 'tok' });
  await api.lazywaitStatus();
  await api.lazywaitBranches(BRAND);
  await api.setLazywaitBranch('lwA', branchBody({ decision_id: D }, BRAND, branchRows(ANSWER)[0]!, { kind: 'left_out' }));
  await api.lazywaitPulls(BRAND, '42');
  await api.lazywaitDisconnect({ decision_id: D, brand_id: BRAND });
  assert.deepEqual(sent.map((s) => `${s.method} ${s.url.replace('https://edge.test/functions/v1', '')}`), [
    'GET /lazywait/status', `GET /lazywait/branches?brand_id=${BRAND}`, 'POST /lazywait/branches/lwA',
    `GET /lazywait/pulls?brand_id=${BRAND}&before=42&limit=30`, 'POST /lazywait/disconnect',
  ]);
  assert.doesNotMatch(JSON.stringify(sent), /facility_id=|actor/);
});

// --- words -------------------------------------------------------------------------

test('every reason and outcome 0120 records, and every refusal of its routes, is worded in both languages', () => {
  const check = (name: string) => {
    const m = new RegExp(`constraint ${name}\\s+check \\(\\w+ in \\(([^)]+)\\)\\)`).exec(MIGRATION);
    assert.ok(m, name);
    return [...m[1]!.matchAll(/'([a-z_]+)'/g)].map((x) => x[1]!);
  };
  const reasons = check('lazywait_pull_reason_is_known');
  const outcomes = check('lazywait_pull_outcome_is_known');
  assert.deepEqual([...PULL_REASONS].sort(), [...reasons].sort());
  assert.deepEqual([...PULL_OUTCOMES].sort(), [...outcomes].sort());
  for (const lang of ['en', 'ar'] as const) {
    for (const r of reasons) assert.notEqual(reasonText(lang, r), r, `${lang} ${r}`);
    for (const o of outcomes) assert.notEqual(outcomeText(lang, o), o, `${lang} ${o}`);
    const text = lazywaitFailureText(lang, { ok: false, http: 502, status: 'lazywait_failed', message: null, constraint: null, detail: 'signed_out', field: null });
    assert.ok(text !== null && text.includes(reasonText(lang, 'signed_out')));
    for (const c of ['lazywait_branch_is_ours', 'ux_lazywait_branch_facility', 'lazywait_branch_facility_is_open', 'lazywait_is_connected',
      'lazywait_branch_name_en_is_canonical', 'lazywait_branch_name_ar_is_canonical']) {
      assert.match(MIGRATION, new RegExp(`constraint = '${c}'`), `${c} is 0120's`);
      const m = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'x', constraint: c, detail: null, field: null });
      assert.notEqual(m.text, STRINGS[lang].refusal_refused, `${lang}: ${c} has words of its own`);
    }
  }
  assert.equal(lazywaitFailureText('en', { ok: false, http: 409, status: 'stale', message: null, constraint: null, detail: null, field: null }), null);
  for (const key of Object.keys(STRINGS.en).filter((k) => k.startsWith('lw_') || k.startsWith('rule_lw_'))) {
    assert.ok((STRINGS.ar as Record<string, string>)[key]?.trim(), `ar ${key}`);
  }
});

// --- staff (0160, ADR-0121) ---------------------------------------------------------

test('the staff syncs and their lines are read by their routes, the sync in the path, naming no actor', async () => {
  const sent: string[] = [];
  const fetch: Fetch = async (url, init) => {
    sent.push(`${init?.method ?? 'GET'} ${url.replace('https://edge.test/functions/v1', '')}`);
    return new Response(JSON.stringify({ status: 'ok', syncs: [], next_before: null, lines: [] }), { status: 200 });
  };
  const api = createApi({ base: 'https://edge.test/functions/v1', fetch, token: () => 'tok' });
  await api.lazywaitStaffSyncs(BRAND, '7');
  await api.lazywaitStaffLines(D);
  assert.deepEqual(sent, [`GET /lazywait/staff-syncs?brand_id=${BRAND}&before=7&limit=30`, `GET /lazywait/staff-syncs/${D}/lines`]);
});

test('every reason and outcome 0160 and 0360 record, for a night or a line, is worded in both languages', () => {
  const check = (name: string) => {
    const re = new RegExp(`constraint ${name}\\s+check \\(\\w+ in \\(([^)]+)\\)\\)`);
    const m = re.exec(STAFF_NUMBERS_MIGRATION) ?? re.exec(STAFF_MIGRATION);
    assert.ok(m, name);
    return [...m[1]!.matchAll(/'([a-z_]+)'/g)].map((x) => x[1]!);
  };
  const reasons = [...check('lazywait_staff_sync_reason_is_known'), ...check('lazywait_staff_line_reason_is_known')];
  const outcomes = [...check('lazywait_staff_sync_outcome_is_known'), ...check('lazywait_staff_line_outcome_is_known')];
  assert.deepEqual([...STAFF_REASONS].sort(), [...new Set(reasons)].sort());
  assert.deepEqual([...STAFF_OUTCOMES].sort(), [...new Set(outcomes)].sort());
  for (const lang of ['en', 'ar'] as const) {
    for (const r of reasons) assert.notEqual(staffReasonText(lang, r), r, `${lang} ${r}`);
    for (const o of outcomes) assert.notEqual(staffOutcomeText(lang, o), o, `${lang} ${o}`);
  }
});

test('CONTROL: the staff history holds no timer and offers no write: people are changed by the night alone', () => {
  const staff = SCREEN.slice(SCREEN.indexOf('function LazywaitStaff('), SCREEN.indexOf('function LazywaitSuppliers('));
  assert.ok(staff.length > 0);
  assert.doesNotMatch(staff, /setInterval|setTimeout|useWrite|api\.(?!lazywaitStaff)/);
});

// --- suppliers (0200, ADR-0140) -----------------------------------------------------

const SUPPLIER_MIGRATION = read('supabase/migrations/20261218000100_lazywait_suppliers.sql');

test('the supplier syncs and their lines are read by their routes, the sync in the path, naming no actor', async () => {
  const sent: string[] = [];
  const fetch: Fetch = async (url, init) => {
    sent.push(`${init?.method ?? 'GET'} ${url.replace('https://edge.test/functions/v1', '')}`);
    return new Response(JSON.stringify({ status: 'ok', syncs: [], next_before: null, lines: [] }), { status: 200 });
  };
  const api = createApi({ base: 'https://edge.test/functions/v1', fetch, token: () => 'tok' });
  await api.lazywaitSupplierSyncs(BRAND, '7');
  await api.lazywaitSupplierLines(D);
  assert.deepEqual(sent, [`GET /lazywait/supplier-syncs?brand_id=${BRAND}&before=7&limit=30`,
                          `GET /lazywait/supplier-syncs/${D}/lines`]);
});

test('every reason and outcome 0200 records, for a night or a line, is worded in both languages', () => {
  const check = (name: string) => {
    const m = new RegExp(`constraint ${name}\\s+check \\(\\w+ in \\(([^)]+)\\)\\)`).exec(SUPPLIER_MIGRATION);
    assert.ok(m, name);
    return [...m[1]!.matchAll(/'([a-z_]+)'/g)].map((x) => x[1]!);
  };
  const reasons = [...check('lazywait_supplier_sync_reason_is_known'), ...check('lazywait_supplier_line_reason_is_known')];
  const outcomes = [...check('lazywait_supplier_sync_outcome_is_known'), ...check('lazywait_supplier_line_outcome_is_known')];
  assert.deepEqual([...SUPPLIER_REASONS].sort(), [...new Set(reasons)].sort());
  assert.deepEqual([...SUPPLIER_OUTCOMES].sort(), [...new Set(outcomes)].sort());
  for (const lang of ['en', 'ar'] as const) {
    for (const r of reasons) assert.notEqual(supplierReasonText(lang, r), r, `${lang} ${r}`);
    for (const o of outcomes) assert.notEqual(supplierOutcomeText(lang, o), o, `${lang} ${o}`);
  }
});

test('CONTROL: the supplier history holds no timer and offers no write: suppliers are changed by the night alone', () => {
  const suppliers = SCREEN.slice(SCREEN.indexOf('function LazywaitSuppliers('), SCREEN.indexOf('// --- the menu (0240'));
  assert.ok(suppliers.length > 0);
  assert.doesNotMatch(suppliers, /setInterval|setTimeout|useWrite|api\.(?!lazywaitSupplier)/);
});

// --- raw materials (0210, ADR-0141) -------------------------------------------------

const RAW_MIGRATION = read('supabase/migrations/20261218001000_lazywait_raw_materials.sql');
const FLOUR: LazywaitRawMaterialRow = {
  lazywait_raw_material_id: 'rm_flour', name_en: 'Flour (white) 1st', name_ar: 'طحين', unit_name: 'KG', listed: true,
  state: 'pending', decision_id: null, item_id: null, item_code: null, item_name_en: null, item_name_ar: null,
  decided_by: null, decided_at: null,
};
const UNITS = [
  { unit_key: 'kg', dimension: 'mass', name_en: 'Kilogram', name_ar: 'كيلوغرام', symbol_en: 'kg', symbol_ar: 'كغ' },
  { unit_key: 'sack', dimension: 'pack', name_en: 'Sack', name_ar: 'شوال', symbol_en: 'sack', symbol_ar: 'شوال' },
] as unknown as ViewerUnit[];
const ADD = { kind: 'add' as const, itemId: D2, code: ' rm-flour ', itemKind: 'raw_ingredient', baseUnitKey: 'kg',
              nameEn: ' Flour ', nameAr: 'طحين', packUnitKey: 'sack', packFactor: '25' };

test('the kinds a raw material is added as, the code pattern and the pack size are 0210\'s, 0012\'s and the edge\'s', () => {
  const kinds = /p_item_kind not in \(([^)]+)\)/.exec(RAW_MIGRATION);
  assert.ok(kinds);
  assert.deepEqual([...kinds[1]!.matchAll(/'([a-z_]+)'/g)].map((x) => x[1]), [...RAW_MATERIAL_KINDS]);
  const items = read('supabase/migrations/20261002000200_items_and_units.sql');
  assert.ok(items.includes(`code ~ '${ITEM_CODE.source}'`), 'item_code_is_canonical');
  const edge = read('supabase/functions/_shared/lazywait.ts');
  assert.ok(edge.includes(`const FACTOR = /${PACK_FACTOR.source.replaceAll('\\', '\\')}/;`), 'the edge\'s FACTOR');
});

test('a code and a storage unit are suggested from Lazywait\'s names, and the keeper may change both', () => {
  assert.equal(suggestItemCode(FLOUR), 'RM-FLOUR-WHITE-1ST');
  assert.ok(ITEM_CODE.test(suggestItemCode({ ...FLOUR, name_en: 'A very long raw material name indeed' })));
  assert.equal(suggestItemCode({ ...FLOUR, name_en: null }), 'RM-RM-FLOUR');
  assert.equal(suggestBaseUnit('KG', UNITS), 'kg');
  assert.equal(suggestBaseUnit('شوال', UNITS), 'sack');
  assert.equal(suggestBaseUnit('tray', UNITS), '');
  assert.equal(suggestBaseUnit(null, UNITS), '');
});

test('CONTROL: an addition is checked before sending: a pack with its size or none, never the storage unit, never nothing', () => {
  assert.equal(addProblem(ADD), null);
  assert.equal(addProblem({ ...ADD, packUnitKey: '', packFactor: '' }), null);
  assert.equal(addProblem({ ...ADD, code: 'has space' }), 'rule_code_canonical');
  assert.equal(addProblem({ ...ADD, itemKind: 'finished_product' }), 'lw_rm_choose_kind');
  assert.equal(addProblem({ ...ADD, baseUnitKey: '' }), 'lw_rm_choose_unit');
  assert.equal(addProblem({ ...ADD, nameAr: ' ' }), 'lw_rm_names');
  assert.equal(addProblem({ ...ADD, packFactor: '' }), 'lw_rm_pack_whole');
  assert.equal(addProblem({ ...ADD, packUnitKey: '' }), 'lw_rm_pack_whole');
  assert.equal(addProblem({ ...ADD, packUnitKey: 'kg' }), 'lw_rm_pack_bad');
  assert.equal(addProblem({ ...ADD, packFactor: '0.000' }), 'lw_rm_pack_bad');
  assert.equal(addProblem({ ...ADD, packFactor: '2,5' }), 'lw_rm_pack_bad');
  assert.equal(addProblem({ ...ADD, packFactor: '2.1234567' }), 'lw_rm_pack_bad');
});

test('CONTROL: a review states the stamp the list read and only what its choice names; it names no actor', () => {
  const added = reviewBody({ decision_id: D }, BRAND, FLOUR, ADD, '  ');
  assert.deepEqual(added, {
    decision_id: D, brand_id: BRAND, expected_decision_id: null, reason: null, outcome: 'added', item_id: D2,
    code: 'RM-FLOUR', item_kind: 'raw_ingredient', base_unit_key: 'kg', name_en: 'Flour', name_ar: 'طحين',
    pack_unit_key: 'sack', pack_factor: '25',
  });
  const noPack = reviewBody({ decision_id: D }, BRAND, FLOUR, { ...ADD, packUnitKey: '', packFactor: '' }, '') as Record<string, unknown>;
  assert.deepEqual([noPack['pack_unit_key'], noPack['pack_factor']], [null, null]);
  const reviewed = { ...FLOUR, state: 'skipped' as const, decision_id: D2 };
  assert.deepEqual(reviewBody({ decision_id: D }, BRAND, reviewed, { kind: 'reopen' }, 'wrong one'), {
    decision_id: D, brand_id: BRAND, expected_decision_id: D2, reason: 'wrong one', outcome: 'reopened' });
  assert.deepEqual(reviewBody({ decision_id: D }, BRAND, FLOUR, { kind: 'link', itemId: D2 }, ''), {
    decision_id: D, brand_id: BRAND, expected_decision_id: null, reason: null, outcome: 'linked', item_id: D2 });
  assert.deepEqual(Object.keys(reviewBody({ decision_id: D }, BRAND, FLOUR, { kind: 'skip' }, '')).sort(),
    ['brand_id', 'decision_id', 'expected_decision_id', 'outcome', 'reason']);
  assert.equal(holdsReview([{ ...FLOUR, decision_id: D }], D), true);
  assert.equal(holdsReview([FLOUR], D), false);
});

test('the review list, its nights and a review go by their routes, the raw material in the path', async () => {
  const sent: { line: string; body: unknown }[] = [];
  const fetch: Fetch = async (url, init) => {
    sent.push({ line: `${init?.method ?? 'GET'} ${url.replace('https://edge.test/functions/v1', '')}`,
                body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined });
    return new Response(JSON.stringify({ status: 'ok', raw_materials: [], syncs: [], next_before: null, decision_id: D }), { status: 200 });
  };
  const api = createApi({ base: 'https://edge.test/functions/v1', fetch, token: () => 'tok' });
  await api.lazywaitRawMaterials(BRAND);
  await api.lazywaitRawMaterialSyncs(BRAND);
  await api.reviewLazywaitRawMaterial('rm_flour', reviewBody({ decision_id: D }, BRAND, FLOUR, { kind: 'skip' }, ''));
  assert.deepEqual(sent.map((s) => s.line), [`GET /lazywait/raw-materials?brand_id=${BRAND}`,
    `GET /lazywait/raw-material-syncs?brand_id=${BRAND}&limit=30`, 'POST /lazywait/raw-materials/rm_flour/review']);
  assert.doesNotMatch(JSON.stringify(sent), /facility_id|actor/);
});

test('every state, every night\'s reason and every refusal of 0210\'s review is worded in both languages', () => {
  const check = (name: string) => {
    const m = new RegExp(`constraint ${name}\\s+check \\(\\w+ in \\(([^)]+)\\)\\)`).exec(RAW_MIGRATION);
    assert.ok(m, name);
    return [...m[1]!.matchAll(/'([a-z_]+)'/g)].map((x) => x[1]!);
  };
  assert.deepEqual([...RAW_REASONS].sort(), [...check('lazywait_raw_material_sync_reason_is_known')].sort());
  const outcomes = check('lazywait_raw_material_decision_outcome_is_known').filter((o) => o !== 'reopened');
  assert.deepEqual([...RAW_STATES].sort(), ['pending', ...outcomes].sort());
  const routeOwn = [...RAW_MIGRATION.matchAll(/constraint = '([a-z_]+)'/g)].map((x) => x[1]!)
    .filter((c) => !c.endsWith('_pkey') && c !== 'lazywait_raw_material_review_stale' && c !== 'lazywait_connection_stale'
            && c !== 'lazywait_raw_materials_are_a_list' && c !== 'lazywait_raw_material_sync_reason_is_known'
            && c !== 'lazywait_raw_material_syncs_page_is_bounded');
  assert.ok(routeOwn.length >= 5);
  for (const lang of ['en', 'ar'] as const) {
    for (const r of RAW_REASONS) assert.notEqual(rawReasonText(lang, r), r, `${lang} ${r}`);
    for (const st of RAW_STATES) assert.notEqual(rawStateText(lang, st), st, `${lang} ${st}`);
    for (const c of [...new Set(routeOwn), 'ux_item_active_name_en', 'ux_item_active_name_ar']) {
      const m = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'x', constraint: c, detail: null, field: null });
      assert.notEqual(m.text, STRINGS[lang].refusal_refused, `${lang}: ${c} has words of its own`);
    }
  }
});

test('CONTROL: the review list holds no timer, and offers a review only where items may be changed', () => {
  const raw = SCREEN.slice(SCREEN.indexOf('// --- raw materials (0210'));
  assert.doesNotMatch(raw, /setInterval|setTimeout/);
  assert.match(raw, /\{ctx\.writable\s*\? <RawMaterialForm/);
  assert.match(raw, /holdsReview\(seen, ids\.decision_id\)/);
});

// --- the menu (0240, ADR-0146) -------------------------------------------------------

const MENU_MIGRATION = read('supabase/migrations/20261218004000_lazywait_menu.sql');
const TILL_SCREEN = read('apps/console/src/screens/TillSales.tsx');

test('every reason 0240 records for a failed menu night is worded in both languages', () => {
  const m = /constraint lazywait_menu_sync_reason_is_known\s+check \(\w+ in \(([^)]+)\)\)/.exec(MENU_MIGRATION);
  assert.ok(m);
  assert.deepEqual([...MENU_REASONS].sort(), [...m[1]!.matchAll(/'([a-z_]+)'/g)].map((x) => x[1]!).sort());
  for (const lang of ['en', 'ar'] as const) {
    for (const r of MENU_REASONS) assert.notEqual(menuReasonText(lang, r), r, `${lang} ${r}`);
  }
});

test('the menu section only reads: no form, no write, no timer, and a link to map what it added', () => {
  const start = SCREEN.indexOf('// --- the menu (0240');
  const end = SCREEN.indexOf('// --- raw materials (0210');
  assert.ok(start > 0 && end > start);
  const section = SCREEN.slice(start, end);
  assert.match(section, /api\.lazywaitMenuSyncs\(brandId, before\)/);
  assert.doesNotMatch(section, /useWrite|<form|setInterval|setTimeout/);
  assert.match(section, /href="#till_sales\/products"/);
  assert.match(section, /'lw_menu_capped'/, 'a night cut at 100 says so');
});

test('the till products list shows a menu price from whole halalas, without a float, and a dash for none', () => {
  assert.match(TILL_SCREEN, /p\.menu_price_minor === null \? '—' : <bdi dir="ltr">\{formatMinor\(lang, p\.menu_price_minor\)\}<\/bdi>/);
  assert.doesNotMatch(TILL_SCREEN, /menu_price_minor\s*[/*]\s*100/);
});
