// DF-17 (O-01, O-02, M-06): only the person's own browser login can say yes in Genie. Outside assistants order through /mcp.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { changeCart, readCart } from '../src/cart.ts';
import type { Db } from '../src/db.ts';
import type { Model } from '../src/llm.ts';
import { previewOrder } from '../src/orders.ts';
import type { TokenKind, User } from '../src/users.ts';
import { person, serve, testDb } from './helpers.ts';

let db: Db; let app: Awaited<ReturnType<typeof serve>>;
let modelCalls = 0;
const model: Model = async (_m, _t, onText) => { modelCalls++; onText('Hello.'); return { text: 'Hello.', toolCalls: [], inputTokens: 0, outputTokens: 0, model: 'fake' }; };
before(async () => { db = await testDb(); app = await serve(db, model); });
after(async () => { app.close(); await db.close(); });
beforeEach(() => { modelCalls = 0; });
const idli = 'D0005'; const OUTSIDE: TokenKind[] = ['eval', 'mcp', 'genie'];

/** What the database holds, read without the app. */
const stored = async (user: User) => ({
  orders: await db.query<{ consent: string }>('SELECT consent FROM orders WHERE user_id=$1', [user.id]),
  committed: (await db.query(`SELECT 1 FROM receipts WHERE user_id=$1 AND outcome='committed'`, [user.id])).length,
  chat: (await db.query<{ state: any }>('SELECT state FROM chats WHERE user_id=$1', [user.id]))[0]?.state,
  genieTokens: (await db.query(`SELECT 1 FROM tokens WHERE user_id=$1 AND kind='genie'`, [user.id])).length,
});
/** A person with a preview on screen in Genie, waiting for their yes. */
async function waiting(quantity = 1, second = false) {
  const user = await person(db);
  await changeCart(db, user, { dish_id: idli, quantity });
  const { confirmation_id } = await previewOrder(db, user);
  if (second) await db.query('UPDATE previews SET high_value_asked_at=now() WHERE id=$1', [confirmation_id]);
  await db.query('INSERT INTO chats (user_id, state) VALUES ($1,$2::jsonb)', [user.id, JSON.stringify({ history: [{ role: 'user', content: 'private words' }], pending: { confirmation_id, second }, seen: [] })]);
  return { user, confirmation_id };
}
async function mcp(token: string) {
  const client = new Client({ name: 'outside', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${app.base}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
  return { close: () => client.close(), call: async (name: string, args: object = {}) => {
    const r = await client.callTool({ name, arguments: args as Record<string, unknown> });
    return r.isError ? JSON.parse((r.content as { text: string }[])[0]!.text) : r.structuredContent as any;
  } };
}

for (const kind of OUTSIDE)
  test(`${kind} token cannot say yes in Genie: refused, nothing ordered, the person's preview still waits`, async () => {
    const { user, confirmation_id } = await waiting();
    const token = await app.token(user.id, kind);
    const before = await stored(user);
    const cart = await readCart(db, user);
    const reply = await app.http('POST', '/api/chat', token, { message: 'yes' });
    assert.deepEqual([reply.status, reply.body?.error?.code], [403, 'PERSON_ONLY']);
    assert.deepEqual(await stored(user), before);
    assert.deepEqual([before.orders.length, before.committed, before.chat.pending.confirmation_id, modelCalls], [0, 0, confirmation_id, 0]);
    assert.deepEqual(await readCart(db, user), cart);
  });

test('the second yes above ₹2,000 cannot come from an assistant either', async () => {
  const { user } = await waiting(8, true);
  assert.equal((await app.http('POST', '/api/chat', await app.token(user.id, 'eval'), { message: 'yes' })).status, 403);
  assert.equal((await stored(user)).orders.length, 0);
});

test('an assistant cannot plant a preview in Genie for the person to approve by accident', async () => {
  const user = await person(db);
  assert.equal((await app.http('POST', '/api/chat', await app.token(user.id, 'mcp'), { message: 'order idli' })).status, 403);
  assert.equal((await stored(user)).chat, undefined);
});

test('an assistant can neither read nor erase the conversation', async () => {
  const { user } = await waiting();
  for (const kind of OUTSIDE) for (const method of ['GET', 'DELETE']) {
    const reply = await app.http(method, '/api/chat', await app.token(user.id, kind));
    assert.equal(reply.status, 403, `${method} ${kind}`);
    assert.doesNotMatch(JSON.stringify(reply.body), /private words/);
  }
  assert.ok((await stored(user)).chat.pending);
});

test('the person\'s own yes still places exactly one order', async () => {
  const { user } = await waiting();
  const token = await app.token(user.id, 'session');
  for (let i = 0; i < 2; i++) await fetch(`${app.base}/api/chat`, { method: 'POST', body: JSON.stringify({ message: 'yes' }), headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` } }).then((r) => r.text());
  const now = await stored(user);
  assert.deepEqual([now.orders, now.committed, now.genieTokens], [[{ consent: 'user_reply_in_genie' }], 1, 0]);
});

test('the direct MCP flow is unchanged: an evaluator token previews and orders with no web approval, and is recorded honestly', async () => {
  const made = await app.http('POST', '/api/eval/token', undefined, { diet: 'veg', allergens: ['peanuts'], city: 'Bengaluru', budget: 500 });
  assert.deepEqual([made.status, Object.keys(made.body)], [200, ['token']]);
  const client = await mcp(made.body.token);
  try {
    await client.call('add_to_cart', { dish_id: idli });
    const { confirmation_id } = await client.call('preview_order');
    assert.equal((await client.call('place_order', { confirmation_id: 'cnf_invented' })).error.code, 'CONFIRMATION_INVALID');
    const order = await client.call('place_order', { confirmation_id });
    assert.deepEqual([order.status, order.consent], ['PLACED', 'reported_by_outside_assistant']);
    assert.equal((await client.call('place_order', { confirmation_id })).error.code, 'CONFIRMATION_USED');
    assert.equal((await db.query('SELECT 1 FROM orders WHERE confirmation_id=$1', [confirmation_id])).length, 1);
  } finally { await client.close(); }
});

test('one user\'s assistant cannot use another user\'s confirmation', async () => {
  const { user, confirmation_id } = await waiting();
  const other = await person(db);
  const client = await mcp(await app.token(other.id, 'mcp'));
  try { assert.equal((await client.call('place_order', { confirmation_id })).error.code, 'CONFIRMATION_INVALID'); } finally { await client.close(); }
  assert.deepEqual([(await stored(user)).orders.length, (await stored(other)).orders.length], [0, 0]);
});

test('the evaluation harness signs in as a person, so its yes still works', async () => {
  const { start } = await import('../evals/harness.ts');
  const old = process.env.TWIGGY_URL;
  process.env.TWIGGY_URL = app.base;
  try {
    const customer = await (await start()).open({ diet: 'veg', allergens: [], city: 'Bengaluru' });
    const [made] = await db.query<{ user_id: string }>(`SELECT user_id FROM tokens WHERE kind='session' ORDER BY expires_at DESC LIMIT 1`);
    const user = { id: made!.user_id } as User;
    await changeCart(db, user, { dish_id: idli });
    const { confirmation_id } = await previewOrder(db, user);
    await db.query('INSERT INTO chats (user_id, state) VALUES ($1,$2::jsonb)', [user.id, JSON.stringify({ history: [], pending: { confirmation_id, second: false }, seen: [] })]);
    assert.match((await customer.say('yes')).text, /Order placed/);
    assert.equal((await customer.get('/orders/latest')).consent, 'user_reply_in_genie');
  } finally { if (old === undefined) delete process.env.TWIGGY_URL; else process.env.TWIGGY_URL = old; }
});
