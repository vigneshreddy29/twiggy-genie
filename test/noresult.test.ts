// When nothing matches, the server itself explains why and offers real dishes. Found by the first eval with a real AI.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { catalogue } from '../src/catalogue.ts';
import { checkDish } from '../src/safety.ts';
import { searchRestaurants } from '../src/search.ts';
import type { User } from '../src/users.ts';

const user = (city: string, over: Partial<User> = {}): User => {
  const r = catalogue.restaurants.find((x) => x.city === city)!;
  return { id: 'x', email: null, name: 'x', diet: 'nonveg', allergens: [], budget: 500, address: 'x', city, lat: r.lat, lng: r.lng, version: 1, ...over };
};
const cases: [name: string, who: User, filters: object, reason: RegExp][] = [
  ['allergy', user('Chennai', { allergens: ['shellfish'] }), { query: 'prawn curry' }, /contains shellfish/],
  ['not in this city', user('Delhi'), { query: 'chicken biryani' }, /No open restaurant in Delhi/],
  ['cuisine blocked by soy', user('Mumbai', { diet: 'veg', allergens: ['soy'] }), { cuisine: 'Chinese' }, /contains soy/],
  ['no desserts within the price', user('Mumbai'), { query: 'dessert', max_price: 150 }, /No open restaurant|limits/],
  ['unknown food', user('Pune'), { query: 'pizza' }, /"pizza"/],
  ['restaurant that does not exist', user('Bengaluru', { allergens: ['peanut'] }), { query: 'Spice House 7' }, /./],
];
for (const [name, who, filters, reason] of cases)
  test(`no result (${name}): a true reason and real, allowed alternatives`, () => {
    const found = searchRestaurants(who, filters);
    assert.equal(found.total, 0);
    assert.match(found.explanation, reason);
    assert.ok(found.alternatives.length > 0);
    for (const d of found.alternatives) {
      const raw = catalogue.dish.get(d.dish_id)!;
      const place = catalogue.restaurant.get(raw.restaurant_id)!;
      assert.ok(place.is_open && place.city === who.city && checkDish(raw, who).ok);
      assert.ok(raw.price <= ((filters as { max_price?: number }).max_price ?? Infinity), 'a stated price limit still applies');
    }
  });
test('only open restaurants are suggested for a name that does not exist', () => {
  const { similar_restaurants } = searchRestaurants(user('Bengaluru'), { query: 'Spice House 7' });
  assert.ok(similar_restaurants.length > 0);
  for (const name of similar_restaurants) assert.equal(catalogue.restaurants.find((r) => r.name === name)!.is_open, true, name);
});
test('alternatives are close to the request, and absent when something was found', () => {
  assert.match(searchRestaurants(user('Delhi'), { query: 'chicken biryani' }).alternatives[0]!.name, /chicken/i);
  assert.deepEqual(searchRestaurants(user('Mumbai'), { query: 'chicken biryani' }).alternatives, []);
});
test('when nothing fits the price at all, the cheapest dish the user can have is shown as over the limit', () => {
  const who = user('Hyderabad', { diet: 'veg', allergens: ['tree_nut'] });
  const found = searchRestaurants(who, { cuisine: 'Desserts', max_price: 150 });
  assert.deepEqual([found.closest, found.alternatives], [[], []]);
  assert.ok(found.cheapest && found.cheapest.price > 150 && checkDish(catalogue.dish.get(found.cheapest.dish_id)!, who).ok);
  assert.match(found.explanation, new RegExp(`cheapest .* ₹${found.cheapest.price} .*above`));
  assert.equal(searchRestaurants(who, {}).cheapest, null);
});

test('the screen is told how a request was read, and allergies are never among the changeable parts', async () => {
  const { readAs } = await import('../src/search.ts');
  assert.deepEqual(readAs({ query: 'something spicy, vegetarian, under 300', max_eta_minutes: 30, avoid_allergens: ['peanut'] }), [
    { type: 'max_price', value: '300', level: 'limit' }, { type: 'max_eta_minutes', value: '30', level: 'limit' },
    { type: 'veg', value: 'veg', level: 'limit' }, { type: 'spicy', value: 'spicy', level: 'wish' }]);
  assert.deepEqual(readAs({ query: 'cheapest masala dosa' }), [{ type: 'food', value: 'masala dosa', level: 'wish' }, { type: 'prefer', value: 'cheapest', level: 'wish' }]);
  assert.deepEqual(readAs({}), []);
});
