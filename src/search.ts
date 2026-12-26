import { catalogue, cleanDescription, type Dish, type Restaurant } from './catalogue.ts';
import { AppError } from './errors.ts';
import { checkDish, normaliseAllergens, type BlockCode, type Eater } from './safety.ts';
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

const words = (text: string) =>
  text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).map((w) => (w.length > 3 ? w.replace(/s$/, '') : w));

function matches(query: string[], dish: Dish, r: Restaurant): boolean {
  const target = new Set(words(`${dish.name} ${r.name} ${r.cuisine}`));
  return query.every((w) => target.has(w));
}

export const showDish = (d: Dish) => ({
  dish_id: d.id, name: d.name, price: d.price, veg_type: d.veg_type, jain_friendly: d.jain_friendly,
  spice_level: d.spice_level, allergens: d.allergens, prep_minutes: d.prep_minutes, rating: d.rating,
});

export const eaterOf = (user: User, extra: string[] = []): Eater =>
  ({ diet: user.diet, allergens: normaliseAllergens([...user.allergens, ...extra]) });

/** Only returns dishes this user can eat. Also counts what was blocked, so an agent can explain an empty result. */
export function searchRestaurants(user: User, f: Filters) {
  const query = words(f.query ?? '');
  const eater = eaterOf(user, f.avoid_allergens);
  const blocked: Record<BlockCode, number> = { ALLERGEN_BLOCKED: 0, ALLERGEN_UNVERIFIABLE: 0, DIET_BLOCKED: 0 };
  let example: string | undefined;
  const closed = new Set<string>();
  const found = [];

  for (const r of catalogue.restaurants) {
    if (r.city !== user.city || r.rating < (f.min_rating ?? 0)) continue;
    if (f.cuisine && words(r.cuisine).join(' ') !== words(f.cuisine).join(' ')) continue;
    const travel = travelMinutes(r, user);
    const dishes = (catalogue.menu.get(r.id) ?? []).filter((d) => {
      const wanted = matches(query, d, r) &&
        (!f.veg_only || d.veg_type === 'veg') &&
        d.price <= (f.max_price ?? Infinity) &&
        d.spice_level >= (f.min_spice ?? 0) && d.spice_level <= (f.max_spice ?? 5) &&
        d.prep_minutes + travel <= (f.max_eta_minutes ?? Infinity);
      if (!wanted) return false;
      if (!r.is_open) { closed.add(r.name); return false; }
      const verdict = checkDish(d, eater);
      if (!verdict.ok) { blocked[verdict.blocks[0]!.code]++; example ??= verdict.blocks[0]!.reason; }
      return verdict.ok;
    });
    if (!dishes.length) continue;
    dishes.sort((a, b) => b.rating - a.rating || a.price - b.price);
    found.push({
      restaurant_id: r.id, name: r.name, cuisine: r.cuisine, description: cleanDescription(r).text,
      rating: r.rating, open_hours: r.open_hours, travel_minutes: travel,
      eta_minutes: Math.min(...dishes.map((d) => d.prep_minutes)) + travel,
      match_count: dishes.length,
      dishes: dishes.slice(0, 5).map((d) => ({ ...showDish(d), eta_minutes: d.prep_minutes + travel })),
    });
  }
  found.sort((a, b) => b.rating - a.rating || a.eta_minutes - b.eta_minutes);
  return {
    city: user.city, total: found.length, restaurants: found.slice(0, f.limit ?? 8),
    blocked: { ...blocked, ...(example && { example }) }, closed_restaurants: [...closed],
    cuisines_in_city: [...new Set(catalogue.restaurants.filter((r) => r.city === user.city && r.is_open).map((r) => r.cuisine))].sort(),
  };
}

export function getMenu(user: User, restaurantId: string) {
  const r = catalogue.restaurant.get(restaurantId);
  if (!r) throw new AppError('RESTAURANT_NOT_FOUND', `There is no restaurant ${restaurantId}.`, 'Use search_restaurants to find a valid restaurant_id.');
  const eater = eaterOf(user);
  const travel = travelMinutes(r, user);
  return {
    restaurant_id: r.id, name: r.name, city: r.city, cuisine: r.cuisine, description: cleanDescription(r).text,
    rating: r.rating, is_open: r.is_open, open_hours: r.open_hours, delivers_to_you: r.city === user.city,
    dishes: (catalogue.menu.get(r.id) ?? []).map((d) => {
      const verdict = checkDish(d, eater);
      return { ...showDish(d), eta_minutes: d.prep_minutes + travel, can_order: verdict.ok, why_not: verdict.blocks.map((b) => b.reason) };
    }),
  };
}
