import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PEEK_LISTS, PEEK_MIN_WIDTH, peekList } from '../src/peek.ts';
import { formatRoute, parseRoute, type Route } from '../src/route.ts';
import { STRINGS } from '../src/i18n.ts';

const ID = '0f0e0d0c-0b0a-4908-8706-050403020100';

test('a record opens beside its list on a wide window, and is its own page on a narrow one', () => {
  const item = parseRoute(`#items/${ID}`);
  assert.equal(item.screen, 'item');
  assert.deepEqual(peekList(item, PEEK_MIN_WIDTH), { screen: 'items' });
  assert.equal(peekList(item, PEEK_MIN_WIDTH - 1), null);
});

test('every list a record opens beside is a page of its own address, with nothing more to name', () => {
  for (const [record, list] of Object.entries(PEEK_LISTS)) {
    const route = { screen: list } as Route;
    const hash = formatRoute(route);
    assert.deepEqual(parseRoute(hash), route, `${record} opens beside ${list}, at ${hash}`);
  }
});

test('a new record, an edit or an import is never shown beside a list', () => {
  for (const hash of ['#items/new', `#items/${ID}/edit`, '#items/import', '#suppliers/new', `#suppliers/${ID}/edit`]) {
    const route = parseRoute(hash);
    assert.notEqual(route.screen, 'unknown', hash);
    assert.equal(peekList(route, 4000), null, hash);
  }
});

test('the list keeps its place in the tree, and the panel holds no timer and is worded in both languages', () => {
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /route=\{peekOf \?\? route\}/, 'the list is the same element whether or not a record is open beside it');
  assert.match(app, /<PeekPanel /);
  const panel = readFileSync(new URL('../src/screens/Peek.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(panel, /setTimeout|setInterval/);
  for (const key of ['peek_label', 'peek_close'] as const) {
    assert.ok(STRINGS.en[key].trim() !== '' && STRINGS.ar[key].trim() !== '', key);
  }
});
