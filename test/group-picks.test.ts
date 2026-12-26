// Plan item D-09: friends choose their own dishes through the shared link. Anyone who does not still gets the automatic choice.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { allocate, type Diner } from '../src/allocate.ts';
import { catalogue } from '../src/catalogue.ts';
import type { Db } from '../src/db.ts';
import { checkDish, type Eater } from '../src/safety.ts';
import { person, serve, testDb } from './helpers.ts';

let db: Db; let app: Awaited<ReturnType<typeof serve>>;
before(async () => { db = await testDb(); app = await serve(db); });
after(async () => { app.close(); await db.close(); });

const HERE = 'R001'; // Open, in Bengaluru.
const menu = catalogue.menu.get(HERE)!;
const fits = (eater: Eater) => menu.filter((d) => checkDish(d, eater).ok);
const nut = menu.find((d) => d.allergens.includes('tree_nut') && d.veg_type === 'veg')!;
const elsewhere = catalogue.dishes.find((d) => d.restaurant_id !== HERE)!;

async function setUp(group: object = {}) {
  const user = await person(db, { name: 'Asha', diet: 'veg' });
  const token = await app.token(user.id, 'session');
  const call = (method: string, path: string, body?: unknown) => app.http(method, `/api${path}`, token, body);
  const g = (await call('POST', '/groups', { budget: 1500, ...group })).body;
  const choose = (change: object) => call('PATCH', `/groups/${g.group_id}`, change);
  const friend = async (entry: object) => {
    const joined = (await app.http('POST', `/api/join/${g.code}`, undefined, { diet: 'nonveg', ...entry })).body;
    const send = async (method: string, path: string, body?: object) => {
      const res = await fetch(`${app.base}/api/join/${g.code}/me${path}`, { method, headers: { 'content-type': 'application/json', 'x-member-key': joined.member_key ?? '' }, body: body && JSON.stringify(body) });
      return { status: res.status, body: await res.json() as any };
    };
    return { ...joined, send, pick: (...picks: [string, number][]) => send('PUT', '/picks', { picks: picks.map(([dish_id, quantity]) => ({ dish_id, quantity })) }) };
  };
  return { user, token, call, g, choose, friend, propose: () => call('POST', `/groups/${g.group_id}/propose`, {}) };
}

test('friends choose their own dishes, the rest are chosen automatically, and the host confirms', async () => {
  const { call, g, choose, friend, propose } = await setUp();
  const bala = await friend({ name: 'Bala', allergens: ['peanut'] });
  await friend({ name: 'Charu', diet: 'jain' });
  assert.equal((await bala.pick([menu[0]!.id, 1])).body.error.code, 'NO_RESTAURANT_CHOSEN');
  assert.equal((await choose({ restaurant_id: HERE })).status, 200);

  const shown = (await bala.send('GET', '/menu')).body;
  assert.equal(shown.restaurant.restaurant_id, HERE);
  for (const d of shown.dishes) assert.equal(d.can_order, checkDish(catalogue.dish.get(d.dish_id)!, { diet: 'nonveg', allergens: ['peanut'] }).ok);
  const [one, two] = fits({ diet: 'nonveg', allergens: ['peanut'] }).sort((a, b) => a.price - b.price) as [any, any];
  const saved = (await bala.pick([one.id, 2], [two.id, 1])).body;
  assert.deepEqual(saved.picks.map((p: any) => [p.dish_id, p.quantity]), [[one.id, 2], [two.id, 1]]);
  assert.equal(saved.picks_total, one.price * 2 + two.price);

  const host = (await call('GET', `/groups/${g.group_id}`)).body;
  assert.deepEqual(host.members.map((m: any) => [m.name, m.picks.length]), [['Asha', 0], ['Bala', 2], ['Charu', 0]]);
  const cart = (await propose()).body;
  assert.equal(cart.restaurant_id, HERE);
  assert.deepEqual(cart.group.assignments.filter((a: any) => a.name === 'Bala').map((a: any) => [a.dish_id, a.quantity]).sort(), [[one.id, 2], [two.id, 1]].sort());
  for (const [name, eater] of [['Asha', { diet: 'veg', allergens: [] }], ['Charu', { diet: 'jain', allergens: [] }]] as [string, Eater][]) {
    const theirs = cart.group.assignments.filter((a: any) => a.name === name);
    assert.equal(theirs.length, 1); assert.ok(checkDish(catalogue.dish.get(theirs[0].dish_id)!, eater).ok);
  }
  assert.equal(cart.total, cart.group.assignments.reduce((n: number, a: any) => n + catalogue.dish.get(a.dish_id)!.price * a.quantity, 0));
  assert.ok(cart.total <= 1500);
  const { confirmation_id } = (await call('POST', '/orders/preview')).body;
  const order = (await call('POST', '/orders', { confirmation_id })).body;
  assert.equal(order.status, 'PLACED');
  assert.deepEqual(order.assignments, cart.group.assignments);
  assert.equal((await bala.pick([one.id, 1])).body.error.code, 'GROUP_CLOSED');
});
test('a friend can add, change and remove only their own dishes; the host can choose too', async () => {
  const { call, g, choose, friend } = await setUp();
  const [bala, charu] = [await friend({ name: 'Bala' }), await friend({ name: 'Charu' })];
  await choose({ restaurant_id: HERE });
  const [a, b] = fits({ diet: 'veg', allergens: [] }) as [any, any];
  await charu.pick([a.id, 1]);
  await bala.pick([a.id, 1]); await bala.pick([a.id, 3], [b.id, 1]); await bala.pick([b.id, 1]);
  assert.equal((await call('PUT', `/groups/${g.group_id}/picks`, { picks: [{ dish_id: a.id, quantity: 1 }] })).status, 200);
  const picks = (await call('GET', `/groups/${g.group_id}`)).body.members.map((m: any) => m.picks.map((p: any) => [p.dish_id, p.quantity]));
  assert.deepEqual(picks, [[[a.id, 1]], [[b.id, 1]], [[a.id, 1]]]);
  assert.deepEqual((await bala.pick()).body.picks, []);
  const stranger = await fetch(`${app.base}/api/join/${g.code}/me/picks`, { method: 'PUT', headers: { 'content-type': 'application/json', 'x-member-key': 'nope' }, body: '{"picks":[]}' });
  assert.equal(stranger.status, 404);
  const other = await app.token((await person(db)).id, 'session');
  for (const [method, path] of [['GET', '/menu'], ['GET', '/restaurants'], ['PUT', '/picks']] as const)
    assert.equal((await app.http(method, `/api/groups/${g.group_id}${path}`, other, method === 'PUT' ? { picks: [] } : undefined)).status, 404, path);
});
test('a dish that breaks the friend\'s own rules, or is not on this menu, is refused and nothing changes', async () => {
  const { choose, friend } = await setUp();
  const bala = await friend({ name: 'Bala', diet: 'veg', allergens: ['tree_nut'] });
  await choose({ restaurant_id: HERE });
  const [ok] = fits({ diet: 'veg', allergens: ['tree_nut'] }) as [any];
  await bala.pick([ok.id, 1]);
  const meat = menu.find((d) => d.veg_type === 'nonveg')!;
  for (const [picks, code] of [[[[nut.id, 1]], 'ALLERGEN_BLOCKED'], [[[meat.id, 1]], 'DIET_BLOCKED'], [[[elsewhere.id, 1]], 'DISH_NOT_FOUND'], [[['D0', 1]], 'DISH_NOT_FOUND'],
    [[[ok.id, 4]], 'INVALID_INPUT'], [[[ok.id, 0]], 'INVALID_INPUT'], [[[ok.id, 1], [ok.id, 1]], 'INVALID_INPUT'], [[[ok.id, 1], [nut.id, 1]], 'ALLERGEN_BLOCKED']] as [[string, number][], string][])
    assert.equal((await bala.pick(...picks)).body.error?.code, code, JSON.stringify(picks));
  assert.deepEqual((await bala.send('GET', '/menu')).body.picks.map((p: any) => p.dish_id), [ok.id]);
});
test('a new allergy always saves, and takes away chosen dishes that no longer fit', async () => {
  const { choose, friend } = await setUp();
  const bala = await friend({ name: 'Bala', diet: 'veg' });
  await choose({ restaurant_id: HERE });
  const [ok] = fits({ diet: 'veg', allergens: ['tree_nut'] }) as [any];
  await bala.pick([ok.id, 1], [nut.id, 1]);
  const saved = (await bala.send('PUT', '', { name: 'Bala', diet: 'veg', allergens: ['tree_nut'] })).body;
  assert.deepEqual(saved.removed, [nut.name]);
  assert.deepEqual((await bala.send('GET', '/menu')).body.picks.map((p: any) => p.dish_id), [ok.id]);
});
test('choosing a dish, or another restaurant, ends the old proposal and confirmation', async () => {
  const { call, choose, friend, propose } = await setUp();
  const bala = await friend({ name: 'Bala' });
  await choose({ restaurant_id: HERE });
  const [a, b] = fits({ diet: 'nonveg', allergens: [] }) as [any, any];
  await bala.pick([a.id, 1]);
  await propose();
  const old = (await call('POST', '/orders/preview')).body.confirmation_id;
  await bala.pick([b.id, 1]);
  assert.equal((await call('POST', '/orders', { confirmation_id: old })).body.error.code, 'CART_CHANGED');
  const other = catalogue.restaurants.find((r) => r.city === 'Bengaluru' && r.is_open && r.id !== HERE)!;
  const moved = (await choose({ restaurant_id: other.id })).body;
  assert.deepEqual([moved.restaurant.restaurant_id, moved.members[1].picks], [other.id, []], 'dishes from the old restaurant are gone');
  assert.equal((await choose({ restaurant_id: null })).body.restaurant, null);
  for (const bad of [catalogue.restaurants.find((r) => r.city !== 'Bengaluru')!.id, catalogue.restaurants.find((r) => r.city === 'Bengaluru' && !r.is_open)!.id, 'R0'])
    assert.equal((await choose({ restaurant_id: bad })).body.error.code, 'RESTAURANT_NOT_FOUND', bad);
});
test('a pick racing with the order: the order is placed first or refused, never both', async () => {
  const [a, b] = fits({ diet: 'nonveg', allergens: [] }) as [any, any];
  for (let i = 0; i < 5; i++) {
    const { call, choose, friend, propose } = await setUp();
    const bala = await friend({ name: 'Bala' });
    await choose({ restaurant_id: HERE }); assert.equal((await bala.pick([a.id, 1])).status, 200); await propose();
    const { confirmation_id } = (await call('POST', '/orders/preview')).body;
    const [order, edit] = await Promise.all([call('POST', '/orders', { confirmation_id }), bala.pick([b.id, 1])]);
    assert.equal(edit.status === 200, order.body.status !== 'PLACED');
  }
});
test('the same proposal previews and orders even when people chose several dishes each', async () => {
  const { call, choose, friend, propose } = await setUp({ budget: 9000 });
  await choose({ restaurant_id: HERE });
  const four = fits({ diet: 'nonveg', allergens: [] }).slice(0, 4).reverse();
  for (const name of ['Bala', 'Charu', 'Dev']) await (await friend({ name })).pick(...four.map((d): [string, number] => [d.id, 1]));
  const proposal = (await propose()).body.group.assignments;
  assert.equal(proposal.length, 1 + 3 * 4);
  const preview = (await call('POST', '/orders/preview')).body;
  assert.deepEqual(preview.group.assignments, proposal);
  const order = () => call('POST', '/orders', { confirmation_id: preview.confirmation_id, acknowledge_high_value: true });
  const first = (await order()).body;
  assert.equal(first.error?.code === 'HIGH_VALUE_CONFIRMATION_REQUIRED' ? (await order()).body.status : first.status, 'PLACED');
});
test('an expired or stopped link lets nobody new in, and shows no names', async () => {
  const { call, g, choose, friend, propose } = await setUp();
  const bala = await friend({ name: 'Bala' });
  assert.equal((await choose({ invite_open: false })).body.invite_open, false);
  assert.equal((await friend({ name: 'Late' })).error.code, 'INVITE_STOPPED');
  assert.deepEqual((await app.http('GET', `/api/join/${g.code}`)).body.member_names, []);
  await choose({ restaurant_id: HERE });
  assert.equal((await bala.pick([fits({ diet: 'nonveg', allergens: [] })[0]!.id, 1])).status, 200, 'people already in can still choose');
  await choose({ invite_open: true });
  assert.ok((await friend({ name: 'Dev' })).member_id);
  const hours = (new Date(g.expires_at).getTime() - Date.now()) / 3_600_000;
  assert.ok(hours > 23.9 && hours <= 24);
  await db.query(`UPDATE groups SET expires_at = now() - interval '1 second' WHERE id=$1`, [g.group_id]);
  assert.equal((await friend({ name: 'Later' })).error.code, 'GROUP_LINK_EXPIRED');
  assert.equal((await bala.pick()).body.error.code, 'GROUP_LINK_EXPIRED');
  assert.equal((await app.http('GET', `/api/join/${g.code}`)).body.state, 'expired');
  assert.equal((await propose()).status, 200, 'the host can still finish the order');
  assert.equal((await call('GET', '/groups')).body.group.group_id, g.group_id);
});
test('stopping the link does not end a proposal, because nobody\'s food changed', async () => {
  const { call, choose, propose } = await setUp();
  await propose();
  const { confirmation_id } = (await call('POST', '/orders/preview')).body;
  await choose({ invite_open: false });
  assert.equal((await call('POST', '/orders', { confirmation_id })).body.status, 'PLACED');
});
test('allergies stay private when friends choose', async () => {
  const { call, g, choose, friend } = await setUp();
  await friend({ name: 'Bala', allergens: ['shellfish', 'sesame'] });
  const charu = await friend({ name: 'Charu' });
  await choose({ restaurant_id: HERE });
  const { dishes: _menu, ...rest } = (await charu.send('GET', '/menu')).body;
  const places = (await call('GET', `/groups/${g.group_id}/restaurants`)).body;
  assert.doesNotMatch(JSON.stringify([rest, places, (await call('GET', `/groups/${g.group_id}`)).body]), /shellfish|sesame/);
  assert.ok(places.restaurants.length && places.restaurants.every((r: any) => r.suits_everyone === false), 'sesame cannot be checked anywhere');
});
test('chosen dishes are never swapped, and a budget they exceed is explained with an amount that works', () => {
  const place = { city: 'Bengaluru', lat: catalogue.restaurant.get(HERE)!.lat, lng: catalogue.restaurant.get(HERE)!.lng };
  const dear = [...menu].sort((a, b) => b.price - a.price)[0]!;
  const people: Diner[] = [
    { id: 'a', name: 'A', eater: { diet: 'nonveg', allergens: [] }, prefers: null, quantity: 1, picks: [{ dish_id: dear.id, quantity: 2 }] },
    { id: 'b', name: 'B', eater: { diet: 'veg', allergens: [] }, prefers: null, quantity: 1 }];
  const rules = { max_eta_minutes: null, shared_dish: false, restaurant_id: HERE };
  const short = allocate(place, people, { ...rules, budget: dear.price * 2 });
  assert.ok(!short.ok && short.obstacles[0]!.code === 'GROUP_BUDGET_EXCEEDED');
  const cheapest = Math.min(...fits({ diet: 'veg', allergens: [] }).map((d) => d.price));
  assert.equal(short.revisions[0]!.budget, dear.price * 2 + cheapest);
  const enough = allocate(place, people, { ...rules, budget: short.revisions[0]!.budget! });
  assert.ok(enough.ok); assert.deepEqual(enough.allocation.assignments[0], { member_id: 'a', dish_id: dear.id, quantity: 2 });
});
