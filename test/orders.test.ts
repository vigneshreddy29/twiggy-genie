import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { changeCart, readCart } from '../src/cart.ts';
import { catalogue } from '../src/catalogue.ts';
import { openDb, type Db } from '../src/db.ts';
import { cancelOrder, placeOrder, previewOrder, timeline, trackOrder } from '../src/orders.ts';
import { checkDish } from '../src/safety.ts';
import { getMenu, searchRestaurants } from '../src/search.ts';
import { createUser, issueToken, logIn, revokeToken, updateProfile, verifyToken, type ProfileInput, type User } from '../src/users.ts';

let db: Db;
before(async () => { db = await openDb(''); });
after(() => db.close());

const person = (over: Partial<ProfileInput> = {}) =>
  createUser(db, { diet: 'nonveg', allergens: [], city: 'Bengaluru', budget: 500, ...over });
const refuses = (work: Promise<unknown>, code: string) =>
  assert.rejects(work, (e: { code?: string }) => { assert.equal(e.code, code); return true; });
const idli = 'D0005'; // R001 Bengaluru, ₹286, no allergens, Jain
const upma = 'D0003'; // R001 Bengaluru, ₹343, gluten + tree_nut

test('search obeys every filter and never returns an unsafe or closed result', async () => {
  const user = await person({ diet: 'veg', allergens: ['peanut'] });
  const result = searchRestaurants(user, { max_price: 300, max_eta_minutes: 30, min_spice: 3, limit: 50 });
  assert.ok(result.total > 0);
  for (const r of result.restaurants) {
    const full = catalogue.restaurant.get(r.restaurant_id)!;
    assert.equal(full.city, 'Bengaluru');
    assert.equal(full.is_open, true);
    for (const d of r.dishes) {
      assert.ok(d.price <= 300 && d.eta_minutes <= 30 && d.spice_level >= 3 && d.veg_type === 'veg');
      assert.ok(!d.allergens.includes('peanut'));
    }
  }
  assert.ok(result.blocked.ALLERGEN_BLOCKED > 0);
});

test('search explains an impossible request instead of just returning nothing', async () => {
  for (const city of ['Hyderabad', 'Pune', 'Chennai', 'Bengaluru', 'Mumbai']) {
    const result = searchRestaurants(await person({ diet: 'veg', allergens: ['soy'], city }), { cuisine: 'chinese' });
    assert.equal(result.total, 0);
    if (city === 'Hyderabad') assert.ok(!result.cuisines_in_city.includes('Chinese'));
    else assert.ok(result.blocked.ALLERGEN_BLOCKED > 0, city);
  }
});

test('search finds a dish by ordinary words, and "Spice House 7" finds nothing', async () => {
  const user = await person({ city: 'Mumbai' });
  assert.ok(searchRestaurants(user, { query: 'chicken biryani' }).total > 0);
  assert.equal(searchRestaurants(user, { query: 'Spice House 7' }).total, 0);
});

test('menu marks unsafe dishes and says why', async () => {
  const menu = getMenu(await person({ diet: 'veg', allergens: ['gluten'] }), 'R001');
  assert.equal(menu.dishes.length, 25);
  const dish = menu.dishes.find((d) => d.dish_id === upma)!;
  assert.equal(dish.can_order, false);
  assert.match(dish.why_not[0]!, /gluten/);
});

test('cart: add, make it two, swap, remove', async () => {
  const user = await person();
  await changeCart(db, user, { dish_id: idli });
  let cart = await changeCart(db, user, { dish_id: idli, mode: 'set', quantity: 2 });
  assert.equal(cart.total, 572);
  cart = await changeCart(db, user, { dish_id: upma, mode: 'replace', replace_dish_id: idli });
  assert.deepEqual(cart.items.map((i) => [i.dish_id, i.quantity]), [[upma, 2]]);
  cart = await changeCart(db, user, { dish_id: upma, mode: 'set', quantity: 0 });
  assert.equal(cart.items.length, 0);
});

test('cart refuses allergens, diet, closed, other city, second restaurant and silly quantities', async () => {
  const user = await person({ allergens: ['tree_nut'] });
  await refuses(changeCart(db, user, { dish_id: upma }), 'ALLERGEN_BLOCKED');
  await refuses(changeCart(db, await person({ diet: 'veg' }), { dish_id: 'D0002' }), 'DIET_BLOCKED');
  const closed = catalogue.restaurants.find((r) => !r.is_open)!;
  await refuses(changeCart(db, await person({ city: closed.city }), { dish_id: catalogue.menu.get(closed.id)![0]!.id }), 'RESTAURANT_CLOSED');
  await refuses(changeCart(db, await person({ city: 'Mumbai' }), { dish_id: idli }), 'OUT_OF_DELIVERY_AREA');
  await refuses(changeCart(db, user, { dish_id: idli, quantity: 51 }), 'INVALID_QUANTITY');
  await refuses(changeCart(db, user, { dish_id: idli, quantity: -1 }), 'INVALID_QUANTITY');
  await refuses(changeCart(db, user, { dish_id: 'D9999' }), 'DISH_NOT_FOUND');
  await changeCart(db, user, { dish_id: idli });
  const other = catalogue.dishes.find((d) => d.restaurant_id !== 'R001' && catalogue.restaurant.get(d.restaurant_id)!.city === 'Bengaluru'
    && catalogue.restaurant.get(d.restaurant_id)!.is_open && checkDish(d, user).ok)!;
  await refuses(changeCart(db, user, { dish_id: other.id }), 'DIFFERENT_RESTAURANT');
  assert.equal((await readCart(db, user)).items[0]!.dish_id, idli, 'a refusal leaves the cart untouched');
  assert.equal((await changeCart(db, user, { dish_id: other.id, start_new_cart: true })).items.length, 1);
});

test('an allergy said in chat sticks, even across a new cart', async () => {
  const user = await person();
  await changeCart(db, user, { dish_id: idli, avoid_allergens: ['nuts'] });
  await refuses(changeCart(db, user, { dish_id: upma, avoid_allergens: [] }), 'ALLERGEN_BLOCKED');
  await refuses(changeCart(db, user, { dish_id: upma, start_new_cart: true }), 'ALLERGEN_BLOCKED');
  await changeCart(db, user, { dish_id: idli, start_new_cart: true });
  await refuses(changeCart(db, user, { dish_id: upma }), 'ALLERGEN_BLOCKED');
});

test('spending and time limits said in chat are enforced', async () => {
  const user = await person();
  await refuses(changeCart(db, user, { dish_id: idli, quantity: 2, max_total: 300 }), 'OVER_SPENDING_LIMIT');
  await refuses(changeCart(db, user, { dish_id: idli, max_eta_minutes: 5 }), 'TOO_SLOW');
});

test('order: preview, place, track, cancel', async () => {
  const user = await person();
  await changeCart(db, user, { dish_id: idli });
  const preview = await previewOrder(db, user);
  assert.equal(preview.total, 286);
  assert.equal(preview.safety_receipt.every((c) => c.result === 'pass'), true);
  const order = await placeOrder(db, user, preview.confirmation_id);
  assert.equal(order.status, 'PLACED');
  assert.equal((await readCart(db, user)).items.length, 0);
  assert.equal((await trackOrder(db, user)).order_id, order.order_id);
  assert.equal((await cancelOrder(db, user, order.order_id)).status, 'CANCELLED');
  await refuses(cancelOrder(db, user, order.order_id), 'CANNOT_CANCEL');
});

test('no order without a valid, unexpired, unused confirmation for this exact cart and user', async () => {
  const user = await person();
  await changeCart(db, user, { dish_id: idli });
  await refuses(placeOrder(db, user, 'cnf_made_up'), 'CONFIRMATION_INVALID');

  const first = await previewOrder(db, user);
  await refuses(placeOrder(db, await person(), first.confirmation_id), 'CONFIRMATION_INVALID');

  await changeCart(db, user, { dish_id: idli });
  await refuses(placeOrder(db, user, first.confirmation_id), 'CART_CHANGED');

  const old = await previewOrder(db, user);
  await db.query(`UPDATE previews SET expires_at = now() - interval '1 second' WHERE id=$1`, [old.confirmation_id]);
  await refuses(placeOrder(db, user, old.confirmation_id), 'CONFIRMATION_EXPIRED');

  const good = await previewOrder(db, user);
  await placeOrder(db, user, good.confirmation_id);
  await refuses(placeOrder(db, user, good.confirmation_id), 'CONFIRMATION_USED');
});

test('two simultaneous calls with one confirmation create one order', async () => {
  const user = await person();
  await changeCart(db, user, { dish_id: idli });
  const { confirmation_id } = await previewOrder(db, user);
  const results = await Promise.allSettled(Array.from({ length: 5 }, () => placeOrder(db, user, confirmation_id)));
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal((await db.query('SELECT id FROM orders WHERE user_id=$1', [user.id])).length, 1);
});

test('an allergy added to the profile later blocks the preview and the old confirmation', async () => {
  const user = await person();
  await changeCart(db, user, { dish_id: upma });
  const preview = await previewOrder(db, user);
  const updated = await updateProfile(db, user.id, { diet: 'nonveg', allergens: ['gluten'], city: 'Bengaluru' });
  await refuses(placeOrder(db, updated, preview.confirmation_id), 'CART_CHANGED');
  await refuses(previewOrder(db, updated), 'ALLERGEN_BLOCKED');
});

test('above ₹2,000 the server must ask again, and claiming a yes up front does not skip it', async () => {
  const user = await person();
  await changeCart(db, user, { dish_id: idli, quantity: 7 }); // ₹2,002
  const { confirmation_id, needs_second_confirmation, over_budget } = await previewOrder(db, user);
  assert.equal(needs_second_confirmation && over_budget, true);
  await refuses(placeOrder(db, user, confirmation_id, true), 'HIGH_VALUE_CONFIRMATION_REQUIRED');
  await refuses(placeOrder(db, user, confirmation_id), 'HIGH_VALUE_CONFIRMATION_REQUIRED');
  assert.equal((await placeOrder(db, user, confirmation_id, true)).total, 2002);
});

test('other people cannot see or cancel an order', async () => {
  const user = await person();
  await changeCart(db, user, { dish_id: idli });
  const order = await placeOrder(db, user, (await previewOrder(db, user)).confirmation_id);
  const stranger = await person();
  await refuses(trackOrder(db, stranger, order.order_id), 'ORDER_NOT_FOUND');
  await refuses(cancelOrder(db, stranger, order.order_id), 'ORDER_NOT_FOUND');
});

test('the simulator walks through every status in order', () => {
  const t0 = new Date('2026-12-27T00:00:00Z');
  const at = (s: number) => timeline(t0, null, new Date(t0.getTime() + s * 1000)).at(-1)!.status;
  assert.deepEqual([0, 20, 60, 120, 180, 9999].map(at),
    ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED', 'DELIVERED']);
});

test('login: right password only, no duplicate email, tokens expire and can be revoked', async () => {
  const profile = { diet: 'veg', city: 'bangalore' };
  const user = await createUser(db, profile, { email: 'A@example.test', password: 'correct horse' });
  assert.equal(user.city, 'Bengaluru');
  assert.equal((await logIn(db, 'a@example.test', 'correct horse')).id, user.id);
  await refuses(logIn(db, 'a@example.test', 'wrong'), 'BAD_LOGIN');
  await refuses(logIn(db, 'nobody@example.test', 'wrong'), 'BAD_LOGIN');
  await refuses(createUser(db, profile, { email: 'a@example.test', password: 'x' }), 'EMAIL_TAKEN');
  const token = await issueToken(db, user.id, 'mcp');
  assert.equal((await verifyToken(db, token))?.user.id, user.id);
  await db.query(`UPDATE tokens SET expires_at = now() - interval '1 second' WHERE user_id=$1`, [user.id]);
  assert.equal(await verifyToken(db, token), undefined);
  const next = await issueToken(db, user.id, 'mcp');
  await revokeToken(db, next);
  assert.equal(await verifyToken(db, next), undefined);
});
