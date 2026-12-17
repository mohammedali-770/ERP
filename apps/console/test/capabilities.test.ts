import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { CapabilitySwitchRow } from '../src/api.ts';
import { STRINGS } from '../src/i18n.ts';
import type { Viewer } from '../src/navigation.ts';
import {
  blockers, CAPABILITY_KEY, capabilitiesRights, REASON_MAX, stampAt, stateAt, STATES, statesOffered, switchBody, switchGroups,
} from '../src/capabilities.ts';
import { failureMessage } from '../src/messages.ts';
import { formatRoute, navIdOf, parseRoute } from '../src/route.ts';

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const REGISTRY = read('supabase/migrations/20261001000100_capability_registry.sql');
const MIGRATION = read('supabase/migrations/20261217006200_capability_switches.sql');
const EDGE = read('supabase/functions/_shared/capabilities.ts');
const SCREEN = read('apps/console/src/screens/Capabilities.tsx');

const WH = '01936f00-0000-7000-8000-000000000403';
const FA = '01936f00-0000-7000-8000-000000000404';
const D0 = '01936f00-0000-7000-8000-0000000fe010';
const D1 = '01936f00-0000-7000-8000-0000000fe011';

const row = (key: string, over: Partial<CapabilitySwitchRow> = {}): CapabilitySwitchRow => ({
  capability_key: key, name_en: key, name_ar: key, protected: false, requirement_refs: [], state: 'hidden',
  decision_id: null, facilities: [], depends_on: [], needed_by: [], ...over,
});
const viewer = (permissions: string[], preview = false): Viewer => ({
  states: new Map([['platform.capability_admin', 'enabled']]), permissions: new Set(permissions), preview,
});

test('the states are 0010\'s, the key the edge\'s, and the reason the edge\'s bound', () => {
  assert.ok(REGISTRY.includes(`check (state in (${STATES.map((s) => `'${s}'`).join(',')}))`), 'the five states');
  assert.ok(MIGRATION.includes(`p_state not in (${STATES.map((s) => `'${s}'`).join(', ')})`), 'which 0172 asks too');
  assert.ok(EDGE.includes(`CAPABILITY_KEY = /${CAPABILITY_KEY.source}/`), 'the key pattern is the edge\'s');
  assert.ok(EDGE.includes(`text(b, 'reason', ${REASON_MAX})`), 'and the reason bound');
});

test('the page is capability administration\'s: read to see, write to switch, never in a preview', () => {
  assert.deepEqual(capabilitiesRights(viewer([])), { sees: false, writes: false });
  assert.deepEqual(capabilitiesRights(viewer(['platform.capability_admin:read'])), { sees: true, writes: false });
  assert.deepEqual(capabilitiesRights(viewer(['platform.capability_admin:read', 'platform.capability_admin:write'])),
    { sees: true, writes: true });
  assert.deepEqual(capabilitiesRights(viewer(['platform.capability_admin:read', 'platform.capability_admin:write'], true)),
    { sees: true, writes: false }, 'CONTROL: a preview switches nothing');
});

test('a switch states where and the stamp read at that scope, null where it never had one', () => {
  const r = row('inventory.stock', {
    state: 'pilot', decision_id: D0, facilities: [{ facility_id: WH, code: 'WH-001', name_en: 'W', name_ar: 'W', state: 'hidden', decision_id: D1 }],
  });
  assert.equal(stampAt(r, null), D0);
  assert.equal(stampAt(r, WH), D1);
  assert.equal(stampAt(r, FA), null, 'CONTROL: a facility with no own decision states none, never the organisation\'s');
  assert.equal(stateAt(r, WH), 'hidden');
  assert.equal(stateAt(r, FA), 'pilot', 'a facility with none reads the organisation\'s');
  assert.deepEqual(switchBody({ decision_id: D1 }, r, { facilityId: FA, state: 'enabled', reason: 'r' }),
    { decision_id: D1, facility_id: FA, state: 'enabled', expected_decision_id: null, reason: 'r' });
  assert.deepEqual(switchBody({ decision_id: D1 }, r, { facilityId: null, state: 'enabled', reason: 'r' }),
    { decision_id: D1, facility_id: null, state: 'enabled', expected_decision_id: D0, reason: 'r' });
});

test('the state in force is not offered again, and a protected capability is offered only on', () => {
  assert.deepEqual(statesOffered(row('hr.payroll'), null), ['pilot', 'enabled', 'read_only', 'withdrawn']);
  const r = row('inventory.stock', { state: 'pilot', decision_id: D0 });
  assert.deepEqual(statesOffered(r, WH), [...STATES], 'a facility with no own decision may state any');
  assert.deepEqual(statesOffered(row('platform.capability_admin', { protected: true, state: 'enabled', decision_id: D0 }), null), []);
  assert.deepEqual(statesOffered(row('platform.capability_admin', { protected: true, state: 'enabled', decision_id: D0 }), WH), ['enabled']);
});

test('CAP-P07 is said before sending: what it needs closed, or what needs it open, at that scope', () => {
  const stock = row('inventory.stock', { state: 'hidden', needed_by: ['factory.production'] });
  const production = row('factory.production', { state: 'hidden', depends_on: ['inventory.stock'] });
  assert.deepEqual(blockers([stock, production], production, null, 'pilot'), ['inventory.stock']);
  const open = { ...stock, state: 'enabled' };
  assert.deepEqual(blockers([open, production], production, null, 'pilot'), []);
  const productionOn = { ...production, state: 'pilot' };
  assert.deepEqual(blockers([open, productionOn], open, null, 'read_only'), ['factory.production']);
  assert.deepEqual(blockers([open, productionOn], open, null, 'enabled'), [], 'opening never waits on what needs it');
});

test('capabilities are grouped by module, in key order', () => {
  assert.deepEqual(switchGroups([row('inventory.stock'), row('factory.production'), row('inventory.items')])
    .map((g) => [g.group, g.rows.map((r) => r.capability_key)]),
  [['factory', ['factory.production']], ['inventory', ['inventory.items', 'inventory.stock']]]);
});

test('the routes round-trip and mark the menu entry', () => {
  for (const hash of ['#capabilities', '#capabilities/inventory.stock']) {
    const route = parseRoute(hash);
    assert.equal(formatRoute(route), hash);
    assert.equal(navIdOf(route), 'capabilities');
  }
  assert.equal(parseRoute('#capabilities/Inventory').screen, 'unknown');
});

test('every 0172 refusal is worded in both languages', () => {
  const named = [...MIGRATION.matchAll(/constraint = '([a-z_]+)'/g)].map((m) => m[1]!)
    .filter((c) => c !== 'capability_decision_pkey');
  assert.ok(named.length >= 8, 'the constraints are read');
  for (const constraint of new Set(named)) {
    for (const lang of ['en', 'ar'] as const) {
      const message = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'x', constraint, detail: null, field: null });
      assert.notEqual(message.text, STRINGS[lang]['refusal_refused'], `${constraint} (${lang})`);
    }
  }
});

test('the screen names no actor, switches through the shared write lifecycle, and holds no timer', () => {
  assert.ok(!/actor_id|person_id/.test(SCREEN), 'no request names an actor');
  assert.ok(SCREEN.includes('useWrite('), 'the shared lifecycle');
  assert.ok(SCREEN.includes('switchBody('), 'the body is the logic\'s');
  assert.ok(!/setInterval|setTimeout/.test(SCREEN), 'no timer');
});
