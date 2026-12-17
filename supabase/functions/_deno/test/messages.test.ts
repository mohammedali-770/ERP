/**
 * The messages and teams functions end to end: the real routers, the real driver, 0090's routes
 * and reads (ADR-0100).
 *
 *   eval "$(supabase status -o env)"
 *   ERP_TEST_ADMIN_URL="$DB_URL" deno test --config supabase/functions/deno.json --frozen \
 *     --allow-net --allow-env --allow-read supabase/functions/_deno/test/
 *
 * As branch-stock.test.ts, two parts, against the synthetic seed (0091):
 *
 *   1. AS ERP_EDGE, over its own login: a signed-in BR-001 cashier reads the seed's conversation
 *      from their branch, with one message unread, and may not read teams.
 *
 *   2. AS ERP_EDGE, in one transaction on its own login that is ROLLED BACK: the administrator
 *      makes a team, adds the cashier, writes to it, is answered a retry as one; the cashier reads
 *      it and replies from their branch; the team is retired and takes no more. The rollback is
 *      checked afterwards.
 *
 * LOCAL ONLY, as sessions.test.ts: it refuses any database not on this machine.
 */
import { testSource } from './source.ts';
import postgres from 'postgres';
import { connect, makeDb } from '../db.ts';
import { messages } from '../../_shared/messages.ts';
import { teams } from '../../_shared/teams.ts';

const ADMIN = '01936f00-0000-7000-8000-000000000900';
const CASHIER = '01936f00-0000-7000-8000-000000000901';
const BRANCH_ONE = '01936f00-0000-7000-8000-000000000401';
/** The seed's conversation between the warehouse manager and Cashier One (0091). */
const SEEDED = '01936f00-0000-7000-8000-0000000e9920';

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

const call = (fn: string, token: string, method: string, path: string, body?: unknown) =>
  new Request(`http://edge.test/functions/v1/${fn}${path}`, {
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

Deno.test('as erp_edge, a branch cashier reads their conversation and no teams', () => asErpEdge(async (url) => {
  const db = connect(url);
  try {
    const signedIn = await db.signIn('1001', '100001', testSource());
    assert(signedIn.status === 'ok', 'the seeded cashier signs in');
    const deps = { db, allowedOrigins: new Set<string>() };
    const list = await messages(call('messages', signedIn.token, 'GET', `?facility_id=${BRANCH_ONE}`), deps);
    const body = await list.json() as Row;
    equal(list.status, 200, 'read');
    equal([body.unread, (body.conversations as Row[]).map((c) => [c.conversation_id, c.unread])], [1, [[SEEDED, 1]]],
      'the seed\'s conversation, one message unread');
    const one = await messages(call('messages', signedIn.token, 'GET', `/${SEEDED}?facility_id=${BRANCH_ONE}`), deps);
    const conversation = (await one.json() as Row).conversation as Row;
    equal((conversation.messages as Row[]).length, 2, 'both messages, newest first');
    assert(/^[1-9]\d*$/.test((conversation.messages as Row[])[0]!.seq), 'a seq is decimal text');
    const read = await teams(call('teams', signedIn.token, 'GET', ''), deps);
    equal([read.status, (await read.json()).status], [403, 'forbidden'], 'a cashier reads no teams');
  } finally {
    await db.end();
  }
}));

class Rollback extends Error {}

Deno.test('teams and messages, as erp_edge, through the routers and the driver, rolled back', (t) => asErpEdge(async (url) => {
  const edge = postgres(url, { max: 1, prepare: false, onnotice: () => {} });
  const name = `Integration ${crypto.randomUUID().slice(0, 8)}`;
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
      const through = async (fn: typeof messages, fnName: string, token: string, method: string, path: string, body?: unknown) => {
        try {
          return await tx.savepoint(async (sp) => {
            const response = await fn(call(fnName, token, method, path, body), { ...deps, db: makeDb(sp) });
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
      const team = id();
      const conversation = id();
      const first = id();

      await t.step('a team is made and given the cashier', async () => {
        equal((await through(teams, 'teams', admin.token, 'POST', '', { decision_id: id(), team_id: team, name_en: name, name_ar: name })).http,
          200, 'made');
        equal((await through(teams, 'teams', admin.token, 'POST', `/${team}/add`, { decision_id: id(), person_id: CASHIER })).http,
          200, 'added');
        const read = await through(teams, 'teams', admin.token, 'GET', `/${team}`);
        equal((read.body.team.members as Row[]).map((m) => m.person_id), [CASHIER], 'its one member');
      });

      await t.step('the administrator writes to it, and a retry is answered as one', async () => {
        const start = { facility_id: null, conversation_id: conversation, message_id: first, kind: 'team', team_id: team,
                        subject: 'Integration', body: 'Synthetic: integration test.' };
        equal((await through(messages, 'messages', admin.token, 'POST', '', start)).http, 200, 'started');
        const again = await through(messages, 'messages', admin.token, 'POST', '', start);
        equal([again.http, again.body.status, again.body.constraint], [409, 'already_recorded', 'conversation_pkey'], 'retry');
      });

      await t.step('the cashier reads it and replies from their branch', async () => {
        const one = await through(messages, 'messages', cashier.token, 'GET', `/${conversation}?facility_id=${BRANCH_ONE}`);
        equal(one.body.conversation.team.team_id, team, 'read through the team');
        const reply = await through(messages, 'messages', cashier.token, 'POST', `/${conversation}/reply`,
          { facility_id: BRANCH_ONE, message_id: id(), body: 'Synthetic: seen.' });
        equal(reply.http, 200, 'replied');
        const orgWide = await through(messages, 'messages', cashier.token, 'POST', `/${conversation}/reply`,
          { facility_id: null, message_id: id(), body: 'Synthetic: seen.' });
        equal([orgWide.http, orgWide.body.status], [403, 'forbidden'], 'and not organisation-wide, where they hold no role');
        const mark = await through(messages, 'messages', cashier.token, 'POST', `/${conversation}/read`,
          { facility_id: BRANCH_ONE, message_id: first });
        equal(mark.http, 200, 'marked read');
      });

      await t.step('a retired team takes no more', async () => {
        equal((await through(teams, 'teams', admin.token, 'POST', `/${team}/retire`, { decision_id: id() })).http, 200, 'retired');
        const late = await through(messages, 'messages', admin.token, 'POST', `/${conversation}/reply`,
          { facility_id: null, message_id: id(), body: 'Synthetic: too late.' });
        equal([late.http, late.body.constraint], [422, 'team_is_retired'], 'refused by name');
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
    const [left] = await owner`select count(*)::int as n from erp.team where name_en = ${name}`;
    equal(left?.['n'], 0, 'after the rollback');
  } finally {
    await owner.end();
  }
}));
