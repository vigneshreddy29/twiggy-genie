// Gate G8B: a receipt matches the database, stays true later, and never shows more than its owner may see.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { changeCart, readCart } from '../src/cart.ts';
import { catalogue, DATA_VERSION } from '../src/catalogue.ts';
import type { Db } from '../src/db.ts';
import { cancelOrder, getReceipt, placeOrder, previewOrder } from '../src/orders.ts';
import { digestOf, listReceipts } from '../src/receipts.ts';
import { updateProfile } from '../src/users.ts';
import { person, refuses, serve, testDb } from './helpers.ts';

let db: Db;
before(async () => { db = await testDb(); });
after(() => db.close());
const receipt = async (user: Awaited<ReturnType<typeof person>>, id: string): Promise<any> => getReceipt(db, user, id);
/** Runs something that must be refused and returns the receipt of the refusal. */
const refusal = async (user: Awaited<ReturnType<typeof person>>, work: Promise<unknown>) => {
  const error = await work.then(() => assert.fail('was not refused'), (e) => e);
  return receipt(user, error.details.receipt_id);
};

test('accepted: the receipt equals the saved order, the raw menu and the versions used', async () => {
  const user = await person(db, { allergens: ['peanut'], diet: 'veg' });
  await changeCart(db, user, { dish_id: 'D0005', quantity: 2, max_total: 700 });
  const cart = await readCart(db, user);
  const preview = await previewOrder(db, user);
  const before = await receipt(user, preview.receipt_id);
  assert.deepEqual([before.outcome, before.now, before.consent], ['awaiting_confirmation', 'awaiting_confirmation', 'not_given_yet']);

  const order = await placeOrder(db, user, preview.confirmation_id, false, 'genie');
  const r = await receipt(user, order.receipt_id!);
  assert.deepEqual([r.outcome, r.order_id, r.consent], ['committed', order.order_id, 'user_reply_in_genie']);
  const [saved] = await db.query<{ total: number; eta_minutes: number }>('SELECT total, eta_minutes FROM orders WHERE id=$1', [order.order_id]);
  assert.deepEqual([r.commercial.total, r.commercial.eta_minutes, r.commercial.currency], [saved!.total, saved!.eta_minutes, 'INR']);
  assert.deepEqual(r.commercial.lines, [{ dish_id: 'D0005', price: catalogue.dish.get('D0005')!.price, quantity: 2, line_total: 572 }]);
  assert.deepEqual([r.versions.data, r.versions.cart, r.versions.constraints, r.versions.profile], [DATA_VERSION, cart.version, cart.limits.version, user.version]);
  assert.deepEqual(r.policy.map((p: any) => p.rule), ['diet:veg', 'allergen:peanut', 'restaurant_open', 'delivery_area', 'spending_limit', 'usual_budget', 'high_value']);
  assert.ok(r.policy.every((p: any) => p.source && p.detail && ['compatible', 'warning'].includes(p.state)));
  assert.equal(r.policy.find((p: any) => p.rule === 'usual_budget').state, 'warning'); // ₹572 against ₹500
  assert.ok(r.limitations.some((l: string) => /simulated/.test(l)));
  assert.equal((await receipt(user, preview.receipt_id)).now, 'ordered');
});
test('stale: any change marks the old preview, while its record stays as it was', async () => {
  for (const change of [
    (u: any) => changeCart(db, u, { dish_id: 'D0005' }),
    (u: any) => updateProfile(db, u.id, { allergens: ['soy'] }),
    (u: any) => changeCart(db, u, { dish_id: 'D0005', mode: 'set', quantity: 1, max_total: 400 }),
  ]) {
    const user = await person(db);
    await changeCart(db, user, { dish_id: 'D0005' });
    const { receipt_id, confirmation_id } = await previewOrder(db, user);
    const { now: _, ...original } = await receipt(user, receipt_id);
    await change(user);
    const { now, ...later } = await receipt(user, receipt_id);
    assert.equal(now, 'stale');
    assert.deepEqual(later, original);
    await refuses(placeOrder(db, user, confirmation_id), 'CART_CHANGED');
  }
});
test('expired: an old preview says so', async () => {
  const user = await person(db);
  await changeCart(db, user, { dish_id: 'D0005' });
  const { receipt_id } = await previewOrder(db, user);
  await db.query(`UPDATE previews SET expires_at = now() - interval '1 second' WHERE receipt_id=$1`, [receipt_id]);
  assert.equal((await receipt(user, receipt_id)).now, 'expired');
});
test('rejected: the reason and code are recorded, and the cart shown is the unchanged one', async () => {
  const user = await person(db, { allergens: ['gluten'] });
  await changeCart(db, user, { dish_id: 'D0005' });
  const r = await refusal(user, changeCart(db, user, { dish_id: 'D0003' }));
  assert.deepEqual([r.outcome, r.code, r.reason, r.request.dish_id], ['rejected', 'ALLERGEN_BLOCKED', 'Rava Upma contains gluten.', 'D0003']);
  assert.deepEqual(r.inputs.items.map((i: any) => i.dish_id), ['D0005']);
  const unknown = await refusal(user, changeCart(db, user, { dish_id: 'D0005', avoid_allergens: ['sesame'] }));
  assert.equal(unknown.code, 'ALLERGEN_UNVERIFIABLE');
  const rule = unknown.policy.find((p: any) => p.rule === 'allergen:sesame');
  assert.deepEqual([rule.state, rule.source], ['unverified', 'not recorded']);
});
test('above ₹2,000: the first yes is recorded as needing a second one', async () => {
  const user = await person(db);
  await changeCart(db, user, { dish_id: 'D0005', quantity: 10 });
  const { confirmation_id } = await previewOrder(db, user);
  assert.equal((await refusal(user, placeOrder(db, user, confirmation_id))).outcome, 'needs_second_yes');
  const order = await placeOrder(db, user, confirmation_id, true);
  assert.equal((await receipt(user, order.receipt_id!)).policy.find((p: any) => p.rule === 'high_value').state, 'warning');
});
test('cancelled: the receipt describes the cancelled order, not the cart that came after it', async () => {
  const user = await person(db);
  await changeCart(db, user, { dish_id: 'D0005' });
  const order = await placeOrder(db, user, (await previewOrder(db, user)).confirmation_id);
  await changeCart(db, user, { dish_id: 'D0001', quantity: 3 });
  const cancelled = await cancelOrder(db, user, order.order_id);
  const r = await receipt(user, cancelled.receipt_id!);
  assert.deepEqual([r.outcome, r.order_id, r.status_before, r.commercial.total], ['cancelled', order.order_id, 'PLACED', 286]);
  assert.equal((await receipt(user, order.receipt_id!)).outcome, 'committed');
  assert.equal((await refusal(user, cancelOrder(db, user, order.order_id))).code, 'CANNOT_CANCEL');
});
test('private: no secret, address or other account appears, and only the owner can read', async () => {
  const app = await serve(db);
  try {
    const [owner, other] = [await person(db, { address: '7 Secret Lane' }), await person(db)];
    await changeCart(db, owner, { dish_id: 'D0005' });
    const { confirmation_id, receipt_id } = await previewOrder(db, owner);
    const stolen = await refusal(other, placeOrder(db, other, confirmation_id));
    assert.equal(stolen.code, 'CONFIRMATION_INVALID');
    assert.deepEqual(stolen.inputs.items, []);
    const all = JSON.stringify([stolen, await receipt(owner, receipt_id), await listReceipts(db, owner)]);
    for (const secret of [confirmation_id, 'Secret Lane', owner.id, other.id]) assert.equal(all.includes(secret), false, secret);
    const [mine, theirs] = [await app.token(owner.id, 'session'), await app.token(other.id, 'session')];
    assert.equal((await app.http('GET', `/api/receipts/${receipt_id}`, mine)).body.receipt_id, receipt_id);
    assert.equal((await app.http('GET', `/api/receipts/${receipt_id}`, theirs)).status, 404);
    assert.equal((await app.http('GET', `/api/receipts/${receipt_id}`)).status, 401);
    assert.equal((await app.http('GET', '/api/receipts', mine)).body.length, 1);
  } finally { app.close(); }
});
test('the digest ignores key order and notices a changed value', async () => {
  assert.equal(digestOf({ a: 1, b: { c: [2, 3], d: null } }), digestOf({ b: { d: null, c: [2, 3] }, a: 1 }));
  const user = await person(db);
  await changeCart(db, user, { dish_id: 'D0005' });
  const { receipt_id } = await previewOrder(db, user);
  assert.equal((await receipt(user, receipt_id)).digest_matches, true);
  await db.query(`UPDATE receipts SET body = jsonb_set(body, '{commercial,total}', '1') WHERE id=$1`, [receipt_id]);
  assert.equal((await receipt(user, receipt_id)).digest_matches, false);
});
test('refused attempts cannot fill the database', async () => {
  const user = await person(db);
  for (let i = 0; i < 55; i++) await refuses(changeCart(db, user, { dish_id: 'D9999' }), 'DISH_NOT_FOUND');
  const [{ n }] = await db.query<{ n: number }>('SELECT count(*)::int AS n FROM receipts WHERE user_id=$1', [user.id]) as [{ n: number }];
  assert.equal(n, 50);
});
