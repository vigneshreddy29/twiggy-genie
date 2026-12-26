// Two previews of one unchanged cart are both honest approvals. Together they must still buy the food only once.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { changeCart } from '../src/cart.ts';
import type { Db } from '../src/db.ts';
import { placeOrder, previewOrder } from '../src/orders.ts';
import { person, refuses, testDb } from './helpers.ts';

let db: Db;
before(async () => { db = await testDb(); });
after(() => db.close());
const orders = async (id: string) => (await db.query<{ n: number }>('SELECT count(*)::int AS n FROM orders WHERE user_id=$1', [id]))[0]!.n;

test('one after the other: the first order spends the other confirmation too, even if the same cart is rebuilt', async () => {
  const u = await person(db);
  await changeCart(db, u, { dish_id: 'D0005' });
  const [a, b] = [await previewOrder(db, u), await previewOrder(db, u)];
  assert.equal((await placeOrder(db, u, a.confirmation_id)).total, a.total);
  await refuses(placeOrder(db, u, b.confirmation_id), 'CART_CHANGED');
  await changeCart(db, u, { dish_id: 'D0005' });
  await refuses(placeOrder(db, u, b.confirmation_id), 'CART_CHANGED');
  assert.equal(await orders(u.id), 1);
});
test('both at the same moment: one order', async () => {
  const u = await person(db);
  await changeCart(db, u, { dish_id: 'D0005' });
  const [a, b] = [await previewOrder(db, u), await previewOrder(db, u)];
  const done = await Promise.allSettled([a, b].map((p) => placeOrder(db, u, p.confirmation_id)));
  assert.equal(done.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(await orders(u.id), 1);
});
