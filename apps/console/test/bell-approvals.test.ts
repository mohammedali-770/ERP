import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { Notification, ViewerFacility } from '../src/api.ts';
import { STRINGS } from '../src/i18n.ts';
import {
  APPROVAL_NOTIFICATION_KINDS, NOTIFICATION_TOPICS, kindKey, kindVars, openTarget,
} from '../src/notifications.ts';

/**
 * Wave 7, step 3, second part (ADR-0103): approvals on the bell. The kinds and topics are 0094's,
 * read from the migration, so a drift fails here.
 */

const root = new URL('../../../', import.meta.url);
const MIGRATION = readFileSync(new URL('supabase/migrations/20261216009400_approvals_on_the_bell.sql', root), 'utf8');
const PAID = readFileSync(new URL('supabase/migrations/20261218003000_payment_paid_on_the_bell.sql', root), 'utf8');
const SCREEN = readFileSync(new URL('apps/console/src/screens/Notifications.tsx', root), 'utf8');

const N = '01936f00-0000-7000-8000-0000000f9401';
const REC = '01936f00-0000-7000-8000-0000000f9402';
const WAREHOUSE = '01936f00-0000-7000-8000-000000000403';
const FACTORY = '01936f00-0000-7000-8000-000000000404';
const WH: ViewerFacility = { facility_id: WAREHOUSE, code: 'WH-001', facility_type: 'warehouse', name_en: 'WH', name_ar: 'WH', brand_id: 'b' };

const note = (over: Partial<Notification>): Notification => ({
  notification_id: N, seq: '1', kind: 'payment_request_waiting', facility_id: null, facility_code: null, stock_decision_id: null,
  created_at: '2026-12-17T06:00:00.000Z', read_at: null, items: [], branch_order: null, conversation: null, request: null,
  approval: null, calendar: null, ...over,
});

test('every approval kind 0094 adds has words in both languages, and rings under approvals', () => {
  const check = MIGRATION.match(/constraint notification_kind_is_known\s+check \(kind in \(([^)]*)\)\)/)![1]!;
  const kinds = [...check.matchAll(/'((?:purchase_order|supplier_invoice|payment_request|payment_change)_[a-z]+)'/g)].map((m) => m[1]!);
  const paidCheck = PAID.match(/constraint notification_kind_is_known\s+check \(kind in \(([^)]*)\)\)/)![1]!;
  const later = [...paidCheck.matchAll(/'((?:purchase_order|supplier_invoice|payment_request|payment_change)_[a-z]+)'/g)].map((m) => m[1]!)
    .filter((k) => !kinds.includes(k));
  assert.deepEqual(later, ['payment_request_paid'], '0230 adds the paid line alone (A2)');
  kinds.push(...later);
  assert.deepEqual([...kinds].sort(), [...APPROVAL_NOTIFICATION_KINDS].sort());
  for (const kind of kinds) {
    const key = kindKey(kind);
    assert.ok(key !== null, kind);
    assert.ok(STRINGS.en[key!].includes('{number}') && STRINGS.ar[key!].includes('{number}'), `${kind} names its number`);
  }
  // 0094's six come first, in its order; 0096 adds the calendar after them (calendar.test.ts).
  assert.match(MIGRATION, new RegExp(`topic in \\(${NOTIFICATION_TOPICS.slice(0, 6).map((t) => `'${t}'`).join(', ')}\\)`),
    'the topics are 0094\'s, in its order');
  assert.ok('notif_topic_approvals' in STRINGS.ar);
});

test('an order\'s approval opens at its facility; finance\'s organisation-wide, asking first', () => {
  const po = note({ kind: 'purchase_order_waiting', facility_id: WAREHOUSE, facility_code: 'WH-001',
    approval: { record: 'purchase_order', id: REC, number: 'WH-001-PO-20261217-0001' } });
  assert.deepEqual(openTarget(po, WAREHOUSE, [WH]), { kind: 'here', route: { screen: 'purchase_order', purchaseOrderId: REC } });
  assert.deepEqual(openTarget(po, FACTORY, [WH]),
    { kind: 'switch', facility: WH, route: { screen: 'purchase_order', purchaseOrderId: REC } });
  assert.deepEqual(kindVars(po), { code: 'WH-001', number: 'WH-001-PO-20261217-0001' });

  const routes = {
    supplier_invoice: { screen: 'invoice', supplierInvoiceId: REC },
    payment_request: { screen: 'payment_request', paymentRequestId: REC },
    payment_change: { screen: 'payment_change', paymentChangeId: REC },
  } as const;
  for (const [record, route] of Object.entries(routes)) {
    const n = note({ approval: { record: record as keyof typeof routes, id: REC, number: 'INV-1' } });
    assert.deepEqual(openTarget(n, null, [WH]), { kind: 'here', route }, record);
    assert.deepEqual(openTarget(n, WAREHOUSE, [WH]), { kind: 'organisation', route }, record);
  }
  // One whose record could not be read offers nothing, never a page of nothing.
  assert.deepEqual(openTarget(note({}), null, []), { kind: 'none', reason: 'unsupported' });
  assert.match(SCREEN, /target\.kind === 'organisation'\) went = ctx\.workAt\(null, target\.route\)/);
  assert.ok(STRINGS.ar.notif_open_org.length > 0);
});
