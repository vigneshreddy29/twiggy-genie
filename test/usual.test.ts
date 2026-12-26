// Plan item U-05: "Your usual?" comes only from this person's own completed orders, and today's rules always win.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { asksForUsual } from '../src/agent.ts';
import { catalogue } from '../src/catalogue.ts';
import { recordConstraints } from '../src/constraints.ts';
import type { Db } from '../src/db.ts';
import type { Message, Model } from '../src/llm.ts';
import { updateProfile, type ProfileInput } from '../src/users.ts';
import { person, serve, testDb } from './helpers.ts';

let db: Db; let app: Awaited<ReturnType<typeof serve>>;
let seen: Message[] = [];
let steps: [name: string, args: object][] = [];
const model: Model = async (messages, _tools, onText) => { seen = messages; const step = steps.shift();
  if (step) return { text: '', toolCalls: [{ id: `c${steps.length}`, type: 'function', function: { name: step[0], arguments: JSON.stringify(step[1]) } }], inputTokens: 1, outputTokens: 1, model: 'fake' };
  onText('Okay.'); return { text: 'Okay.', toolCalls: [], inputTokens: 1, outputTokens: 1, model: 'fake' }; };
before(async () => { db = await testDb(); app = await serve(db, model); });
after(async () => { app.close(); await db.close(); });

const menu = catalogue.menu.get('R001')!;
const [idli, other] = [catalogue.dish.get('D0005')!, menu.find((d) => d.id !== 'D0005' && d.veg_type === 'veg' && !d.allergens.length)!];
const nutty = menu.find((d) => d.allergens.includes('tree_nut') && d.veg_type === 'veg')!;

async function setUp(profile: Partial<ProfileInput> = {}) {
  const user = await person(db, profile);
  const token = await app.token(user.id, 'session');
  const call = async (method: string, path: string, body?: unknown) => (await app.http(method, `/api${path}`, token, body)).body;
  /** A real order through the real path, then moved back in time. */
  const order = async (dish_id: string, { daysAgo = 1, quantity = 1, cancel = false } = {}) => {
    await call('POST', '/cart', { dish_id, quantity });
    const { confirmation_id } = await call('POST', '/orders/preview');
    const placed = await call('POST', '/orders', { confirmation_id });
    assert.equal(placed.status, 'PLACED');
    if (cancel) await call('POST', `/orders/${placed.order_id}/cancel`);
    if (daysAgo) await db.query(`UPDATE orders SET placed_at = placed_at - $2 * interval '1 day' WHERE id=$1`, [placed.order_id, daysAgo]);
    return placed.order_id as string;
  };
  return { user, token, call, order, usual: async () => (await call('GET', '/usual')) };
}
const ids = (r: any) => r.suggestions.map((s: any) => s.dish_id);

test('dishes ordered most often come first, and the reason states real past orders', async () => {
  const { order, usual } = await setUp();
  assert.deepEqual((await usual()).suggestions, []);
  await order(other.id, { daysAgo: 1 });
  await order(idli.id, { daysAgo: 3 }); const last = await order(idli.id, { daysAgo: 2, quantity: 3 });
  const r = await usual();
  assert.deepEqual(ids(r), [idli.id, other.id]);
  const [first] = r.suggestions;
  assert.deepEqual([first.times, first.last_order_id, first.price, first.restaurant_name], [2, last, idli.price, catalogue.restaurant.get('R001')!.name]);
  assert.equal(new Date(first.last_ordered_at).toDateString(), new Date(Date.now() - 2 * 86_400_000).toDateString());
});
test('orders that were cancelled, are not delivered yet, or were for a group do not count', async () => {
  const { user, call, order, usual } = await setUp();
  await order(idli.id, { cancel: true });
  await order(idli.id, { daysAgo: 0 });
  await call('POST', '/groups', { budget: 2000 });
  const { group } = await call('GET', '/groups');
  await call('POST', `/groups/${group.group_id}/propose`, {});
  const { confirmation_id } = await call('POST', '/orders/preview');
  await call('POST', '/orders', { confirmation_id });
  await db.query(`UPDATE orders SET placed_at = placed_at - interval '1 day' WHERE user_id=$1 AND assignments IS NOT NULL`, [user.id]);
  assert.deepEqual((await usual()).suggestions, []);
});
test('today\'s rules win: a new allergy, diet, city or limit takes the dish away', async () => {
  const { user, order, usual } = await setUp();
  await order(nutty.id); await order(idli.id);
  assert.equal((await usual()).suggestions.length, 2);
  await recordConstraints(db, user, { avoid_allergens: ['tree_nut'] }, 'chat');
  assert.deepEqual(ids(await usual()), [idli.id]);
  await recordConstraints(db, user, { max_total: idli.price - 1 }, 'chat');
  assert.deepEqual(ids(await usual()), []);
  const second = await setUp();
  await second.order(idli.id);
  await updateProfile(db, second.user.id, { city: 'Mumbai' });
  assert.deepEqual(ids(await second.usual()), []);
  const third = await setUp();
  await third.order(menu.find((d) => d.veg_type === 'nonveg')!.id);
  await updateProfile(db, third.user.id, { diet: 'veg' });
  assert.deepEqual(ids(await third.usual()), []);
});
test('it saves no rule, changes no cart and orders nothing by itself', async () => {
  const { order, call, usual } = await setUp();
  await order(idli.id);
  const before = JSON.stringify([await call('GET', '/cart'), await call('GET', '/constraints'), (await call('GET', '/orders/latest')).order_id]);
  await usual();
  assert.equal(JSON.stringify([await call('GET', '/cart'), await call('GET', '/constraints'), (await call('GET', '/orders/latest')).order_id]), before);
});
test('the person can turn it off or clear it; receipts and orders stay', async () => {
  const { order, call, usual } = await setUp();
  await order(idli.id);
  assert.deepEqual(await call('PUT', '/usual', { enabled: false }), { enabled: false, suggestions: [] });
  assert.equal((await call('PUT', '/usual', { enabled: true })).suggestions.length, 1);
  assert.deepEqual((await call('PUT', '/usual', { clear: true })), { enabled: true, suggestions: [] });
  assert.ok((await call('GET', '/orders/latest')).order_id);
  await order(other.id, { daysAgo: 0 });
  await db.query(`UPDATE users SET usual_since = usual_since - interval '10 minutes'`);
  await db.query(`UPDATE orders SET placed_at = placed_at - interval '5 minutes' WHERE id=$1`, [(await call('GET', '/orders/latest')).order_id]);
  assert.deepEqual(ids(await usual()), [other.id], 'new orders count again');
});
test('nobody else can see it: not another account, not an outside assistant', async () => {
  const { user, order } = await setUp();
  await order(idli.id);
  assert.deepEqual((await (await setUp()).usual()).suggestions, []);
  for (const kind of ['mcp', 'eval'] as const) for (const method of ['GET', 'PUT'])
    assert.equal((await app.http(method, '/api/usual', await app.token(user.id, kind), method === 'PUT' ? { enabled: false } : undefined)).status, 403);
});
test('Genie knows the usual only when there is one and it is switched on', async () => {
  const { order, call } = await setUp();
  const facts = async () => { await app.http; await call('POST', '/chat', { message: 'hello' }); return String(seen[0]!.content); };
  assert.doesNotMatch(await facts(), /usual_dishes/, 'a person without history changes nothing in what the AI reads');
  await order(idli.id);
  assert.match(await facts(), new RegExp(`usual_dishes.*${idli.id}`));
  await call('PUT', '/usual', { enabled: false });
  assert.doesNotMatch(await facts(), /usual_dishes/);
});
test('code can tell a wish for the usual from other uses of the word', () => {
  for (const yes of ['Order my usual please', 'the usual', 'get me the same as last time', 'same again', 'mera usual mangwa do', 'my usual and a lassi']) assert.equal(asksForUsual(yes), true, yes);
  for (const no of ['what is my usual budget', 'not my usual, something new', 'anything other than my usual', 'two of the same dish', 'show me biryani']) assert.equal(asksForUsual(no), false, no);
});
test('asked for the usual, the AI cannot put a similar dish in the cart instead', async () => {
  const { order, call } = await setUp();
  await order(idli.id);
  const alike = menu.find((d) => d.id !== idli.id && d.name.startsWith('Idli Sambar'))!;
  const cart = async () => (await call('GET', '/cart')).items.map((i: any) => i.dish_id);
  steps = [['add_to_cart', { dish_id: alike.id }]];
  await call('POST', '/chat', { message: 'Order my usual please' });
  assert.deepEqual(await cart(), []);
  assert.match(String(seen.at(-1)!.content), new RegExp(idli.id), 'the AI is told which dish it is');
  steps = [['add_to_cart', { dish_id: alike.id }], ['add_to_cart', { dish_id: idli.id }], ['add_to_cart', { dish_id: other.id }]];
  await call('POST', '/chat', { message: 'my usual and one more thing' });
  assert.deepEqual((await cart()).sort(), [idli.id, other.id].sort(), 'other dishes may follow the usual one');
  await call('DELETE', '/cart'); steps = [['add_to_cart', { dish_id: alike.id }]];
  await call('POST', '/chat', { message: 'order the idli sambar regular' });
  assert.deepEqual(await cart(), [alike.id], 'any other request is not affected');
});
test('asked for a usual that today\'s rules do not allow, the AI is told there is none', async () => {
  const { user, order, call } = await setUp();
  await order(nutty.id);
  await recordConstraints(db, user, { avoid_allergens: ['tree_nut'] }, 'chat');
  await call('POST', '/chat', { message: 'my usual please' });
  assert.match(String(seen[0]!.content), /no usual dish that fits/);
});
