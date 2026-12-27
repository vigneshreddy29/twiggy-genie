// Gates G2A (search) and G2B (cart and orders).
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { changeCart, readCart } from '../src/cart.ts';
import { catalogue } from '../src/catalogue.ts';
import type { Db } from '../src/db.ts';
import { cancelOrder, placeOrder, previewOrder, trackOrder } from '../src/orders.ts';
import { LABELLED } from '../src/safety.ts';
import { searchRestaurants } from '../src/search.ts';
import { updateProfile } from '../src/users.ts';
import { person, refuses, testDb } from './helpers.ts';

let db: Db;
before(async () => { db = await testDb(); });
after(() => db.close());
const idli = 'D0005'; const upma = 'D0003';
const settled = async (work: Promise<unknown>[]) => (await Promise.allSettled(work)).filter((r) => r.status === 'fulfilled').length;

test('every result obeys every hard rule, in 600 filter combinations checked against the raw data', async () => {
  let checked = 0;
  for (const city of ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Pune', 'Chennai'])
    for (const diet of ['veg', 'jain', 'eggetarian', 'nonveg'])
      for (let n = 0; n < 25; n++) {
        const user = { ...(BASE), city, diet: diet as 'veg', allergens: LABELLED.filter((_, i) => (n >> (i % 5)) & 1 && i % 2 === n % 2), ...centre(city) };
        const f = { max_price: 150 + n * 20, min_rating: (n % 5) * 0.8, max_eta_minutes: 15 + n * 2, min_spice: n % 3, max_spice: 3 + (n % 3), limit: 20 };
        for (const r of searchRestaurants(user, f).restaurants) {
          const place = catalogue.restaurant.get(r.restaurant_id)!;
          assert.ok(place.is_open && place.city === city && place.rating >= f.min_rating);
          for (const d of r.dishes) {
            const raw = catalogue.dish.get(d.dish_id)!;
            checked++;
            assert.ok(raw.price <= f.max_price && raw.spice_level >= f.min_spice && raw.spice_level <= f.max_spice && d.eta_minutes <= f.max_eta_minutes);
            assert.ok(!raw.allergens.some((a) => user.allergens.includes(a)));
            if (diet !== 'nonveg') assert.notEqual(raw.veg_type, 'nonveg');
            if (diet === 'veg' || diet === 'jain') assert.equal(raw.veg_type, 'veg');
            if (diet === 'jain') assert.ok(raw.jain_friendly);
          }
        }
      }
  assert.ok(checked > 1000, `only ${checked} dishes were checked`);
});
const BASE = { id: 'x', email: null, name: 'x', budget: 500, address: 'x', version: 1 };
const centre = (city: string) => { const r = catalogue.restaurants.find((x) => x.city === city)!; return { lat: r.lat, lng: r.lng }; };

test('limits are inclusive, and one rupee less excludes the dish', async () => {
  const user = await person(db);
  const has = (max_price: number) => searchRestaurants(user, { query: 'idli sambar', max_price, limit: 20 }).restaurants.some((r) => r.dishes.some((d) => d.price === cheapest));
  const cheapest = Math.min(...searchRestaurants(user, { query: 'idli sambar', limit: 20 }).restaurants.flatMap((r) => r.dishes.map((d) => d.price)));
  assert.equal(has(cheapest), true);
  assert.equal(has(cheapest - 1), false);
});
test('the same search always gives the same order', async () => {
  const user = await person(db);
  assert.deepEqual(searchRestaurants(user, { max_price: 400, limit: 20 }), searchRestaurants(user, { max_price: 400, limit: 20 }));
});
test('contradictory filters are explained', async () => {
  const user = await person(db);
  for (const f of [{ min_spice: 5, max_spice: 1 }, { query: 'spicy dosa', max_spice: 1 }, { query: 'mild spicy dosa' }])
    assert.throws(() => searchRestaurants(user, f), (e: { code?: string }) => e.code === 'CONTRADICTORY_FILTERS');
});
test('dishes that share a name in one restaurant stay separate, because ids are used', async () => {
  const user = await person(db);
  const twins = (catalogue.menu.get('R001') ?? []).filter((d, _, all) => all.some((x) => x !== d && x.name === d.name));
  assert.ok(twins.length > 1);
  await changeCart(db, user, { dish_id: twins[0]!.id });
  assert.equal((await changeCart(db, user, { dish_id: twins[1]!.id })).items.length, 2);
});

test('parallel edits lose nothing', async () => {
  const user = await person(db);
  await Promise.all(Array.from({ length: 6 }, () => changeCart(db, user, { dish_id: idli })));
  assert.equal((await readCart(db, user)).items[0]!.quantity, 6);
});
test('moving to another city keeps the cart but blocks the order', async () => {
  const user = await person(db);
  await changeCart(db, user, { dish_id: idli });
  await refuses(previewOrder(db, await updateProfile(db, user.id, { city: 'Pune' })), 'OUT_OF_DELIVERY_AREA');
});
test('five parallel checkouts and later retries make exactly one order', async () => {
  const user = await person(db);
  await changeCart(db, user, { dish_id: idli });
  const { confirmation_id } = await previewOrder(db, user);
  assert.equal(await settled(Array.from({ length: 5 }, () => placeOrder(db, user, confirmation_id))), 1);
  const [{ id }] = await db.query<{ id: string }>('SELECT id FROM orders WHERE user_id=$1', [user.id]) as [{ id: string }];
  await assert.rejects(placeOrder(db, user, confirmation_id), (e: any) => e.code === 'CONFIRMATION_USED' && e.details.order_id === id);
  assert.equal((await db.query('SELECT 1 FROM orders WHERE user_id=$1', [user.id])).length, 1);
});
test('a database failure at any write leaves no order, no used confirmation and the cart intact', async () => {
  for (const point of ['INSERT INTO orders', 'INSERT INTO order_items', 'UPDATE previews SET order_id', 'DELETE FROM cart_items']) {
    const user = await person(db);
    await changeCart(db, user, { dish_id: idli });
    const { confirmation_id } = await previewOrder(db, user);
    const broken: Db = { ...db, tx: (work) => db.tx((sql) => work({ query: (text, params) => {
      if (text.startsWith(point)) throw new Error('database went away');
      return sql.query(text, params);
    } })) };
    await assert.rejects(placeOrder(broken, user, confirmation_id), /went away/);
    assert.equal((await db.query('SELECT 1 FROM orders WHERE user_id=$1', [user.id])).length, 0, point);
    assert.equal((await readCart(db, user)).items.length, 1, point);
    assert.equal((await placeOrder(db, user, confirmation_id)).status, 'PLACED', 'the same confirmation still works afterwards');
  }
});
test('cancel: only before cooking, once, and the order keeps its record', async () => {
  const order = async () => {
    const user = await person(db);
    await changeCart(db, user, { dish_id: idli });
    return { user, id: (await placeOrder(db, user, (await previewOrder(db, user)).confirmation_id)).order_id };
  };
  const age = (id: string, seconds: number) => db.query(`UPDATE orders SET placed_at = now() - make_interval(secs => $2) WHERE id=$1`, [id, seconds]);
  const early = await order();
  assert.equal(await settled(Array.from({ length: 4 }, () => cancelOrder(db, early.user, early.id))), 1);
  const kept = await trackOrder(db, early.user, early.id);
  assert.deepEqual([kept.status, kept.total, kept.items.length], ['CANCELLED', 286, 1]);
  await age(early.id, 500);
  assert.equal((await trackOrder(db, early.user, early.id)).status, 'CANCELLED', 'a cancelled order never moves on');
  for (const seconds of [61, 121, 181]) {
    const late = await order();
    await age(late.id, seconds);
    await refuses(cancelOrder(db, late.user, late.id), 'CANNOT_CANCEL');
  }
});
test('unused dish: removing it or emptying the cart changes the total and the version', async () => {
  const user = await person(db);
  const one = await changeCart(db, user, { dish_id: idli });
  const two = await changeCart(db, user, { dish_id: upma });
  const back = await changeCart(db, user, { dish_id: upma, mode: 'set', quantity: 0 });
  assert.deepEqual([one.total, two.total, back.total], [286, 629, 286]);
  assert.ok(one.version < two.version && two.version < back.version);
});
test('above the usual budget the next step says so, because an assistant may read nothing else', async () => {
  const next = async (budget: number) => { const u = await person(db, { budget }); await changeCart(db, u, { dish_id: 'D0005' }); return (await previewOrder(db, u)).next_step; };
  assert.equal(await next(500), 'Show this to the user and wait for a clear yes before calling place_order.');
  assert.equal(await next(200), 'The total of ₹286 is above the user\'s usual budget of ₹200: tell them. Show this to the user and wait for a clear yes before calling place_order.');
});
