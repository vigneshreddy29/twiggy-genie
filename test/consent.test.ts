// Gate G5: one approved order, exactly once.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { changeCart } from '../src/cart.ts';
import type { Db } from '../src/db.ts';
import type { Model } from '../src/llm.ts';
import { placeOrder, previewOrder } from '../src/orders.ts';
import { updateProfile } from '../src/users.ts';
import { person, refuses, serve, testDb } from './helpers.ts';

let db: Db;
before(async () => { db = await testDb(); });
after(() => db.close());
const idli = 'D0005'; const upma = 'D0003';
const orders = async (userId: string) => (await db.query('SELECT 1 FROM orders WHERE user_id=$1', [userId])).length;
const ready = async (dish_id = idli) => {
  const user = await person(db);
  await changeCart(db, user, { dish_id });
  return { user, id: (await previewOrder(db, user)).confirmation_id };
};

test('an edit that is undone still needs a new confirmation', async () => {
  const { user, id } = await ready();
  await changeCart(db, user, { dish_id: idli });
  await changeCart(db, user, { dish_id: idli, mode: 'set', quantity: 1 });
  await refuses(placeOrder(db, user, id), 'CART_CHANGED');
  assert.equal(await orders(user.id), 0);
});
test('an address change needs a new confirmation; a name change does not', async () => {
  const a = await ready();
  await updateProfile(db, a.user.id, { address: 'Somewhere else' });
  await refuses(placeOrder(db, a.user, a.id), 'CART_CHANGED');
  const b = await ready();
  await updateProfile(db, b.user.id, { name: 'New name' });
  assert.equal((await placeOrder(db, b.user, b.id)).status, 'PLACED');
});
test('an allergy saved a moment before ordering counts, even for a request that logged in earlier', async () => {
  const { user, id } = await ready(upma);
  await updateProfile(db, user.id, { allergens: ['gluten'] });
  await refuses(placeOrder(db, user, id), 'CART_CHANGED');
  await refuses(previewOrder(db, user), 'ALLERGEN_BLOCKED');
});
test('profile change and order at the same moment: whichever starts first wins, and nothing is half done', async () => {
  for (const profileFirst of [true, false]) {
    const { user, id } = await ready(upma);
    const change = () => updateProfile(db, user.id, { allergens: ['gluten'] });
    const order = () => placeOrder(db, user, id);
    await Promise.allSettled((profileFirst ? [change, order] : [order, change]).map((start) => start()));
    // A real server may let either one in first. The built-in test database always keeps the starting order.
    if (!process.env.TEST_DATABASE_URL) assert.equal(await orders(user.id), profileFirst ? 0 : 1);
    await refuses(changeCart(db, user, { dish_id: upma }), 'ALLERGEN_BLOCKED');
  }
});
test('the ten-minute limit is exact, and the database itself refuses a second order for one confirmation', async () => {
  const { user, id } = await ready();
  await db.query('UPDATE previews SET expires_at = $2 WHERE id=$1', [id, new Date()]);
  await refuses(placeOrder(db, user, id), 'CONFIRMATION_EXPIRED');
  const good = await ready();
  await placeOrder(db, good.user, good.id);
  await assert.rejects(db.query(
    `INSERT INTO orders (id, user_id, restaurant_id, restaurant_name, address, total, eta_minutes, placed_at, confirmation_id)
     SELECT 'ORD_copy_' || id, user_id, restaurant_id, restaurant_name, address, total, eta_minutes, placed_at, confirmation_id FROM orders WHERE confirmation_id=$1`, [good.id]), /unique|duplicate/i);
});
test('the order records how consent reached us, and does not overclaim for outside assistants', async () => {
  const app = await serve(db);
  try {
    for (const [kind, consent] of [['session', 'user_button_in_app'], ['eval', 'reported_by_outside_assistant']] as const) {
      const { user, id } = await ready();
      const reply = await app.http('POST', '/api/orders', await app.token(user.id, kind), { confirmation_id: id });
      assert.equal(reply.body.consent, consent);
    }
  } finally { app.close(); }
});

const silent: Model = async () => { throw new Error('model is down'); };
async function chat(database: Db, prepare: (userId: string, id: string) => Promise<void>) {
  const app = await serve(database, silent);
  try {
    const { user, id } = await ready();
    await prepare(user.id, id);
    const res = await fetch(`${app.base}/api/chat`, { method: 'POST', body: JSON.stringify({ message: 'yes' }),
      headers: { 'content-type': 'application/json', authorization: `Bearer ${await app.token(user.id, 'session')}` } });
    return { user, text: await res.text() };
  } finally { app.close(); }
}
const pend = async (userId: string, id: string) => { await db.query('INSERT INTO chats (user_id, state) VALUES ($1,$2::jsonb)',
  [userId, JSON.stringify({ history: [], pending: { confirmation_id: id, second: false }, seen: [] })]); };

test('a yes in Genie is recorded as the user\'s own reply', async () => {
  const { user, text } = await chat(db, pend);
  assert.match(text, /Order placed/);
  assert.equal((await db.query<{ consent: string }>('SELECT consent FROM orders WHERE user_id=$1', [user.id]))[0]!.consent, 'user_reply_in_genie');
});
test('if the reply is lost after the order was saved, the user is told the truth', async () => {
  let saved = false;
  const flaky: Db = { ...db,
    tx: async (work) => { const result = await db.tx(work); if ((result as any)?.orderId) saved = true; return result; },
    query: async <T>(text: string, params?: unknown[]) => {
      if (saved && text.includes('FROM order_items')) { saved = false; throw new Error('connection lost'); }
      return db.query<T>(text, params);
    } };
  const { user, text } = await chat(flaky, pend);
  assert.equal(await orders(user.id), 1);
  assert.doesNotMatch(text, /nothing was ordered|did not place/i);
  assert.match(text, /Order placed.*ORD_/);
});
