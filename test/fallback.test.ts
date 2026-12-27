// U-01, Recovery: when no AI is available, Genie still offers real dishes and never touches the cart.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { plainSearch } from '../src/agent.ts';
import { changeCart, readCart } from '../src/cart.ts';
import { catalogue } from '../src/catalogue.ts';
import type { Db } from '../src/db.ts';
import type { Model } from '../src/llm.ts';
import { checkDish } from '../src/safety.ts';
import type { ProfileInput } from '../src/users.ts';
import { person, serve, testDb } from './helpers.ts';

let db: Db; let app: Awaited<ReturnType<typeof serve>>;
let script: ((onText: (t: string) => void) => [string, string] | void)[] = [];
const model: Model = async (_m, _t, onText) => {
  const step = script.shift();
  if (!step) throw new Error('daily limit reached');
  const call = step(onText);
  if (!call) throw new Error('daily limit reached');
  return { text: '', inputTokens: 0, outputTokens: 0, model: 'fake', toolCalls: [{ id: '1', type: 'function', function: { name: call[0], arguments: call[1] } }] };
};
before(async () => { db = await testDb(); app = await serve(db, model); });
after(async () => { app.close(); await db.close(); });
async function chat(message: string, over: Partial<ProfileInput> = {}, prepare = async (_u: Awaited<ReturnType<typeof person>>) => {}) {
  const user = await person(db, over);
  await prepare(user);
  const res = await fetch(`${app.base}/api/chat`, { method: 'POST', body: JSON.stringify({ message }), headers: { 'content-type': 'application/json', authorization: `Bearer ${await app.token(user.id, 'session')}` } });
  const events = (await res.text()).split('\n\n').filter(Boolean).map((l) => JSON.parse(l.slice(6)));
  const text = events.filter((e) => e.type === 'text').map((e) => e.text).join('');
  // "from X" in English, "X se" in Hinglish.
  const lines = [...text.matchAll(/^(.+), ₹(\d+), (?:from )?(.+?)(?: se)?$/gm)].map(([, name, price, restaurant]) =>
    catalogue.dishes.find((d) => d.name === name && d.price === Number(price) && catalogue.restaurant.get(d.restaurant_id)!.name === restaurant));
  return { user, events, text, dishes: lines, fallback: events.some((e) => e.type === 'fallback'), error: events.find((e) => e.type === 'error')?.message, cart: await readCart(db, user) };
}

test('real dishes that fit the person are offered, and nothing is added or ordered', async () => {
  for (const [message, over] of [['order one idli sambar', {}], ['300 ke andar spicy veg chahiye', {}], ['show me biryani', { allergens: ['dairy'] }], ['ek dosa order kar do', { diet: 'jain' }]] as [string, Partial<ProfileInput>][]) {
    const r = await chat(message, over);
    assert.ok(r.fallback && !r.error, `${message}: ${r.error}`);
    assert.ok(r.dishes.length && r.dishes.every(Boolean), r.text);
    for (const d of r.dishes) assert.ok(checkDish(d!, r.user).ok, d!.name);
    if (message.startsWith('300')) for (const d of r.dishes) assert.ok(d!.price <= 300 && d!.spice_level >= 3 && d!.veg_type === 'veg', d!.name);
    assert.deepEqual(r.cart.items, []);
    assert.match(r.text, /not added or ordered|kuch add ya order nahi kiya/);
    assert.ok(!r.events.some((e) => e.type === 'preview' || e.type === 'order'));
  }
});
test('an allergy said during the outage is saved and obeyed', async () => {
  const r = await chat('anda nahi chahiye, biryani dikhao');
  assert.deepEqual(r.cart.limits.avoid_allergens, ['egg']);
  assert.ok(r.fallback && r.dishes.length);
  for (const d of r.dishes) assert.ok(checkDish(d!, { diet: 'nonveg', allergens: ['egg'] }).ok, d!.name);
});
test('it does not guess when understanding is needed', async () => {
  for (const m of ['hello', 'where is my order', 'swap the paneer for something less spicy', 'make it two', 'cancel it', 'something nice', 'ek aur add karo']) assert.equal(plainSearch(m), undefined, m);
  const r = await chat('swap the dosa for something mild', {}, async (u) => { await changeCart(db, u, { dish_id: 'D0005' }); });
  assert.match(r.error, /cart is saved/);
  assert.equal(r.cart.total, 286);
});
test('an AI that fails after speaking or changing the cart gets no second answer', async () => {
  script = [(say) => { say('Let me look for dosa'); }];
  assert.ok((await chat('dosa please')).error);
  script = [() => ['add_to_cart', '{"dish_id":"D0005"}']];
  const r = await chat('order one idli sambar');
  assert.ok(r.error && !r.fallback);
  assert.equal(r.cart.total, 286);
});
