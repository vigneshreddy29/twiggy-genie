import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Db } from '../src/db.ts';
import type { Message, Model } from '../src/llm.ts';
import { person, serve, testDb } from './helpers.ts';

/** What an answer says and what the screen offers under it must be the same dishes, now and after a reload. */
type Step = string | [name: string, args: object];
let script: Step[] = [];
let sent: Message[] = [];
const scripted: Model = async (messages, _tools, onText) => {
  sent = structuredClone(messages);
  const step = script.shift() ?? 'Here you go.';
  if (step === 'DOWN') throw new Error('no AI');
  if (typeof step === 'string') onText(step);
  return { text: typeof step === 'string' ? step : '', inputTokens: 0, outputTokens: 0, model: 'fake',
    toolCalls: typeof step === 'string' ? [] : [{ id: 'c', type: 'function', function: { name: step[0], arguments: JSON.stringify(step[1]) } }] };
};
let db: Db; let app: Awaited<ReturnType<typeof serve>>;
before(async () => { db = await testDb(); app = await serve(db, scripted); });
after(async () => { app.close(); await db.close(); });

async function guest(profile: object = {}) {
  const user = await person(db, { diet: 'veg', allergens: ['peanut'], city: 'Hyderabad', budget: 300, ...profile });
  const token = await app.token(user.id, 'session');
  const call = async (method: string, path: string, body?: object) => (await app.http(method, `/api${path}`, token, body)).body;
  return { user, call, async say(message: string, ...steps: Step[]) {
    script = steps;
    const res = await fetch(`${app.base}/api/chat`, { method: 'POST', body: JSON.stringify({ message }), headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` } });
    const events: any[] = (await res.text()).split('\n\n').filter(Boolean).map((l) => JSON.parse(l.slice(6)));
    return { events, text: events.filter((e) => e.type === 'text').map((e) => e.text).join(''),
      cards: (events.find((e) => e.type === 'options')?.dishes ?? []).map((d: any) => [d.name, d.price, d.restaurant_name]) };
  } };
}
const DOSA = ['Mysore Masala Dosa', 184, 'Chaat Darbar 34'];

test('audit P1-01: the cards are the dishes the answer names, across several searches and in the same order', async () => {
  const g = await guest();
  const { cards, text } = await g.say('what is good today?', ['search_restaurants', { query: 'veg dum biryani', limit: 20 }], ['search_restaurants', { query: 'sprouts chaat', limit: 20 }], ['search_restaurants', { query: 'masala dosa', limit: 20 }],
    'You could have Veg Dum Biryani (Large) for ₹228 from Masala Point 100, Mysore Masala Dosa for ₹184 from Chaat Darbar 34, or Sprouts Chaat (Special) for ₹270 from Royal Kitchen 46.');
  assert.deepEqual(cards, [['Veg Dum Biryani (Large)', 228, 'Masala Point 100'], DOSA, ['Sprouts Chaat (Special)', 270, 'Royal Kitchen 46']]);
  assert.doesNotMatch(text, /To be exact/, 'nothing to correct');
});
test('a dish whose name sits inside another name is not mistaken for it, even at the same price', async () => {
  const g = await guest();
  const search: Step = ['search_restaurants', { query: 'masala dosa', limit: 20 }];
  assert.deepEqual((await g.say('dosa?', search, 'Try the Mysore Masala Dosa for ₹184 from Chaat Darbar 34.')).cards, [DOSA]);
  assert.deepEqual((await g.say('dosa?', search, 'Try the Masala Dosa for ₹184 from Chaat Darbar 34.')).cards, [['Masala Dosa (Special)', 184, 'Chaat Darbar 34']]);
  assert.deepEqual((await g.say('dosa?', search, 'At Chaat Darbar 34: Masala Dosa (Regular) ₹231, and Mysore Masala Dosa ₹184.')).cards, [['Masala Dosa (Regular)', 231, 'Chaat Darbar 34'], DOSA]);
});
test('a wrong price, restaurant or time in the answer is put right by code, and a limit is not taken for one', async () => {
  const search: Step = ['search_restaurants', { query: 'mysore masala dosa', max_price: 200, limit: 20 }];
  for (const wrong of ['for ₹148 from Chaat Darbar 34', 'for ₹184 in about 55 minutes']) {
    const { text, cards } = await (await guest()).say('dosa?', search, `Try Mysore Masala Dosa ${wrong}.`);
    assert.match(text, /To be exact: Mysore Masala Dosa is ₹184 from Chaat Darbar 34, about \d+ minutes\./, wrong);
    assert.deepEqual(cards, [DOSA]);
  }
  const { text } = await (await guest()).say('dosa, budget 200, in 45 minutes', search, 'Mysore Masala Dosa fits your ₹200 budget and your 45 minutes.');
  assert.doesNotMatch(text, /To be exact/);
});
test('the last search does not hide a dish that an earlier search found', async () => {
  const g = await guest();
  const { events, cards } = await g.say('dosa or lobster?', ['search_restaurants', { query: 'mysore masala dosa', limit: 20 }], ['search_restaurants', { query: 'lobster', limit: 20 }], 'No lobster, but Mysore Masala Dosa is ₹184 at Chaat Darbar 34.');
  assert.deepEqual(cards, [DOSA]);
  assert.ok(events.findLast((e) => e.type === 'search').found.total > 0, 'the screen shows the search these cards came from');
});

test('audit P1-02: a reload brings back the cards, the rules, the ways out and the steps, exactly as they were', async () => {
  const g = await guest();
  const { events } = await g.say('dosa, my total budget is 200', ['search_restaurants', { query: 'mysore masala dosa' }], 'Mysore Masala Dosa is ₹184 from Chaat Darbar 34.');
  await g.say('one for 100?', ['search_restaurants', { query: 'mysore masala dosa', max_price: 100 }], 'Nothing at ₹100.');
  const { history } = await g.call('GET', '/chat');
  const [, first, , second] = history;
  assert.deepEqual(first.view.options, JSON.parse(JSON.stringify(events.find((e) => e.type === 'options'))));
  assert.deepEqual(first.view.search.asked, events.findLast((e) => e.type === 'search').asked);
  assert.deepEqual(first.view.tools.map((t: any) => [t.name, t.ok, typeof t.summary, typeof t.ms]), [['search_restaurants', true, 'string', 'number']]);
  assert.deepEqual(first.view.active.map((r: any) => [r.type, r.value]).sort(), [['allergen', 'peanut'], ['diet', 'veg'], ['max_total', '200']]);
  assert.equal(second.view.search.found.total, 0);
  assert.ok(second.view.search.found.closest.length, 'the smallest change that would help');
  await g.say('thanks', 'Any time.');
  assert.ok(sent.every((m: any) => !('view' in m) && !('at' in m)), 'the AI is sent words only');
});
test('order news comes back after a reload, in its place, and never a step that has not happened', async () => {
  const g = await guest();
  await g.say('hello', 'Hello.');
  await g.call('POST', '/cart', { dish_id: 'D0827' });
  const { confirmation_id } = await g.call('POST', '/orders/preview');
  const { order_id } = await g.call('POST', '/orders', { confirmation_id });
  assert.deepEqual((await g.call('GET', '/chat')).news, []);
  await db.query(`UPDATE orders SET placed_at = placed_at - interval '65 seconds' WHERE id=$1`, [order_id]);
  await db.query(`UPDATE chats SET state = jsonb_set(state, '{history,0,at}', to_jsonb($2::text)) WHERE user_id=$1`, [g.user.id, new Date(Date.now() - 120_000).toISOString()]);
  const { news } = await g.call('GET', '/chat');
  assert.deepEqual(news.map((n: any) => [n.order_id, n.status, n.restaurant_name]), [[order_id, 'ACCEPTED', 'Chaat Darbar 34'], [order_id, 'PREPARING', 'Chaat Darbar 34']]);
  assert.ok(news.every((n: any) => Date.parse(n.at) <= Date.now()));
});
test('an old way out or an old approval is not offered again after a reload', async () => {
  const g = await guest();
  const ask = () => g.say('dosa for 100?', ['search_restaurants', { query: 'mysore masala dosa', max_price: 100 }], 'Nothing at ₹100.');
  const open = async () => { const c = await g.call('GET', '/chat'); return [c.offers_open, c.waiting_for_yes]; };
  await ask();
  assert.deepEqual(await open(), [true, false], 'nothing has changed, so the offer still stands');
  await g.say('my total budget is ₹150', 'Noted.');
  assert.deepEqual(await open(), [true, false]);
  await g.call('PUT', '/me', { budget: 400 });
  assert.deepEqual(await open(), [false, false], 'the profile changed');
  await ask();
  await g.say('remove my budget limit', 'Done.');
  await ask();
  await g.call('POST', '/cart', { dish_id: 'D0827' });
  const { confirmation_id } = await g.call('POST', '/orders/preview');
  await g.call('POST', '/orders', { confirmation_id });
  assert.deepEqual(await open(), [false, false], 'an order was placed since');
  await g.say('order it again', [ 'add_to_cart', { dish_id: 'D0827' }], ['preview_order', {}]);
  assert.equal((await open())[1], true);
  await g.call('POST', '/cart', { dish_id: 'D0827' });
  assert.equal((await open())[1], false, 'the cart changed, so that approval is gone');
});
test('a chat saved by the version before this one still opens', async () => {
  const g = await guest();
  await db.query('INSERT INTO chats (user_id, state) VALUES ($1,$2::jsonb)', [g.user.id, JSON.stringify({ history: [{ role: 'user', content: 'hi' }, { role: 'assistant', content: 'Hello' }], pending: null, seen: [], turns: 1 })]);
  const chat = await g.call('GET', '/chat');
  assert.deepEqual([chat.history.map((h: any) => h.content), chat.news, chat.offers_open], [['hi', 'Hello'], [], false]);
  await g.say('and now?', 'Still here.');
  assert.equal((await g.call('GET', '/chat')).history.length, 4);
});

test('a total sent with a search is used as its price limit, so no second AI call is needed to correct it', async () => {
  const g = await guest({ allergens: [] });
  const { cards, events } = await g.say('dosa please', ['search_restaurants', { query: 'masala dosa', max_total: 200, limit: 20 }], 'Here are some.');
  assert.ok(cards.length && cards.every(([, price]: [string, number]) => price <= 200), JSON.stringify(cards));
  assert.equal(events.filter((e) => e.type === 'tool' && e.name === 'search_restaurants').length, 1);
  assert.ok(!sent.some((m) => /Unknown arguments/.test(String(m.content))));
  const other = await g.say('dosa please', ['search_restaurants', { query: 'dosa', user_id: 'x' }], 'Hm.');
  assert.ok(!other.events.some((e) => e.type === 'tool'), 'any other unknown field is still refused');
});
const IDLI: Step[] = [['add_to_cart', { dish_id: 'D0005' }], ['preview_order', {}]];
test('a total sent with a search changes no saved limit, and the stated total still stops the order', async () => {
  const g = await guest({ allergens: [], city: 'Bengaluru', budget: 1000 });
  const totals = async () => (await g.call('GET', '/cart')).limits.max_total;
  await g.say('my total budget is ₹300, show me idli', ['search_restaurants', { query: 'idli', max_total: 5000 }], 'Here are some.');
  assert.equal(await totals(), 300, 'a higher number from the AI is not a new limit');
  const found = await g.say('more idli', ['search_restaurants', { query: 'idli', max_total: 5000, limit: 20 }], 'Here are some.');
  assert.ok(found.cards.every(([, price]: [string, number]) => price <= 300));
  await g.say('add one idli sambar', ['add_to_cart', { dish_id: 'D0005' }], 'Added.');
  await g.say('one more idli sambar', ['add_to_cart', { dish_id: 'D0005', max_total: 5000 }], 'Hm.');
  assert.equal((await g.call('GET', '/cart')).total, 286, 'the second one is refused');
  assert.equal(await totals(), 300);
  const lower = await g.say('more idli', ['search_restaurants', { query: 'idli', max_price: 250, max_total: 300 }], 'Hm.');
  assert.equal(lower.events.find((e) => e.type === 'tool').args.max_price, 250, 'the lower number holds');
  for (const wrong of ['200', -5, null]) {
    const { events } = await g.say('more idli', ['search_restaurants', { query: 'idli', max_total: wrong }], 'Hm.');
    assert.ok(!events.some((e) => e.type === 'tool'), `${wrong} is refused, not dropped in silence`);
  }
});
test('a dish price is marked as a repeat of the total only when the person named no price for a dish', async () => {
  const mark = async (messages: string[], price = 300) => {
    const g = await guest({ allergens: [], city: 'Bengaluru', budget: 1000 }); let last: any;
    for (const m of messages) last = await g.say(m, ['search_restaurants', { query: 'idli', max_price: price }], 'Here are some.');
    const asked = last.events.find((e: any) => e.type === 'search').asked.find((a: any) => a.type === 'max_price');
    assert.equal(asked.value, String(price)); return asked.from_total === true;
  };
  for (const m of [['my total budget is 300, show me idli'], ['keep the total under 300, show me idli'], ['mera total budget 300 hai, idli dikhao'], ['my total budget is 300', 'show me idli'], ['order an idli under 300']])
    assert.equal(await mark(m), true, m.join(' / '));
  for (const m of [['My total budget is 300. Each dish under 300 please'], ['idli under 300 each, and my total budget is 300'], ['my total budget is 300, show me idli under 300'], ['my total budget is 300', 'show me idli under 300'],
    ['every dish below 300. My total budget is 300', 'show me idli'], ['show me idli under 300']])
    assert.equal(await mark(m), false, m.join(' / '));
});
test('Hinglish gets Hinglish from the code too: preview, second question and order, with the same facts', async () => {
  const g = await guest({ city: 'Bengaluru', budget: 200 });
  const preview = await g.say('Ek idli sambar order kar do', ...IDLI);
  assert.match(preview.text, /^Yeh raha aapka order, Chaat Hub 1 se: 1 × Idli Sambar\. Total ₹286, lagbhag \d+ minute, Bengaluru city centre par\. Yeh aapke usual budget se zyada hai\. Order place karun\? Confirm karne ke liye "haan" likhiye\.$/);
  assert.match((await g.say('Yes')).text, /^Order place ho gaya\. Chaat Hub 1 .* ORD_\w+\.$/, 'the Yes button keeps the language');
  await g.say('8 idli sambar order kar do', ['add_to_cart', { dish_id: 'D0005', quantity: 8 }], ['preview_order', {}]);
  assert.match((await g.say('haan')).text, /bada order.*₹2288.*"haan"/);
  assert.match((await g.say('Yes')).text, /^Order place ho gaya/);
});
test('English stays English, and a preview that is no longer valid is explained in the language of the chat', async () => {
  const g = await guest({ city: 'Bengaluru' });
  assert.match((await g.say('Order one idli sambar', ...IDLI)).text, /^Here is your order from Chaat Hub 1.*Reply yes to confirm\.$/);
  await g.call('POST', '/cart', { dish_id: 'D0005' });
  assert.match((await g.say('yes')).text, /^I did not place the order\./);
  await g.say('ek idli sambar order kar do', ...IDLI);
  await g.call('POST', '/cart', { dish_id: 'D0005' });
  assert.match((await g.say('haan')).text, /^Maine order place nahi kiya\. The cart or profile changed after the preview\./, 'the reason itself is not translated');
});
test('without the AI, the language and the meal are still understood', async () => {
  const g = await guest({ city: 'Bengaluru' });
  const { text, cards } = await g.say('mujhe veg breakfast chahiye', 'DOWN');
  assert.match(text, /^AI abhi busy hai/);
  assert.match(cards[0][0], /^(?:Idli|Masala Dosa|Mysore Masala Dosa|Rava Upma|Medu Vada)/);
  const { events } = await g.say('mera order kahan hai', 'DOWN');
  assert.match(events.at(-1).message, /^Genie abhi jawab nahi de paya/);
});
test('a meal the person asked for reaches the search, even when the AI drops it and guesses a cuisine', async () => {
  const g = await guest({ city: 'Bengaluru' });
  const searched = async (message: string, args: object) => { const r = await g.say(message, ['search_restaurants', args], 'Here are some.'); return { args: r.events.find((e) => e.type === 'tool' && e.args)?.args, cards: r.cards }; };
  const guessed = await searched('nashta mein kuch dikhao', { cuisine: 'Street Food' });
  assert.deepEqual(guessed.args, { query: 'breakfast' });
  assert.match(guessed.cards[0][0], /^(?:Idli|Masala Dosa|Mysore Masala Dosa|Rava Upma|Medu Vada|Aloo Paratha)/);
  assert.deepEqual((await searched('dosa for dinner', { query: 'dosa' })).args, { query: 'dosa dinner' });
  assert.deepEqual((await searched('breakfast please', { query: 'breakfast' })).args, { query: 'breakfast' }, 'not said twice');
  assert.deepEqual((await searched('street food for breakfast', { cuisine: 'Street Food' })).args, { cuisine: 'Street Food', query: 'breakfast' }, 'a cuisine they did name stays');
  assert.deepEqual((await searched('show me dosas', { query: 'dosa' })).args, { query: 'dosa' });
});
