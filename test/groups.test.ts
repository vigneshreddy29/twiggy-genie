// Gate G8C: a group order from the shared link to the placed order.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { catalogue } from '../src/catalogue.ts';
import type { Db } from '../src/db.ts';
import { checkDish } from '../src/safety.ts';
import type { ProfileInput } from '../src/users.ts';
import { person, serve, testDb } from './helpers.ts';

let db: Db; let app: Awaited<ReturnType<typeof serve>>;
before(async () => { db = await testDb(); app = await serve(db); });
after(async () => { app.close(); await db.close(); });

async function setUp(group: object = {}, host: Partial<ProfileInput> = {}) {
  const user = await person(db, { name: 'Asha', diet: 'veg', ...host });
  const token = await app.token(user.id, 'session');
  const call = async (method: string, path: string, body?: unknown) => app.http(method, `/api${path}`, token, body);
  const g = (await call('POST', '/groups', { budget: 1500, ...group })).body;
  const joinAs = async (entry: object) => (await app.http('POST', `/api/join/${g.code}`, undefined, { diet: 'nonveg', ...entry })).body;
  const mine = async (method: string, key: string, body?: object) => {
    const res = await fetch(`${app.base}/api/join/${g.code}/me`, { method, headers: { 'content-type': 'application/json', 'x-member-key': key }, body: body && JSON.stringify(body) });
    return { status: res.status, body: await res.json() as any };
  };
  return { user, token, call, g, joinAs, mine, propose: (body = {}) => call('POST', `/groups/${g.group_id}/propose`, body) };
}

test('from link to order: everyone gets a dish that fits them, and the host confirms', async () => {
  const { call, joinAs, propose } = await setUp({ shared_dish: true });
  await joinAs({ name: 'Bala', allergens: ['peanut'] });
  await joinAs({ name: 'Charu', diet: 'jain' });
  await joinAs({ name: 'Dev', prefers: 'spicy', quantity: 2 });
  const { status, body: cart } = await propose();
  assert.equal(status, 200);
  assert.deepEqual(cart.group.assignments.map((a: any) => [a.name, a.quantity]), [['Asha', 1], ['Bala', 1], ['Charu', 1], ['Dev', 2], ['Everyone', 1]]);
  const eaters: Record<string, any> = { Asha: { diet: 'veg', allergens: [] }, Bala: { diet: 'nonveg', allergens: ['peanut'] }, Charu: { diet: 'jain', allergens: [] }, Dev: { diet: 'nonveg', allergens: [] }, Everyone: { diet: 'jain', allergens: ['peanut'] } };
  for (const a of cart.group.assignments) assert.ok(checkDish(catalogue.dish.get(a.dish_id)!, eaters[a.name]).ok, `${a.dish_name} for ${a.name}`);
  assert.ok(cart.total <= 1500);
  assert.equal((await call('GET', '/orders/latest')).body.order_id, undefined, 'a proposal orders nothing');

  const preview = (await call('POST', '/orders/preview')).body;
  assert.deepEqual(preview.group.assignments, cart.group.assignments);
  const order = (await call('POST', '/orders', { confirmation_id: preview.confirmation_id })).body;
  assert.equal(order.status, 'PLACED');
  assert.deepEqual(order.assignments, cart.group.assignments);
  const receipt = (await call('GET', `/receipts/${order.receipt_id}`)).body;
  assert.deepEqual(receipt.inputs.group.assignments, cart.group.assignments);
  assert.equal(receipt.policy.filter((p: any) => p.rule === 'person_rules' && p.state === 'compatible').length, 5);
  assert.equal((await joinAs({ name: 'Late' })).error.code, 'GROUP_CLOSED');
  assert.equal((await call('GET', '/cart')).body.group, null);
});
test('any change to the group makes the old proposal and confirmation useless', async () => {
  for (const change of ['join', 'edit', 'leave', 'budget', 'remove'] as const) {
    const { call, joinAs, mine, propose, g } = await setUp();
    const bala = await joinAs({ name: 'Bala' });
    await propose();
    const { confirmation_id, receipt_id } = (await call('POST', '/orders/preview')).body;
    if (change === 'join') await joinAs({ name: 'Charu', diet: 'jain' });
    if (change === 'edit') assert.equal((await mine('PUT', bala.member_key, { name: 'Bala', diet: 'nonveg', allergens: ['dairy'] })).status, 200);
    if (change === 'leave') assert.equal((await mine('DELETE', bala.member_key)).status, 200);
    if (change === 'budget') assert.equal((await call('PATCH', `/groups/${g.group_id}`, { budget: 1200 })).status, 200);
    if (change === 'remove') assert.equal((await call('DELETE', `/groups/${g.group_id}/members/${bala.member_id}`)).status, 200);
    assert.equal((await call('POST', '/orders', { confirmation_id })).body.error.code, 'CART_CHANGED', change);
    assert.equal((await call('GET', `/receipts/${receipt_id}`)).body.now, 'stale', change);
    assert.equal((await call('POST', '/orders/preview')).body.error.code, 'GROUP_CHANGED', change);
    assert.equal((await propose()).status, 200);
    const again = (await call('POST', '/orders/preview')).body;
    assert.equal((await call('POST', '/orders', { confirmation_id: again.confirmation_id })).body.status, 'PLACED', change);
  }
});
test('other people\'s allergies are not shown to the host, to each other or to an assistant', async () => {
  const { user, call, g, joinAs, propose } = await setUp();
  const joined = await joinAs({ name: 'Bala', allergens: ['shellfish', 'soy'] });
  const mcp = await app.token(user.id, 'mcp');
  const cart = (await propose()).body;
  const preview = (await call('POST', '/orders/preview')).body;
  const seen = JSON.stringify([cart, preview, (await call('GET', `/groups/${g.group_id}`)).body, (await call('GET', `/receipts/${preview.receipt_id}`)).body,
    (await app.http('GET', `/api/join/${g.code}`)).body, (await app.http('GET', '/api/cart', mcp)).body]);
  assert.doesNotMatch(seen, /shellfish|soy/);
  assert.equal(seen.includes(joined.member_key), false);
  assert.equal((await call('GET', `/groups/${g.group_id}`)).body.members[1].has_allergies, true);
});
test('only the host runs the group, and only you can change your own entry', async () => {
  const { user, call, g, joinAs, mine } = await setUp();
  const bala = await joinAs({ name: 'Bala' });
  await joinAs({ name: 'Charu' });
  const stranger = await app.token((await person(db)).id, 'session');
  for (const [method, path] of [['GET', ''], ['PATCH', ''], ['POST', '/propose'], ['DELETE', `/members/${bala.member_id}`]])
    assert.equal((await app.http(method!, `/api/groups/${g.group_id}${path}`, stranger, method === 'GET' ? undefined : {})).status, 404, `${method} ${path}`);
  const assistant = await app.token(user.id, 'mcp');
  assert.equal((await app.http('POST', `/api/groups/${g.group_id}/propose`, assistant, {})).body.error.code, 'PERSON_ONLY');
  assert.equal((await mine('PUT', 'wrong-key', { name: 'X', diet: 'veg' })).status, 404);
  assert.equal((await mine('PUT', '', { name: 'X', diet: 'veg' })).status, 404);
  assert.equal((await joinAs({ name: 'bala' })).error.code, 'NAME_TAKEN');
  assert.equal((await app.http('GET', '/api/join/nope')).status, 404);
  assert.equal((await call('GET', `/groups/${g.group_id}`)).body.members.length, 3);
});
test('an impossible group is explained, changes nothing, and the offered change works once the host makes it', async () => {
  const { call, g, joinAs, propose } = await setUp({ budget: 150 });
  await joinAs({ name: 'Bala' });
  const { error } = (await propose()).body;
  assert.equal(error.code, 'GROUP_NOT_POSSIBLE');
  assert.equal(error.obstacles[0].code, 'GROUP_BUDGET_EXCEEDED');
  assert.deepEqual((await call('GET', '/cart')).body.items, []);
  assert.equal((await call('GET', `/groups/${g.group_id}`)).body.budget, 150, 'never applied by itself');
  await call('PATCH', `/groups/${g.group_id}`, { budget: error.revisions[0].budget });
  assert.equal((await propose()).body.total, error.revisions[0].total);
  const stuck = await joinAs({ name: 'Esha', allergens: ['sesame'] });
  assert.ok(stuck.member_id);
  assert.match((await propose()).body.error.message, /Esha/);
});
test('a group cart cannot be edited dish by dish, and the host\'s own limits and rules still hold', async () => {
  const { user, call, joinAs, propose } = await setUp({ budget: 1500 }, { allergens: ['gluten'] });
  await joinAs({ name: 'Bala' });
  await call('POST', '/cart', { dish_id: 'D0005', max_total: 900 });
  assert.equal((await propose()).body.error.code, 'CART_NOT_EMPTY');
  const cart = (await propose({ start_new_cart: true })).body;
  assert.ok(cart.total <= 900, 'the limit the host stated is kept');
  assert.equal((await call('POST', '/cart', { dish_id: 'D0005' })).body.error.code, 'GROUP_CART');
  const host = cart.group.assignments[0];
  assert.ok(checkDish(catalogue.dish.get(host.dish_id)!, { diet: user.diet, allergens: ['gluten'] }).ok);
  const single = (await call('POST', '/cart', { dish_id: 'D0005', start_new_cart: true })).body;
  assert.deepEqual([single.group, single.items.length], [null, 1]);
});
test('someone editing at the very moment of ordering: either the order is placed first or it is refused', async () => {
  for (let i = 0; i < 6; i++) {
    const { call, joinAs, mine, propose } = await setUp();
    const bala = await joinAs({ name: 'Bala' });
    await propose();
    const { confirmation_id } = (await call('POST', '/orders/preview')).body;
    const [order, edit] = await Promise.all([call('POST', '/orders', { confirmation_id }), mine('PUT', bala.member_key, { name: 'Bala', diet: 'jain' })]);
    const placed = order.body.status === 'PLACED';
    assert.equal(edit.status === 200, !placed, `${order.body.status ?? order.body.error.code} / ${edit.status}`);
  }
});
test('a group has at most ten people and rejects odd input', async () => {
  const { joinAs } = await setUp();
  for (let i = 1; i < 10; i++) assert.ok((await joinAs({ name: `P${i}` })).member_id);
  assert.equal((await joinAs({ name: 'P10' })).error.code, 'GROUP_FULL');
  for (const bad of [{ name: '' }, { name: 'Q', diet: 'rocks' }, { name: 'Q', quantity: 99 }]) assert.ok((await joinAs(bad)).error);
});
