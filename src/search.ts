import { catalogue, cleanDescription, type Dish, type Restaurant } from './catalogue.ts';
import { AppError } from './errors.ts';
import { checkDish, normaliseAllergens, stricter, type BlockCode, type Diet, type Eater } from './safety.ts';
import { matches as fits, understand, words, type Understood } from './query.ts';
import { rank, suitsMeal, WEIGHTS, type Preference, type Taste } from './ranking.ts';
import type { User } from './users.ts';

export interface Filters {
  query?: string; cuisine?: string; veg_only?: boolean; max_price?: number; min_rating?: number;
  max_eta_minutes?: number; min_spice?: number; max_spice?: number; avoid_allergens?: string[]; limit?: number; prefer?: Preference;
}
const RIDER_KMH = 25;

/** Straight-line (haversine) distance at a city riding speed, rounded up so we never promise too early. */
export function travelMinutes(from: { lat: number; lng: number }, to: { lat: number; lng: number }): number {
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const h = Math.sin(rad(to.lat - from.lat) / 2) ** 2 +
    Math.cos(rad(from.lat)) * Math.cos(rad(to.lat)) * Math.sin(rad(to.lng - from.lng) / 2) ** 2;
  return Math.ceil((2 * 6371 * Math.asin(Math.sqrt(h)) / RIDER_KMH) * 60);
}

export const showDish = (d: Dish) => ({
  dish_id: d.id, name: d.name, price: d.price, veg_type: d.veg_type, jain_friendly: d.jain_friendly,
  spice_level: d.spice_level, allergens: d.allergens, prep_minutes: d.prep_minutes, rating: d.rating,
});

export const eaterOf = (user: User, extra: string[] = [], diet?: Diet | null): Eater =>
  ({ diet: stricter(user.diet, diet), allergens: normaliseAllergens([...user.allergens, ...extra]) });

interface Match { restaurant: Restaurant; dish: Dish; eta: number }

/** One pass over the user's city. Unsafe and closed matches are counted, never returned. */
function scan(user: User, f: Filters, query: Understood, eater: Eater) {
  const matches: Match[] = [];
  const closed = new Set<string>();
  const blocked: Record<BlockCode, number> = { ALLERGEN_BLOCKED: 0, ALLERGEN_UNVERIFIABLE: 0, DIET_BLOCKED: 0 };
  let example: string | undefined;
  const minSpice = f.min_spice ?? (query.spicy ? 3 : 0);
  const maxSpice = f.max_spice ?? (query.mild ? 1 : 5);

  for (const r of catalogue.restaurants) {
    if (r.city !== user.city || r.rating < (f.min_rating ?? 0)) continue;
    if (f.cuisine && words(r.cuisine).join(' ') !== words(f.cuisine).join(' ')) continue;
    const travel = travelMinutes(r, user);
    for (const dish of catalogue.menu.get(r.id) ?? []) {
      const eta = dish.prep_minutes + travel;
      const wanted = fits(query, dish, r) &&
        (!(f.veg_only || query.veg) || dish.veg_type === 'veg') && (!query.jain || dish.jain_friendly) &&
        dish.price <= (f.max_price ?? Infinity) && dish.spice_level >= minSpice && dish.spice_level <= maxSpice &&
        eta <= (f.max_eta_minutes ?? Infinity);
      if (!wanted) continue;
      if (!r.is_open) { closed.add(r.name); continue; }
      const verdict = checkDish(dish, eater);
      if (verdict.ok) matches.push({ restaurant: r, dish, eta });
      else { blocked[verdict.blocks[0]!.code]++; example ??= verdict.blocks[0]!.reason; }
    }
  }
  return { matches, closed: [...closed], blocked: { ...blocked, ...(example && { example }) } };
}

const place = (m: Match) => ({ ...showDish(m.dish), eta_minutes: m.eta, restaurant_id: m.restaurant.id, restaurant_name: m.restaurant.name });

/** The limits a person may choose to change. Diet and allergies are not here, so they can never be offered up. */
const LOOSEN: Record<string, { code: string; pick: (m: Match) => number; most: boolean; impact: (by: number) => string }> = {
  max_price: { code: 'PRICE_LIMIT', pick: (m) => m.dish.price, most: false, impact: (by) => `₹${by} more` },
  max_eta_minutes: { code: 'ETA_LIMIT', pick: (m) => m.eta, most: false, impact: (by) => `${by} minutes longer` },
  min_spice: { code: 'SPICE_LIMIT', pick: (m) => m.dish.spice_level, most: true, impact: (by) => `${by} spice level${by === 1 ? '' : 's'} milder` },
  max_spice: { code: 'SPICE_LIMIT', pick: (m) => m.dish.spice_level, most: false, impact: (by) => `${by} spice level${by === 1 ? '' : 's'} hotter` },
  min_rating: { code: 'RATING_LIMIT', pick: (m) => m.restaurant.rating, most: true, impact: (by) => `restaurant rated ${by} lower` },
};

/** When nothing fits: which single limit, changed as little as possible, would give a real dish? Every other rule still holds. */
function closestOptions(user: User, f: Filters, query: Understood, eater: Eater) {
  const active: Filters = { ...f, ...(query.spicy && f.min_spice === undefined && { min_spice: 3 }), ...(query.mild && f.max_spice === undefined && { max_spice: 1 }) };
  const relaxed = { ...query, spicy: false, mild: false };
  const without = (change: string) => scan(user, { ...active, [change]: undefined }, relaxed, eater).matches;
  const numbers = Object.entries(LOOSEN).flatMap(([change, { code, pick, most, impact }]) => {
    const from = active[change as keyof Filters] as number | undefined;
    if (from === undefined) return [];
    const matches = without(change);
    if (!matches.length) return [];
    const to = (most ? Math.max : Math.min)(...matches.map(pick));
    const best = rank(matches.filter((m) => pick(m) === to), 'balanced').ranked[0]!;
    return [{ change, code, from: String(from), to: String(to), impact: impact(Math.round(Math.abs(to - from) * 10) / 10), dish: place(best) }];
  });
  if (!active.cuisine) return numbers;
  const others = rank(without('cuisine'), 'balanced').ranked;
  if (!others.length) return numbers;
  const to = [...new Set(others.map((m) => m.restaurant.cuisine))].sort().join(', ');
  return [...numbers, { change: 'cuisine', code: 'CUISINE_LIMIT', from: active.cuisine, to, impact: 'a different cuisine', dish: place(others[0]!) }];
}

/** Real dishes to offer when the one asked for is not there. Price, time, spice, diet and allergies still apply. */
function alternativesTo(user: User, f: Filters, query: Understood, eater: Eater) {
  const wanted = query.terms.flatMap((t) => t.any);
  const closeness = (m: Match) => words(m.dish.name).filter((w) => wanted.includes(w)).length;
  const seen = new Set<string>();
  return scan(user, { ...f, cuisine: undefined }, { ...query, terms: [] }, eater).matches
    .sort((a, b) => closeness(b) - closeness(a) || b.dish.rating - a.dish.rating || a.dish.price - b.dish.price || (a.dish.id < b.dish.id ? -1 : 1))
    .filter((m) => { const name = m.dish.name.replace(/ \(.*\)$/, ''); return !seen.has(name) && seen.add(name); })
    .slice(0, 3).map(place);
}

/** For a dead end only: nothing fits the price, not even another dish, so show the smallest price that would. */
function cheapestFor(user: User, f: Filters, query: Understood, eater: Eater) {
  if (f.max_price === undefined) return null;
  const { matches } = scan(user, { ...f, cuisine: undefined, max_price: undefined }, { ...query, terms: [] }, eater);
  const m = matches.sort((a, b) => a.dish.price - b.dish.price || b.dish.rating - a.dish.rating || (a.dish.id < b.dish.id ? -1 : 1))[0];
  return m ? place(m) : null;
}

/** The reason in plain words, built only from counted facts, so no assistant has to guess it. */
function explain(user: User, query: Understood, found: ReturnType<typeof scan>, closest: { change: string }[]): string {
  const { blocked, closed } = found;
  const count = blocked.ALLERGEN_BLOCKED + blocked.ALLERGEN_UNVERIFIABLE + blocked.DIET_BLOCKED;
  if (count) return `${count} matching dish${count === 1 ? ' was' : 'es were'} left out because of the user's diet or allergies. For example: ${blocked.example}`;
  if (closed.length) return `Only closed restaurants have this: ${closed.join(', ')}.`;
  if (query.unknown.length) return `Nothing in the menus is called "${query.unknown.join(' ')}".`;
  if (closest.length) return 'Dishes like this exist, but not within the limits asked for. See "closest".';
  return `No open restaurant in ${user.city} has this.`;
}

/** The same facts for programs: a code, how many dishes it stopped, and which data field decided it. */
function reasonCodes(query: Understood, found: ReturnType<typeof scan>, closest: { code: string; change: string; from: string }[]) {
  const { ALLERGEN_BLOCKED, ALLERGEN_UNVERIFIABLE, DIET_BLOCKED } = found.blocked;
  return [
    { code: 'ALLERGEN_BLOCKED', count: ALLERGEN_BLOCKED, source: 'dish.allergens, dish.name' },
    { code: 'ALLERGEN_UNVERIFIABLE', count: ALLERGEN_UNVERIFIABLE, source: 'not recorded in the data' },
    { code: 'DIET_BLOCKED', count: DIET_BLOCKED, source: 'dish.veg_type, dish.jain_friendly' },
    { code: 'RESTAURANT_CLOSED', count: found.closed.length, source: 'restaurant.is_open' },
    { code: 'NOT_ON_ANY_MENU', count: query.unknown.length, source: `asked for: ${query.unknown.join(' ')}` },
    ...closest.map((c) => ({ code: c.code, count: 1, source: `asked for: ${c.change} ${c.from}` })),
  ].filter((r) => r.count > 0);
}

/**
 * What the search took from the request, for the screen to show. "limit" can be changed only by the person; "wish" is a taste.
 * Allergies and diet are not here: they live in the ledger, which the screen reads on its own.
 */
export function readAs(f: Filters) {
  const q = understand(f.query ?? '');
  const price = f.max_price ?? q.maxPrice;
  const spicy = f.min_spice !== undefined ? f.min_spice > 0 : q.spicy;
  const mild = f.max_spice !== undefined ? f.max_spice < 5 : q.mild;
  const prefer = f.prefer ?? q.prefer;
  return [
    price !== undefined && { type: 'max_price', value: String(price), level: 'limit' },
    f.max_eta_minutes !== undefined && { type: 'max_eta_minutes', value: String(f.max_eta_minutes), level: 'limit' },
    f.min_rating !== undefined && { type: 'min_rating', value: String(f.min_rating), level: 'limit' },
    (f.veg_only || q.veg) && { type: 'veg', value: 'veg', level: 'limit' },
    q.jain && { type: 'jain', value: 'jain', level: 'limit' },
    spicy && { type: 'spicy', value: 'spicy', level: 'wish' },
    mild && { type: 'mild', value: 'mild', level: 'wish' },
    f.cuisine && { type: 'cuisine', value: f.cuisine, level: 'wish' },
    q.terms.length > 0 && { type: 'food', value: q.terms.map((t) => t.said).join(' '), level: 'wish' },
    prefer && prefer !== 'balanced' && { type: 'prefer', value: prefer, level: 'wish' },
  ].filter((x) => x !== false && x !== undefined && x !== '') as { type: string; value: string; level: 'limit' | 'wish'; from_total?: boolean }[];
}

/** Only returns dishes this user can eat. An empty result says why, and what small change would help. */
export function searchRestaurants(user: User, f: Filters, diet?: Diet | null, remembered?: { taste: Taste | null; prefer: Preference | null }) {
  const query = understand(f.query ?? '');
  if (query.maxPrice !== undefined) f = { ...f, max_price: f.max_price ?? query.maxPrice };
  if ((f.min_spice ?? (query.spicy ? 3 : 0)) > (f.max_spice ?? (query.mild ? 1 : 5)))
    throw new AppError('CONTRADICTORY_FILTERS', 'The lowest spice level asked for is above the highest.', 'Ask the user whether they want spicy or mild.');
  const eater = eaterOf(user, f.avoid_allergens, diet);
  const result = scan(user, f, query, eater);
  const { matches, closed, blocked } = result;

  // Everything above decided what is allowed. From here on only the order can change.
  // What this request says comes first; a remembered preference fills in only what it leaves open.
  const preference = f.prefer ?? query.prefer ?? remembered?.prefer ?? 'balanced';
  const spiceSaid = f.min_spice !== undefined || f.max_spice !== undefined || query.spicy || query.mild;
  const { ranked, why } = rank(matches, preference, spiceSaid ? null : remembered?.taste, (m) => suitsMeal(query.meal, m.dish, m.restaurant.cuisine));
  // Grouping keeps the order, so the restaurant with the best dish comes first.
  const found = [...Map.groupBy(ranked, (m) => m.restaurant)].map(([r, group]) => {
    return {
      restaurant_id: r.id, name: r.name, cuisine: r.cuisine, description: cleanDescription(r).text,
      rating: r.rating, open_hours: r.open_hours, travel_minutes: travelMinutes(r, user),
      eta_minutes: Math.min(...group.map((m) => m.eta)), match_count: group.length,
      dishes: group.slice(0, 5).map((m) => ({ ...showDish(m.dish), eta_minutes: m.eta })),
    };
  });

  const local = catalogue.restaurants.filter((r) => r.city === user.city);
  const similar = found.length ? [] : local.filter((r) => r.is_open)
    .map((r) => ({ name: r.name, score: words(r.name).filter((w) => !/^\d+$/.test(w) && query.terms.some((t) => t.said === w)).length }))
    .filter((r) => r.score > 0).sort((a, b) => b.score - a.score).slice(0, 3).map((r) => r.name);

  const closest = found.length ? [] : closestOptions(user, f, query, eater);
  const alternatives = found.length ? [] : alternativesTo(user, f, query, eater);
  const cheapest = found.length || closest.length || alternatives.length ? null : cheapestFor(user, f, query, eater);
  const overLimit = cheapest ? ` The cheapest dish this user can have is ${cheapest.name} for ₹${cheapest.price} from ${cheapest.restaurant_name}, which is above the ₹${f.max_price} limit.` : '';
  return {
    city: user.city, total: found.length, restaurants: found.slice(0, f.limit ?? 8),
    ranking: { preference, weights: WEIGHTS[preference], first_dish_id: ranked[0]?.dish.id ?? null, why_first: why },
    blocked, closed_restaurants: closed,
    explanation: found.length ? '' : explain(user, query, result, closest) + overLimit,
    reasons: found.length ? [] : reasonCodes(query, result, closest),
    closest, alternatives, cheapest,
    similar_restaurants: similar,
    spelling: query.corrected, not_on_any_menu: query.unknown,
    cuisines_in_city: [...new Set(local.filter((r) => r.is_open).map((r) => r.cuisine))].sort(),
  };
}

export function getMenu(user: User, restaurantId: string, avoid: string[] = [], diet?: Diet | null) {
  const r = catalogue.restaurant.get(restaurantId);
  if (!r) throw new AppError('RESTAURANT_NOT_FOUND', `There is no restaurant ${restaurantId}.`, 'Use search_restaurants to find a valid restaurant_id.');
  const eater = eaterOf(user, avoid, diet);
  const travel = travelMinutes(r, user);
  return {
    restaurant_id: r.id, name: r.name, city: r.city, cuisine: r.cuisine, description: cleanDescription(r).text,
    rating: r.rating, is_open: r.is_open, open_hours: r.open_hours, delivers_to_you: r.city === user.city,
    dishes: (catalogue.menu.get(r.id) ?? []).map((d) => {
      const verdict = checkDish(d, eater);
      return { ...showDish(d), eta_minutes: d.prep_minutes + travel, can_order: verdict.ok, compatibility: verdict.state, why_not: verdict.blocks.map((b) => b.reason) };
    }),
  };
}
