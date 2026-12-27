// The quick choices on the first screen: each must lead to real dishes in every city, and never past a person's rules.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { cities } from '../src/catalogue.ts';
import type { Db } from '../src/db.ts';
import { asSearch, cravings, greeting } from '../web/src/cravings.ts';
import { PHOTOS } from '../web/src/photos.ts';
import { person, serve, testDb } from './helpers.ts';

let db: Db; let app: Awaited<ReturnType<typeof serve>>;
before(async () => { db = await testDb(); app = await serve(db); });
after(async () => { app.close(); await db.close(); });

test('every craving finds dishes in every city, and its picture is of a dish found there', async () => {
  for (const { name: city } of cities) for (const c of cravings(city)) {
    const user = await person(db, { diet: 'veg', allergens: [], city, budget: 500 });
    const { body } = await app.http('POST', '/api/search', await app.token(user.id, 'session'), asSearch(c));
    assert.ok(body.total > 0, `${city}: ${c.label}`);
    assert.ok(PHOTOS[c.picture], c.picture);
    const pictured = (await app.http('POST', '/api/search', await app.token(user.id, 'session'), { ...asSearch(c), query: c.picture })).body;
    assert.ok(pictured.total > 0, `${city}: ${c.label} shows ${c.picture}`);
  }
});
test('a craving never shows a dish against the diet or an allergy', async () => {
  for (const { name: city } of cities) for (const c of cravings(city)) {
    const user = await person(db, { diet: 'veg', allergens: ['dairy'], city, budget: 500 });
    const { body } = await app.http('POST', '/api/search', await app.token(user.id, 'session'), asSearch(c));
    for (const r of body.restaurants) for (const d of r.dishes) assert.ok(d.veg_type === 'veg' && !d.allergens.includes('dairy'), `${city}: ${c.label}: ${d.name}`);
  }
});
test('the greeting follows the clock', () => {
  assert.deepEqual([3, 4, 11, 12, 16, 17, 22, 23].map(greeting), ['Up late?', 'Good morning', 'Good morning', 'Good afternoon', 'Good afternoon', 'Good evening', 'Good evening', 'Up late?']);
});
