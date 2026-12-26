// Gate G8C: choosing meals for a group. Results are checked against the raw data and against trying every combination.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allocate, fitOf, MAX_MEMBERS, type Diner, type GroupRules } from '../src/allocate.ts';
import { catalogue } from '../src/catalogue.ts';
import { checkDish } from '../src/safety.ts';
import { travelMinutes } from '../src/search.ts';

const CITIES = [...new Set(catalogue.restaurants.map((r) => r.city))];
const placeIn = (city: string) => { const { lat, lng } = catalogue.restaurants.find((r) => r.city === city)!; return { city, lat, lng }; };
const diner = (id: string, over: Partial<Diner['eater']> = {}, more: Partial<Diner> = {}): Diner =>
  ({ id, name: id, eater: { diet: 'nonveg', allergens: [], ...over }, prefers: null, quantity: 1, ...more });
/** The four people in the plan: vegetarian, no peanuts, Jain, likes it spicy. */
const PLAN = [diner('A', { diet: 'veg' }), diner('B', { allergens: ['peanut'] }), diner('C', { diet: 'jain' }), diner('D', {}, { prefers: 'spicy' })];
const rules = (over: Partial<GroupRules> = {}): GroupRules => ({ budget: 1000, max_eta_minutes: 35, shared_dish: false, ...over });

/** Trusts nothing the allocator says. */
function assertValid(place: ReturnType<typeof placeIn>, people: Diner[], r: GroupRules, a: { restaurant_id: string; assignments: { member_id: string | null; dish_id: string; quantity: number }[]; total: number; eta_minutes: number }) {
  const restaurant = catalogue.restaurant.get(a.restaurant_id)!;
  assert.ok(restaurant.is_open && restaurant.city === place.city);
  assert.deepEqual(a.assignments.map((x) => x.member_id), [...people.map((p) => p.id), ...(r.shared_dish ? [null] : [])], 'nobody is left out');
  let total = 0; let eta = 0;
  for (const x of a.assignments) {
    const dish = catalogue.dish.get(x.dish_id)!;
    assert.equal(dish.restaurant_id, a.restaurant_id);
    for (const p of x.member_id ? people.filter((q) => q.id === x.member_id) : people) assert.ok(checkDish(dish, p.eater).ok, `${dish.name} for ${p.name}`);
    total += dish.price * x.quantity;
    eta = Math.max(eta, dish.prep_minutes + travelMinutes(restaurant, place));
  }
  assert.deepEqual([a.total, a.eta_minutes], [total, eta]);
  assert.ok(total <= r.budget && eta <= (r.max_eta_minutes ?? Infinity));
}

test('the plan\'s example: four people, ₹1,000, 35 minutes, in every city', () => {
  let possible = 0;
  for (const city of CITIES) {
    const result = allocate(placeIn(city), PLAN, rules());
    if (result.ok) { possible++; assertValid(placeIn(city), PLAN, rules(), result.allocation); } else assert.ok(result.obstacles.length);
  }
  assert.ok(possible > 0, 'at least one city can serve them');
});
test('it finds the true best, compared with trying every combination', () => {
  const two = [PLAN[0]!, PLAN[3]!];
  for (const city of CITIES) for (const budget of [380, 450, 600]) {
    const place = placeIn(city);
    let best = -1; let cost = Infinity;
    for (const r of catalogue.restaurants.filter((x) => x.city === city && x.is_open)) {
      const menu = catalogue.menu.get(r.id)!.filter((d) => d.prep_minutes + travelMinutes(r, place) <= 35);
      for (const a of menu) for (const b of menu) {
        if (!checkDish(a, two[0]!.eater).ok || a.price + b.price > budget) continue;
        const fit = fitOf(a, null) + fitOf(b, 'spicy');
        if (fit > best || (fit === best && a.price + b.price < cost)) { best = fit; cost = a.price + b.price; }
      }
    }
    const result = allocate(place, two, rules({ budget }));
    assert.deepEqual(result.ok ? [result.allocation.fit, result.allocation.total] : [-1, Infinity], [best, cost], `${city} ₹${budget}`);
  }
});
test('the exact budget works and one rupee less does not', () => {
  const place = placeIn('Pune');
  const low = allocate(place, PLAN, rules({ budget: 1, max_eta_minutes: null }));
  assert.ok(!low.ok);
  assert.equal(low.obstacles[0]!.code, 'GROUP_BUDGET_EXCEEDED');
  const least = low.revisions[0]!.budget!;
  const exact = allocate(place, PLAN, rules({ budget: least, max_eta_minutes: null }));
  assert.ok(exact.ok && exact.allocation.total === least);
  assert.equal(allocate(place, PLAN, rules({ budget: least - 1, max_eta_minutes: null })).ok, false);
});
test('every suggested change really works, and changes only budget or time', () => {
  let offers = 0;
  for (const city of CITIES) for (const r of [rules({ budget: 300 }), rules({ max_eta_minutes: 12 }), rules({ budget: 300, max_eta_minutes: 12 }), rules({ budget: 700, max_eta_minutes: 20, shared_dish: true })]) {
    const result = allocate(placeIn(city), PLAN, r);
    if (result.ok) { assertValid(placeIn(city), PLAN, r, result.allocation); continue; }
    for (const { total, eta_minutes, restaurant_name: _, ...change } of result.revisions) {
      assert.ok(Object.keys(change).every((k) => k === 'budget' || k === 'max_eta_minutes'));
      const again = allocate(placeIn(city), PLAN, { ...r, ...change });
      assert.ok(again.ok);
      assertValid(placeIn(city), PLAN, { ...r, ...change }, again.allocation);
      assert.deepEqual([again.allocation.total, again.allocation.eta_minutes], [total, eta_minutes]);
      offers++;
    }
    assert.ok(result.revisions.length, `${city}: a way out is offered`);
  }
  assert.ok(offers > 15, `${offers} offers checked`);
});
test('own meals use own rules; a shared dish must suit everyone', () => {
  const people = [diner('meat', {}, { prefers: 'spicy' }), diner('jain', { diet: 'jain' }), diner('nut', { allergens: ['peanut', 'dairy'] })];
  let apart = 0;
  for (const city of CITIES) {
    const own = allocate(placeIn(city), people, rules({ budget: 5000, max_eta_minutes: null }));
    assert.ok(own.ok);
    if (own.allocation.assignments.some((x) => !checkDish(catalogue.dish.get(x.dish_id)!, { diet: 'jain', allergens: ['peanut', 'dairy'] }).ok)) apart++;
    const shared = allocate(placeIn(city), people, rules({ budget: 5000, max_eta_minutes: null, shared_dish: true }));
    assert.ok(shared.ok);
    assertValid(placeIn(city), people, rules({ budget: 5000, max_eta_minutes: null, shared_dish: true }), shared.allocation);
  }
  assert.ok(apart > 0, 'one person\'s rules do not limit another person\'s own meal');
});
test('an impossible person is named, never dropped, and their allergy is not revealed', () => {
  const result = allocate(placeIn('Pune'), [...PLAN, diner('Esha', { allergens: ['sesame'] })], rules());
  assert.ok(!result.ok);
  assert.deepEqual([result.obstacles[0]!.code, result.obstacles[0]!.who, result.revisions], ['NO_DISH_FOR_MEMBER', 'Esha', []]);
  assert.doesNotMatch(JSON.stringify(result), /sesame/);
});
test('the same group always gets the same answer, and the largest group is quick', () => {
  const crowd = Array.from({ length: MAX_MEMBERS }, (_, i) => ({ ...PLAN[i % 4]!, id: `m${i}`, name: `m${i}`, quantity: (i % 3) + 1 }));
  const big = rules({ budget: 9000, max_eta_minutes: null, shared_dish: true });
  const start = Date.now();
  const first = allocate(placeIn('Pune'), crowd, big);
  const ms = Date.now() - start;
  assert.deepEqual(allocate(placeIn('Pune'), crowd, big), first);
  assert.ok(first.ok);
  assertValid(placeIn('Pune'), crowd, big, first.allocation);
  assert.ok(ms < 1500, `took ${ms} ms`);
});
