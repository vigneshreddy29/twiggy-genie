import type { Dish } from './catalogue.ts';
import type { Meal } from './query.ts';

/** What the user cares about most. It changes only the order of results, never which dishes are allowed. */
export const PREFERENCES = ['balanced', 'cheapest', 'fastest', 'best_rated'] as const;
export type Preference = (typeof PREFERENCES)[number];
export type Taste = 'spicy' | 'mild';
/** The same levels the search filters use for these words. */
const suits = (dish: Dish, taste: Taste) => (taste === 'spicy' ? dish.spice_level >= 3 : dish.spice_level <= 1);

/** Dishes in the official menus that are commonly eaten for breakfast in India. A judgement about names, not about nutrition. */
const BREAKFAST = /^(?:idli|(?:mysore )?masala dosa|rava upma|medu vada|aloo paratha)\b/i;
/** How well a dish suits the meal asked for: 2 a breakfast dish, 1 neutral, 0 a dessert. */
export const suitsMeal = (meal: Meal | undefined, dish: Dish, cuisine: string): number =>
  (!meal ? 1 : cuisine === 'Desserts' ? 0 : meal === 'breakfast' && BREAKFAST.test(dish.name) ? 2 : 1);

/**
 * Shares of the score; each row adds up to 1. Someone who says "cheapest" means exactly that, so a stated preference
 * decides alone and the balanced score only settles ties. Taste is the dish's own rating, the only taste evidence in the data.
 */
export const WEIGHTS: Record<Preference, { price: number; eta: number; taste: number }> = {
  balanced: { price: 0.3, eta: 0.3, taste: 0.4 },
  cheapest: { price: 1, eta: 0, taste: 0 },
  fastest: { price: 0, eta: 1, taste: 0 },
  best_rated: { price: 0, eta: 0, taste: 1 },
};

interface Candidate { dish: Dish; eta: number }
const range = (values: number[]) => ({ min: Math.min(...values), max: Math.max(...values) });
/** Where a value lies between the lowest (0) and highest (1) among the allowed dishes. When all are equal, it cannot tell them apart. */
const share = (value: number, r: { min: number; max: number }) => (r.max === r.min ? 0 : (value - r.min) / (r.max - r.min));

/**
 * A remembered taste puts suitable dishes first in a balanced list. Someone who asked for cheapest or fastest gets exactly that,
 * so there it only settles ties. Best first. Equal scores fall back to the balanced score and then the dish id, so the same request always gives the same order.
 */
export function rank<T extends Candidate>(allowed: T[], preference: Preference, taste?: Taste | null, meal: (c: T) => number = () => 1) {
  if (!allowed.length) return { ranked: [] as (T & { score: number })[], why: [] as string[] };
  const price = range(allowed.map((c) => c.dish.price));
  const eta = range(allowed.map((c) => c.eta));
  const rating = range(allowed.map((c) => c.dish.rating));
  const scoreWith = (c: T, w: (typeof WEIGHTS)[Preference]) =>
    w.price * (1 - share(c.dish.price, price)) + w.eta * (1 - share(c.eta, eta)) + w.taste * share(c.dish.rating, rating);
  const ranked = allowed.map((c) => ({ ...c, score: scoreWith(c, WEIGHTS[preference]), tie: scoreWith(c, WEIGHTS.balanced) }))
    .sort((a, b) => {
      const byMeal = meal(b) - meal(a); // Someone who wants the cheapest breakfast still wants breakfast.
      if (byMeal) return byMeal;
      const byTaste = taste ? Number(suits(b.dish, taste)) - Number(suits(a.dish, taste)) : 0;
      return (preference === 'balanced' && byTaste) || b.score - a.score || byTaste || b.tie - a.tie || (a.dish.id < b.dish.id ? -1 : 1);
    });

  const { dish, eta: minutes } = ranked[0]!;
  const say = (what: string, value: number, best: number, show: (n: number) => string, superlative: string) =>
    value === best ? `${what} ${show(value)}, the ${superlative} of ${allowed.length} matching dishes` : `${what} ${show(value)}; the ${superlative} is ${show(best)}`;
  const why = allowed.length === 1 ? ['It is the only dish that matches'] : [
    ...(meal(ranked[0]!) === 2 ? ['A common breakfast dish'] : []),
    ...(taste && suits(dish, taste) ? [`Spice ${dish.spice_level} of 5, because you asked for ${taste} earlier`] : []),
    say('Price', dish.price, price.min, (n) => `₹${n}`, 'lowest'),
    say('Arrives in about', minutes, eta.min, (n) => `${n} minutes`, 'fastest'),
    say('Rated', dish.rating, rating.max, (n) => `${n}`, 'highest'),
  ];
  return { ranked, why };
}
