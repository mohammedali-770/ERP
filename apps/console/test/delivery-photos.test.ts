import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createApi, type Fetch } from '../src/api.ts';
import type { OrderPlace } from '../src/branch-orders.ts';
import {
  addPhotoBody, base64Of, fitWithin, hasProblem, holdsPhoto, PHOTO_MAX_BYTES, PHOTO_TYPES, PHOTOS_PER_RECEIPT, photoTarget, photoUrl,
  preparePhoto, sniffType,
} from '../src/delivery-photos.ts';
import { failureMessage } from '../src/messages.ts';

/**
 * Delivery photos (0045, ADR-0054): up to three, of a standing receipt that names something
 * short or damaged, added by the branch side. The console offers the add only where 0045 takes
 * it, checks the bytes as 0045 does before sending, and words every refusal 0045 raises.
 */

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const MIGRATION = read('supabase/migrations/20261216004500_delivery_photos.sql');
const SCREEN = read('apps/console/src/screens/BranchOrders.tsx');

const BRANCH = '01936f00-0000-7000-8000-000000000501';
const SUPPLIER = '01936f00-0000-7000-8000-000000000403';
const ORDER = '01936f00-0000-7000-8000-0000000f4501';
const RECEIPT = '01936f00-0000-7000-8000-0000000f4502';
const OLD = '01936f00-0000-7000-8000-0000000f4503';
const PHOTO = '01936f00-0000-7000-8000-0000000f4504';

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]);
const WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);

const line = (short: string, damaged: string) => ({ line_no: 1, quantity: '5', short_quantity: short, damaged_quantity: damaged, received_quantity: '5' });
const receipt = (id: string, short: string, damaged: string, reversed: string | null = null) => ({
  decision_id: id, actor_id: BRANCH, decided_at: '2026-12-16T09:00:00+03:00', stock_decision_id: null, note: null,
  reversed_by_decision_id: reversed, reversed_by: null, reversed_at: null, lines: [line(short, damaged)],
});
const order = (state: 'received' | 'dispatched', receipts = [receipt(RECEIPT, '0.5', '0')]) => ({ state, branch_id: BRANCH, receipts });
const atBranch = { kind: 'branch', facilityId: BRANCH } as OrderPlace;
const atSupplier = { kind: 'supplier', facilityId: SUPPLIER } as OrderPlace;
const org: OrderPlace = { kind: 'org', facilityId: null };
const W = { writes: true };

test('the types, size cap and count are 0045\'s own', () => {
  for (const type of PHOTO_TYPES) assert.match(MIGRATION, new RegExp(`'${type}'`), type);
  assert.match(MIGRATION, new RegExp(`octet_length\\(content\\) between 1 and ${PHOTO_MAX_BYTES}`));
  assert.match(MIGRATION, new RegExp(`seq between 1 and ${PHOTOS_PER_RECEIPT}`));
});

test('a photo is offered only to the branch side of a received order whose standing receipt names a problem, three at most', () => {
  assert.equal(photoTarget(order('received'), atBranch, W, true, [])?.decision_id, RECEIPT);
  assert.equal(photoTarget(order('received'), org, W, true, [])?.decision_id, RECEIPT, 'organisation-wide is either side');
  assert.equal(photoTarget(order('received'), atSupplier, W, true, []), null, 'CONTROL: the supplier side adds none');
  assert.equal(photoTarget(order('received'), { kind: 'branch', facilityId: SUPPLIER } as OrderPlace, W, true, []), null, 'another branch');
  assert.equal(photoTarget(order('dispatched'), atBranch, W, true, []), null, 'not yet received');
  assert.equal(photoTarget(order('received'), atBranch, { writes: false }, true, []), null, 'read only');
  assert.equal(photoTarget(order('received'), atBranch, W, false, []), null, 'a closed place');
  assert.equal(photoTarget(order('received', [receipt(RECEIPT, '0', '0.000')]), atBranch, W, true, []), null,
    'CONTROL: a delivery that arrived whole takes no photo');
  assert.equal(photoTarget(order('received', [receipt(RECEIPT, '0', '1')]), atBranch, W, true, [])?.decision_id, RECEIPT, 'damage counts');
  assert.equal(photoTarget(order('received', [receipt(OLD, '1', '0', RECEIPT), receipt(RECEIPT, '0', '0')]), atBranch, W, true, []), null,
    'a problem on a reversed receipt is not the standing one\'s');
  const three = [1, 2, 3].map(() => ({ receipt_decision_id: RECEIPT }));
  assert.equal(photoTarget(order('received'), atBranch, W, true, three.slice(0, 2))?.decision_id, RECEIPT);
  assert.equal(photoTarget(order('received'), atBranch, W, true, three), null, 'three is the most');
  assert.equal(photoTarget(order('received'), atBranch, W, true, [...three.slice(0, 2), { receipt_decision_id: OLD }])?.decision_id, RECEIPT,
    'a reversed receipt\'s photos are not counted against the standing one');
  assert.equal(hasProblem({ lines: [line('00.000', '0')] }), false);
});

test('the bytes are checked as 0045 checks them, before anything is sent', () => {
  assert.equal(sniffType(JPEG), 'image/jpeg');
  assert.equal(sniffType(PNG), 'image/png');
  assert.equal(sniffType(WEBP), 'image/webp');
  assert.equal(sniffType(new TextEncoder().encode('GIF89a......')), null, 'CONTROL: a GIF is not one of the three');
  assert.deepEqual(preparePhoto(new Uint8Array()), { ok: false, problem: 'empty' });
  assert.deepEqual(preparePhoto(new Uint8Array(PHOTO_MAX_BYTES + 1).fill(0xff)), { ok: false, problem: 'too_large' });
  const ok = preparePhoto(JPEG);
  assert.ok(ok.ok);
  assert.equal(ok.contentType, 'image/jpeg', 'the type is the bytes\', never the file\'s name or claim');
  assert.equal(Buffer.from(ok.base64, 'base64').equals(Buffer.from(JPEG)), true);
  const big = new Uint8Array(200_000).map((_, i) => i % 251);
  assert.equal(base64Of(big), Buffer.from(big).toString('base64'), 'chunked, the same as whole');
});

test('a photo is shrunk to 1600 pixels on its longest side, and never enlarged', () => {
  assert.deepEqual(fitWithin(4032, 3024), { width: 1600, height: 1200 });
  assert.deepEqual(fitWithin(3024, 4032), { width: 1200, height: 1600 });
  assert.deepEqual(fitWithin(800, 600), { width: 800, height: 600 });
  assert.deepEqual(fitWithin(16000, 1), { width: 1600, height: 1 });
});

test('the request names the order only in the path, and carries no actor, size or hash', async () => {
  const photo = preparePhoto(JPEG);
  assert.ok(photo.ok);
  const body = addPhotoBody({ photo_id: PHOTO }, { facilityId: BRANCH, receiptDecisionId: RECEIPT, photo });
  assert.deepEqual(Object.keys(body).sort(), ['content_base64', 'content_type', 'facility_id', 'photo_id', 'receipt_decision_id']);
  const sent: string[] = [];
  const fetch: Fetch = async (url) => {
    sent.push(url.replace('https://edge.test/functions/v1', ''));
    return new Response(JSON.stringify({ status: 'ok', photo_id: PHOTO, photos: [], photo: {} }), { status: 200 });
  };
  const api = createApi({ base: 'https://edge.test/functions/v1', fetch, token: () => 'ab'.repeat(32) });
  await api.addDeliveryPhoto(ORDER, body);
  await api.deliveryPhotos(BRANCH, ORDER);
  await api.deliveryPhoto(null, ORDER, PHOTO);
  assert.deepEqual(sent, [
    `/branch-orders/${ORDER}/photos`,
    `/branch-orders/${ORDER}/photos?facility_id=${BRANCH}`,
    `/branch-orders/${ORDER}/photos/${PHOTO}`,
  ]);
  assert.equal(holdsPhoto([{ photo_id: PHOTO }], PHOTO), true, 'a lost add is known by its own id');
  assert.equal(holdsPhoto([{ photo_id: RECEIPT }], PHOTO), false);
  assert.equal(photoUrl({ content_type: 'image/png', content_base64: 'AA==' }), 'data:image/png;base64,AA==');
});

test('every refusal 0045 raises for a person is worded in both languages', () => {
  const raised = new Set([...MIGRATION.matchAll(/constraint = '(\w+)'/g)].map((m) => m[1]!));
  const own = ['delivery_photo_is_named', 'delivery_photo_receipt_stands', 'delivery_photo_of_a_problem', 'delivery_photo_is_small',
    'delivery_photo_is_an_image', 'delivery_photo_at_most_three', 'delivery_photo_exists'];
  for (const c of own) assert.ok(raised.has(c), `${c} is raised by 0045`);
  for (const c of own) {
    for (const lang of ['en', 'ar'] as const) {
      const m = failureMessage(lang, { ok: false, status: 'refused', http: 422, message: 'x', constraint: c } as never);
      assert.notEqual(m.text, failureMessage(lang, { ok: false, status: 'refused', http: 422, message: 'x', constraint: 'zz' } as never).text,
        `${c} in ${lang} has its own sentence`);
    }
  }
});

test('the screen shows a photo only when asked, sends the photo shrunk, and adds it from its own form', () => {
  const photos = SCREEN.slice(SCREEN.indexOf('function DeliveryPhotos('));
  assert.match(photos, /api\.deliveryPhoto\(facilityId, orderId, photoId\)/);
  assert.doesNotMatch(photos.slice(0, photos.indexOf('async function show(')), /api\.deliveryPhoto\(/,
    'CONTROL: no photo is fetched until it is opened');
  assert.match(SCREEN, /canvas\.toBlob\(done, 'image\/jpeg', quality\)/, 're-encoded, so what the camera wrote is left behind');
  assert.match(SCREEN, /preparePhoto\(new Uint8Array\(await blob\.arrayBuffer\(\)\)\)/, 'checked as 0045 checks it');
  assert.match(SCREEN, /\(seen\) => holdsPhoto\(seen, ids\.photo_id\)/);
  assert.doesNotMatch(SCREEN, /setInterval|setTimeout/, 'nothing on a timer');
});
