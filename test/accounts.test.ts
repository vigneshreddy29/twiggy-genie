// Gate G1: accounts and data isolation.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { changeCart, readCart } from '../src/cart.ts';
import { recordConstraints } from '../src/constraints.ts';
import { MIGRATIONS, openDb, type Db } from '../src/db.ts';
import { placeOrder, previewOrder, trackOrder } from '../src/orders.ts';
import { createUser, updateProfile, verifyToken } from '../src/users.ts';
import { person, refuses, serve, testDb } from './helpers.ts';

let db: Db; let app: Awaited<ReturnType<typeof serve>>;
before(async () => { db = await testDb(); app = await serve(db); });
after(async () => { app.close(); await db.close(); });
const idli = 'D0005'; const upma = 'D0003';

const PRIVATE: [method: string, path: string, body?: unknown][] = [
  ['GET', '/api/me'], ['PUT', '/api/me', { diet: 'nonveg' }], ['POST', '/api/mcp-token'], ['DELETE', '/api/mcp-token'],
  ['GET', '/api/constraints'], ['DELETE', '/api/constraints/x'], ['POST', '/api/search', {}], ['GET', '/api/restaurants/R001/menu'],
  ['GET', '/api/cart'], ['POST', '/api/cart', { dish_id: idli }], ['DELETE', '/api/cart'], ['GET', '/api/chat'], ['DELETE', '/api/chat'],
  ['POST', '/api/chat', { message: 'hi' }], ['POST', '/api/orders/preview'], ['POST', '/api/orders', { confirmation_id: 'x' }],
  ['GET', '/api/orders/latest'], ['GET', '/api/orders/x'], ['POST', '/api/orders/x/cancel'], ['POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list' }],
];

test('every private route refuses missing, wrong, expired and revoked logins, and changes nothing', async () => {
  const user = await person(db);
  const expired = await app.token(user.id, 'mcp');
  await db.query(`UPDATE tokens SET expires_at = now() - interval '1 second' WHERE user_id=$1`, [user.id]);
  const before = await readCart(db, user);
  for (const [method, path, body] of PRIVATE)
    for (const token of [undefined, 'nonsense', expired])
      assert.equal((await app.http(method, path, token, body)).status, 401, `${method} ${path}`);
  assert.deepEqual(await readCart(db, user), before);
});

test('one user cannot see or change another user\'s cart, order, confirmation or requirements', async () => {
  const [a, b] = [await person(db, { address: 'A private address' }), await person(db)];
  const [tokenA, tokenB] = [await app.token(a.id, 'session'), await app.token(b.id, 'session')];
  await app.http('POST', '/api/cart', tokenA, { dish_id: idli, avoid_allergens: ['peanut'] });
  const spare = (await app.http('GET', '/api/constraints', tokenA)).body.active.find((c: any) => c.value === 'peanut');
  const { confirmation_id } = (await app.http('POST', '/api/orders/preview', tokenA)).body;
  const attempts = [
    await app.http('POST', '/api/orders', tokenB, { confirmation_id }),
    await app.http('DELETE', `/api/constraints/${spare.id}`, tokenB),
  ];
  const order = (await app.http('POST', '/api/orders', tokenA, { confirmation_id })).body;
  attempts.push(await app.http('GET', `/api/orders/${order.order_id}`, tokenB), await app.http('POST', `/api/orders/${order.order_id}/cancel`, tokenB));
  for (const reply of attempts) {
    assert.ok(reply.status >= 400);
    assert.doesNotMatch(JSON.stringify(reply.body), /private address|Idli|peanut/i);
  }
  // Exactly the same answer as for an order that never existed, so nothing can be learned from it.
  const never = await app.http('GET', '/api/orders/ORD_000000000000', tokenB);
  assert.equal(attempts[2]!.body.error.code, never.body.error.code);
  assert.equal((await app.http('GET', '/api/cart', tokenB)).body.items.length, 0);
  assert.equal((await trackOrder(db, a, order.order_id)).status, 'PLACED');
  assert.deepEqual((await readCart(db, a)).limits.avoid_allergens, ['peanut']);
});

test('an assistant\'s token cannot loosen a rule, edit the profile or create tokens', async () => {
  const user = await person(db, { allergens: ['peanut'] });
  await recordConstraints(db, user, { avoid_allergens: ['tree_nut'], max_total: 300 }, 'chat');
  for (const kind of ['mcp', 'eval', 'genie'] as const) {
    const token = await app.token(user.id, kind);
    const id = (await app.http('GET', '/api/constraints', token)).body.active.find((c: any) => c.value === 'tree_nut').id;
    for (const [method, path, body] of [['PUT', '/api/me', { allergens: [] }], ['POST', '/api/mcp-token'], ['DELETE', '/api/mcp-token'], ['DELETE', `/api/constraints/${id}`]] as const)
      assert.equal((await app.http(method, path, token, body)).status, 403, `${kind} ${method} ${path}`);
    const { limits } = (await app.http('DELETE', '/api/cart', token)).body;
    assert.deepEqual([limits.avoid_allergens, limits.max_total], [['tree_nut'], 300]);
  }
  assert.deepEqual((await verifyToken(db, await app.token(user.id, 'mcp')))!.user.allergens, ['peanut']);
});

test('the owner can cut off connected assistants, and logging out ends the session', async () => {
  const user = await person(db);
  const [session, assistant] = [await app.token(user.id, 'session'), await app.token(user.id, 'mcp')];
  assert.equal((await app.http('DELETE', '/api/mcp-token', session)).status, 200);
  assert.equal((await app.http('GET', '/api/cart', assistant)).status, 401);
  assert.equal((await fetch(`${app.base}/api/logout`, { method: 'POST', headers: { cookie: `twiggy=${session}` } })).status, 200);
  assert.equal((await app.http('GET', '/api/cart', session)).status, 401);
});

test('a second person on the same browser sees nothing from the first', async () => {
  const [a, b] = [await person(db), await person(db)];
  await changeCart(db, a, { dish_id: idli });
  await db.query('INSERT INTO chats (user_id, state) VALUES ($1,$2::jsonb)', [a.id, JSON.stringify({ history: [{ role: 'user', content: 'secret' }], pending: null, seen: [] })]);
  const token = await app.token(b.id, 'session');
  assert.deepEqual((await app.http('GET', '/api/chat', token)).body.history, []);
  assert.equal((await app.http('GET', '/api/cart', token)).body.items.length, 0);
});

test('editing one profile field keeps the others', async () => {
  const user = await person(db, { allergens: ['peanut'], diet: 'veg', address: '12 Test Road', lat: 12.97, lng: 77.6, budget: 900 });
  const renamed = await updateProfile(db, user.id, { name: 'New name' });
  assert.deepEqual([renamed.allergens, renamed.diet, renamed.address, renamed.lat, renamed.budget], [['peanut'], 'veg', '12 Test Road', 12.97, 900]);
  const moved = await updateProfile(db, user.id, { city: 'Mumbai' });
  assert.ok(moved.city === 'Mumbai' && moved.lat !== 12.97 && !moved.address.includes('Test Road'), 'an old address is not kept for a new city');
  await refuses(updateProfile(db, user.id, { lat: 51.5, lng: -0.1 }), 'INVALID_LOCATION');
});

test('malformed and oversized requests are refused without a crash or a change', async () => {
  const user = await person(db);
  const token = await app.token(user.id, 'session');
  const raw = (body: string) => fetch(`${app.base}/api/cart`, { method: 'POST', body, headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` } });
  assert.equal((await raw('{not json')).status, 400);
  assert.equal((await raw(JSON.stringify({ dish_id: 'x'.repeat(200_000) }))).status, 413);
  for (const bad of [{}, { dish_id: 5 }, { dish_id: idli, quantity: 1.5 }, { dish_id: idli, quantity: -1 }, { dish_id: idli, max_total: -5 }])
    assert.equal((await app.http('POST', '/api/cart', token, bad)).status, 400);
  assert.equal((await app.http('POST', '/api/search', token, { max_price: 'cheap' })).status, 400);
  assert.equal((await readCart(db, user)).items.length, 0);
  assert.equal((await fetch(`${app.base}/healthz`)).status, 200);
});

test('parallel users stay independent', async () => {
  const users = await Promise.all(Array.from({ length: 8 }, () => person(db)));
  await Promise.all(users.map((u, i) => changeCart(db, u, { dish_id: idli, quantity: i + 1 })));
  assert.deepEqual(await Promise.all(users.map(async (u) => (await readCart(db, u)).items[0]!.quantity)), [1, 2, 3, 4, 5, 6, 7, 8]);
});

test('a half-made account is never saved', async () => {
  const broken: Db = { ...db, tx: (work) => db.tx((sql) => work({ query: (text, params) => {
    if (text.startsWith('INSERT INTO carts')) throw new Error('database went away');
    return sql.query(text, params);
  } })) };
  const login = { email: `half-${Date.now()}@example.test`, password: 'local-test-only' };
  await assert.rejects(createUser(broken, { diet: 'veg', city: 'Pune' }, login));
  assert.equal((await db.query('SELECT 1 FROM users WHERE email=$1', [login.email])).length, 0);
});

test('accounts, carts, requirements and orders survive a restart', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'twiggy-'));
  try {
    let disk = await openDb('', join(dir, 'pg'));
    const user = await person(disk);
    await changeCart(disk, user, { dish_id: idli, avoid_allergens: ['peanut'] });
    const order = await placeOrder(disk, user, (await previewOrder(disk, user)).confirmation_id);
    await changeCart(disk, user, { dish_id: idli, quantity: 2 });
    await disk.close();

    disk = await openDb('', join(dir, 'pg'));
    const cart = await readCart(disk, user);
    assert.deepEqual([cart.items[0]!.quantity, cart.limits.avoid_allergens], [2, ['peanut']]);
    assert.equal((await trackOrder(disk, user)).order_id, order.order_id);
    await refuses(changeCart(disk, await person(disk, { allergens: ['nuts'] }), { dish_id: upma }), 'ALLERGEN_BLOCKED');
    assert.equal((await disk.query('SELECT version FROM migrations')).length, MIGRATIONS.length, 'migrations ran once each');
    await disk.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('REST and MCP apply the same remembered allergies when searching and reading a menu', async () => {
  const user = await person(db);
  await recordConstraints(db, user, { avoid_allergens: ['nuts'] }, 'chat');
  const token = await app.token(user.id, 'session');
  const found = (await app.http('POST', '/api/search', token, { query: 'upma', limit: 20 })).body;
  assert.ok(found.blocked.ALLERGEN_BLOCKED > 0);
  assert.ok(!JSON.stringify(found.restaurants).includes('tree_nut'));
  assert.equal((await app.http('GET', '/api/restaurants/R001/menu', token)).body.dishes.find((d: any) => d.dish_id === upma).can_order, false);
});

test('a database made by the first version upgrades without losing an allergy or a limit', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'twiggy-'));
  try {
    const old = new PGlite(join(dir, 'pg'));
    await old.exec(MIGRATIONS[0]!);
    await old.exec(`INSERT INTO users (id, name, diet, budget, address, city, lat, lng) VALUES ('00000000-0000-4000-8000-000000000001','Old','nonveg',500,'x','Bengaluru',12.97,77.59);
      INSERT INTO carts VALUES ('00000000-0000-4000-8000-000000000001','["peanut","tree_nut"]',300,NULL);
      INSERT INTO cart_items VALUES ('00000000-0000-4000-8000-000000000001','D0005',1);`);
    await old.close();
    const upgraded = await openDb('', join(dir, 'pg'));
    const [user] = await upgraded.query<any>('SELECT * FROM users');
    const cart = await readCart(upgraded, user);
    assert.deepEqual([cart.items.length, cart.limits.avoid_allergens, cart.limits.max_total], [1, ['peanut', 'tree_nut'], 300]);
    await upgraded.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a guest gets an own account with the same rules, and nothing of anyone else', async () => {
  const start = (body: unknown) => fetch(`${app.base}/api/guest`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal((await start({ diet: 'anything', allergens: [], city: 'Bengaluru', budget: 500 })).status, 400);
  const res = await start({ diet: 'veg', allergens: ['gluten'], city: 'Bengaluru', budget: 500 });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('set-cookie')!, /^twiggy=[\w-]+;.*HttpOnly;.*SameSite=Lax/i);
  const { user } = await res.json() as any;
  assert.equal(user.email, null);
  const token = await app.token(user.id, 'session');
  assert.equal((await app.http('POST', '/api/cart', token, { dish_id: upma })).body.error.code, 'ALLERGEN_BLOCKED');
  assert.deepEqual((await app.http('GET', '/api/cart', token)).body.items, []);
  assert.equal((await app.http('GET', '/api/orders/latest', token)).status, 404);
});
