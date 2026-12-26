// Gate G6: what happens when the AI provider, or the AI itself, misbehaves.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { changeCart, readCart } from '../src/cart.ts';
import { openDb, type Db } from '../src/db.ts';
import { runTurn, newChat, type AgentEvent, type Tools } from '../src/agent.ts';
import { modelFromEnv, type Model } from '../src/llm.ts';
import { person, serve, testDb } from './helpers.ts';

/** A pretend provider. Each model name behaves in one way. */
let provider: Server; let url: string; let calls: string[] = [];
const words = (res: ServerResponse, text: string) => res.end(`data: ${JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 40 } })}\n\ndata: [DONE]\n\n`);
before(async () => {
  provider = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; }).on('end', () => {
      const { model } = JSON.parse(body);
      calls.push(model);
      if (model === 'good') return words(res, 'hello');
      if (model === 'overloaded') return res.writeHead(503).end('{}');
      if (model === 'daily-limit') return res.writeHead(429).end('Please retry in 70000.5s.');
      if (model === 'day-used-up') return res.writeHead(429).end('Quota exceeded for metric: free_tier_requests, limit: 500.\nPlease retry in 14h15m0.0395055s.');
      if (model === 'wrong-key') return res.writeHead(401).end('{"error":"secret detail from the provider"}');
      if (model === 'minute-limit') return calls.filter((c) => c === model).length < 3 ? res.writeHead(429).end('Please retry in 0.1s.') : words(res, 'finally');
      if (model === 'cut-off') { res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'half an ans' } }] })}\n\n`); return setTimeout(() => res.destroy(), 50); }
      // These two close normally but never say that the answer is complete.
      if (model === 'unfinished') return res.end(`data: ${JSON.stringify({ choices: [{ delta: { content: 'No open restaurant serves' } }] })}\n\n`);
      if (model === 'hangs-once' && calls.filter((c) => c === model).length > 1) return words(res, 'second try');
      if (model === 'silent') return res.end('data: [DONE]\n\n');
      // 'hung' never answers.
    });
  }).listen(0);
  await new Promise((ready) => provider.once('listening', ready));
  url = `http://127.0.0.1:${(provider.address() as AddressInfo).port}`;
});
after(() => { provider.closeAllConnections(); provider.close(); });
const ask = async (main: string, backup: string) => {
  calls = [];
  let shown = '';
  const model = modelFromEnv({ LLM_BASE_URL: url, LLM_API_KEY: 'test', LLM_MODEL: main, LLM_BACKUP_MODEL: backup }, 400)!;
  const reply = await model([{ role: 'user', content: 'hi' }], [], (t) => { shown += t; });
  return { ...reply, shown };
};

for (const broken of ['overloaded', 'hung', 'daily-limit', 'silent'])
  test(`main model ${broken}: the backup answers, once`, async () => {
    const reply = await ask(broken, 'good');
    assert.deepEqual([reply.shown, reply.model, calls], ['hello', 'good', [broken, 'good']]);
  });
test('both models at their per-minute limit: wait briefly, then answer', async () => {
  assert.equal((await ask('minute-limit', 'daily-limit')).shown, 'finally');
});
test('time spent on a hanging backup counts towards the wait for the main model', async () => {
  const start = Date.now();
  assert.equal((await ask('minute-limit', 'hung')).shown, 'finally');
  assert.ok(Date.now() - start < 1300, `took ${Date.now() - start} ms`); // Two rounds of 400 ms, not of 800 ms.
});
test('both models down: a quick, clear failure instead of an endless wait', async () => {
  const start = Date.now();
  await assert.rejects(ask('overloaded', 'daily-limit'));
  assert.ok(Date.now() - start < 3000);
});
test('an answer that breaks off halfway is not repeated by the backup', async () => {
  await assert.rejects(ask('cut-off', 'good'));
  assert.deepEqual(calls, ['cut-off']);
});
test('an answer that ends without a finish signal is marked as cut off', async () => {
  assert.equal((await ask('unfinished', 'good')).cutOff, true);
  assert.equal((await ask('good', 'good')).cutOff, undefined);
});
test('hidden thinking is counted in the cost', async () => {
  assert.equal((await ask('good', 'good')).outputTokens, 30);
});

test('bad AI output is refused and nothing changes; after an outage the cart is still there', async () => {
  const db: Db = await testDb();
  let steps: ([string, string] | string)[] = [];
  const seen: string[] = [];
  const model: Model = async (messages, _t, onText) => {
    seen.push(...messages.filter((m) => m.role === 'tool').map((m) => m.content));
    const step = steps.shift();
    if (step === undefined) throw new Error('down');
    if (typeof step === 'string') onText(step);
    return { text: typeof step === 'string' ? step : '', inputTokens: 0, outputTokens: 0, model: 'fake',
      toolCalls: typeof step === 'string' ? [] : [{ id: '1', type: 'function', function: { name: step[0], arguments: step[1] } }] };
  };
  const app = await serve(db, model);
  try {
    const user = await person(db);
    const token = await app.token(user.id, 'session');
    await changeCart(db, user, { dish_id: 'D0005' });
    const say = async (message: string, ...script: typeof steps) => {
      steps = script;
      const res = await fetch(`${app.base}/api/chat`, { method: 'POST', body: JSON.stringify({ message }), headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` } });
      return res.text();
    };
    await say('add dosa', ['add_to_cart', '{broken'], ['delete_all_orders', '{}'], ['add_to_cart', '{"dish_id":"D0001","discount":100}'], ['add_to_cart', '{"dish_id":"D0001","quantity":-3}'], ['add_to_cart', '{"dish_id":"D7777"}'], 'Sorry.');
    assert.match(seen.join('\n'), /not valid JSON[\s\S]*do not have this tool[\s\S]*Unknown arguments: discount/);
    assert.equal((await readCart(db, user)).total, 286);
    const outage = await say('hello');
    assert.match(outage, /could not answer just now/);
    assert.equal((await readCart(db, user)).total, 286);
    assert.match(await say('hello again', 'Welcome back.'), /Welcome back/);
  } finally { app.close(); await db.close(); }
});

test('the server restarts between the preview and "yes": the question is remembered and one order is placed', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'twiggy-'));
  let script: string[][] = [];
  const model: Model = async () => {
    const step = script.shift();
    if (!step) throw new Error('down');
    return { text: '', inputTokens: 0, outputTokens: 0, model: 'fake', toolCalls: [{ id: '1', type: 'function', function: { name: step[0]!, arguments: step[1]! } }] };
  };
  const say = async (base: string, token: string, message: string) => (await fetch(`${base}/api/chat`, { method: 'POST', body: JSON.stringify({ message }),
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` } })).text();
  let db = await openDb('', join(dir, 'pg'));
  let app = await serve(db, model);
  try {
    const user = await person(db);
    const token = await app.token(user.id, 'session');
    script = [['add_to_cart', '{"dish_id":"D0005"}'], ['preview_order', '{}']];
    assert.match(await say(app.base, token, 'order one idli sambar'), /"type":"preview"/);
    app.close(); await db.close();

    db = await openDb('', join(dir, 'pg'));
    app = await serve(db, model);
    assert.equal((await app.http('GET', '/api/chat', token)).body.waiting_for_yes, true);
    // A cart edit makes that preview stale, so the screen must stop offering a yes, even if the edit is undone.
    await app.http('POST', '/api/cart', token, { dish_id: 'D0005', quantity: 3, mode: 'set' });
    assert.equal((await app.http('GET', '/api/chat', token)).body.waiting_for_yes, false);
    await app.http('POST', '/api/cart', token, { dish_id: 'D0005', quantity: 1, mode: 'set' });
    assert.equal((await app.http('GET', '/api/chat', token)).body.waiting_for_yes, false);
    script = [['preview_order', '{}']];
    await say(app.base, token, 'show me the order again');
    assert.equal((await app.http('GET', '/api/chat', token)).body.waiting_for_yes, true);
    script = []; // The AI is down as well. Placing a confirmed order must not depend on it.
    await say(app.base, token, 'yes');
    await say(app.base, token, 'yes');
    const orders = await db.query('SELECT id FROM orders WHERE user_id=$1', [user.id]);
    assert.equal(orders.length, 1);
    assert.deepEqual((await readCart(db, user)).items, []);
  } finally { app.close(); await db.close(); await rm(dir, { recursive: true, force: true }); }
});

const connect = (main: string, backup: string) => { calls = []; return modelFromEnv({ LLM_BASE_URL: url, LLM_API_KEY: 'test', LLM_MODEL: main, LLM_BACKUP_MODEL: backup }, 400)!; };
const hi = [{ role: 'user' as const, content: 'hi' }];
test('a model that is used up for the day rests until then, so later questions go straight to the backup', async () => {
  for (const used of ['day-used-up', 'daily-limit']) {
    const model = connect(used, 'good');
    for (let i = 0; i < 3; i++) await model(hi, [], () => {});
    assert.deepEqual(calls, [used, 'good', 'good', 'good']);
  }
});
test('both models used up for the day: fails at once and stops asking the provider', async () => {
  const model = connect('day-used-up', 'daily-limit');
  await assert.rejects(model(hi, [], () => {}));
  const start = Date.now();
  await assert.rejects(model(hi, [], () => {}), /429/);
  assert.deepEqual(calls, ['day-used-up', 'daily-limit']);
  assert.ok(Date.now() - start < 200);
});
test('a wrong key is logged as a setup problem, not as an outage, without the provider\'s text or the key', async (t) => {
  const log = t.mock.method(console, 'error', () => {});
  await connect('wrong-key', 'good')(hi, [], () => {});
  await connect('overloaded', 'good')(hi, [], () => {});
  const [setup, outage] = log.mock.calls.map((c) => c.arguments.join(' '));
  assert.match(setup!, /check the AI settings/); assert.doesNotMatch(setup!, /secret detail|test/);
  assert.doesNotMatch(outage!, /check the AI settings/);
});

const noTools = { specs: [{ type: 'function', function: { name: 'view_cart', description: '', parameters: { properties: {} } } }], call: async () => ({ ok: true, data: { items: [], total: 0, limits: {} }, text: '{}' }), close: async () => {} } as unknown as Tools;
test('one message has an overall time limit, however slowly each step goes', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_800_000_000_000 });
  let steps = 0;
  const slow: Model = async () => { steps++; t.mock.timers.tick(30_000); return { text: '', inputTokens: 1, outputTokens: 1, model: 'slow', toolCalls: [{ id: `c${steps}`, type: 'function', function: { name: 'view_cart', arguments: '{}' } }] }; };
  await assert.rejects(runTurn(newChat(), 'hello', noTools, slow, () => {}), /too long/);
  assert.equal(steps, 3);
});
test('each answer says how many calls each model served', async () => {
  const replies = ['main', 'backup', 'backup'];
  const model: Model = async () => { const name = replies.shift()!; return { text: replies.length ? '' : 'Done.', inputTokens: 1, outputTokens: 1, model: name, toolCalls: replies.length ? [{ id: name + replies.length, type: 'function', function: { name: 'view_cart', arguments: '{}' } }] : [] }; };
  const events: AgentEvent[] = [];
  await runTurn(newChat(), 'hello', noTools, model, (e) => events.push(e));
  const done = events.find((e) => e.type === 'done');
  assert.deepEqual(done?.type === 'done' && done.usage.models, { main: 1, backup: 2 });
});
test('when the other model is used up, one stalled try is repeated once, and only once', async () => {
  const model = connect('day-used-up', 'hangs-once');
  await assert.rejects(model(hi, [], () => {})); // Both were tried here, so there is no extra round.
  calls = [];
  assert.equal((await model(hi, [], () => {})).text, 'second try');
  assert.deepEqual(calls, ['hangs-once', 'hangs-once']);
  const dead = connect('day-used-up', 'hung');
  await assert.rejects(dead(hi, [], () => {}));
  calls = [];
  await assert.rejects(dead(hi, [], () => {}));
  assert.deepEqual(calls, ['hung', 'hung']);
});
