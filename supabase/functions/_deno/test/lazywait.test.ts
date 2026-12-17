/**
 * The lazywait function end to end: the real router, the real drivers, 0120's routes and
 * 0031's import, with Lazywait itself played by a fake fetch (no test reaches the real one).
 *
 *   eval "$(supabase status -o env)"
 *   ERP_TEST_ADMIN_URL="$DB_URL" deno test --config supabase/functions/deno.json --frozen \
 *     --allow-net --allow-env --allow-read supabase/functions/_deno/test/
 *
 * EVERY ROUTE, AS ERP_EDGE, in one transaction on its own login that is ROLLED BACK: the
 * administrator connects Lazywait (the tokens kept only sealed, in a table erp_edge cannot read), the accountant matches one
 * Lazywait branch to BR-001 and leaves the other out, the night pulls yesterday as the
 * administrator, lists it, and is told a second pull of the day was done already. The
 * rollback is checked afterwards.
 *
 * LOCAL ONLY, as sessions.test.ts: it refuses any database not on this machine.
 */
import { testSource } from './source.ts';
import postgres from 'postgres';
import { makeDb, makeLazywaitDb } from '../db.ts';
import { lazywait, riyadhYesterday, uuidv7, type LazywaitConfig } from '../../_shared/lazywait.ts';
import { sealKey } from '../../_shared/lazywait-seal.ts';
import type { LazywaitDb } from '../../_shared/lazywait-db.ts';
import type { Fetch } from '../../_shared/lazywait-mcp.ts';

const ADMIN = '01936f00-0000-7000-8000-000000000900';
const ACCOUNTANT = '01936f00-0000-7000-8000-000000000907';
const BRAND = '01936f00-0000-7000-8000-000000000201';
const BRANCH_ONE = '01936f00-0000-7000-8000-000000000401';
const RICE = '01936f00-0000-7000-8000-000000004111';
const SECRET = 'p'.repeat(48);
const ORIGIN = 'http://localhost:5173';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function equal(actual: unknown, expected: unknown, message: string): void {
  assert(JSON.stringify(actual) === JSON.stringify(expected),
    `${message}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

const adminUrl = Deno.env.get('ERP_TEST_ADMIN_URL');
if (adminUrl === undefined) throw new Error('ERP_TEST_ADMIN_URL is not set: point it at a local stack');
if (!['127.0.0.1', 'localhost', '[::1]'].includes(new URL(adminUrl).hostname)) {
  throw new Error('refusing a database that is not on this machine');
}

async function asErpEdge<T>(run: (url: string) => Promise<T>): Promise<T> {
  const owner = postgres(adminUrl!, { max: 1, onnotice: () => {} });
  const password = crypto.randomUUID();
  await owner.unsafe(`alter role erp_edge password '${password}'`);
  const edgeUrl = new URL(adminUrl!);
  edgeUrl.username = 'erp_edge';
  edgeUrl.password = password;
  try {
    return await run(edgeUrl.toString());
  } finally {
    await owner.unsafe('alter role erp_edge password null');
    await owner.end();
  }
}

/** Lazywait as the evaluation saw it: two branches, one of which sold two items. */
const fakeLazywait: Fetch = async (url, init) => {
  if (url.endsWith('/oauth/register')) return Response.json({ client_id: 'lwmcpc_it' }, { status: 201 });
  if (url.endsWith('/oauth/token')) {
    return Response.json({ access_token: 'it-access', refresh_token: 'it-refresh', expires_in: 3600 });
  }
  const m = JSON.parse(String(init?.body)) as { id?: number; method: string; params?: Record<string, unknown> };
  if (m.id === undefined) return new Response(null, { status: 202 });
  if (m.method === 'initialize') return Response.json({ jsonrpc: '2.0', id: m.id, result: {} });
  const name = m.params!['name'];
  const args = m.params!['arguments'] as Record<string, string>;
  if (name === 'search_employees') {
    // The administrator (1000) and one new cook at Test Branch One; 1001 is no longer listed.
    return Response.json({ jsonrpc: '2.0', id: m.id, result: { structuredContent: { next_cursor: null, employees: [
      { employee_id: 'it-admin', employee_number: '1000', name: 'Test Administrator' },
      { employee_id: 'it-cook', employee_number: '8801', name: 'IT Cook', name_ar: 'طباخ', branch_id: 'lwItA' },
    ] } } });
  }
  if (name === 'list_suppliers') {
    // The seed's poultry supplier, by its English name, and one new farm with its contact, which must not cross.
    return Response.json({ jsonrpc: '2.0', id: m.id, result: { structuredContent: { next_cursor: null, suppliers: [
      { supplier_id: 'it-poultry', name: 'Al Waha Poultry (synthetic)', approval_status: 'active', payment_terms: 30 },
      { supplier_id: 'it-farm', name: 'IT Farm', name_ar: 'مزرعة', approval_status: 'active', payment_terms: 'Net 14',
        phone: '+966522222222' },
    ] } } });
  }
  if (name === 'get_stock_levels') {
    // Flour at both branches, counted once, and salt; quantities must not cross.
    return Response.json({ jsonrpc: '2.0', id: m.id, result: { structuredContent: { next_cursor: null, stock_levels: [
      { raw_material_id: 'it-flour', name: 'IT Flour', name_ar: 'طحين', unit: 'kg', branch_id: 'lwItA', quantity: 4 },
      { raw_material_id: 'it-flour', name: 'IT Flour', name_ar: 'طحين', unit: 'kg', branch_id: 'lwItB', quantity: 9 },
      { raw_material_id: 'it-salt', name: 'IT Salt', unit: 'g', branch_id: 'lwItA', quantity: 500 },
    ] } } });
  }
  if (name === 'search_menu_items') {
    // The meal the tills already sold, and a burger new to the menu; sizes must not cross.
    return Response.json({ jsonrpc: '2.0', id: m.id, result: { structuredContent: { items: [
      { menu_item_id: 'it_meal', name: 'IT meal', category: { id: 'c1', name: 'Meals' }, price: '20.00' },
      { menu_item_id: 'it_burger', name: 'IT burger', name_ar: 'برجر', category: { id: 'c1', name: 'Meals' }, price: 25,
        sizes: [{ name: 'L', price: 29 }] },
    ] } } });
  }
  const structured = name === 'list_branches'
    ? { branches: [{ branch_id: 'lwItA', name_en: 'Test Branch One' }, { branch_id: 'lwItB', name_en: 'Old Mall' }] }
    : { currency: 'SAR', items: args['branch_id'] === 'lwItA'
      ? [{ menu_item_id: 'it_meal', name: 'IT meal', units: 3, net_sales: 60 },
         { menu_item_id: 'it_fries', name: 'IT fries', units: 2, net_sales: 13.04 }]
      : [{ menu_item_id: 'it_meal', name: 'IT meal', units: 1, net_sales: 20 }] };
  return Response.json({ jsonrpc: '2.0', id: m.id, result: { structuredContent: structured } });
};

// deno-lint-ignore no-explicit-any
type Row = Record<string, any>;
class Rollback extends Error {}

Deno.test('every lazywait route, as erp_edge, through the router and the drivers, rolled back', (t) => asErpEdge(async (url) => {
  const edge = postgres(url, { max: 1, prepare: false, onnotice: () => {} });
  const key = await sealKey(btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))));
  const id = () => uuidv7();
  const connection = id();
  try {
    await edge.begin(async (tx) => {
      await tx`select erp.set_pin(${id()}::uuid, ${ADMIN}::uuid, '100900', 'Integration test.', ${ADMIN}::uuid, now())`;
      await tx`select erp.set_pin(${id()}::uuid, ${ACCOUNTANT}::uuid, '100907', 'Integration test.', ${ADMIN}::uuid, now())`;
      const main = makeDb(tx);
      const admin = await main.signIn('1000', '100900', testSource());
      const accountant = await main.signIn('1007', '100907', testSource());
      assert(admin.status === 'ok' && accountant.status === 'ok', 'both sign in');
      const through = async (token: string | null, method: string, path: string, body?: unknown,
                             headers: Record<string, string> = {}) => {
        try {
          return await tx.savepoint(async (sp) => {
            // Each of 0120's calls in a savepoint of its own, as each is its own statement in
            // production: a refusal the router answers (a day pulled already) leaves the rest standing.
            const db = new Proxy({} as LazywaitDb, {
              get: (_t, name) => (...args: unknown[]) => sp.savepoint((one) =>
                (makeLazywaitDb(one) as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>)[String(name)]!(...args)),
            });
            const config: LazywaitConfig = {
              db, fetch: fakeLazywait, key, pullSecret: SECRET, now: () => new Date(), mint: id,
            };
            const request = new Request(`http://edge.test/functions/v1/lazywait${path}`, {
              method, headers: { 'content-type': 'application/json', ...headers,
                ...(token === null ? {} : { authorization: `Bearer ${token}` }) },
              ...(body === undefined ? {} : { body: JSON.stringify(body) }),
            });
            const response = await lazywait(config)(request, { db: makeDb(sp), allowedOrigins: new Set([ORIGIN]) });
            const answer = { http: response.status, body: await response.json() as Row };
            if (answer.http >= 400) throw Object.assign(new Error('refused'), { answer });
            return answer;
          });
        } catch (error) {
          const answer = (error as { answer?: { http: number; body: Row } }).answer;
          if (answer !== undefined) return answer;
          throw error;
        }
      };
      const day = riyadhYesterday(new Date());

      await t.step('the administrator connects, and the tokens are kept only sealed', async () => {
        const refused = await through(accountant.token, 'POST', '/connect', {
          decision_id: id(), brand_id: BRAND, client_id: 'lwmcpc_it', code: 'code', code_verifier: 'v'.repeat(43),
          redirect_uri: `${ORIGIN}/lazywait`,
        });
        equal(refused.http, 403, 'only the administrator connects (L4)');
        const connected = await through(admin.token, 'POST', '/connect', {
          decision_id: connection, brand_id: BRAND, client_id: 'lwmcpc_it', code: 'code', code_verifier: 'v'.repeat(43),
          redirect_uri: `${ORIGIN}/lazywait`,
        });
        equal([connected.http, connected.body.branch_count], [200, 2], 'connected, two branches seen');
        // Not even erp_edge reads the credential: only the owner's routes touch it.
        const read = await tx.savepoint((sp) => sp`select token_sealed from erp.lazywait_credential`)
          .then(() => 'read', (error: { code?: string }) => error.code);
        equal(read, '42501', 'erp_edge may not read a credential table');
        const [targets] = await tx`select count(*)::int as n, bool_and(position('it-access' in token_sealed) = 0) as sealed
                                     from erp.lazywait_pull_targets() where brand_id = ${BRAND}::uuid`;
        equal([targets?.['n'], targets?.['sealed']], [1, true], 'handed back to the night sealed, never in the clear');
        const status = await through(admin.token, 'GET', '/status');
        const mine = (status.body.brands as Row[]).find((b) => b.brand_id === BRAND);
        equal([mine?.status, mine?.connected_by], ['connected', ADMIN], 'connected by the administrator');
        assert(!JSON.stringify(status.body).includes('token'), 'no answer names a token');
      });

      await t.step('the accountant matches one branch and leaves the other out, against the stamp read', async () => {
        const listed = await through(accountant.token, 'GET', `/branches?brand_id=${BRAND}`);
        equal([listed.body.connected, (listed.body.lazywait as Row[]).length], [true, 2], 'Lazywait\'s list beside ours');
        const matched = await through(accountant.token, 'POST', '/branches/lwItA', {
          decision_id: id(), brand_id: BRAND, name_en: 'Test Branch One', name_ar: null, facility_id: BRANCH_ONE,
          expected_decision_id: null,
        });
        equal(matched.http, 200, 'matched');
        const left = await through(accountant.token, 'POST', '/branches/lwItB', {
          decision_id: id(), brand_id: BRAND, name_en: 'Old Mall', name_ar: null, facility_id: null, expected_decision_id: null,
        });
        equal(left.http, 200, 'left out on purpose');
        const stale = await through(accountant.token, 'POST', '/branches/lwItB', {
          decision_id: id(), brand_id: BRAND, name_en: 'Old Mall', name_ar: null, facility_id: null, expected_decision_id: null,
        });
        equal([stale.http, stale.body.status], [409, 'stale'], 'decided since: stated against nothing is stale');
      });

      await t.step('the night pulls yesterday as whoever connected, and a second pull of the day is told so', async () => {
        const anyone = await through(null, 'POST', '/pull', {}, { 'x-lazywait-pull-secret': 'wrong' });
        equal(anyone.http, 401, 'not without the secret');
        const night = await through(null, 'POST', '/pull', {}, { 'x-lazywait-pull-secret': SECRET });
        equal(night.body.sales_day, day, 'yesterday in Riyadh');
        const pull = (night.body.pulls as Row[]).find((p) => p.brand_id === BRAND);
        equal(pull?.outcome, 'imported', 'imported');
        const [imported] = await main.tillSalesImports(ACCOUNTANT,
          { decisionId: pull?.import_decision_id as string, beforeSeq: null, limit: 1 });
        equal([imported?.actor_id, imported?.amounts_vat_bp, imported?.file_name, imported?.amount_minor,
          imported?.left_out.map((l) => [l.label, l.rows])],
          [ADMIN, 0, `Lazywait ${day}`, 7304, [['Old Mall (lwItB)', 1]]],
          'as the administrator, net of VAT: BR-001\'s 60.00 + 13.04 riyals; Old Mall left out and listed');
        const again = await through(null, 'POST', '/pull', {}, { 'x-lazywait-pull-secret': SECRET });
        equal((again.body.pulls as Row[]).find((p) => p.brand_id === BRAND)?.outcome, 'already_pulled', 'once a day');
        const pulls = await through(accountant.token, 'GET', `/pulls?brand_id=${BRAND}&limit=5`);
        const listed = pulls.body.pulls as Row[];
        equal([listed[0]?.sales_day, listed[0]?.outcome, typeof listed[0]?.seq], [day, 'imported', 'string'], 'listed');
        const staff = (night.body.staff as Row[]).find((s) => s.brand_id === BRAND);
        equal([staff?.outcome, staff?.added, staff?.linked], ['synced', 1, 1], 'the cook added, the administrator linked');
        const [cook] = await tx`select full_name_en, full_name_ar, status, primary_facility_id
                                  from erp.person where employee_number = '8801'`;
        equal([cook?.['full_name_en'], cook?.['full_name_ar'], cook?.['status'], cook?.['primary_facility_id']],
          ['IT Cook', 'طباخ', 'active', BRANCH_ONE], 'a person at the matched branch');
        const syncs = await through(admin.token, 'GET', `/staff-syncs?brand_id=${BRAND}&limit=5`);
        // Newest first: the second night found nothing new, the first added the cook.
        const [second, sync] = syncs.body.syncs as Row[];
        equal([second?.added_count, second?.linked_count, sync?.outcome, sync?.added_count, typeof sync?.seq],
          [0, 0, 'synced', 1, 'string'], 'the administrator reads each night');
        const lines = await through(admin.token, 'GET', `/staff-syncs/${sync?.sync_id}/lines`);
        equal((lines.body.lines as Row[]).map((l) => [l.outcome, l.employee_number]), [['linked', '1000'], ['added', '8801']],
          'line by line, with the person\'s number');
        const refused = await through(accountant.token, 'GET', `/staff-syncs?brand_id=${BRAND}`);
        equal(refused.http, 403, 'the accountant does not read staff syncs');
        const suppliers = (night.body.suppliers as Row[]).find((s) => s.brand_id === BRAND);
        equal([suppliers?.outcome, suppliers?.added, suppliers?.linked], ['synced', 1, 1],
          'the farm added, the poultry supplier linked');
        const supplierSyncs = await through(accountant.token, 'GET', `/supplier-syncs?brand_id=${BRAND}&limit=5`);
        const [, supplierSync] = supplierSyncs.body.syncs as Row[];
        const supplierLines = await through(accountant.token, 'GET', `/supplier-syncs/${supplierSync?.sync_id}/lines`);
        equal([supplierSync?.actor_id, supplierSync?.supplier_count], [ADMIN, 2], 'as the administrator who connected');
        equal((supplierLines.body.lines as Row[]).map((l) => [l.outcome, l.lazywait_supplier_id, l.reason, l.name_ar]),
          [['linked', 'it-poultry', null, 'دواجن الواحة (تجريبي)'], ['added', 'it-farm', null, 'مزرعة']],
          'the accountant reads each night, line by line');
        const farm = (supplierLines.body.lines as Row[])[1];
        equal([/^LW-[0-9A-F]{12}$/.test(farm?.code), Object.keys(farm ?? {}).some((k) => /phone|contact|email/.test(k))],
          [true, false], 'an LW code, and no contact');
        const raw = (night.body.raw_materials as Row[]).find((s) => s.brand_id === BRAND);
        equal([raw?.outcome, raw?.new], ['synced', 2], 'flour and salt on the review list, flour once');
        const menu = (night.body.menu as Row[]).find((s) => s.brand_id === BRAND);
        equal([menu?.outcome, menu?.new, menu?.products_added, menu?.capped], ['synced', 2, 1, false],
          'the meal is the product its sale made; the burger a new one');
        const products = await main.tillProducts(ACCOUNTANT,
          { on: null, unmappedOnly: false, afterCode: null, afterId: null, limit: 500 });
        const byCode = (c: string) => products.find((p) => p.code === c);
        equal([byCode('it_burger')?.name, byCode('it_burger')?.menu_price_minor, byCode('it_burger')?.first_menu_sync_id !== null,
          byCode('it_burger')?.mapping_decision_id, byCode('it_meal')?.menu_price_minor, byCode('it_meal')?.first_menu_sync_id],
          ['IT burger', 2500, true, null, 2000, null], 'the burger waits to be mapped, with its menu price');
        const menuSyncs = await through(accountant.token, 'GET', `/menu-syncs?brand_id=${BRAND}&limit=5`);
        const [, menuSync] = menuSyncs.body.syncs as Row[];
        equal([menuSync?.actor_id, menuSync?.item_count, menuSync?.products_added, typeof menuSync?.seq],
          [ADMIN, 2, 1, 'string'], 'the accountant reads each night, as the administrator who connected');
      });

      await t.step('the administrator adds flour as an item with its sack, links salt, and a stale review is refused', async () => {
        const list = await through(accountant.token, 'GET', `/raw-materials?brand_id=${BRAND}`);
        equal((list.body.raw_materials as Row[]).map((r) => [r.lazywait_raw_material_id, r.state, r.unit_name]),
          [['it-flour', 'pending', 'kg'], ['it-salt', 'pending', 'g']], 'whoever reads items reads the list');
        const flourItem = id();
        const review = (lw: string, body: Row, token = admin.token) =>
          through(token, 'POST', `/raw-materials/${lw}/review`, { brand_id: BRAND, reason: null, ...body });
        const refused = await review('it-salt', { decision_id: id(), expected_decision_id: null, outcome: 'skipped' },
          accountant.token);
        equal(refused.http, 403, 'who may only read items reviews nothing');
        const added = await review('it-flour', {
          decision_id: id(), expected_decision_id: null, outcome: 'added', item_id: flourItem, code: 'LW-IT-FLOUR',
          item_kind: 'raw_ingredient', base_unit_key: 'kg', name_en: 'IT Flour', name_ar: 'طحين',
          pack_unit_key: 'sack', pack_factor: '25',
        });
        equal(added.http, 200, 'added');
        const made = await main.getItem(ADMIN, null, flourItem) as unknown as Row;
        const sack = (made['units'] as Row[]).find((u) => u.unit_key === 'sack');
        equal([made['code'], String(sack?.factor)], ['LW-IT-FLOUR', '25'], 'through 0012, with its sack of 25 kg');
        const linked = await review('it-salt', {
          decision_id: id(), expected_decision_id: null, outcome: 'linked', item_id: RICE,
        });
        equal(linked.http, 200, 'linked');
        const stale = await review('it-salt', { decision_id: id(), expected_decision_id: null, outcome: 'reopened' });
        equal([stale.http, stale.body.status], [409, 'stale'], 'reviewed since: stated against nothing is stale');
        const after = await through(accountant.token, 'GET', `/raw-materials?brand_id=${BRAND}`);
        equal((after.body.raw_materials as Row[]).map((r) => [r.lazywait_raw_material_id, r.state, r.item_code]),
          [['it-flour', 'added', 'LW-IT-FLOUR'], ['it-salt', 'linked', 'RM-RICE']], 'where each stands');
      });

      throw new Rollback();
    });
  } catch (error) {
    if (!(error instanceof Rollback)) throw error;
  } finally {
    await edge.end();
  }
  const owner = postgres(adminUrl!, { max: 1, onnotice: () => {} });
  try {
    const [left] = await owner`select
        (select count(*)::int from erp.lazywait_connection_decision where decision_id = ${connection}::uuid) as connections,
        (select count(*)::int from erp.lazywait_branch_decision where lazywait_branch_id in ('lwItA', 'lwItB')) as branches`;
    equal([left?.['connections'], left?.['branches']], [0, 0], 'after the rollback');
  } finally {
    await owner.end();
  }
}));
