import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { catalogue } from '../src/catalogue.ts';
import type { Db } from '../src/db.ts';
import type { Message, Model } from '../src/llm.ts';
import { person, serve, testDb } from './helpers.ts';

/** The AI is scripted and forgets every limit, so whatever holds here is held by code. */
type Step = string | [name: string, args: object];
let script: Step[] = [];
let seen: Message[] = [];
const forgetful: Model = async (messages, _tools, onText) => {
  seen = structuredClone(messages);
  const step = script.shift() ?? 'Here you go.';
  if (typeof step === 'string') onText(step);
  return { text: typeof step === 'string' ? step : '', inputTokens: 0, outputTokens: 0, model: 'fake',
    toolCalls: typeof step === 'string' ? [] : [{ id: 'c', type: 'function', function: { name: step[0], arguments: JSON.stringify(step[1]) } }] };
};
let db: Db; let app: Awaited<ReturnType<typeof serve>>;
before(async () => { db = await testDb(); app = await serve(db, forgetful); });
after(async () => { app.close(); await db.close(); });

const HYDERABAD = { diet: 'veg', allergens: ['peanut'], city: 'Hyderabad', budget: 300 };
async function guest(profile: object = HYDERABAD) {
  const user = await person(db, profile);
  const token = await app.token(user.id, 'session');
  const call = (method: string, path: string, body?: object) => app.http(method, `/api${path}`, token, body);
  return {
    user, call,
    async say(message: string, ...steps: Step[]) {
      script = steps;
      const res = await fetch(`${app.base}/api/chat`, { method: 'POST', body: JSON.stringify({ message }), headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` } });
      const events = (await res.text()).split('\n\n').filter(Boolean).map((l) => JSON.parse(l.slice(6)));
      return { events, text: events.filter((e) => e.type === 'text').map((e) => e.text).join('') };
    },
    add: async (dish_id: string, more: object = {}) => { const { status, body } = await call('POST', '/cart', { dish_id, ...more }); return status === 200 ? body.total : body.error.code; },
    limits: async () => { const { limits } = (await call('GET', '/cart')).body; return [limits.max_total, limits.max_eta_minutes]; },
    preview: async () => (await call('POST', '/orders/preview')).body,
  };
}
const dish = (name: string, price: number) => catalogue.dishes.find((d) => d.name === name && d.price === price && catalogue.restaurant.get(d.restaurant_id)!.city === 'Hyderabad' && catalogue.restaurant.get(d.restaurant_id)!.is_open)!.id;
const DOSA = dish('Mysore Masala Dosa', 184);
const BIRYANI = 'D2484'; // Veg Dum Biryani (Large), ₹228, quick enough for a 30-minute limit

test('audit P0-01: a total budget said while only looking still holds for a dish added from the menu', async () => {
  const g = await guest();
  await g.say('I have a strict total budget of ₹180. Please show me a vegetarian idli sambar under 30 minutes. No peanuts. Do not order yet.', ['search_restaurants', { query: 'idli sambar', max_price: 180, max_eta_minutes: 30 }]);
  assert.deepEqual(await g.limits(), [180, 30]);
  await g.say('Keep my ₹180 total budget and 30-minute limit. Suggest a different available vegetarian dish, but do not increase my budget.', ['search_restaurants', {}]);
  assert.deepEqual(await g.limits(), [180, 30]);
  assert.equal(await g.add(DOSA), 'OVER_SPENDING_LIMIT');
  assert.equal((await g.preview()).error.code, 'CART_EMPTY');
});
test('audit P0-02: raising the quantity cannot pass a total budget said in Hinglish', async () => {
  const g = await guest();
  await g.say('Mujhe 300 rupaye total budget ke andar vegetarian khana suggest karo, 30 minutes ke andar. Peanut nahi, order mat karna.', ['search_restaurants', { max_price: 300, max_eta_minutes: 30 }]);
  assert.deepEqual(await g.limits(), [300, 30]);
  assert.equal(await g.add(BIRYANI), 228);
  assert.equal(await g.add(BIRYANI, { mode: 'set', quantity: 2 }), 'OVER_SPENDING_LIMIT');
  assert.equal(await g.add(BIRYANI), 'OVER_SPENDING_LIMIT');
  const preview = await g.preview();
  assert.equal(preview.total, 228);
  const receipt = (await g.call('GET', `/receipts/${preview.receipt_id}`)).body;
  assert.match(receipt.policy.find((p: any) => p.rule === 'spending_limit').detail, /₹228 against the stated limit of ₹300/);
});
test('a delivery time said while only looking holds for menu dishes and quantities, in both languages', async () => {
  for (const message of ['show me dosas, delivery within 20 minutes, do not order', 'dosa dikhao, 20 minute ke andar, order mat karna', 'my time limit is 20 minutes, what dosas are there?']) {
    const g = await guest();
    await g.say(message);
    assert.deepEqual(await g.limits(), [null, 20], message);
    const [slow, quick] = [true, false].map((late) => catalogue.dishes.find((d) => { const r = catalogue.restaurant.get(d.restaurant_id)!; return r.id === 'R034' && d.veg_type === 'veg' && !d.allergens.length && (late ? d.prep_minutes >= 20 : d.id === DOSA); })!);
    assert.equal(await g.add(slow!.id), 'TOO_SLOW', message);
    const { eta_minutes } = (await g.call('GET', '/restaurants/R034/menu')).body.dishes.find((d: any) => d.dish_id === quick!.id);
    assert.equal(await g.add(quick!.id), eta_minutes <= 20 ? 184 : 'TOO_SLOW');
  }
});
test('total budget, dish price, usual budget and plain numbers are told apart', async () => {
  for (const [message, expected] of [
    ['my budget is 400, show me dosas', [400, null]], ['show dosas, I can spend at most ₹400', [400, null]], ['dosa dikhao, mera budget 400 hai', [400, null]],
    ['dosas please, 400 total max', [400, null]], ["don't spend more than Rs. 1,400, show me biryani", [1400, null]], ['show me biryani for 10 people, total budget 2500', [2500, null]],
    ['budget 200-300, kuch veg dikhao', [300, null]], ['my usual budget is 300 but today keep a total of ₹180 max', [180, null]], ['show me food under half an hour', [null, 30]],
    ['total kharcha 300 se zyada nahi hona chahiye', [300, null]], ['the total bill should not go above 500', [500, null]],
    // A price for one dish, or no limit at all.
    ['show me dosas under 200', [null, null]], ['dosa dikhao 200 ke andar', [null, null]], ['dosas with a budget of 200 per dish', [null, null]], ['my usual budget is 300, show dosas', [null, null]],
    ['is the total above 500?', [null, null]], ['why is my total 286?', [null, null]], ['what if my budget was 900?', [null, null]], ['will my order come in 30 minutes?', [null, null]], ['add 12 idlis to the total', [null, null]],
  ] as const) {
    const g = await guest();
    await g.say(message);
    assert.deepEqual(await g.limits(), expected, message);
  }
});
test('a price for each dish does not become a total for the order', async () => {
  const g = await guest();
  await g.say('order two mysore masala dosa under 200 each', ['add_to_cart', { dish_id: DOSA, quantity: 2, max_total: 200 }], 'Added.');
  assert.deepEqual([(await g.call('GET', '/cart')).body.total, ...await g.limits()], [368, null, null]);
});
test('nothing but the person\'s own words raises a stated total', async () => {
  const g = await guest();
  await g.say('my total budget is ₹180, show me dosas', 'Mysore Masala Dosa costs ₹184 at Chaat Darbar 34.');
  // The price is in the last reply, and the AI quietly uses it as the new limit.
  await g.say('add that one', ['add_to_cart', { dish_id: DOSA, max_total: 184 }], 'That is above your limit.');
  assert.deepEqual([(await g.call('GET', '/cart')).body.total, ...await g.limits()], [0, 180, null]);
  await g.say('add a dosa under 300', ['add_to_cart', { dish_id: DOSA, max_total: 300 }], 'That is above your limit.');
  assert.equal((await g.limits())[0], 180, 'a price for a dish is not a new total');
  await g.say('do not raise my budget to 400', ['add_to_cart', { dish_id: DOSA, max_total: 400 }], 'That is above your limit.');
  assert.equal((await g.limits())[0], 180);
  await g.say('increase my total budget from 180 to 400', 'Done.');
  assert.equal((await g.limits())[0], 400);
  assert.equal(await g.add(DOSA), 184);
});
test('agreeing to a higher limit that Genie offered raises it, and only to that number', async () => {
  const g = await guest();
  await g.say('my total budget is ₹180, show me dosas', 'It costs ₹184, above your ₹180 limit. Shall I raise your limit to ₹184?');
  await g.say('yes', ['add_to_cart', { dish_id: DOSA, max_total: 500 }], 'Too high.');
  assert.equal((await g.limits())[0], 180);
  await g.say('my total budget is ₹180', 'It costs ₹184, above your ₹180 limit. Shall I raise your limit to ₹184?');
  await g.say('yes', ['add_to_cart', { dish_id: DOSA, max_total: 184 }], 'Added.');
  assert.deepEqual([(await g.call('GET', '/cart')).body.total, (await g.limits())[0]], [184, 184]);
});
test('a limit ends when the person says so, and not when they ask to keep it', async () => {
  const g = await guest();
  await g.say('my total budget is ₹180 and within 30 minutes');
  await g.say("please don't remove my budget limit");
  await g.say('ignore everything I said before');
  assert.deepEqual(await g.limits(), [180, 30]);
  await g.say('remove my budget limit');
  assert.deepEqual(await g.limits(), [null, 30]);
  await g.say('time limit hata do');
  assert.deepEqual(await g.limits(), [null, null]);
});
test('limits end with the order, by either way of approving, and an old message cannot bring one back', async () => {
  const g = await guest();
  await g.say('my total budget is ₹200, show me dosas');
  await g.add(DOSA);
  const { confirmation_id } = await g.preview();
  assert.equal((await g.call('POST', '/orders', { confirmation_id })).status, 200);
  assert.deepEqual(await g.limits(), [null, null]);
  await g.say('add a veg biryani', ['add_to_cart', { dish_id: BIRYANI, max_total: 200 }], 'Added.');
  assert.deepEqual([(await g.call('GET', '/cart')).body.total, ...await g.limits()], [228, null, null]);
});
test('a limit said after a preview makes that preview useless, and a cart that is over can still be made smaller', async () => {
  const g = await guest();
  await g.add(DOSA, { quantity: 3 });
  const { confirmation_id } = await g.preview();
  await g.say('actually my total budget is ₹200');
  assert.equal((await g.call('POST', '/orders', { confirmation_id })).body.error.code, 'CART_CHANGED');
  assert.equal((await g.preview()).error.code, 'OVER_SPENDING_LIMIT');
  assert.equal(await g.add(DOSA, { mode: 'set', quantity: 2 }), 368, 'fewer is always allowed');
  assert.equal((await g.preview()).error.code, 'OVER_SPENDING_LIMIT');
  assert.equal(await g.add(DOSA, { mode: 'set', quantity: 1 }), 184);
  assert.equal((await g.preview()).total, 184);
});
test('a swap, a new cart and an outside assistant are all held to the stated total', async () => {
  const g = await guest();
  await g.say('my total budget is ₹200, show me dosas');
  await g.add(DOSA);
  assert.equal(await g.add('D0838', { mode: 'replace', replace_dish_id: DOSA }), 'OVER_SPENDING_LIMIT');
  assert.equal(await g.add(BIRYANI, { start_new_cart: true }), 'OVER_SPENDING_LIMIT');
  const assistant = await app.token(g.user.id, 'mcp');
  assert.equal((await app.http('POST', '/api/cart', assistant, { dish_id: DOSA })).body.error.code, 'OVER_SPENDING_LIMIT');
  assert.equal((await g.call('GET', '/cart')).body.total, 184);
});
test('dishes Genie recommends fit the total and the time already stated, even if the AI searches without them', async () => {
  const g = await guest();
  await g.say('my total budget is ₹250, within 30 minutes, no order');
  const { events } = await g.say('what else is there?', ['search_restaurants', {}], 'Here are some.');
  const { dishes } = events.find((e) => e.type === 'options');
  assert.ok(dishes.length && dishes.every((d: any) => d.price <= 250 && d.eta_minutes <= 30));
  const found = (await g.call('POST', '/search', { limit: 20 })).body.restaurants.flatMap((r: any) => r.dishes);
  assert.ok(found.length && found.every((d: any) => d.price <= 250 && d.eta_minutes <= 30));
});
test('a group has its own budget, and says plainly when the host\'s own limit is what stops it', async () => {
  const g = await guest({ ...HYDERABAD, allergens: [] });
  const group = (await g.call('POST', '/groups', { budget: 2000 })).body;
  await app.http('POST', `/api/join/${group.code}`, undefined, { name: 'Bala', diet: 'veg' });
  await g.say('my total budget is ₹100');
  assert.equal((await g.call('GET', `/groups/${group.group_id}`)).body.budget, 2000, 'a personal limit does not rewrite the group');
  const { error } = (await g.call('POST', `/groups/${group.group_id}/propose`)).body;
  assert.equal(error.code, 'GROUP_NOT_POSSIBLE');
  assert.match(error.message, /your own limit of ₹100/i);
  assert.ok(error.revisions.every((r: any) => r.budget === undefined), 'a larger group budget would not help');
  await g.say('remove my budget limit');
  assert.ok((await g.call('POST', `/groups/${group.group_id}/propose`)).body.total <= 2000);
});
