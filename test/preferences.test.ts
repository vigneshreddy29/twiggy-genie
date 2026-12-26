// L-01, L-04, L-05: a taste is remembered as a preference. It changes the order of results and nothing else.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { changeCart, readCart } from '../src/cart.ts';
import { listConstraints, readLimits, recordConstraints, removeConstraint, searchFor } from '../src/constraints.ts';
import type { Db } from '../src/db.ts';
import { placeOrder, previewOrder } from '../src/orders.ts';
import { rank } from '../src/ranking.ts';
import type { User } from '../src/users.ts';
import { person, refuses, serve, testDb } from './helpers.ts';

let db: Db;
before(async () => { db = await testDb(); });
after(() => db.close());
const idli = 'D0005';
const tastes = async (u: User) => (await listConstraints(db, u)).active.filter((c) => c.level === 'preference').map((c) => [c.type, c.value]);
const everyDish = (r: Awaited<ReturnType<typeof searchFor>>) => r.restaurants.map((x) => `${x.restaurant_id}:${x.match_count}`).sort();

test('"spicy" is kept as a preference with its source, scope and version', async () => {
  const user = await person(db);
  await searchFor(db, user, { query: 'spicy biryani' }, 'chat');
  const kept = (await listConstraints(db, user)).active.find((c) => c.type === 'taste')!;
  assert.deepEqual([kept.value, kept.level, kept.scope, kept.source, kept.version, kept.state], ['spicy', 'preference', 'order', 'chat', 1, 'active']);
});

test('it changes the order of a later search, never which dishes are allowed', async () => {
  const user = await person(db);
  const plain = await searchFor(db, user, { limit: 20 }, 'chat');
  await searchFor(db, user, { min_spice: 3 }, 'chat');
  const now = await searchFor(db, user, { limit: 20 }, 'chat');
  assert.deepEqual(everyDish(now), everyDish(plain));
  assert.ok(now.restaurants[0]!.dishes[0]!.spice_level >= 3);
  assert.match(now.ranking.why_first.join(' '), /spicy/);
});

test('ranking puts the taste first when balanced, but only breaks ties when price or speed was asked for', () => {
  const dish = (id: string, price: number, spice_level: number) => ({ dish: { id, price, spice_level, rating: 4 } as any, eta: 20 });
  const list = [dish('A', 100, 0), dish('B', 200, 4), dish('C', 100, 4)];
  const ids = (...args: Parameters<typeof rank> extends [any, ...infer R] ? R : never) => rank(list, ...args).ranked.map((c) => c.dish.id);
  assert.deepEqual(ids('balanced', 'spicy'), ['C', 'B', 'A']);
  assert.deepEqual(ids('cheapest', 'spicy'), ['C', 'A', 'B']);
  assert.deepEqual(ids('balanced', 'mild'), ['A', 'C', 'B']);
  assert.deepEqual(ids('balanced'), ['A', 'C', 'B']);
});

test('a new taste replaces the old one, and the old one stays as history', async () => {
  const user = await person(db);
  await searchFor(db, user, { query: 'spicy' }, 'chat');
  await searchFor(db, user, { query: 'spicy' }, 'chat');
  await searchFor(db, user, { query: 'less spicy please' }, 'app');
  assert.deepEqual(await tastes(user), [['taste', 'mild']]);
  assert.deepEqual((await listConstraints(db, user)).history.map((c) => [c.value, c.state, c.version]), [['spicy', 'superseded', 1]]);
});

test('"cheapest" is remembered until the person asks for balanced', async () => {
  const user = await person(db);
  await searchFor(db, user, { query: 'cheapest dosa' }, 'chat');
  assert.equal((await searchFor(db, user, { query: 'biryani' }, 'chat')).ranking.preference, 'cheapest');
  assert.equal((await searchFor(db, user, { query: 'biryani', prefer: 'balanced' }, 'chat')).ranking.preference, 'balanced');
  assert.deepEqual(await tastes(user), []);
});

test('a contradictory or neutral spice filter is not a preference', async () => {
  const user = await person(db);
  await refuses(searchFor(db, user, { min_spice: 5, max_spice: 1 }, 'chat'), 'CONTRADICTORY_FILTERS');
  await searchFor(db, user, { min_spice: 0, max_spice: 5 }, 'chat');
  assert.deepEqual(await tastes(user), []);
});

test('allergy, diet and spending limit hold exactly as before with a preference in place', async () => {
  const user = await person(db, { allergens: ['peanut'] });
  await recordConstraints(db, user, { avoid_allergens: ['gluten'], diet: 'veg', max_total: 300 }, 'chat');
  const limits = await readLimits(db, user.id);
  await searchFor(db, user, { min_spice: 3, prefer: 'cheapest' }, 'chat');
  assert.deepEqual(await readLimits(db, user.id), limits);
  const found = await searchFor(db, user, { limit: 20 }, 'chat');
  for (const d of found.restaurants.flatMap((r) => r.dishes)) assert.ok(d.veg_type === 'veg' && !d.allergens.some((a) => ['peanut', 'gluten'].includes(a)), d.name);
  await refuses(changeCart(db, user, { dish_id: 'D0003' }), 'ALLERGEN_BLOCKED');
  await refuses(changeCart(db, user, { dish_id: 'D0002' }), 'DIET_BLOCKED');
  await refuses(changeCart(db, user, { dish_id: idli, quantity: 2 }), 'OVER_SPENDING_LIMIT');
});

test('a preference does not cancel an approval, and removing it does not either; a real rule still does', async () => {
  const user = await person(db);
  await changeCart(db, user, { dish_id: idli });
  const { confirmation_id } = await previewOrder(db, user);
  await searchFor(db, user, { query: 'spicy' }, 'chat');
  await removeConstraint(db, user, (await listConstraints(db, user)).active.find((c) => c.type === 'taste')!.id);
  await searchFor(db, user, { query: 'mild' }, 'chat');
  assert.equal((await placeOrder(db, user, confirmation_id)).status, 'PLACED');
  assert.deepEqual(await tastes(user), [], 'it lasts for one order');

  await changeCart(db, user, { dish_id: idli });
  const next = await previewOrder(db, user);
  await recordConstraints(db, user, { max_total: 5000 }, 'chat');
  await refuses(placeOrder(db, user, next.confirmation_id), 'CART_CHANGED');
});

test('an outside assistant\'s searches are unchanged: they neither save a taste nor use one', async () => {
  const user = await person(db);
  const plain = await searchFor(db, user, { query: 'biryani' }, 'assistant');
  await searchFor(db, user, { min_spice: 3, prefer: 'cheapest' }, 'assistant');
  assert.deepEqual(await tastes(user), []);
  await searchFor(db, user, { query: 'cheapest spicy' }, 'chat');
  assert.deepEqual(await searchFor(db, user, { query: 'biryani' }, 'assistant'), plain);
  assert.deepEqual(Object.keys((await readCart(db, user)).limits).sort(), ['avoid_allergens', 'diet', 'max_eta_minutes', 'max_total', 'version']);
});

test('only the owner, on their own screen, can remove a preference; others never see it', async () => {
  const app = await serve(db);
  try {
    const [user, other] = [await person(db), await person(db)];
    const token = await app.token(user.id, 'session');
    await app.http('POST', '/api/search', token, { query: 'spicy' });
    const { id } = (await app.http('GET', '/api/constraints', token)).body.active.find((c: any) => c.type === 'taste');
    assert.equal((await app.http('DELETE', `/api/constraints/${id}`, await app.token(user.id, 'mcp'))).status, 403);
    assert.equal((await app.http('DELETE', `/api/constraints/${id}`, await app.token(other.id, 'session'))).status, 404);
    assert.deepEqual([await tastes(user), await tastes(other)], [[['taste', 'spicy']], []]);
    assert.equal((await app.http('DELETE', `/api/constraints/${id}`, token)).status, 200);
    assert.deepEqual(await tastes(user), []);
  } finally { app.close(); }
});

test('an active allergy is always listed, however many times a taste changed', async () => {
  const user = await person(db);
  await recordConstraints(db, user, { avoid_allergens: ['egg'] }, 'chat');
  for (let i = 0; i < 52; i++) await searchFor(db, user, { query: i % 2 ? 'mild' : 'spicy' }, 'chat');
  assert.ok((await listConstraints(db, user)).active.some((c) => c.value === 'egg' && c.level === 'protected'));
});
