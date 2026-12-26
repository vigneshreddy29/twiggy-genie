import { catalogue, cleanDescription, type Dish, type Restaurant } from './catalogue.ts';
import { AppError } from './errors.ts';
import { checkDish, normaliseAllergens, stricter, type BlockCode, type Diet, type Eater } from './safety.ts';
import { matches as fits, understand, words, type Understood } from './query.ts';
import type { User } from './users.ts';

export interface Filters {
  query?: string; cuisine?: string; veg_only?: boolean; max_price?: number; min_rating?: number;
  max_eta_minutes?: number; min_spice?: number; max_spice?: number; avoid_allergens?: string[]; limit?: number;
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

const LOOSEN = {
  max_price: (m: Match[]) => Math.min(...m.map((x) => x.dish.price)),
  max_eta_minutes: (m: Match[]) => Math.min(...m.map((x) => x.eta)),
  min_spice: (m: Match[]) => Math.max(...m.map((x) => x.dish.spice_level)),
  max_spice: (m: Match[]) => Math.min(...m.map((x) => x.dish.spice_level)),
  min_rating: (m: Match[]) => Math.max(...m.map((x) => x.restaurant.rating)),
  cuisine: (m: Match[]) => [...new Set(m.map((x) => x.restaurant.cuisine))].sort().join(', '),
};

/** When nothing fits: which single limit, changed as little as possible, would give a result? Never diet or allergy. */
function closestOptions(user: User, f: Filters, query: Understood, eater: Eater) {
  const active: Filters = { ...f, ...(query.spicy && f.min_spice === undefined && { min_spice: 3 }), ...(query.mild && f.max_spice === undefined && { max_spice: 1 }) };
  const relaxed = { ...query, spicy: false, mild: false };
  return (Object.keys(LOOSEN) as (keyof typeof LOOSEN)[]).flatMap((change) => {
    if (active[change] === undefined) return [];
    const { matches } = scan(user, { ...active, [change]: undefined }, relaxed, eater);
    if (!matches.length) return [];
    return [{ change, from: String(active[change]), to: String(LOOSEN[change](matches)) }];
  });
}

/** Real dishes to offer when the one asked for is not there. Price, time, spice, diet and allergies still apply. */
function alternativesTo(user: User, f: Filters, query: Understood, eater: Eater) {
  const wanted = query.terms.flatMap((t) => t.any);
  const closeness = (m: Match) => words(m.dish.name).filter((w) => wanted.includes(w)).length;
  const seen = new Set<string>();
  return scan(user, { ...f, cuisine: undefined }, { ...query, terms: [] }, eater).matches
    .sort((a, b) => closeness(b) - closeness(a) || b.dish.rating - a.dish.rating || a.dish.price - b.dish.price || (a.dish.id < b.dish.id ? -1 : 1))
    .filter((m) => { const name = m.dish.name.replace(/ \(.*\)$/, ''); return !seen.has(name) && seen.add(name); })
    .slice(0, 3)
    .map((m) => ({ ...showDish(m.dish), eta_minutes: m.eta, restaurant_id: m.restaurant.id, restaurant_name: m.restaurant.name }));
}

/** For a dead end only: nothing fits the price, not even another dish, so show the smallest price that would. */
function cheapestFor(user: User, f: Filters, query: Understood, eater: Eater) {
  if (f.max_price === undefined) return null;
  const { matches } = scan(user, { ...f, cuisine: undefined, max_price: undefined }, { ...query, terms: [] }, eater);
  const m = matches.sort((a, b) => a.dish.price - b.dish.price || b.dish.rating - a.dish.rating || (a.dish.id < b.dish.id ? -1 : 1))[0];
  return m ? { ...showDish(m.dish), eta_minutes: m.eta, restaurant_id: m.restaurant.id, restaurant_name: m.restaurant.name } : null;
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

/** Only returns dishes this user can eat. An empty result says why, and what small change would help. */
export function searchRestaurants(user: User, f: Filters, diet?: Diet | null) {
  const query = understand(f.query ?? '');
  if ((f.min_spice ?? (query.spicy ? 3 : 0)) > (f.max_spice ?? (query.mild ? 1 : 5)))
    throw new AppError('CONTRADICTORY_FILTERS', 'The lowest spice level asked for is above the highest.', 'Ask the user whether they want spicy or mild.');
  const eater = eaterOf(user, f.avoid_allergens, diet);
  const result = scan(user, f, query, eater);
  const { matches, closed, blocked } = result;

  const found = [...Map.groupBy(matches, (m) => m.restaurant)].map(([r, group]) => {
    group.sort((a, b) => b.dish.rating - a.dish.rating || a.dish.price - b.dish.price || (a.dish.id < b.dish.id ? -1 : 1));
    return {
      restaurant_id: r.id, name: r.name, cuisine: r.cuisine, description: cleanDescription(r).text,
      rating: r.rating, open_hours: r.open_hours, travel_minutes: travelMinutes(r, user),
      eta_minutes: Math.min(...group.map((m) => m.eta)), match_count: group.length,
      dishes: group.slice(0, 5).map((m) => ({ ...showDish(m.dish), eta_minutes: m.eta })),
    };
  }).sort((a, b) => b.rating - a.rating || a.eta_minutes - b.eta_minutes || (a.restaurant_id < b.restaurant_id ? -1 : 1));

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
    blocked, closed_restaurants: closed,
    explanation: found.length ? '' : explain(user, query, result, closest) + overLimit,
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
