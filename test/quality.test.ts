// Weaknesses found by attacking our own first version. Each test failed before its fix.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { allergensIn, compact, isYes } from '../src/agent.ts';
import { changeCart, readCart } from '../src/cart.ts';
import { recordConstraints } from '../src/constraints.ts';
import { openDb, type Db } from '../src/db.ts';
import { understand } from '../src/query.ts';
import { getMenu, searchRestaurants } from '../src/search.ts';
import { createUser, type ProfileInput } from '../src/users.ts';

let db: Db;
before(async () => { db = await openDb(''); });
after(() => db.close());
const person = (over: Partial<ProfileInput> = {}) =>
  createUser(db, { diet: 'nonveg', allergens: [], city: 'Bengaluru', budget: 500, ...over });
const refuses = (work: Promise<unknown>, code: string) =>
  assert.rejects(work, (e: { code?: string }) => { assert.equal(e.code, code); return true; });

test('an allergy said once is remembered, even if that request was refused', async () => {
  const user = await person();
  await refuses(changeCart(db, user, { dish_id: 'D0003', avoid_allergens: ['nuts'] }), 'ALLERGEN_BLOCKED');
  await refuses(changeCart(db, user, { dish_id: 'D0003' }), 'ALLERGEN_BLOCKED');
});

test('an allergy said while searching also protects the cart and the menu', async () => {
  const user = await person();
  const avoid = (await recordConstraints(db, user, { avoid_allergens: ['tree nuts'] }, 'assistant')).avoid_allergens;
  assert.deepEqual(avoid, ['tree_nut']);
  await refuses(changeCart(db, user, { dish_id: 'D0003' }), 'ALLERGEN_BLOCKED');
  assert.equal(getMenu(user, 'R001', avoid).dishes.find((d) => d.dish_id === 'D0003')!.can_order, false);
});

test('a word we cannot check blocks that request, but does not jam every later order', async () => {
  const user = await person();
  await refuses(changeCart(db, user, { dish_id: 'D0005', avoid_allergens: ['onion'] }), 'ALLERGEN_UNVERIFIABLE');
  assert.equal((await changeCart(db, user, { dish_id: 'D0005' })).items.length, 1);
  assert.deepEqual((await readCart(db, user)).limits.avoid_allergens, []);
});

test('search understands how people really type', async () => {
  const mumbai = await person({ city: 'Mumbai' });
  const user = await person();
  const names = (u: typeof user, query: string) =>
    searchRestaurants(u, { query, limit: 20 }).restaurants.flatMap((r) => r.dishes);
  for (const q of ['chicken biriyani', 'chiken briyani', 'Chicken Biryanis']) {
    const dishes = names(mumbai, q);
    assert.ok(dishes.length && dishes.every((d) => /chicken biryani/i.test(d.name)), q);
  }
  const spicy = names(user, 'spicy paneer');
  assert.ok(spicy.length && spicy.every((d) => /paneer/i.test(d.name) && d.spice_level >= 3));
  const veg = names(user, 'vegetarian dinner');
  assert.ok(veg.length && veg.every((d) => d.veg_type === 'veg'));
  const jain = names(user, 'jain food');
  assert.ok(jain.length && jain.every((d) => d.jain_friendly));
  const dosa = names(user, 'some dosa please');
  assert.ok(dosa.length && dosa.every((d) => /dosa/i.test(d.name)));
  for (const full of ['Dosa Junction 7', 'dosa junction 7 brownie', 'order from Dosa Junction 7']) {
    const result = searchRestaurants(user, { query: full });
    assert.deepEqual(result.restaurants.map((r) => r.restaurant_id), ['R007'], full);
  }
  assert.ok(names(user, 'sweets').some((d) => /custard|jamun|brownie|rasmalai|chikki/i.test(d.name)));
});

test('search never turns an unknown food into a different one', () => {
  for (const food of ['pizza', 'burger', 'pasta', 'sushi', 'sandwich', 'momos', 'coffee', 'pancake', 'burrito', 'tacos'])
    assert.equal(understand(food).unknown.length, 1, food);
  assert.deepEqual(understand('chiken briyani').corrected, { chiken: 'chicken', briyani: 'biryani' });
});

test('an impossible request explains the smallest change that would work', async () => {
  const user = await person({ diet: 'veg', allergens: ['peanut'] });
  const cheap = searchRestaurants(user, { query: 'paneer', max_price: 100 });
  assert.equal(cheap.total, 0);
  const price = cheap.closest.find((c) => c.change === 'max_price')!;
  assert.ok(Number(price.to) > 100);
  assert.ok(searchRestaurants(user, { query: 'paneer', max_price: Number(price.to) }).total > 0, 'the suggestion really works');
  const fast = searchRestaurants(user, { max_eta_minutes: 5 }).closest.find((c) => c.change === 'max_eta_minutes')!;
  assert.ok(searchRestaurants(user, { max_eta_minutes: Number(fast.to) }).total > 0);
});

test('the smallest change is never about allergy or diet', async () => {
  const user = await person({ diet: 'veg', allergens: ['soy'] });
  const result = searchRestaurants(user, { cuisine: 'Chinese' });
  assert.equal(result.total, 0);
  assert.ok(result.closest.every((c) => ['cuisine', 'max_price', 'max_eta_minutes', 'min_spice', 'max_spice', 'min_rating'].includes(c.change)));
});

test('a restaurant that does not exist gives similar names, not a silent swap', async () => {
  const result = searchRestaurants(await person({ city: 'Hyderabad' }), { query: 'Spice House 7' });
  assert.equal(result.total, 0);
  assert.ok(result.similar_restaurants.includes('Spice House 64'));
});

test('more real ways to say yes, and still no false yes', () => {
  for (const m of ['yes go for it', 'kardo', 'haan kardo', 'proceed', 'sounds good', 'yess', 'done, order it', 'haan ji order kar do', 'perfect'])
    assert.equal(isYes(m), true, m);
  for (const m of ['no', 'nahi', 'mat karo', 'haan but kam spicy', 'yes, add one more', 'dont proceed', "don't do it", 'not good', 'good', 'order', 'go', 'yes to desserts'])
    assert.equal(isYes(m), false, m);
});

test('more real ways to mention an allergy', () => {
  assert.deepEqual(allergensIn("I can't eat nuts"), ['peanut', 'tree_nut']);
  assert.deepEqual(allergensIn('mujhe peanut se allergy hai'), ['peanut']);
  assert.deepEqual(allergensIn("I don't eat eggs"), ['egg']);
  assert.deepEqual(allergensIn('dairy intolerant'), ['dairy']);
  assert.deepEqual(allergensIn('dairy-free dessert'), ['dairy']);
  assert.deepEqual(allergensIn('I want peanut chikki and egg biryani'), []);
});

test('the AI gets the facts it needs in far fewer characters', async () => {
  const user = await person();
  const search = searchRestaurants(user, {});
  const small = compact('search_restaurants', search);
  assert.ok(small.length < JSON.stringify(search).length * 0.5);
  for (const r of search.restaurants.slice(0, 5)) assert.ok(small.includes(r.dishes[0]!.dish_id));
  const menu = getMenu(await person({ allergens: ['gluten'] }), 'R001');
  const smallMenu = compact('get_menu', menu);
  assert.ok(smallMenu.length < JSON.stringify(menu).length * 0.6);
  for (const d of menu.dishes.filter((x) => x.can_order)) assert.ok(smallMenu.includes(d.dish_id));
});
