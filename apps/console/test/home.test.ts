import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createApi, type Fetch, type HomeCard } from '../src/api.ts';
import {
  asksFigures, CARD_VIEWS, cardsInOrder, change, FIGURE_KEYS, FIGURE_VIEWS, figuresInOrder, HOME_CARD_KEYS, homeMonth,
  needsAttention, periodDays,
} from '../src/home.ts';
import type { ManagementFigure } from '../src/api.ts';
import { STRINGS, type Key } from '../src/i18n.ts';
import { parseRoute } from '../src/route.ts';
import { HOME_CARDS as EDGE_CARDS, MANAGEMENT_FIGURES as EDGE_FIGURES } from '../../../supabase/functions/_shared/home-db.ts';

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const MIGRATION = read('supabase/migrations/20261216001900_home_cards.sql');
const LOGIC = read('apps/console/src/home.ts');
const SCREEN = read('apps/console/src/screens/Home.tsx');
const APP = read('apps/console/src/App.tsx');
const WAREHOUSE = '01936f00-0000-7000-8000-000000000403';
const ADMIN = '01936f00-0000-7000-8000-000000000900';

function fake(answer: unknown = { status: 'ok', cards: [] }) {
  const sent: { url: string; method: string; body: unknown }[] = [];
  const fetch: Fetch = async (url, init) => {
    sent.push({ url, method: init?.method ?? 'GET', body: init?.body });
    return new Response(JSON.stringify(answer), { status: 200 });
  };
  return { sent, fetch };
}
const api = (f: ReturnType<typeof fake>) => createApi({ base: 'https://edge.test/functions/v1', fetch: f.fetch, token: () => 'ab'.repeat(32) });

const card = (key: HomeCard['card'], total: number, value: number | null = null): HomeCard =>
  ({ card: key, total, oldest_at: null, value_minor: value, currency: value === null ? null : 'SAR' });

test('the console knows the cards the edge knows, in the same order, which the edge reads from 0037', () => {
  assert.deepEqual([...HOME_CARD_KEYS], [...EDGE_CARDS]);
  assert.deepEqual(Object.keys(CARD_VIEWS).sort(), [...HOME_CARD_KEYS].sort(), 'every card is worded and linked');
});

test('CONTROL: the cards the edge knows are 0037\'s, in its order, read from the migration', () => {
  const body = MIGRATION.slice(MIGRATION.indexOf('create or replace function erp.home_cards'));
  const answered = [...body.matchAll(/'((?:branch_orders|purchase_orders|lots)_)' \|\| s\.state|\((\d), '([a-z]+)'\)|select '([a-z_]+)'::text/g)];
  const cards: string[] = [];
  let prefix = '';
  for (const m of answered) {
    if (m[1] !== undefined) { prefix = m[1]; continue; }
    if (m[3] !== undefined) { cards.push(prefix + m[3]); continue; }
    cards.push(m[4]!);
  }
  assert.deepEqual(cards, [...EDGE_CARDS]);
});

test('every card opens a page the console has, and is worded in both languages', () => {
  for (const key of HOME_CARD_KEYS) {
    const view = CARD_VIEWS[key];
    assert.notEqual(parseRoute(view.href).screen, 'unknown', `${key}: ${view.href}`);
    assert.notEqual(parseRoute(view.href).screen, 'home', `${key} opens a list, not the home`);
    for (const k of [view.title, view.hint] as Key[]) {
      for (const lang of ['en', 'ar'] as const) assert.ok(STRINGS[lang][k].trim().length > 0, `${lang} ${k}`);
    }
  }
});

test('CONTROL: the month is Riyadh\'s first day, never UTC\'s', () => {
  assert.equal(homeMonth(new Date('2026-11-30T21:30:00Z')), '2026-12-01', '00:30 on 1 December in Riyadh');
  assert.equal(homeMonth(new Date('2026-11-30T20:59:00Z')), '2026-11-01', 'still November in Riyadh');
  assert.equal(homeMonth(new Date('2026-12-31T21:00:00Z')), '2027-01-01', 'a new year');
});

test('the home asks once, as GET, naming where and the month, and never a person', async () => {
  const f = fake({ status: 'ok', cards: [card('stock_low', 2)] });
  const answer = await api(f).homeCards({ facilityId: WAREHOUSE, month: '2026-12-01' });
  assert.ok(answer.ok);
  assert.deepEqual(answer.value, [card('stock_low', 2)]);
  assert.equal(f.sent.length, 1);
  assert.equal(f.sent[0]!.method, 'GET');
  assert.equal(f.sent[0]!.url, `https://edge.test/functions/v1/home?facility_id=${WAREHOUSE}&month=2026-12-01`);
  assert.equal(f.sent[0]!.body, undefined);
  const org = fake();
  await api(org).homeCards({ facilityId: null, month: null });
  assert.equal(org.sent[0]!.url, 'https://edge.test/functions/v1/home', 'organisation-wide and no month: nothing named');
  assert.doesNotMatch(SCREEN + LOGIC, new RegExp(`${ADMIN}|actor|person_id`), 'no actor is named');
});

test('CONTROL: the home is asked on the person\'s doing and on the one refresh tick, never on a timer of its own', () => {
  for (const [name, source] of [['Home.tsx', SCREEN], ['home.ts', LOGIC]] as const) {
    assert.doesNotMatch(source, /setInterval|setTimeout|requestAnimationFrame/, `${name}: the refresh tick is the one timer (refresh.test.ts)`);
  }
  assert.equal([...SCREEN.matchAll(/\[api, facilityId, asked, ctx\.refreshTick\]/g)].length, 2, 'cards and figures read again on the tick');
  assert.match(SCREEN, /if \(!quiet\) \{\s+setCards\(null\);/, 'quietly, keeping the cards shown');
  assert.match(SCREEN, /homeMonth\(new Date\(\)\)/, 'the month is read off the clock when asked');
  assert.match(APP, /<Home ctx=\{ctx\} \/>/, 'the home route shows the home');
});

test('the logo in the top bar leads back to the home from every page, where the launcher holds the cards', () => {
  // The launcher (Spicy Meal merge plan, Phase A, 2026-12-17): no sidebar; the logo is the way home,
  // marked while the home is shown, and the home's cards sit under the application tiles.
  assert.match(APP, /<a className="hud-logo" href="#" aria-current=\{route\.screen === 'home' \? 'page' : undefined\}/,
    'the logo links home, marked while it is shown');
  assert.match(APP, /<Launcher [\s\S]*?>\s*\{screen\}\s*<\/Launcher>/, 'the home route draws the launcher around the cards');
});

test('cards keep 0037\'s order, and one the console does not know is dropped, never drawn blank', () => {
  const unknown = { card: 'payroll_due', total: 9, oldest_at: null, value_minor: null, currency: null } as unknown as HomeCard;
  assert.deepEqual(cardsInOrder([card('items_unorderable', 1), unknown, card('branch_orders_pending', 0)]).map((c) => c.card),
    ['branch_orders_pending', 'items_unorderable']);
});

test('work waiting is marked only where something is counted, and receipts or batches are never "waiting"', () => {
  assert.equal(needsAttention(card('stock_low', 1)), true);
  assert.equal(needsAttention(card('stock_low', 0)), false, 'nought is nothing waiting');
  assert.equal(needsAttention(card('branch_orders_received', 4, 120000)), false);
  assert.equal(needsAttention(card('production_today', 3)), false);
  assert.equal(needsAttention(card('branch_orders_placed_today', 2, 80000)), false, 'orders placed today are news, not work');
  assert.equal(needsAttention(card('items_unsupplied', 5)), true);
});

// --- the dashboard (0044, ADR-0053, gap 44) -------------------------------------------

const FIGURES_MIGRATION = read('supabase/migrations/20261216004400_management_figures.sql');

test('CONTROL: the console and the edge know 0044\'s figures, in the order it answers them, read from the migration', () => {
  const answered = [...FIGURES_MIGRATION.matchAll(/return query select '([a-z_]+)'::text/g)].map((m) => m[1]);
  assert.deepEqual(answered, ['sales', 'branch_orders_received', 'purchases', 'losses', 'stock_value']);
  assert.deepEqual([...FIGURE_KEYS], answered);
  assert.deepEqual([...EDGE_FIGURES], answered);
  for (const key of FIGURE_KEYS) {
    const view = FIGURE_VIEWS[key];
    assert.notEqual(parseRoute(view.href).screen, 'unknown', `${key}: ${view.href}`);
    for (const lang of ['en', 'ar'] as const) assert.ok(STRINGS[lang][view.title].trim().length > 0, `${lang} ${view.title}`);
  }
  for (const k of ['home_figures', 'home_figures_hint', 'home_figure', 'home_figure_this', 'home_figure_last', 'home_figure_change',
    'home_figure_no_change', 'home_figure_new', 'home_figure_partial'] as Key[]) {
    for (const lang of ['en', 'ar'] as const) assert.ok(STRINGS[lang][k].trim().length > 0, `${lang} ${k}`);
  }
});

test('the figures are asked as GET for the day stated, never a facility or a person, and only organisation-wide', async () => {
  const f = fake({ status: 'ok', figures: [] });
  await api(f).managementFigures('2026-12-16');
  assert.deepEqual(f.sent.map((x) => [x.method, x.url, x.body]), [['GET', 'https://edge.test/functions/v1/home/figures?day=2026-12-16', undefined]]);
  assert.equal(asksFigures(null), true);
  assert.equal(asksFigures(WAREHOUSE), false, 'an organisation total would read as the facility\'s');
  assert.match(SCREEN, /managementFigures\(riyadhToday\(new Date\(\)\)\)/, 'Riyadh\'s today, never UTC\'s');
});

test('CONTROL: a change is whole percent from BigInt, half away from nought; nothing last month is said, not divided by', () => {
  assert.deepEqual(change(150, 100), { kind: 'percent', percent: '+50%' });
  assert.deepEqual(change(50, 100), { kind: 'percent', percent: '-50%' });
  assert.deepEqual(change(1005, 1000), { kind: 'percent', percent: '+1%' }, '0.5 rounds away from nought');
  assert.deepEqual(change(995, 1000), { kind: 'percent', percent: '-1%' });
  assert.deepEqual(change(1004, 1000), { kind: 'percent', percent: '+0%' });
  assert.deepEqual(change(100, 100), { kind: 'same' });
  assert.deepEqual(change(100, 0), { kind: 'new' });
  assert.deepEqual(change(9007199254740991, 9007199254740990), { kind: 'percent', percent: '+0%' }, 'no float near 2^53');
  assert.deepEqual(change(-50, -100), { kind: 'percent', percent: '+50%' }, 'a negative loss compares by its size');
});

test('a period is said by its first and last day; figures keep 0044\'s order, an unknown one dropped', () => {
  assert.deepEqual(periodDays('2026-02-01', '2026-03-01'), { first: '2026-02-01', last: '2026-02-28' });
  assert.deepEqual(periodDays('2026-12-01', '2026-12-17'), { first: '2026-12-01', last: '2026-12-16' });
  const fig = (figure: string): ManagementFigure => ({
    figure: figure as ManagementFigure['figure'], this_minor: 1, last_minor: 0, partial: false,
    this_from: '2026-12-01', this_to: '2026-12-17', last_from: '2026-11-01', last_to: '2026-11-17', currency: 'SAR',
  });
  assert.deepEqual(figuresInOrder([fig('losses'), fig('profit'), fig('sales')]).map((x) => x.figure), ['sales', 'losses']);
});
