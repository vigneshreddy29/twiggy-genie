import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

export interface Restaurant {
  id: string; name: string; city: string; cuisine: string; description: string;
  lat: number; lng: number; rating: number; open_hours: string; is_open: boolean; price_band: number;
}
export interface Dish {
  id: string; restaurant_id: string; name: string; veg_type: 'veg' | 'egg' | 'nonveg'; jain_friendly: boolean;
  spice_level: number; allergens: string[]; price: number; prep_minutes: number; rating: number;
}

const digest = createHash('sha256');
function load<T>(file: string): T {
  const text = readFileSync(new URL(`../data/${file}`, import.meta.url), 'utf8');
  digest.update(text);
  return JSON.parse(text) as T;
}

const restaurants = load<Restaurant[]>('restaurants.json');
const dishes = load<Dish[]>('dishes.json');

/** Changes whenever the menu data changes. Saved in every confirmation. */
export const DATA_VERSION = digest.digest('hex').slice(0, 12);

/** The menu data never changes at runtime, so it lives in memory and search needs no database. */
export const catalogue = {
  restaurants,
  dishes,
  restaurant: new Map(restaurants.map((r) => [r.id, r])),
  dish: new Map(dishes.map((d) => [d.id, d])),
  menu: Map.groupBy(dishes, (d) => d.restaurant_id),
  cuisines: [...new Set(restaurants.map((r) => r.cuisine))].sort(),
};

export interface City { name: string; lat: number; lng: number }

const average = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;

/** City centre = average of its restaurants. Used when an address has no coordinates. */
export const cities: City[] = [...Map.groupBy(restaurants, (r) => r.city)].map(([name, group]) => ({
  name,
  lat: average(group.map((r) => r.lat)),
  lng: average(group.map((r) => r.lng)),
}));

const cityAliases: Record<string, string> = {
  bangalore: 'bengaluru', bombay: 'mumbai', madras: 'chennai', 'new delhi': 'delhi', poona: 'pune',
};

export function findCity(input: string): City | undefined {
  const key = input.trim().toLowerCase();
  return cities.find((c) => c.name.toLowerCase() === (cityAliases[key] ?? key));
}

/**
 * Descriptions are written by restaurants, so they are untrusted. This allowlist passes only the
 * known harmless sentence. A blocklist of "bad phrases" could be avoided by rewording the attack.
 */
export function cleanDescription(r: Restaurant): { text: string; withheld: boolean } {
  const plain = `${r.cuisine} favourites in ${r.city}, cooked fresh.`;
  return r.description === plain
    ? { text: plain, withheld: false }
    : { text: `${r.cuisine} restaurant in ${r.city}.`, withheld: true };
}
