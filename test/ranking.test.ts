// Gate G8A: ranking changes the order only, and every suggested way out is real.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { catalogue, type Dish } from '../src/catalogue.ts';
import { PREFERENCES, rank, WEIGHTS } from '../src/ranking.ts';
import { checkDish } from '../src/safety.ts';
import { searchRestaurants, travelMinutes, type Filters } from '../src/search.ts';
import type { User } from '../src/users.ts';

const CITIES = [...new Set(catalogue.restaurants.map((r) => r.city))];
const user = (city: string, over: Partial<User> = {}): User => {
  const r = catalogue.restaurants.find((x) => x.city === city)!;
  return { id: 'x', email: null, name: 'x', diet: 'nonveg', allergens: [], budget: 500, address: 'x', city, lat: r.lat, lng: r.lng, version: 1, ...over };
};
const dish = (id: string, price: number, rating: number) => ({ dish: { id, price, rating } as Dish, eta: 30 });

test('weights are shares of one whole', () => {
  for (const w of Object.values(WEIGHTS)) assert.ok(Math.abs(w.price + w.eta + w.taste - 1) < 1e-9);
});
test('every preference allows exactly the same dishes, for many users', () => {
  for (const city of CITIES) for (const diet of ['nonveg', 'veg', 'jain'] as const) {
    const who = user(city, { diet, allergens: ['peanut'] });
    const seen = PREFERENCES.map((prefer) => {
      const { restaurants, total } = searchRestaurants(who, { prefer, max_price: 300, limit: 20 });
      assert.equal(total, restaurants.length);
      return restaurants.map((r) => `${r.restaurant_id}:${r.match_count}`).sort().join();
    });
    assert.equal(new Set(seen).size, 1);
  }
});
test('a single preference puts the best value first, and the reasons are true', () => {
  const first = (prefer: Filters['prefer']) => searchRestaurants(user('Pune'), { prefer, limit: 20 });
  const all = (f: ReturnType<typeof first>) => f.restaurants.flatMap((r) => r.dishes);
  const cheap = first('cheapest');
  assert.equal(all(cheap)[0]!.dish_id, cheap.ranking.first_dish_id);
  assert.equal(all(cheap)[0]!.price, Math.min(...all(cheap).map((d) => d.price)));
  assert.match(cheap.ranking.why_first[0]!, new RegExp(`₹${all(cheap)[0]!.price}, the lowest of \\d+`));
  assert.equal(all(first('fastest'))[0]!.eta_minutes, Math.min(...all(first('fastest')).map((d) => d.eta_minutes)));
  assert.equal(all(first('best_rated'))[0]!.rating, Math.max(...all(first('best_rated')).map((d) => d.rating)));
});
test('ordinary words set the preference, in English and Hinglish', () => {
  for (const [query, preference] of [['cheap dosa', 'cheapest'], ['sasta khana', 'cheapest'], ['jaldi kuch', 'fastest'], ['quick lunch', 'fastest'], ['best biryani', 'best_rated'], ['dosa', 'balanced']])
    assert.equal(searchRestaurants(user('Mumbai'), { query }).ranking.preference, preference, query);
});
test('ties are settled the same way every time', () => {
  const tied = [dish('D3', 100, 4), dish('D1', 100, 4), dish('D2', 100, 4)];
  for (const list of [tied, [...tied].reverse()]) assert.deepEqual(rank(list, 'balanced').ranked.map((c) => c.dish.id), ['D1', 'D2', 'D3']);
  assert.deepEqual(rank([], 'balanced'), { ranked: [], why: [] });
});

/** Checks a suggestion against the raw data, not against the search that produced it. */
function assertFits(who: User, f: Filters, d: { dish_id: string }) {
  const raw = catalogue.dish.get(d.dish_id)!;
  const r = catalogue.restaurant.get(raw.restaurant_id)!;
  assert.ok(r.is_open && r.city === who.city && checkDish(raw, who).ok, 'open, in the city and allowed');
  assert.ok(raw.price <= (f.max_price ?? Infinity) && raw.prep_minutes + travelMinutes(r, who) <= (f.max_eta_minutes ?? Infinity), 'price and time');
  assert.ok(raw.spice_level >= (f.min_spice ?? 0) && raw.spice_level <= (f.max_spice ?? 5) && r.rating >= (f.min_rating ?? 0), 'spice and rating');
  if (f.cuisine) assert.equal(r.cuisine, f.cuisine);
}
test('each way out changes one limit, by the least possible, and keeps every other rule', () => {
  let checked = 0; let several = 0;
  for (const city of CITIES) for (const diet of ['nonveg', 'veg', 'jain'] as const) for (const f of [
    { max_price: 200, max_eta_minutes: 14 }, { max_price: 90 }, { max_price: 250, max_eta_minutes: 20, min_spice: 5 },
    { cuisine: 'Desserts', max_price: 150 }, { min_rating: 4.9, max_price: 200 }] as Filters[]) {
    const who = user(city, { diet, allergens: ['peanut'] });
    const { total, closest, reasons } = searchRestaurants(who, f);
    if (total) { assert.deepEqual([closest, reasons], [[], []]); continue; }
    if (closest.length > 1) several++;
    for (const c of closest) {
      const to = c.change === 'cuisine' ? undefined : Number(c.to);
      assertFits(who, { ...f, [c.change]: to }, c.dish);
      assert.ok(reasons.some((r) => r.code === c.code));
      if (c.change === 'max_price' && to! > 1) assert.equal(searchRestaurants(who, { ...f, max_price: to! - 1 }).total, 0, 'one rupee less finds nothing');
      if (c.change === 'max_eta_minutes') assert.equal(searchRestaurants(who, { ...f, max_eta_minutes: to! - 1 }).total, 0, 'one minute less finds nothing');
      checked++;
    }
  }
  assert.ok(checked > 40 && several > 0, `${checked} checked, ${several} with a choice`);
});
test('an allergy is never offered as something to change, even when it blocks everything', () => {
  const found = searchRestaurants(user('Pune', { allergens: ['sesame'] }), { max_price: 200 });
  assert.equal(found.total, 0);
  assert.deepEqual([found.closest, found.alternatives, found.cheapest], [[], [], null]);
  assert.deepEqual(found.reasons.map((r) => r.code), ['ALLERGEN_UNVERIFIABLE']);
});

const BREAKFAST = /^(?:Idli|Masala Dosa|Mysore Masala Dosa|Rava Upma|Medu Vada|Aloo Paratha)/;
const listed = (f: Filters, who: User) => searchRestaurants(who, { ...f, limit: 20 }).restaurants;
test('a meal changes the order only: breakfast dishes first, desserts last, the same dishes allowed', () => {
  const allowed = (rs: ReturnType<typeof listed>) => rs.map((r) => `${r.restaurant_id}:${r.match_count}`).sort();
  for (const city of CITIES) {
    const who = user(city, { diet: 'veg', allergens: ['peanut'] });
    const plain = listed({ max_price: 300 }, who);
    for (const query of ['breakfast', 'nashta', 'kuch naashta dikhao', 'lunch', 'dinner']) {
      const found = listed({ query, max_price: 300 }, who);
      assert.deepEqual(allowed(found), allowed(plain), `${city} ${query}: the same dishes`);
      const sweet = found.map((r) => r.cuisine === 'Desserts');
      assert.ok(!sweet.includes(true) || sweet.lastIndexOf(false) < sweet.indexOf(true), `${city} ${query}: desserts last`);
    }
    const first = listed({ query: 'breakfast', max_price: 300 }, who).map((r) => r.dishes.some((d) => BREAKFAST.test(d.name)));
    if (first.includes(true)) assert.ok(first.lastIndexOf(true) < (first.includes(false) ? first.indexOf(false) : Infinity), `${city}: breakfast first`);
  }
});
test('a dessert that is asked for by name stays a dessert, and "cheapest breakfast" is still a breakfast', () => {
  const who = user('Bengaluru');
  assert.deepEqual(listed({ query: 'dessert for dinner' }, who), listed({ query: 'dessert' }, who));
  const { restaurants, ranking } = searchRestaurants(who, { query: 'cheapest breakfast', limit: 20 });
  const top = restaurants[0]!.dishes[0]!;
  assert.match(top.name, BREAKFAST);
  assert.equal(top.price, Math.min(...restaurants.flatMap((r) => r.dishes).filter((d) => BREAKFAST.test(d.name)).map((d) => d.price)));
  assert.match(ranking.why_first[0]!, /breakfast/);
});
