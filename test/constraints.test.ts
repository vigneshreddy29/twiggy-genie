// Gates G3 (rules the user stated are kept) and G4 (missing evidence means no).
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { changeCart, clearCart, readCart } from '../src/cart.ts';
import { catalogue } from '../src/catalogue.ts';
import { listConstraints, recordConstraints, removeConstraint, searchFor } from '../src/constraints.ts';
import type { Db } from '../src/db.ts';
import type { Model } from '../src/llm.ts';
import { placeOrder, previewOrder } from '../src/orders.ts';
import { checkDish, normaliseAllergens } from '../src/safety.ts';
import { person, refuses, serve, testDb } from './helpers.ts';

let db: Db;
before(async () => { db = await testDb(); });
after(() => db.close());
const dosa = 'D0001'; const chicken = 'D0002'; const upma = 'D0003'; const idli = 'D0005';
const dishes = (r: Awaited<ReturnType<typeof searchFor>>) => r.restaurants.flatMap((x) => x.dishes);

test('the plan\'s multi-turn story: "no nuts" holds through every later step until the person removes it', async () => {
  const user = await person(db);
  await searchFor(db, user, { query: 'upma', avoid_allergens: ['nuts'] }, 'chat');
  const holds = async (step: string) => { await assert.rejects(changeCart(db, user, { dish_id: upma }), (e: any) => e.code === 'ALLERGEN_BLOCKED', step); };
  await holds('straight away');
  await changeCart(db, user, { dish_id: idli, diet: 'veg' }); await holds('after adding vegetarian');
  assert.ok(dishes(await searchFor(db, user, { min_spice: 3 }, 'chat')).every((d) => !d.allergens.some((a) => /nut/.test(a)) && d.veg_type === 'veg')); await holds('after asking for more spice');
  await changeCart(db, user, { dish_id: idli, mode: 'set', quantity: 2 }); await holds('after changing quantity');
  await changeCart(db, user, { dish_id: idli, mode: 'set', quantity: 0 }); await holds('after emptying the cart');
  await changeCart(db, user, { dish_id: idli, start_new_cart: true, avoid_allergens: [] }); await holds('after a new cart and an empty list');
  await placeOrder(db, user, (await previewOrder(db, user)).confirmation_id); await holds('after an order');
  await db.tx((sql) => clearCart(sql, user.id, true)); await holds('after the person clears the cart');
  for (const c of (await listConstraints(db, user)).active.filter((x) => x.source === 'chat')) await removeConstraint(db, user, c.id);
  assert.equal((await changeCart(db, user, { dish_id: upma })).items.length, 1, 'removed by the person on their own screen');
});

test('each rule keeps its words, level, source and version, and old versions stay as history', async () => {
  const user = await person(db, { allergens: ['soy'] });
  await recordConstraints(db, user, { avoid_allergens: ['Moongphali'], max_total: 300 }, 'chat');
  await recordConstraints(db, user, { max_total: 400 }, 'chat');
  const { active, history } = await listConstraints(db, user);
  const find = (value: string) => active.find((c) => c.value === value)!;
  assert.deepEqual([find('peanut').said, find('peanut').level, find('peanut').scope, find('peanut').source], ['Moongphali', 'protected', 'user', 'chat']);
  assert.deepEqual([find('soy').source, find('soy').level, find('400').level], ['profile', 'protected', 'strict']);
  assert.deepEqual(history.map((c) => [c.value, c.state]), [['300', 'superseded']]);
  assert.ok(find('400').version > history[0]!.version);
});

test('repeating a rule changes nothing; two people saying it at once saves it once', async () => {
  const user = await person(db);
  const first = await recordConstraints(db, user, { avoid_allergens: ['peanut'], max_total: 300 }, 'chat');
  const again = await Promise.all([1, 2, 3].map(() => recordConstraints(db, user, { avoid_allergens: ['groundnuts'], max_total: 300 }, 'chat')));
  assert.ok(again.every((l) => l.version === first.version));
});

test('a limit holds after a refusal and a new cart, and ends with the order', async () => {
  const user = await person(db);
  await refuses(changeCart(db, user, { dish_id: dosa, max_total: 300 }), 'OVER_SPENDING_LIMIT');
  await refuses(changeCart(db, user, { dish_id: dosa }), 'OVER_SPENDING_LIMIT');
  await changeCart(db, user, { dish_id: idli });
  await refuses(changeCart(db, user, { dish_id: dosa, start_new_cart: true }), 'OVER_SPENDING_LIMIT');
  await placeOrder(db, user, (await previewOrder(db, user)).confirmation_id);
  assert.equal((await changeCart(db, user, { dish_id: dosa })).total, 343);
});

test('a stated diet can only get stricter', async () => {
  const user = await person(db);
  await refuses(changeCart(db, user, { dish_id: chicken, diet: 'veg' }), 'DIET_BLOCKED');
  await refuses(changeCart(db, user, { dish_id: chicken, diet: 'nonveg' }), 'DIET_BLOCKED');
  await refuses(changeCart(db, await person(db, { diet: 'veg' }), { dish_id: chicken, diet: 'nonveg' }), 'DIET_BLOCKED');
});

test('changing any rule cancels an open confirmation', async () => {
  for (const rule of [{ avoid_allergens: ['egg'] }, { max_total: 5000 }, { max_eta_minutes: 90 }, { diet: 'veg' }]) {
    const user = await person(db);
    await changeCart(db, user, { dish_id: idli });
    const { confirmation_id } = await previewOrder(db, user);
    await recordConstraints(db, user, rule, 'chat');
    await refuses(placeOrder(db, user, confirmation_id), 'CART_CHANGED');
  }
});

test('three answers: compatible, incompatible, unverified; and each reason names its source', () => {
  const check = (id: string, ...allergens: string[]) => checkDish(catalogue.dish.get(id)!, { diet: 'nonveg', allergens: normaliseAllergens(allergens) });
  assert.equal(check(idli, 'peanut').state, 'compatible');
  assert.deepEqual([check(upma, 'kaju').state, check(upma, 'kaju').blocks[0]!.source], ['incompatible', 'allergens']);
  assert.deepEqual([check(idli, 'sesame').state, check(idli, 'sesame').blocks[0]!.source], ['unverified', 'not recorded']);
  assert.equal(check(chicken, 'fish').state, 'unverified');
  assert.equal(check(idli, 'fish').state, 'compatible');
  assert.deepEqual(normaliseAllergens(['moongphali']), ['peanut'], 'peanut is not every nut');
  assert.deepEqual(normaliseAllergens(['kaju']), ['tree_nut']);
});

test('an allergy the data does not cover is remembered and keeps blocking', async () => {
  const user = await person(db);
  await refuses(changeCart(db, user, { dish_id: idli, avoid_allergens: ['til'] }), 'ALLERGEN_UNVERIFIABLE');
  await refuses(changeCart(db, user, { dish_id: idli }), 'ALLERGEN_UNVERIFIABLE');
  assert.equal((await readCart(db, user)).items.length, 0);
});

test('every preview states the limits of the data and never calls food safe', async () => {
  const user = await person(db, { allergens: ['peanut'] });
  await changeCart(db, user, { dish_id: idli });
  const preview = await previewOrder(db, user);
  assert.match(preview.limitations.join(' '), /cross-contact/);
  assert.doesNotMatch(JSON.stringify(preview.safety_receipt), /\bsafe\b|allergen.free/i);
});

test('Genie: code saves the allergy before the AI acts, even if the AI jumps straight to a preview', async () => {
  const steps: any[] = [];
  const model: Model = async (_m, _t, onText) => {
    const step = steps.shift() ?? 'ok';
    if (typeof step === 'string') onText(step);
    return { text: typeof step === 'string' ? step : '', inputTokens: 0, outputTokens: 0, model: 'fake',
      toolCalls: typeof step === 'string' ? [] : [{ id: '1', type: 'function', function: { name: step[0], arguments: JSON.stringify(step[1]) } }] };
  };
  const app = await serve(db, model);
  try {
    const say = async (token: string, message: string, ...script: any[]) => {
      steps.splice(0, steps.length, ...script);
      const res = await fetch(`${app.base}/api/chat`, { method: 'POST', body: JSON.stringify({ message }), headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` } });
      return (await res.text()).split('\n\n').filter(Boolean).map((l) => JSON.parse(l.slice(6)));
    };
    const user = await person(db);
    const token = await app.token(user.id, 'session');
    await changeCart(db, user, { dish_id: upma });
    assert.ok(!(await say(token, 'order it, no nuts please', ['preview_order', {}])).some((e) => e.type === 'preview'));
    await say(token, 'I am vegetarian');
    assert.equal((await readCart(db, user)).limits.diet, 'veg');

    const other = await person(db);
    const otherToken = await app.token(other.id, 'session');
    await changeCart(db, other, { dish_id: idli, max_total: 300 });
    await say(otherToken, 'add one more', ['add_to_cart', { dish_id: idli, max_total: 900 }]);
    assert.deepEqual([(await readCart(db, other)).limits.max_total, (await readCart(db, other)).total], [300, 286], 'the AI cannot raise the limit alone');
    await say(otherToken, 'ok go up to 600, add one more', ['add_to_cart', { dish_id: idli, max_total: 600 }]);
    assert.equal((await readCart(db, other)).total, 572);
  } finally { app.close(); }
});
