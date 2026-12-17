/**
 * The calendar function end to end: the real router, the real driver, 0095's routes and reads
 * and 0096's bell lines (ADR-0104).
 *
 *   eval "$(supabase status -o env)"
 *   ERP_TEST_ADMIN_URL="$DB_URL" deno test --config supabase/functions/deno.json --frozen \
 *     --allow-net --allow-env --allow-read supabase/functions/_deno/test/
 *
 * As requests.test.ts, two parts, against the synthetic seed (0093):
 *
 *   1. AS ERP_EDGE, over its own login: a signed-in BR-001 cashier reads the seed's stock meeting,
 *      to which they are invited, on its Riyadh day.
 *
 *   2. AS ERP_EDGE, in one transaction on its own login that is ROLLED BACK: the administrator
 *      makes an entry and invites the cashier, is answered a retry as one; the cashier is told on
 *      the bell and accepts; the administrator is told; a change against a moved stamp is stale;
 *      the cashier may not cancel it, and the administrator does. The rollback is checked afterwards.
 *
 * LOCAL ONLY, as sessions.test.ts: it refuses any database not on this machine.
 */
import { testSource } from './source.ts';
import postgres from 'postgres';
import { connect, makeDb } from '../db.ts';
import { calendar } from '../../_shared/calendar.ts';
import { notifications } from '../../_shared/notifications.ts';

const ADMIN = '01936f00-0000-7000-8000-000000000900';
const CASHIER = '01936f00-0000-7000-8000-000000000901';
const BRANCH_ONE = '01936f00-0000-7000-8000-000000000401';
/** The seed's entry: the warehouse manager's stock meeting, Cashier One invited (0093). */
const SEEDED = '01936f00-0000-7000-8000-0000000e9950';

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

const call = (token: string, method: string, path: string, body?: unknown) =>
  new Request(`http://edge.test/functions/v1/calendar${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

/** erp_edge's connection string, with a password set for the run and cleared after it. */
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

// deno-lint-ignore no-explicit-any
type Row = Record<string, any>;

Deno.test('as erp_edge, a branch cashier reads the meeting they are invited to', () => asErpEdge(async (url) => {
  const db = connect(url);
  try {
    const signedIn = await db.signIn('1001', '100001', testSource());
    assert(signedIn.status === 'ok', 'the seeded cashier signs in');
    const deps = { db, allowedOrigins: new Set<string>() };
    const list = await calendar(call(signedIn.token, 'GET', `?facility_id=${BRANCH_ONE}&from=2026-10-06&to=2026-10-07`), deps);
    const body = await list.json() as Row;
    equal(list.status, 200, 'read');
    equal((body.entries as Row[]).map((e) => [e.entry_id, e.my_answer]), [[SEEDED, 'waiting']], 'the seed\'s meeting, not yet answered');
    const one = await calendar(call(signedIn.token, 'GET', `/${SEEDED}?facility_id=${BRANCH_ONE}`), deps);
    const entry = (await one.json() as Row).entry as Row;
    equal([entry.place, entry.mine, (entry.invitations as Row[]).length], ['Warehouse office', false, 1], 'its place, not theirs, one invited');
    const unbounded = await calendar(call(signedIn.token, 'GET', `?facility_id=${BRANCH_ONE}&from=2026-10-06`), deps);
    equal(unbounded.status, 400, 'a period is two days, never defaulted');
  } finally {
    await db.end();
  }
}));

class Rollback extends Error {}

Deno.test('the calendar, as erp_edge, through the router and the driver, rolled back', (t) => asErpEdge(async (url) => {
  const edge = postgres(url, { max: 1, prepare: false, onnotice: () => {} });
  const title = `Integration ${crypto.randomUUID().slice(0, 8)}`;
  const id = () => crypto.randomUUID();
  try {
    await edge.begin(async (tx) => {
      await tx`select erp.set_pin(${id()}::uuid, ${ADMIN}::uuid, '100900', 'Integration test.', ${ADMIN}::uuid, now())`;
      const db = makeDb(tx);
      const deps = { db, allowedOrigins: new Set<string>() };
      const admin = await db.signIn('1000', '100900', testSource());
      assert(admin.status === 'ok', 'the administrator signs in');
      const cashier = await db.signIn('1001', '100001', testSource());
      assert(cashier.status === 'ok', 'the cashier signs in');
      const through = async (token: string, method: string, path: string, body?: unknown) => {
        try {
          return await tx.savepoint(async (sp) => {
            const response = await calendar(call(token, method, path, body), { ...deps, db: makeDb(sp) });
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
      const bell = async (token: string, facility: string | null) => {
        const response = await notifications(new Request(
          `http://edge.test/functions/v1/notifications${facility === null ? '' : `?facility_id=${facility}`}`,
          { method: 'GET', headers: { authorization: `Bearer ${token}` } }), { ...deps, db: makeDb(tx) });
        return ((await response.json()) as Row).notifications as Row[];
      };
      const entry = id();
      const made = id();
      const what = { title, notes: null, place: 'Office', all_day: false,
                     starts_at: '2099-01-01T09:00:00+03:00', ends_at: '2099-01-01T10:00:00+03:00' };

      await t.step('the administrator makes an entry and invites the cashier, and a retry is answered as one', async () => {
        const make = { facility_id: null, decision_id: made, entry_id: entry, ...what, team_id: null, company: false, people: [CASHIER] };
        equal((await through(admin.token, 'POST', '', make)).http, 200, 'made');
        const again = await through(admin.token, 'POST', '', make);
        equal([again.http, again.body.status, again.body.constraint], [409, 'already_recorded', 'calendar_decision_pkey'], 'retry');
      });

      await t.step('the bell tells the cashier, by the entry\'s id and title, with no facility (0096)', async () => {
        const line = (await bell(cashier.token, BRANCH_ONE)).find((n) => n.kind === 'calendar_invited' && n.calendar?.entry_id === entry);
        assert(line !== undefined, 'calendar_invited is on the bell');
        equal([line.facility_id, line.calendar.title], [null, title], 'no facility; its title read now');
      });

      await t.step('the cashier accepts, and the administrator is told', async () => {
        equal((await through(cashier.token, 'POST', `/${entry}/answer`, { facility_id: BRANCH_ONE, decision_id: id(), answer: 'accepted' })).http,
          200, 'accepted');
        const line = (await bell(admin.token, null)).find((n) => n.kind === 'calendar_answered' && n.calendar?.entry_id === entry);
        equal(line?.calendar?.answer, 'accepted', 'the owner is told the answer');
      });

      await t.step('a change against a moved stamp is stale, and only the owner cancels', async () => {
        const read = await through(admin.token, 'GET', `/${entry}`);
        const stamp = read.body.entry.as_of_decision_id;
        equal(stamp, made, 'the entry is stamped with its making');
        equal((await through(admin.token, 'POST', `/${entry}/change`,
          { facility_id: null, decision_id: id(), expected_decision_id: stamp, ...what, place: 'Warehouse' })).http, 200, 'changed');
        const stale = await through(admin.token, 'POST', `/${entry}/change`,
          { facility_id: null, decision_id: id(), expected_decision_id: stamp, ...what, place: 'Factory' });
        equal([stale.http, stale.body.status], [409, 'stale'], 'stale');
        const notOwner = await through(cashier.token, 'POST', `/${entry}/cancel`, { facility_id: BRANCH_ONE, decision_id: id(), reason: null });
        equal([notOwner.http, notOwner.body.constraint], [422, 'calendar_decided_by_its_owner'], 'the invitee may not');
        equal((await through(admin.token, 'POST', `/${entry}/cancel`, { facility_id: null, decision_id: id(), reason: 'Synthetic: off.' })).http,
          200, 'cancelled');
        const after = await through(admin.token, 'GET', `/${entry}`);
        equal([after.body.entry.status, (after.body.entry.history as Row[]).length], ['cancelled', 4], 'made, answered, changed, cancelled');
      });

      await t.step('a company-wide entry is read by the cashier, who is neither invited nor in a team (0231, C1)', async () => {
        const wide = id();
        const make = { facility_id: null, decision_id: id(), entry_id: wide, ...what, team_id: null, company: true, people: [] };
        equal((await through(admin.token, 'POST', '', make)).http, 200, 'made company-wide');
        const read = await through(cashier.token, 'GET', `/${wide}?facility_id=${BRANCH_ONE}`);
        equal([read.http, read.body.entry.company], [200, true], 'the cashier reads it');
        const refused = await through(cashier.token, 'POST', '',
          { ...make, facility_id: BRANCH_ONE, decision_id: id(), entry_id: id() });
        equal(refused.http >= 400, true, 'the cashier makes none');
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
    const [left] = await owner`select count(*)::int as n from erp.calendar_entry where title = ${title}`;
    equal(left?.['n'], 0, 'after the rollback');
  } finally {
    await owner.end();
  }
}));
