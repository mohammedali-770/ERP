import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createApi, type Fetch, type LotRuleDecision } from '../src/api.ts';
import { asKey } from '../src/i18n.ts';
import { failureMessage } from '../src/messages.ts';
import {
  clearRuleBody, daysInput, MAX_SHELF_LIFE_DAYS, MAX_WARNING_DAYS, ruleInForce, setRuleBody, setStamp, SHELF_LIFE_KINDS,
} from '../src/lots.ts';

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const MIGRATION = read('supabase/migrations/20261216000100_lots_and_expiry.sql');
const EDGE = read('supabase/functions/_shared/lots.ts');
const SCREEN = read('apps/console/src/screens/ItemLotRule.tsx');
const DETAIL = read('apps/console/src/screens/ItemDetail.tsx');

const ITEM = '01936f00-0000-7000-8000-000000004102';
const SET = '01936f00-0000-7000-8000-000000006701';
const CLEARED = '01936f00-0000-7000-8000-000000006702';
const NEW = '01936f00-0000-7000-8000-0000000d0001';

const decision = (over: Partial<LotRuleDecision>): LotRuleDecision => ({
  decision_id: SET, seq: '1', kind: 'lot_rule_set', warning_days: 1, shelf_life_days: 3, reason: 'r',
  actor_id: 'a', decided_at: '2026-10-01T03:00:00Z', recorded_at: '2026-10-01T03:00:00Z', is_current: true, ...over,
});

function fake() {
  const sent: { url: string; method: string; body: unknown }[] = [];
  const fetch: Fetch = async (url, init) => {
    sent.push({ url, method: init?.method ?? 'GET', body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined });
    return new Response(JSON.stringify({ status: 'ok', decision_id: 'd', decisions: [] }), { status: 200 });
  };
  return { sent, fetch };
}
const api = (f: ReturnType<typeof fake>) => createApi({ base: 'https://edge.test/functions/v1', fetch: f.fetch, token: () => 'ab'.repeat(32) });

test('the bounds and the kinds a shelf life is for are 0029\'s', () => {
  assert.match(MIGRATION, new RegExp(`p_warning_days not between 0 and ${MAX_WARNING_DAYS}`));
  assert.match(MIGRATION, new RegExp(`p_shelf_life_days not between 1 and ${MAX_SHELF_LIFE_DAYS}`));
  const kinds = /p_shelf_life_days is not null and v_item\.item_kind not in \(([^)]*)\)/.exec(MIGRATION)!;
  assert.deepEqual([...SHELF_LIFE_KINDS].sort(), [...kinds[1]!.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]!).sort());
});

test('days are whole numbers in range, Arabic-Indic digits read as Latin', () => {
  assert.deepEqual(daysInput('3', 0, 365), { ok: true, value: 3 });
  assert.deepEqual(daysInput('٣', 0, 365), { ok: true, value: 3 });
  assert.deepEqual(daysInput('0', 0, 365), { ok: true, value: 0 });
  for (const bad of ['', '1.5', '-1', '366', 'x', '1e2']) assert.deepEqual(daysInput(bad, 0, 365), { ok: false }, bad);
  assert.deepEqual(daysInput('0', 1, 3650), { ok: false }, 'a shelf life is at least a day');
});

test('CONTROL: a set is stated against the newest decision, the clearing included, and null only where none ever was', () => {
  assert.equal(setStamp([]), null, 'never had a rule');
  assert.equal(setStamp([decision({})]), SET);
  const cleared = [decision({ decision_id: CLEARED, kind: 'lot_rule_cleared', warning_days: null, shelf_life_days: null }),
    decision({ is_current: false })];
  assert.equal(setStamp(cleared), CLEARED, 'set again against the decision that cleared it');
  assert.equal(ruleInForce(cleared), null, 'and no rule is in force');
  assert.equal(ruleInForce([decision({})])?.decision_id, SET);
});

test('CONTROL: a shelf life goes only on what a recipe makes; blank there is none; days go as numbers', () => {
  const ids = { decision_id: NEW };
  const made = setRuleBody(ids, { itemKind: 'semi_finished', warning: '1', shelfLife: '3', history: [], reason: ' r ' });
  assert.deepEqual(made, { ok: true, value: { decision_id: NEW, warning_days: 1, shelf_life_days: 3, expected_decision_id: null, reason: 'r' } });
  const bought = setRuleBody(ids, { itemKind: 'raw_material', warning: '2', shelfLife: '5', history: [decision({})], reason: 'r' });
  assert.ok(bought.ok);
  assert.equal(bought.value.shelf_life_days, null, 'bought: its expiry is on its label, whatever was typed');
  assert.equal(bought.value.expected_decision_id, SET);
  const none = setRuleBody(ids, { itemKind: 'finished_product', warning: '2', shelfLife: ' ', history: [], reason: 'r' });
  assert.ok(none.ok && none.value.shelf_life_days === null);
  assert.deepEqual(setRuleBody(ids, { itemKind: 'semi_finished', warning: '', shelfLife: '', history: [], reason: 'r' }),
    { ok: false, problem: { kind: 'warning' } });
  assert.deepEqual(setRuleBody(ids, { itemKind: 'semi_finished', warning: '1', shelfLife: '0', history: [], reason: 'r' }),
    { ok: false, problem: { kind: 'shelf' } });
  assert.deepEqual(clearRuleBody(ids, decision({}), ' gone '), { decision_id: NEW, expected_decision_id: SET, reason: 'gone' });
});

test('the item is named in the path; no body names a facility or a person', async () => {
  const f = fake();
  await api(f).setLotRule(ITEM, { decision_id: NEW, warning_days: 1, shelf_life_days: null, expected_decision_id: null, reason: 'r' });
  await api(f).clearLotRule(ITEM, { decision_id: NEW, expected_decision_id: SET, reason: 'r' });
  await api(f).lotRuleHistory(null, ITEM);
  assert.deepEqual(f.sent.map((s) => [s.method, new URL(s.url).pathname]), [
    ['POST', `/functions/v1/lots/rules/${ITEM}`], ['POST', `/functions/v1/lots/rules/${ITEM}/clear`], ['GET', `/functions/v1/lots/rules/${ITEM}`],
  ]);
  for (const s of f.sent.filter((x) => x.body !== undefined)) {
    for (const k of Object.keys(s.body as object)) assert.ok(!['facility_id', 'item_id', 'actor_id', 'person_id'].includes(k), k);
  }
  assert.match(EDGE, /THE ITEM IS THE PATH/);
});

test('changes are offered where item changes are, and every 0029 rule refusal is worded in both languages', () => {
  assert.match(DETAIL, /<ItemLotRule ctx=\{ctx\} item=\{item\} canChange=\{canChange\} \/>/);
  assert.match(DETAIL, /const canChange = ctx\.writable && item\.status === 'active'/, 'organisation-wide, as 0029 asks');
  assert.match(SCREEN, /const \[opened\] = useState\(history\)/, 'the stamp is the history the form opened on');
  assert.match(SCREEN, /\{history !== null && form\?\.kind === 'set'/, 'an open form is not unmounted when the item stops being changeable');
  assert.doesNotMatch(SCREEN, /canChange[^?]*form(\?\.kind| === 'set'| === 'clear')/, 'retiring the item must not discard a write in doubt (found in review)');
  assert.match(SCREEN, /ctx\.api\.lotRuleHistory\(ctx\.facilityId, itemId\)/, 'a lost write is settled by reading the history');
  const raised = [...new Set([...MIGRATION.matchAll(/constraint = '(lot_rule_[a-z_]+)'/g)].map((m) => m[1]!))]
    .filter((c) => !['lot_rule_decision_pkey', 'lot_rule_fixed', 'lot_rule_never_deleted'].includes(c));
  const generic = failureMessage('en', { ok: false, http: 422, status: 'refused', message: 'm', constraint: null, detail: null, field: null }).text;
  for (const c of raised) {
    for (const lang of ['en', 'ar'] as const) {
      const m = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: c, detail: null, field: null });
      assert.notEqual(m.text, lang === 'en' ? generic : '', `${c} (${lang})`);
    }
  }
  for (const k of ['lot_rule', 'lot_rule_none', 'lot_rule_set', 'lot_rule_change', 'lot_rule_clear', 'lot_rule_hint']) {
    assert.notEqual(asKey(k), null, k);
  }
});
