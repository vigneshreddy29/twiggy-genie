// Where someone is: worked out in their browser, checked against the six real cities, and safe when it changes.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { catalogue, cities } from '../src/catalogue.ts';
import type { Db } from '../src/db.ts';
import type { Message, Model } from '../src/llm.ts';
import { updateProfile } from '../src/users.ts';
import { cityNear, explain, locate, REACH_KM, kmBetween } from '../web/src/location.ts';
import { person, serve, testDb } from './helpers.ts';

let db: Db;
let app: Awaited<ReturnType<typeof serve>>;
let sent: Message[] = [];
const model: Model = async (messages) => { sent = messages; return { text: 'Here you go.', toolCalls: [], inputTokens: 1, outputTokens: 1, model: 'fake' }; };
before(async () => { db = await testDb(); app = await serve(db, model); });
after(async () => { app.close(); await db.close(); });

const at = (lat: number, lng: number, accuracyMetres = 50) => ({ lat, lng, accuracyMetres });
const answers = (lat: number, lng: number) => ({ getCurrentPosition: (done: any) => done({ coords: { latitude: lat, longitude: lng, accuracy: 100 } }) });
const fails = (code: number) => ({ getCurrentPosition: (_: any, failed: any) => failed({ code }) });

test('every restaurant in the dataset is recognised as its own city', () => {
  for (const r of catalogue.restaurants) assert.deepEqual(cityNear(cities, at(r.lat, r.lng)), { ok: true, city: r.city }, r.id);
});

test('no two cities can both claim the same spot', () => {
  for (const a of cities) for (const b of cities) if (a !== b) assert.ok(kmBetween(a, b) > 2 * REACH_KM, `${a.name} and ${b.name}`);
});

test('suburbs count as their city; other towns are explained, not guessed', () => {
  const near: [string, number, number][] = [['Delhi', 28.4595, 77.0266], ['Delhi', 28.5355, 77.391], ['Mumbai', 19.2183, 72.9781], ['Pune', 18.6298, 73.7997], ['Bengaluru', 12.8452, 77.6602]];
  for (const [city, lat, lng] of near) assert.deepEqual(cityNear(cities, at(lat, lng)), { ok: true, city });
  for (const [lat, lng, nearest] of [[17.6868, 83.2185, 'Hyderabad'], [51.5, -0.12, 'Delhi'], [18.7546, 73.4062, 'Pune']] as const) {
    const found = cityNear(cities, at(lat, lng));
    assert.ok(!found.ok && found.why === 'unsupported');
    assert.equal(found.nearest, nearest);
    assert.match(explain(found), /does not deliver where you are yet.*choose a city/s);
  }
});

test('a rough or broken position is not turned into a city', () => {
  const blr = cities.find((c) => c.name === 'Bengaluru')!;
  for (const accuracy of [REACH_KM * 1000 + 1, Infinity, NaN]) assert.deepEqual(cityNear(cities, at(blr.lat, blr.lng, accuracy)), { ok: false, why: 'vague' });
  assert.deepEqual(cityNear(cities, at(NaN, 77)), { ok: false, why: 'unavailable' });
});

test('every way the browser can fail gives a clear reason and points to choosing a city', async () => {
  assert.deepEqual(await locate(cities, answers(18.52, 73.86), true), { ok: true, city: 'Pune' });
  const cases = [[fails(1), true, 'denied'], [fails(2), true, 'unavailable'], [fails(3), true, 'timeout'], [answers(18.52, 73.86), false, 'insecure'], [undefined, true, 'missing'],
    [{ getCurrentPosition: () => { throw new Error('blocked by policy'); } }, true, 'unavailable']] as const;
  for (const [geo, secure, why] of cases) {
    const found = await locate(cities, geo as any, secure);
    assert.deepEqual(found, { ok: false, why });
    assert.match(explain(found), /choose your city/i);
  }
});

test('the page may ask for a location, embedded pages may not, and six city centres are offered', async () => {
  const res = await fetch(`${app.base}/api/choices`);
  assert.equal(res.headers.get('permissions-policy'), 'geolocation=(self)');
  const { places } = await res.json() as any;
  assert.deepEqual(places.map((p: any) => p.name), ['Bengaluru', 'Chennai', 'Delhi', 'Hyderabad', 'Mumbai', 'Pune']);
});

test('changing city keeps the cart, blocks the old preview and order, and undoing it does not revive the approval', async () => {
  const user = await person(db, { address: '12 MG Road' });
  const token = await app.token(user.id, 'session');
  await app.http('POST', '/api/cart', token, { dish_id: 'D0005' });
  const before = (await app.http('GET', '/api/cart', token)).body;
  assert.ok(before.deliverable && before.eta_minutes > 0 && before.restaurant_city === 'Bengaluru');
  const preview = (await app.http('POST', '/api/orders/preview', token)).body;

  const moved = (await app.http('PUT', '/api/me', token, { city: 'Pune' })).body.user;
  assert.deepEqual([moved.city, moved.address], ['Pune', 'Pune city centre'], 'the Bengaluru address must not follow them');
  const cart = (await app.http('GET', '/api/cart', token)).body;
  assert.deepEqual([cart.items.length, cart.deliverable, cart.deliver_to, cart.eta_minutes], [1, false, 'Pune', null]);
  assert.equal((await app.http('GET', `/api/receipts/${preview.receipt_id}`, token)).body.now, 'stale');
  assert.notEqual((await app.http('POST', '/api/orders', token, { confirmation_id: preview.confirmation_id })).status, 200);
  assert.equal((await app.http('POST', '/api/orders/preview', token)).body.error.code, 'OUT_OF_DELIVERY_AREA');

  await app.http('PUT', '/api/me', token, { city: 'Bengaluru' });
  assert.equal((await app.http('GET', '/api/cart', token)).body.deliverable, true);
  assert.notEqual((await app.http('POST', '/api/orders', token, { confirmation_id: preview.confirmation_id })).status, 200, 'the address changed, so a fresh yes is needed');
  assert.equal((await db.query('SELECT id FROM orders WHERE user_id=$1', [user.id])).length, 0);
});

test('a stated time limit does not break a cart left in another city', async () => {
  const user = await person(db);
  const token = await app.token(user.id, 'session');
  assert.equal((await app.http('POST', '/api/cart', token, { dish_id: 'D0005', max_eta_minutes: 90 })).status, 200);
  await app.http('PUT', '/api/me', token, { city: 'Delhi' });
  assert.equal((await app.http('POST', '/api/orders/preview', token)).body.error.code, 'OUT_OF_DELIVERY_AREA');
  assert.equal((await app.http('GET', '/api/receipts', token)).body[0].code, 'OUT_OF_DELIVERY_AREA');
});

test('after a change only that city is searched, and a wrong city is refused with nothing changed', async () => {
  const user = await person(db);
  const token = await app.token(user.id, 'session');
  for (const { name } of cities) {
    await app.http('PUT', '/api/me', token, { city: name });
    const { body } = await app.http('POST', '/api/search', token, {});
    assert.ok(body.restaurants.length && body.restaurants.every((r: any) => catalogue.restaurant.get(r.restaurant_id)!.city === name), name);
  }
  const refused = await app.http('PUT', '/api/me', token, { city: 'Kolkata' });
  assert.equal(refused.body.error.code, 'INVALID_CITY');
  assert.equal((await app.http('GET', '/api/me', token)).body.user.city, cities.at(-1)!.name);
  const assistant = await app.token(user.id, 'mcp');
  assert.equal((await app.http('PUT', '/api/me', assistant, { city: 'Pune' })).body.error.code, 'PERSON_ONLY');
});

test('Genie is told the new city, forgets dishes from the old one, and never sees an address or coordinates', async () => {
  const user = await person(db, { address: '12 MG Road', lat: 12.9716, lng: 77.5946 });
  const token = await app.token(user.id, 'session');
  const old = catalogue.dishes.find((d) => d.id === 'D0005')!;
  await db.query('INSERT INTO chats (user_id, state) VALUES ($1,$2::jsonb)', [user.id, JSON.stringify({ history: [], pending: null, seen: [{ dish_id: old.id, name: old.name }] })]);
  const say = async () => { await fetch(`${app.base}/api/chat`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify({ message: 'what is good here' }) }).then((r) => r.text()); return JSON.stringify(sent); };
  const first = await say();
  assert.ok(first.includes('delivery_city') && first.includes('Bengaluru') && first.includes('D0005'));
  await updateProfile(db, user.id, { city: 'Chennai' });
  const second = await say();
  assert.ok(second.includes('Chennai') && !second.includes('D0005'));
  for (const text of [first, second]) assert.doesNotMatch(text, /MG Road|12\.97|77\.59/);
});
