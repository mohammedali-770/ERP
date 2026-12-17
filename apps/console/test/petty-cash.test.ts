import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createApi, type Fetch, type PettyCashBox } from '../src/api.ts';
import { failureMessage } from '../src/messages.ts';
import { NAVIGATION } from '../src/navigation.ts';
import {
  BOX_CODE, boxActions, boxCodeInput, boxHoldsDecision, boxHoldsSpend, boxHoldsTopUp, decideBoxBody, decideTopUpBody,
  MAX_BOX_NAME, MAX_DESCRIPTION, MAX_PETTY_CASH_MINOR, MAX_TOP_UP_REFERENCE, monthStart, NO_PETTY_CASH_RIGHTS,
  pettyAmountInput, proposeBoxBody, readyReceipts, RECEIPTS_MAX, SPEND_DAYS_BACK, spendBody, spendDayIn, spendRoom,
  spendsFrom, spentTotal, TOP_UP_WAYS, topUpActions, voidsSpend, type PettyCashRights,
} from '../src/petty-cash.ts';
import { formatRoute, navIdOf, parseRoute } from '../src/route.ts';
import { STRINGS } from '../src/i18n.ts';

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const MIGRATION = read('supabase/migrations/20261218002000_petty_cash.sql');
const SCREEN = read('apps/console/src/screens/PettyCash.tsx');

const D = '01936f00-0000-7000-8000-0000000f2001';
const B = '01936f00-0000-7000-8000-0000000f2051';
const U = '01936f00-0000-7000-8000-0000000f2061';
const S = '01936f00-0000-7000-8000-0000000f2071';
const BR = '01936f00-0000-7000-8000-000000000401';
const CAT = '01936f00-0000-7000-8000-0000000f5621';
const CC = '01936f00-0000-7000-8000-0000000f5641';
const KEEPER = '01936f00-0000-7000-8000-000000000901';
const ACCOUNTANT = '01936f00-0000-7000-8000-000000000907';
const CFO = '01936f00-0000-7000-8000-000000000950';

const ACCOUNTANT_RIGHTS: PettyCashRights = { ...NO_PETTY_CASH_RIGHTS, holds: true, manages: true, proposes: true };
const CFO_RIGHTS: PettyCashRights = { ...NO_PETTY_CASH_RIGHTS, holds: true, manages: true, approves: true };
const ADMIN_RIGHTS: PettyCashRights = { ...ACCOUNTANT_RIGHTS, approves: true };
const KEEPER_RIGHTS: PettyCashRights = { ...NO_PETTY_CASH_RIGHTS, holds: true, readsHere: true, keeps: true };

const box = (over: Partial<PettyCashBox> = {}): PettyCashBox => ({
  box_id: B, facility_id: BR, facility_code: 'BR-001', code: 'PC-BR001', name: 'Branch box', keeper_id: KEEPER,
  keeper_name_en: 'Keeper', keeper_name_ar: 'أمين', float_minor: 100_000, cap_minor: 20_000, balance_minor: 60_000,
  proposed_keeper_id: null, proposed_float_minor: null, proposed_cap_minor: null, proposed_by: null, status: 'active',
  standing_top_up_id: null, standing_top_up_state: null, standing_top_up_minor: null, as_of_decision_id: D, ...over,
});

test('figures are typed in riyals and read by their digits into whole halalas, more than nothing, within 0220\'s cap', () => {
  assert.match(MIGRATION, new RegExp(`float_minor between 1 and ${MAX_PETTY_CASH_MINOR}`), '0220\'s own cap');
  assert.match(MIGRATION, new RegExp(`amount_minor between 1 and ${MAX_PETTY_CASH_MINOR}`), 'a spend\'s too');
  assert.deepEqual(pettyAmountInput(' 500 '), { ok: true, value: 50_000 });
  assert.deepEqual(pettyAmountInput('0.29'), { ok: true, value: 29 }, 'never 28, as a float would');
  assert.deepEqual(pettyAmountInput('١٢٫٥'), { ok: true, value: 1_250 }, 'Arabic-Indic digits and separator');
  for (const bad of ['', '0', '0.00', '-1', '1,500', '1.234', '1e3', 'abc', '100000000000.01']) {
    assert.deepEqual(pettyAmountInput(bad), { ok: false }, bad);
  }
  assert.deepEqual(pettyAmountInput('100000000000'), { ok: true, value: Number(MAX_PETTY_CASH_MINOR) }, 'the cap itself');
});

test('a code, a name, a description and a reference are held to 0220\'s bounds, read from the migration', () => {
  assert.ok(MIGRATION.includes(`code ~ '${BOX_CODE.source}'`), 'the code pattern is 0220\'s');
  assert.match(MIGRATION, new RegExp(`length\\(name\\) between 1 and ${MAX_BOX_NAME}|char_length\\(name\\) <= ${MAX_BOX_NAME}|${MAX_BOX_NAME}`));
  assert.match(MIGRATION, new RegExp(String(MAX_DESCRIPTION)));
  assert.match(MIGRATION, new RegExp(String(MAX_TOP_UP_REFERENCE)));
  assert.match(MIGRATION, new RegExp(`petty_cash_today\\(\\) - ${SPEND_DAYS_BACK}`), 'the 92 days are 0220\'s');
  assert.match(MIGRATION, new RegExp(`between 1 and ${RECEIPTS_MAX}`), 'one to three receipts');
  for (const way of TOP_UP_WAYS) assert.ok(MIGRATION.includes(`'${way}'`), way);
  assert.equal(boxCodeInput(' pc-br001 '), 'PC-BR001');
  assert.equal(boxCodeInput('-PC'), null);
  assert.equal(boxCodeInput('A'.repeat(21)), null);
});

test('the accountant proposes, the CFO approves what someone else proposed, and the keeper spends at their own box', () => {
  const waiting = box({ proposed_keeper_id: KEEPER, proposed_float_minor: 100_000, proposed_cap_minor: 20_000, proposed_by: ACCOUNTANT });
  assert.deepEqual(boxActions(box(), ACCOUNTANT, ACCOUNTANT_RIGHTS), ['propose', 'top_up']);
  assert.deepEqual(boxActions(box(), CFO, CFO_RIGHTS), [], 'the CFO proposes and raises nothing');
  assert.deepEqual(boxActions(waiting, CFO, CFO_RIGHTS), ['approve', 'reject']);
  assert.deepEqual(boxActions(waiting, ACCOUNTANT, ADMIN_RIGHTS), ['withdraw', 'top_up'], 'never approve what you proposed');
  assert.deepEqual(boxActions(box({ balance_minor: 100_000 }), ACCOUNTANT, ACCOUNTANT_RIGHTS), ['propose'], 'full: no top-up');
  assert.deepEqual(boxActions(box({ standing_top_up_id: U }), ACCOUNTANT, ACCOUNTANT_RIGHTS), ['propose'], 'one top-up at a time');
  assert.deepEqual(boxActions(box({ balance_minor: 0 }), ACCOUNTANT, ACCOUNTANT_RIGHTS), ['propose', 'top_up', 'retire'], 'retired only empty');
  assert.deepEqual(boxActions(box({ status: 'retired', balance_minor: 0 }), ACCOUNTANT, ADMIN_RIGHTS), [], 'a retired box takes nothing');
  assert.deepEqual(topUpActions({ state: 'requested', requested_by: ACCOUNTANT }, CFO, CFO_RIGHTS), ['approve', 'reject']);
  assert.deepEqual(topUpActions({ state: 'requested', requested_by: ACCOUNTANT }, ACCOUNTANT, ADMIN_RIGHTS), ['cancel']);
  assert.deepEqual(topUpActions({ state: 'approved', requested_by: ACCOUNTANT }, ACCOUNTANT, ACCOUNTANT_RIGHTS), ['handed-over', 'cancel']);
  assert.deepEqual(topUpActions({ state: 'handed_over', requested_by: ACCOUNTANT }, ACCOUNTANT, ADMIN_RIGHTS), []);
  assert.equal(spendsFrom(box(), KEEPER, BR, KEEPER_RIGHTS), true);
  assert.equal(spendsFrom(box(), ACCOUNTANT, BR, KEEPER_RIGHTS), false, 'only its keeper');
  assert.equal(spendsFrom(box(), KEEPER, null, KEEPER_RIGHTS), false, 'only at its facility');
  assert.equal(spendsFrom(box({ float_minor: null, keeper_id: null }), KEEPER, BR, KEEPER_RIGHTS), false, 'not before it is approved');
  assert.equal(voidsSpend({ voided: false }, ACCOUNTANT_RIGHTS), true);
  assert.equal(voidsSpend({ voided: false }, KEEPER_RIGHTS), false, 'the keeper voids nothing');
  assert.equal(voidsSpend({ voided: true }, ACCOUNTANT_RIGHTS), false, 'once');
});

test('a spend takes no more than the cap nor than the box holds, on a day within 92 days, totalled in BigInt', () => {
  assert.equal(spendRoom(box()), 20_000);
  assert.equal(spendRoom(box({ balance_minor: 5_000 })), 5_000);
  assert.equal(spendRoom(box({ cap_minor: null })), 0);
  assert.equal(spendDayIn('2026-12-17', '2026-12-17'), true);
  assert.equal(spendDayIn('2026-12-18', '2026-12-17'), false, 'not after today');
  assert.equal(spendDayIn('2026-09-16', '2026-12-17'), true, '92 days back');
  assert.equal(spendDayIn('2026-09-15', '2026-12-17'), false, 'not 93');
  assert.equal(spendDayIn('2026-02-30', '2026-12-17'), false, 'off the calendar');
  assert.equal(monthStart('2026-12-17'), '2026-12-01');
  assert.equal(spentTotal([{ amount_minor: 1_500, voided: false }, { amount_minor: 900, voided: true }, { amount_minor: 29, voided: false }]), 1_529);
  const ok = { ok: true as const, contentType: 'image/jpeg' as const, base64: 'AA==', bytes: 1 };
  assert.equal(readyReceipts([ok, { ok: false, problem: 'not_an_image' } as never, ok, ok, ok]).length, RECEIPTS_MAX);
});

test('every body states what 0220 asks, its place as box_facility_id, and a reason left empty is null', () => {
  assert.deepEqual(proposeBoxBody({ decision_id: D, box_id: B }, {
    facilityId: BR, code: 'PC-BR001', name: ' Branch box ', keeperId: KEEPER, floatMinor: 100_000, capMinor: 20_000, reason: ' ',
  }, null), {
    decision_id: D, box_id: B, box_facility_id: BR, code: 'PC-BR001', name: 'Branch box', keeper_id: KEEPER,
    float_minor: 100_000, cap_minor: 20_000, expected_decision_id: null, reason: null,
  });
  assert.deepEqual(decideBoxBody({ decision_id: D }, ' Too much. ', B), { decision_id: D, expected_decision_id: B, reason: 'Too much.' });
  const photo = { ok: true as const, contentType: 'image/webp' as const, base64: 'UklG', bytes: 3 };
  assert.deepEqual(spendBody({ spend_id: S }, {
    boxId: B, amountMinor: 1_500, spentOn: '2026-12-17', expenseCategoryId: CAT, costCentreId: CC, description: ' Cleaning ', photos: [photo],
  }), {
    spend_id: S, box_id: B, amount_minor: 1_500, spent_on: '2026-12-17', expense_category_id: CAT, cost_centre_id: CC,
    description: 'Cleaning', photos: [{ content_type: 'image/webp', content_base64: 'UklG' }],
  });
  const f = { reason: '', handedOn: '2026-12-17', way: 'cash' as const, reference: '' };
  assert.deepEqual(decideTopUpBody({ decision_id: D }, 'approve', f), { decision_id: D, reason: null }, 'only a hand-over states a day');
  assert.deepEqual(decideTopUpBody({ decision_id: D }, 'handed-over', f),
    { decision_id: D, handed_on: '2026-12-17', way: 'cash', reference: null, reason: null });
  assert.equal(boxHoldsDecision({ as_of_decision_id: D }, D), true);
  assert.equal(boxHoldsDecision({ history: [] } as never, D), false);
  assert.equal(boxHoldsSpend({ spends: [{ spend_id: S, voided: false }] } as never, S), true);
  assert.equal(boxHoldsSpend({ spends: [{ spend_id: S, voided: false }] } as never, S, true), false, 'a voiding not yet taken');
  assert.equal(boxHoldsTopUp({ top_ups: [{ top_up_id: U, as_of_decision_id: D }] } as never, U, D), true);
  // Whoever approves sees who will hold the cash (Codex on #199): the proposal names its keeper.
  assert.match(SCREEN, /personName\(lang, page\.proposed_keeper_id, page\.proposed_keeper_name_en, page\.proposed_keeper_name_ar\)/);
  assert.match(SCREEN, /personName\(lang, h\.keeper_id, h\.keeper_name_en, h\.keeper_name_ar\)/, 'and the history its keepers');
  assert.doesNotMatch(SCREEN, /actor_id|[^_]facility_id:|setInterval|setTimeout/, 'no body names an actor or facility_id, and no timer');
});

test('the page has its own menu entry and routes, and the calls go to their own paths', async () => {
  for (const r of [{ screen: 'petty_cash' } as const, { screen: 'petty_cash_box', boxId: B } as const]) {
    assert.deepEqual(parseRoute(formatRoute(r)), r);
    assert.equal(navIdOf(r), 'petty_cash');
  }
  const entry = NAVIGATION.flatMap((g) => g.items).find((i) => i.id === 'petty_cash');
  assert.ok(entry !== undefined && entry.capability === 'finance.petty_cash' && entry.action === 'read');
  assert.notEqual((entry as { planned?: boolean }).planned, true, 'no longer planned');
  const sent: string[] = [];
  const fetch: Fetch = async (url, init) => {
    sent.push(`${init?.method ?? 'GET'} ${url.replace('https://edge.test/functions/v1', '')}`);
    return new Response(JSON.stringify({ status: 'ok', decision_id: 'd', spend_id: 's', boxes: [], box: {}, keepers: [], lists: [], top_ups: [], photos: [], photo: {} }), { status: 200 });
  };
  const api = createApi({ base: 'https://edge.test/functions/v1', fetch, token: () => 'ab'.repeat(32) });
  const decide = { decision_id: D, expected_decision_id: D, reason: null };
  await api.pettyCashBoxes(null);
  await api.pettyCashBoxes(BR);
  await api.pettyCashBox(B, '2026-12-01');
  await api.pettyCashKeepers(BR);
  await api.pettyCashSpendLists(B);
  await api.pettyCashTopUps();
  await api.pettyCashReceipts(S);
  await api.pettyCashReceipt(S, 2);
  await api.decidePettyCashBox({ boxId: B, decision: 'approve' }, decide);
  await api.decidePettyCashBox({ boxId: B, decision: 'retire' }, decide);
  await api.voidPettyCashSpend(S, { reason: 'Wrong box' });
  await api.decidePettyCashTopUp({ topUpId: U, decision: 'handed-over' }, { decision_id: D, reason: null });
  assert.deepEqual(sent, [
    'GET /payment-requests/petty-cash/boxes', `GET /payment-requests/petty-cash/boxes/at/${BR}`,
    `GET /payment-requests/petty-cash/boxes/${B}?from=2026-12-01`, `GET /payment-requests/petty-cash/keepers/${BR}`,
    `GET /payment-requests/petty-cash/boxes/${B}/spend-lists`, 'GET /payment-requests/petty-cash/top-ups',
    `GET /payment-requests/petty-cash/spends/${S}/photos`, `GET /payment-requests/petty-cash/spends/${S}/photos/2`,
    `POST /payment-requests/petty-cash/boxes/${B}/approve`, `POST /payment-requests/petty-cash/boxes/${B}/retire`,
    `POST /payment-requests/petty-cash/spends/${S}/void`, `POST /payment-requests/petty-cash/top-ups/${U}/handed-over`,
  ]);
});

test('every constraint 0220 raises is worded in both languages, and its retry keys and guards are not', () => {
  const quiet = new Set(['petty_cash_box_decision_pkey', 'petty_cash_top_up_decision_pkey', 'petty_cash_spend_pkey',
    'petty_cash_spend_void_pkey', 'petty_cash_box_fixed', 'petty_cash_box_never_deleted', 'petty_cash_top_up_fixed',
    'petty_cash_top_up_never_deleted', 'petty_cash_record_is_fixed', 'petty_cash_record_is_kept']);
  const raised = [...new Set([...MIGRATION.matchAll(/constraint = '(petty_cash\w*)'/g)].map((m) => m[1]!))].filter((c) => !quiet.has(c));
  assert.ok(raised.length >= 35, raised.join(', '));
  for (const lang of ['en', 'ar'] as const) {
    const generic = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: null, detail: null, field: null }).text;
    for (const c of raised) {
      const m = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: c, detail: null, field: null });
      assert.notEqual(m.text, generic, `${lang}: ${c}`);
    }
  }
  const messages = read('apps/console/src/messages.ts');
  for (const k of ['petty_cash_box_decision_pkey', 'petty_cash_spend_pkey', 'petty_cash_spend_void_pkey', 'petty_cash_top_up_decision_pkey']) {
    assert.doesNotMatch(messages, new RegExp(`${k}:`), `${k}: a native collision is no "already saved"`);
  }
  // Every box decision kind 0220 records has words in the history.
  for (const kind of ['box_proposed', 'box_approved', 'box_rejected', 'box_withdrawn', 'box_retired']) {
    assert.ok(MIGRATION.includes(`'${kind}'`), kind);
    for (const lang of ['en', 'ar'] as const) assert.ok((STRINGS[lang] as Record<string, string>)[`pc_kind_${kind}`], `${lang}: ${kind}`);
  }
});
