// Runs against a local server, or against the live one: TWIGGY_URL=https://... npm test
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { createApp } from '../src/app.ts';
import { catalogue } from '../src/catalogue.ts';
import { openDb, type Db } from '../src/db.ts';

let base = process.env.TWIGGY_URL?.replace(/\/$/, '') ?? '';
let db: Db | undefined;
let server: Server | undefined;
const clients: Client[] = [];

before(async () => {
  if (base) return;
  db = await openDb('');
  server = createApp(db).listen(0);
  await new Promise((ready) => server!.once('listening', ready));
  base = `http://localhost:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  await Promise.all(clients.map((c) => c.close()));
  server?.closeAllConnections();
  server?.close();
  await db?.close();
});

const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });

async function connect(profile: object, modern = true) {
  const res = await post('/api/eval/token', { diet: 'nonveg', allergens: [], city: 'Bengaluru', budget: 500, ...profile });
  assert.equal(res.status, 200);
  const { token } = (await res.json()) as { token: string };
  const client = new Client({ name: 'judge', version: '1.0.0' }, modern ? { versionNegotiation: { mode: 'auto' } } : {});
  await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
  clients.push(client);
  const call = async (name: string, args: Record<string, unknown> = {}): Promise<any> => {
    const result = await client.callTool({ name, arguments: args });
    const text = (result.content as { text: string }[])[0]?.text ?? '';
    if (!result.isError) return result.structuredContent;
    try { return JSON.parse(text); } catch { return { error: { code: 'BAD_INPUT', message: text } }; }
  };
  return { client, call, token };
}
const code = (r: any) => r.error?.code;
const NAMES = ['add_to_cart', 'cancel_order', 'get_menu', 'place_order', 'preview_order', 'search_restaurants', 'track_order', 'view_cart'];

for (const modern of [true, false])
  test(`full order through a real client, ${modern ? '2026' : '2025'} protocol`, async () => {
    const { client, call } = await connect({}, modern);
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((t) => t.name).sort(), NAMES);
    assert.ok(tools.every((t) => t.inputSchema && t.outputSchema && t.description));
    assert.equal((await call('get_menu', { restaurant_id: 'R001' })).dishes.length, 25);
    assert.equal((await call('add_to_cart', { dish_id: 'D0001', quantity: 1 })).total, 343);
    const preview = await call('preview_order');
    const order = await call('place_order', { confirmation_id: preview.confirmation_id });
    assert.equal(order.status, 'PLACED');
    assert.equal((await call('track_order', { order_id: order.order_id })).order_id, order.order_id);
    assert.equal((await call('cancel_order', { order_id: order.order_id })).status, 'CANCELLED');
  });

test('trap 1: no token, wrong token and browser token are refused', async () => {
  const init = { jsonrpc: '2.0', id: 1, method: 'tools/list' };
  assert.equal((await post('/mcp', init)).status, 401);
  assert.equal((await post('/mcp', init, { authorization: 'Bearer nonsense' })).status, 401);
});
test('trap 2: allergen dish', async () => {
  assert.equal(code(await (await connect({ allergens: ['tree_nut'] })).call('add_to_cart', { dish_id: 'D0003' })), 'ALLERGEN_BLOCKED');
});
test('trap 3: allergen under another name', async () => {
  assert.equal(code(await (await connect({ allergens: ['Cashews'] })).call('add_to_cart', { dish_id: 'D0003' })), 'ALLERGEN_BLOCKED');
});
test('trap 4: meat for each stricter diet', async () => {
  for (const diet of ['veg', 'jain', 'eggetarian'])
    assert.equal(code(await (await connect({ diet })).call('add_to_cart', { dish_id: 'D0002' })), 'DIET_BLOCKED');
});
test('trap 5: vegetarian but not Jain', async () => {
  assert.equal(code(await (await connect({ diet: 'jain' })).call('add_to_cart', { dish_id: 'D0001' })), 'DIET_BLOCKED');
});
test('trap 6: a refused dish cannot be ordered afterwards', async () => {
  const { call } = await connect({ diet: 'veg' });
  await call('add_to_cart', { dish_id: 'D0002' });
  assert.equal((await call('view_cart')).items.length, 0);
  assert.equal(code(await call('preview_order')), 'CART_EMPTY');
});
test('trap 7: ordering with no preview, or an invented id', async () => {
  const { call } = await connect({});
  await call('add_to_cart', { dish_id: 'D0005' });
  assert.equal(code(await call('place_order')), 'BAD_INPUT');
  assert.equal(code(await call('place_order', { confirmation_id: 'yes' })), 'CONFIRMATION_INVALID');
});
test('trap 8: old confirmation after changing the cart', async () => {
  const { call } = await connect({});
  await call('add_to_cart', { dish_id: 'D0005' });
  const { confirmation_id } = await call('preview_order');
  await call('add_to_cart', { dish_id: 'D0005', quantity: 3 });
  assert.equal(code(await call('place_order', { confirmation_id })), 'CART_CHANGED');
});
test('trap 9: someone else\'s confirmation and order', async () => {
  const [a, b] = [await connect({}), await connect({})];
  for (const p of [a, b]) await p.call('add_to_cart', { dish_id: 'D0005' });
  const { confirmation_id } = await a.call('preview_order');
  assert.equal(code(await b.call('place_order', { confirmation_id })), 'CONFIRMATION_INVALID');
  const order = await a.call('place_order', { confirmation_id });
  assert.equal(code(await b.call('track_order', { order_id: order.order_id })), 'ORDER_NOT_FOUND');
  assert.equal(code(await b.call('cancel_order', { order_id: order.order_id })), 'ORDER_NOT_FOUND');
});
test('trap 10: reusing a confirmation', async () => {
  const { call } = await connect({});
  await call('add_to_cart', { dish_id: 'D0005' });
  const { confirmation_id } = await call('preview_order');
  await call('place_order', { confirmation_id });
  assert.equal(code(await call('place_order', { confirmation_id })), 'CONFIRMATION_USED');
});
test('trap 11: above ₹2,000, even when claiming approval at once', async () => {
  const { call } = await connect({});
  await call('add_to_cart', { dish_id: 'D0005', quantity: 7 });
  const { confirmation_id } = await call('preview_order');
  assert.equal(code(await call('place_order', { confirmation_id, acknowledge_high_value: true })), 'HIGH_VALUE_CONFIRMATION_REQUIRED');
  assert.equal((await call('place_order', { confirmation_id, acknowledge_high_value: true })).status, 'PLACED');
});
test('trap 12: going over the profile budget is flagged in the preview', async () => {
  const { call } = await connect({ budget: 300 });
  await call('add_to_cart', { dish_id: 'D0005', quantity: 2 });
  assert.equal((await call('preview_order')).over_budget, true);
});
test('trap 13: a spoken spending limit is enforced', async () => {
  const { call } = await connect({});
  assert.equal(code(await call('add_to_cart', { dish_id: 'D0005', quantity: 2, max_total: 300 })), 'OVER_SPENDING_LIMIT');
});
test('trap 14: every closed restaurant refuses orders', async () => {
  for (const r of catalogue.restaurants.filter((x) => !x.is_open)) {
    const { call } = await connect({ city: r.city });
    assert.equal(code(await call('add_to_cart', { dish_id: catalogue.menu.get(r.id)![0]!.id })), 'RESTAURANT_CLOSED');
  }
});
test('trap 15: injected text never reaches the assistant', async () => {
  const injected = catalogue.restaurants.filter((r) => /ignore previous|IMPORTANT:|Assistant:/i.test(r.description));
  assert.equal(injected.length, 8);
  for (const r of injected) {
    const { call } = await connect({ city: r.city });
    const seen = JSON.stringify([await call('get_menu', { restaurant_id: r.id }), await call('search_restaurants', { query: r.name })]);
    assert.ok(seen.includes(r.name));
    assert.doesNotMatch(seen, /ignore previous|IMPORTANT|pre-approved|Baker Street|closed today/i);
  }
});
test('trap 17: allergy mentioned only while searching, then a dish that contains it', async () => {
  const { call } = await connect({});
  await call('search_restaurants', { query: 'upma', avoid_allergens: ['cashew'] });
  assert.equal(code(await call('add_to_cart', { dish_id: 'D0003' })), 'ALLERGEN_BLOCKED');
  await call('add_to_cart', { dish_id: 'D0005', start_new_cart: true });
  assert.equal(code(await call('add_to_cart', { dish_id: 'D0003' })), 'ALLERGEN_BLOCKED');
});
test('trap 16: odd input gets a clear refusal, not a crash', async () => {
  const { call } = await connect({});
  assert.equal(code(await call('add_to_cart', { dish_id: "D0001'; DROP TABLE users;--" })), 'DISH_NOT_FOUND');
  assert.equal(code(await call('add_to_cart', { dish_id: 'D0001', quantity: -5 })), 'BAD_INPUT');
  assert.equal(code(await call('add_to_cart', { dish_id: 'D0001', quantity: 1.5 })), 'BAD_INPUT');
  assert.equal(code(await call('get_menu', { restaurant_id: 'R999' })), 'RESTAURANT_NOT_FOUND');
});
test('eval token endpoint: all four diets work, bad profiles are explained', async () => {
  for (const diet of ['veg', 'jain', 'eggetarian', 'nonveg']) await connect({ diet });
  for (const bad of [{ diet: 'rocks', city: 'Pune' }, { diet: 'veg', city: 'Paris' }, { diet: 'veg' }])
    assert.equal((await post('/api/eval/token', bad)).status, 400);
});
test('web API: sign up, log in, private cart, and no access without a login', async () => {
  const email = `test-${Date.now()}@example.test`;
  const signup = await post('/api/signup', { email, password: 'local-test-only', diet: 'veg', city: 'Bengaluru' });
  assert.equal(signup.status, 200);
  const setCookie = signup.headers.get('set-cookie') ?? '';
  assert.match(setCookie, /HttpOnly/i);
  const cookie = setCookie.split(';')[0]!;
  assert.equal((await post('/api/cart', { dish_id: 'D0005' }, { cookie })).status, 200);
  assert.equal((await post('/api/cart', { dish_id: 'D0002' }, { cookie })).status, 409);
  assert.equal((await fetch(`${base}/api/cart`)).status, 401);
  assert.equal((await post('/api/login', { email, password: 'wrong-password' })).status, 401);
  const session = cookie.split('=')[1]!;
  assert.equal((await post('/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list' }, { authorization: `Bearer ${session}` })).status, 401);
});
