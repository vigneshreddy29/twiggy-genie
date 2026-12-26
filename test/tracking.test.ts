// Plan items U-04 and U-06: order news is pushed to its owner, and a lost chat connection loses nothing.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Db } from '../src/db.ts';
import type { Model } from '../src/llm.ts';
import { revokeToken } from '../src/users.ts';
import { person, serve, testDb } from './helpers.ts';

let db: Db; let app: Awaited<ReturnType<typeof serve>>;
let slow = 0;
const model: Model = async (messages, _tools, onText) => {
  if (messages.at(-1)!.role === 'user') return { text: '', toolCalls: [{ id: 'a', type: 'function', function: { name: 'view_cart', arguments: '{}' } }], inputTokens: 1, outputTokens: 1, model: 'fake' };
  onText('First half, '); await new Promise((r) => setTimeout(r, slow)); onText('second half.');
  return { text: 'First half, second half.', toolCalls: [], inputTokens: 1, outputTokens: 1, model: 'fake' };
};
before(async () => { db = await testDb(); app = await serve(db, model); });
after(async () => { app.close(); await db.close(); });

async function setUp() {
  const user = await person(db);
  const token = await app.token(user.id, 'session');
  const call = async (method: string, path: string, body?: unknown) => (await app.http(method, `/api${path}`, token, body)).body;
  const order = async (secondsAgo = 0) => {
    await call('POST', '/cart', { dish_id: 'D0005' });
    const { order_id } = await call('POST', '/orders', { confirmation_id: (await call('POST', '/orders/preview')).confirmation_id });
    if (secondsAgo) await db.query(`UPDATE orders SET placed_at = placed_at - $2 * interval '1 second' WHERE id=$1`, [order_id, secondsAgo]);
    return order_id as string;
  };
  return { user, token, call, order };
}
/** Reads events until `enough` says so, the server closes, or time runs out. */
async function listen(token: string, enough: (e: { id: string; order: any }[]) => boolean, lastId?: string, during?: () => Promise<unknown>) {
  const stop = new AbortController(); const timer = setTimeout(() => stop.abort(), 8000);
  const res = await fetch(`${app.base}/api/orders/events`, { headers: { authorization: `Bearer ${token}`, ...(lastId && { 'last-event-id': lastId }) }, signal: stop.signal });
  const events: { id: string; order: any }[] = [];
  let closed = false;
  if (!res.ok) { clearTimeout(timer); return { status: res.status, events, closed }; }
  void during?.();
  try {
    let text = '';
    const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
    while (!enough(events)) {
      const { done, value } = await reader.read();
      if (done) { closed = true; break; }
      text += value; const parts = text.split('\n\n'); text = parts.pop()!;
      for (const p of parts) { const id = /^id: (.*)$/m.exec(p)?.[1]; if (id) events.push({ id, order: JSON.parse(/^data: (.*)$/m.exec(p)![1]!) }); }
    }
  } catch { /* time ran out */ }
  clearTimeout(timer); stop.abort();
  return { status: res.status, events, closed };
}

test('a change of status is pushed as it happens, without being asked', async () => {
  const { token, order } = await setUp();
  const id = await order(18);
  const { events } = await listen(token, (e) => e.length === 2);
  assert.deepEqual(events.map((e) => [e.id, e.order.status]), [[`${id}:PLACED`, 'PLACED'], [`${id}:ACCEPTED`, 'ACCEPTED']]);
});
test('after a break, only what was missed is sent, once and in order', async () => {
  const { token, call, order } = await setUp();
  const id = await order(130);
  const { events } = await listen(token, (e) => e.length === 3, `${id}:PLACED`);
  assert.deepEqual(events.map((e) => e.id), ['ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY'].map((s) => `${id}:${s}`));
  assert.deepEqual(events.at(-1)!.order, await call('GET', `/orders/${id}`), 'the same answer as asking for the order');
});
test('delivery and cancelling end the stream', async () => {
  const a = await setUp(); const delivered = await a.order(178);
  const one = await listen(a.token, () => false);
  assert.deepEqual([one.closed, one.events.at(-1)!.id], [true, `${delivered}:DELIVERED`]);
  const b = await setUp(); const cancelled = await b.order();
  const two = await listen(b.token, () => false, undefined, () => b.call('POST', `/orders/${cancelled}/cancel`));
  assert.deepEqual([two.closed, two.events.at(-1)!.id], [true, `${cancelled}:CANCELLED`]);
});
test('only the signed-in owner gets news, and it stops when they log out', async () => {
  const a = await setUp(); const mine = await a.order();
  const b = await setUp(); const theirs = await b.order(18);
  const { events } = await listen(b.token, (e) => e.length === 2);
  assert.ok(events.every((e) => e.id.startsWith(theirs)) && !JSON.stringify(events).includes(mine));
  assert.equal((await listen(await app.token(a.user.id, 'mcp'), () => true)).status, 403);
  assert.equal((await fetch(`${app.base}/api/orders/events`)).status, 401);
  assert.equal((await listen((await setUp()).token, () => true)).status, 404, 'no order, nothing to follow');
  assert.equal((await listen(a.token, () => false, undefined, () => revokeToken(db, a.token))).closed, true);
});
test('following an order costs the database little, and a new step still arrives on time', async () => {
  const { token, order } = await setUp();
  await order(16); // Accepted in four seconds.
  let queries = 0;
  const real = db.query; db.query = ((...a: Parameters<typeof real>) => { queries++; return real(...a); }) as typeof real;
  const began = Date.now();
  const { events } = await listen(token, (e) => e.length === 2);
  db.query = real;
  assert.equal(events.at(-1)!.order.status, 'ACCEPTED');
  assert.ok(Date.now() - began < 5500, 'not late');
  assert.ok(queries <= 16, `${queries} queries`);
});
test('each step is announced when it starts, then again with its result', async () => {
  slow = 0;
  const { token } = await setUp();
  const res = await fetch(`${app.base}/api/chat`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: '{"message":"hello"}' });
  const events = (await res.text()).split('\n\n').filter(Boolean).map((l) => JSON.parse(l.slice(6)));
  const steps = events.filter((e) => e.type.startsWith('tool')).map((e) => [e.type, e.name]);
  assert.deepEqual(steps, [['tool_start', 'view_cart'], ['tool', 'view_cart']]);
  assert.deepEqual(Object.keys(events.find((e) => e.type === 'tool_start')).sort(), ['name', 'type'], 'no arguments before the result');
});
test('if the connection breaks mid-answer, the whole answer is saved and can be read afterwards', async () => {
  slow = 700;
  const { token, call } = await setUp();
  const cut = new AbortController();
  const res = await fetch(`${app.base}/api/chat`, { method: 'POST', signal: cut.signal, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: '{"message":"hello"}' });
  const reader = res.body!.getReader(); await reader.read(); cut.abort(); await reader.read().catch(() => {});
  const turn = Number(res.headers.get('x-turn'));
  const during = await call('GET', '/chat');
  assert.deepEqual([during.answering, during.turns], ['hello', turn - 1], 'the question that is still open');
  let now: any;
  for (let i = 0; i < 40 && (now = await call('GET', '/chat')).answering; i++) await new Promise((r) => setTimeout(r, 100));
  assert.deepEqual([now.answering, now.turns], [null, turn]);
  assert.deepEqual(now.history.map((h: any) => h.content), ['hello', 'First half, second half.']);
});
