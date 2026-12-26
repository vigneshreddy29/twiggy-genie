import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { allergensIn, isYes, wantsToOrder } from '../src/agent.ts';
import { createApp } from '../src/app.ts';
import { openDb, type Db } from '../src/db.ts';
import { modelFromEnv, type Message, type Model } from '../src/llm.ts';
import { createUser, issueToken } from '../src/users.ts';

/** A scripted AI: each entry is either words to say or tools to call. */
type Step = string | [name: string, args: object][];
let script: Step[] = [];
let lastMessages: Message[] = [];
let offered: string[] = [];
const fakeModel: Model = async (messages, tools, onText) => {
  lastMessages = structuredClone(messages);
  offered = tools.map((t) => t.function.name);
  const step = script.shift();
  if (step === undefined) throw new Error('model is down');
  if (typeof step === 'string') onText(step);
  return {
    text: typeof step === 'string' ? step : '', inputTokens: 10, outputTokens: 5, model: 'fake',
    toolCalls: typeof step === 'string' ? [] : step.map(([name, args], i) =>
      ({ id: `c${i}`, type: 'function' as const, function: { name, arguments: JSON.stringify(args) } })),
  };
};

let db: Db; let server: Server; let base: string;
before(async () => {
  db = await openDb('');
  server = createApp(db, fakeModel).listen(0);
  await new Promise((ready) => server.once('listening', ready));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => { server.closeAllConnections(); server.close(); await db.close(); });

async function person(profile: object = {}) {
  const user = await createUser(db, { diet: 'nonveg', allergens: [], city: 'Bengaluru', budget: 500, ...profile });
  const token = await issueToken(db, user.id, 'session');
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  return {
    async say(message: string, ...steps: Step[]) {
      script = steps;
      const reply = await fetch(`${base}/api/chat`, { method: 'POST', headers, body: JSON.stringify({ message }) });
      const events = (await reply.text()).split('\n\n').filter(Boolean).map((l) => JSON.parse(l.slice(6)));
      return {
        events, text: events.filter((e) => e.type === 'text').map((e) => e.text).join(''),
        order: events.find((e) => e.type === 'order')?.order, preview: events.find((e) => e.type === 'preview')?.preview,
      };
    },
    get: async (path: string): Promise<any> => (await fetch(`${base}/api${path}`, { headers })).json(),
  };
}
const orderIdli: Step = [['add_to_cart', { dish_id: 'D0005' }], ['preview_order', {}]];

test('only a message that is entirely a yes counts as yes', () => {
  for (const m of ['yes', 'Yes!', 'ok place it', 'yes please', 'haan ji', 'theek hai', 'haan kar do', 'go ahead, yes']) assert.equal(isYes(m), true, m);
  for (const m of ['yes but make it two', 'no', 'is it ok?', 'yes?', 'not yes', 'ok what about dessert', 'yesterday', '', 'please', 'dont place the order, ok'])
    assert.equal(isYes(m), false, m);
});

test('allergies are heard in ordinary sentences', () => {
  assert.deepEqual(allergensIn('something spicy, no peanuts, I am vegetarian'), ['peanut']);
  assert.deepEqual(allergensIn('no nuts or dairy please'), ['dairy', 'peanut', 'tree_nut']);
  assert.deepEqual(allergensIn('jain food, gluten free'), ['gluten']);
  assert.deepEqual(allergensIn('chinese food, I am allergic to soy'), ['soy']);
  assert.deepEqual(allergensIn('egg fried rice please'), []);
  assert.deepEqual(allergensIn('no butter chicken today'), []);
});

test('preview first, then order only after yes', async () => {
  const p = await person();
  const first = await p.say('order idli', orderIdli);
  assert.equal(first.preview.total, 286);
  assert.equal(first.order, undefined);
  assert.match(first.text, /₹286.*yes to confirm/s);
  const second = await p.say('yes');
  assert.equal(second.order.status, 'PLACED');
  assert.match(second.text, new RegExp(second.order.order_id));
});

test('a rogue AI cannot order: it is not given the tool, and asking for it anyway fails', async () => {
  const p = await person();
  const r = await p.say('order idli', [['add_to_cart', { dish_id: 'D0005' }], ['place_order', { confirmation_id: 'x' }]], 'Done!');
  assert.ok(!offered.includes('place_order'));
  assert.equal(r.order, undefined);
  assert.equal((await p.get('/orders/latest')).error.code, 'ORDER_NOT_FOUND');
});

test('"yes" with nothing on screen orders nothing', async () => {
  const p = await person();
  const r = await p.say('yes', 'What would you like to eat?');
  assert.equal(r.order, undefined);
});

test('a preview expires once the conversation moves on', async () => {
  const p = await person();
  await p.say('order idli', orderIdli);
  await p.say('do you have desserts?', 'Would you like me to look?');
  const r = await p.say('yes', 'Looking.');
  assert.equal(r.order, undefined);
});

test('"make it two" edits the cart, and the AI can see what is in it', async () => {
  const p = await person();
  await p.say('order idli', orderIdli);
  const r = await p.say('make it two', [['add_to_cart', { dish_id: 'D0005', mode: 'set', quantity: 2 }], ['preview_order', {}]]);
  assert.match(String(lastMessages[0]?.content), /"dish_id":"D0005"/);
  assert.equal(r.preview.total, 572);
  assert.equal((await p.say('haan')).order.total, 572);
});

test('large orders need two separate yeses', async () => {
  const p = await person();
  await p.say('7 idlis', [['add_to_cart', { dish_id: 'D0005', quantity: 7 }], ['preview_order', {}]]);
  const once = await p.say('yes');
  assert.equal(once.order, undefined);
  assert.match(once.text, /large order.*2002/s);
  assert.equal((await p.say('yes')).order.total, 2002);
});

test('an allergy the user said is enforced even when the AI forgets it', async () => {
  const p = await person();
  const r = await p.say('upma, no nuts', [['add_to_cart', { dish_id: 'D0003' }]], 'That one has nuts.');
  assert.equal(r.events.find((e) => e.type === 'tool' && e.name === 'add_to_cart').ok, false);
  await p.say('just add it', [['add_to_cart', { dish_id: 'D0003' }]], 'Still not safe.');
  assert.equal((await p.get('/cart')).items.length, 0);
});

test('the AI cannot cancel an order unless the user asked', async () => {
  const p = await person();
  await p.say('order idli', orderIdli);
  const { order } = await p.say('yes');
  await p.say('where is my food', [['cancel_order', { order_id: order.order_id }]], 'On its way.');
  assert.equal((await p.get(`/orders/${order.order_id}`)).status, 'PLACED');
  await p.say('cancel my order', [['cancel_order', { order_id: order.order_id }]], 'Cancelled.');
  assert.equal((await p.get(`/orders/${order.order_id}`)).status, 'CANCELLED');
});

test('if the AI fails, the user is told and nothing is ordered', async () => {
  const p = await person();
  const r = await p.say('hello there');
  assert.match(r.events.at(-1).message, /nothing was ordered/);
  // A food request gets a plain menu search instead, which says the same.
  const food = await p.say('order idli');
  assert.match(food.events.filter((e) => e.type === 'text').map((e) => e.text).join(''), /AI is busy[\s\S]*not added or ordered anything/);
  assert.ok(!food.events.some((e) => e.type === 'order' || e.type === 'preview'));
});

test('an AI that never stops is stopped', async () => {
  const p = await person();
  const r = await p.say('hi', ...Array.from({ length: 20 }, (): Step => [['view_cart', {}]]));
  assert.equal(r.events.filter((e) => e.type === 'tool').length, 8);
});

test('streaming: split pieces are joined, the signature is kept, and the backup takes over', async (t) => {
  let seen: any;
  const provider = createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; }).on('end', () => {
      seen = JSON.parse(body);
      if (seen.model === 'first') return void res.writeHead(429).end();
      const send = (o: object) => res.write(`data: ${JSON.stringify(o)}\n\n`);
      const call = (part: object) => send({ choices: [{ delta: { tool_calls: [{ index: 0, ...part }] } }] });
      call({ id: 'a', function: { name: 'view_cart', arguments: '{"x"' }, extra_content: { google: { thought_signature: 'sig' } } });
      call({ function: { arguments: ':1}' } });
      send({ choices: [{ delta: {}, finish_reason: 'stop' }] });
      send({ choices: [], usage: { prompt_tokens: 7, completion_tokens: 3 } });
      res.end('data: [DONE]\n\n');
    });
  }).listen(0);
  t.after(() => { provider.closeAllConnections(); provider.close(); });
  await new Promise((ready) => provider.once('listening', ready));
  const url = `http://127.0.0.1:${(provider.address() as AddressInfo).port}`;
  const model = modelFromEnv({ LLM_BASE_URL: url, LLM_API_KEY: 'k', LLM_MODEL: 'first', LLM_BACKUP_BASE_URL: url, LLM_BACKUP_API_KEY: 'k', LLM_BACKUP_MODEL: 'second' })!;
  const reply = await model([{ role: 'user', content: 'hi' }], [], () => {});
  assert.deepEqual([reply.model, reply.inputTokens, reply.outputTokens], ['second', 7, 3]);
  assert.deepEqual(reply.toolCalls, [{ id: 'a', type: 'function', function: { name: 'view_cart', arguments: '{"x":1}' }, extra_content: { google: { thought_signature: 'sig' } } }]);
  assert.equal(modelFromEnv({}), undefined);
});

test('a cuisine the user never mentioned cannot hide the dishes they can have', async () => {
  const p = await person({ diet: 'jain', city: 'Mumbai' });
  await p.say('get me a light lunch', [['search_restaurants', { cuisine: 'North Indian', max_spice: 1, query: 'lunch' }]], 'Here you go.');
  assert.ok(JSON.parse(lastMessages.at(-1)!.content).restaurants?.length > 0);
});
test('a cuisine the user did ask for is kept, now or later in the conversation', async () => {
  const p = await person({ diet: 'veg', allergens: ['soy'], city: 'Mumbai' });
  for (const message of ['chinese food please', 'anything mild?']) {
    const { events } = await p.say(message, [['search_restaurants', { cuisine: 'Chinese' }]], 'Would you like Idli Sambar for ₹200?');
    assert.deepEqual(events.filter((e) => e.type === 'tool').map((e) => e.args), [{ cuisine: 'Chinese' }]);
  }
});
test('when nothing is found and the AI names no dish, code adds real ones from the server', async () => {
  const p = await person({ diet: 'veg', city: 'Pune' });
  const search: Step = [['search_restaurants', { query: 'paneer biryani' }]];
  assert.match((await p.say('order 10 paneer biryanis', search, 'No open restaurant in Pune serves')).text, /serves\nYou could try .*Paneer.* for ₹\d+ from /);
  const good = 'There is none. Would you like Kadai Paneer (Special) for ₹228?';
  assert.equal((await p.say('order 10 paneer biryanis', search, good)).text, good);
});
test('code tells a request to order from browsing and from questions about an order', async () => {
  for (const m of ['order one masala dosa', 'Please order a thali', 'get me a light jain lunch', "I'll have the idli", 'can you get me some biryani', 'mujhe dosa mangwa do'])
    assert.equal(wantsToOrder(m), true, m);
  for (const m of ['where is my order?', 'cancel my order', "don't order yet", 'show me desserts', 'what can I order?', 'something nice', 'in order to eat healthy, what is there?'])
    assert.equal(wantsToOrder(m), false, m);
  const p = await person();
  await p.say('get me an idli', 'ok');
  assert.match((lastMessages[0] as { content: string }).content, /"user_asked_to_order":true/);
});
test('a dead end still ends with one real dish', async () => {
  const p = await person({ diet: 'veg', allergens: ['tree_nut'], city: 'Hyderabad' });
  assert.match((await p.say('a dessert under 150', [['search_restaurants', { cuisine: 'Desserts', max_price: 150 }]], 'I found none.')).text, /cheapest .* ₹\d+ .*above/);
});

test('a limit the user said is saved with the order even when the AI forgets it, in both languages', async () => {
  for (const [message, limits] of [
    ['order one idli sambar under 600', [600, null]], ['ek idli sambar order kar do, 600 ke andar', [600, null]],
    ['order one idli sambar within 45 minutes', [null, 45]], ['ek idli sambar order kar do, 45 minute mein', [null, 45]],
  ] as const) {
    const p = await person();
    await p.say(message, orderIdli);
    const { limits: saved } = await p.get('/cart');
    assert.deepEqual([saved.max_total, saved.max_eta_minutes], limits, message);
  }
});
test('a forgotten or invented limit cannot let a dish over the user\'s own number into the cart', async () => {
  for (const args of [{}, { max_total: 900 }]) {
    const p = await person();
    await p.say('order one idli sambar under 250', [['add_to_cart', { dish_id: 'D0005', ...args }]], 'That is over your limit.');
    const cart = await p.get('/cart');
    assert.deepEqual([cart.items.length, cart.limits.max_total], [0, 250]);
  }
});
test('numbers that are not limits do not become limits', async () => {
  for (const message of ['order one idli sambar', 'order 2 idli sambar', 'order idli sambar, how many minutes will it take?', 'order one idli sambar for 8 people']) {
    const p = await person();
    await p.say(message, orderIdli);
    const { limits } = await p.get('/cart');
    assert.deepEqual([limits.max_total, limits.max_eta_minutes], [null, null], message);
  }
});
