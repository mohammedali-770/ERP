import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createApi, type Fetch, type HomeCard } from '../src/api.ts';
import { CARD_VIEWS, cardsInOrder, HOME_CARD_KEYS, homeMonth, needsAttention } from '../src/home.ts';
import { STRINGS, type Key } from '../src/i18n.ts';
import { parseRoute } from '../src/route.ts';
import { HOME_CARDS as EDGE_CARDS } from '../../../supabase/functions/_shared/home-db.ts';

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

test('CONTROL: the home is asked on the person\'s doing, never on a timer that would hold the session open', () => {
  for (const [name, source] of [['Home.tsx', SCREEN], ['home.ts', LOGIC]] as const) {
    assert.doesNotMatch(source, /setInterval|setTimeout|requestAnimationFrame/, `${name}: every request moves the session's idle clock (0014)`);
  }
  assert.match(SCREEN, /homeMonth\(new Date\(\)\)/, 'the month is read off the clock when asked');
  assert.match(APP, /<Home ctx=\{ctx\} \/>/, 'the home route shows the home');
});

test('the menu leads back to the home from every page', () => {
  assert.match(APP, /<nav className="menu"[^>]*>\s*<ul>\s*<li>\s*<a href="#" aria-current=\{route\.screen === 'home' \? 'page' : undefined\}>\{t\(lang, 'home'\)\}<\/a>/,
    'the first entry of the menu is Home, marked while it is shown');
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
