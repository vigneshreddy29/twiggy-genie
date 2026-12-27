import { catalogue, type Dish, type Restaurant } from './catalogue.ts';
import type { Preference } from './ranking.ts';

export const words = (text: string) =>
  text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).map((w) => (w.length > 3 ? w.replace(/s$/, '') : w));

/** Words that name food, and every word we know including restaurant names. */
const foodWords = new Set([...catalogue.dishes.flatMap((d) => words(d.name)), ...catalogue.restaurants.flatMap((r) => words(r.cuisine))]);
const known = new Set([...foodWords, ...catalogue.restaurants.flatMap((r) => words(r.name))]);

/** Words that say nothing about which food is wanted. */
const FILLER = new Set(words(`a an the some something any my me i we us want need get give order bring find show food foods dish dishes
  meal meals snack item items option options good best nice tasty please for with and or in of on to from
  restaurant restaurants place near nearby khana kuch chahiye mujhe
  ke ka ki ko se mein aur hai wala wali wale koi accha acha dikhao batao karo`));

/** Words that say what matters most. They change the order of results, not which dishes are allowed. */
const PREFER: Record<string, Preference> = {
  cheap: 'cheapest', cheapest: 'cheapest', cheaper: 'cheapest', sasta: 'cheapest',
  fast: 'fastest', fastest: 'fastest', quick: 'fastest', quickest: 'fastest', jaldi: 'fastest', best: 'best_rated', tastiest: 'best_rated',
};

/** The meal changes the order of results only: the data has no meal times, so nothing is left out because of one. */
export type Meal = 'breakfast' | 'main';
const MEAL: Record<string, Meal> = { breakfast: 'breakfast', nashta: 'breakfast', naashta: 'breakfast', lunch: 'main', dinner: 'main' };

/** Several names for one thing. Any of the listed words may match. */
const SAME: Record<string, string[]> = {
  sweet: ['dessert'], mithai: ['dessert'], anda: ['egg'], murgh: ['chicken'], murg: ['chicken'],
  gosht: ['mutton'], shrimp: ['prawn'], jhinga: ['prawn'], machli: ['fish'], machhli: ['fish'], ande: ['egg'], chawal: ['rice'], meetha: ['dessert'],
};

/** Number of single-letter slips between two words, counting swapped neighbours as one. */
function slips(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0]![j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) {
      d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i]![j] = Math.min(d[i]![j]!, d[i - 2]![j - 2]! + 1);
    }
  return d[a.length]![b.length]!;
}

/** One slip is allowed, two in long words. The first letter must match, so "burger" cannot become "butter chicken". */
function correct(word: string): string | undefined {
  if (word.length < 4 || /\d/.test(word)) return undefined;
  let best: { word: string; slips: number } | undefined;
  for (const candidate of known) {
    if (candidate[0] !== word[0] || candidate.length < 4) continue;
    const count = slips(word, candidate);
    if (count <= (word.length >= 7 ? 2 : 1) && count < (best?.slips ?? 9)) best = { word: candidate, slips: count };
  }
  return best?.word;
}

export interface Understood {
  /** Every term must match. `any` lists the words that satisfy it; `said` is what the user typed, spelling fixed. */
  terms: { said: string; any: string[] }[];
  corrected: Record<string, string>;
  unknown: string[];
  veg: boolean; jain: boolean; spicy: boolean; mild: boolean; prefer?: Preference; maxPrice?: number; meal?: Meal;
}

/** "under 200", "200 ke andar", "200 se kam". Minutes are not money. */
const PRICE = [
  /\b(?:under|below|within|less than|up ?to|max)\s*(?:rs\.?|inr|₹)?\s*(\d{2,5})\b(?!\s*(?:min|mins|minutes?|km)\b)(?:\s*(?:rs|rupees?)\b)?/i,
  /(?:\brs\.?\s*|₹\s*)?\b(\d{2,5})\s*(?:rs|rupees?|rupaye|rupay)?\s*(?:(?:ke|se)\s+)?(?:andar|kam|neeche|niche|tak)\b/i,
];
/** "less spicy" and "teekha nahi" ask for the opposite of spicy, so they are read before single words are. */
const LESS_SPICY = /\b(?:less|not(?:\s+(?:too|very|so))?|no|kam|bina)\s+(?:spicy|spice|hot|teekha|mirchi?)\b|\b(?:teekha|spicy|mirchi?)\s+(?:kam|nahin?|nhi|mat)\b/gi;

/** Turns free text into something exact. No AI here, so outside assistants benefit too. */
export function understand(text: string): Understood {
  const result: Understood = { terms: [], corrected: {}, unknown: [], veg: false, jain: false, spicy: false, mild: false };
  for (const pattern of PRICE) text = text.replace(pattern, (_, rupees) => { result.maxPrice = Number(rupees); return ' '; });
  text = text.replace(LESS_SPICY, ' mild ');
  for (const word of words(text)) {
    if (word === 'vegetarian' || word === 'veg' || word === 'veggie') result.veg = true;
    else if (word === 'jain') result.jain = true;
    else if (word === 'spicy' || word === 'teekha' || word === 'hot') result.spicy = true;
    else if (word === 'mild' || word === 'light') result.mild = true;
    else if (PREFER[word]) result.prefer = PREFER[word];
    else if (MEAL[word]) result.meal = MEAL[word];
    else if (FILLER.has(word)) continue;
    else if (SAME[word]) result.terms.push({ said: word, any: SAME[word] });
    else if (known.has(word)) result.terms.push({ said: word, any: [word] });
    else {
      const fixed = correct(word);
      if (fixed) result.corrected[word] = fixed;
      else result.unknown.push(word);
      result.terms.push({ said: fixed ?? word, any: [fixed ?? word] });
    }
  }
  return result;
}

/**
 * "dosa" must mean the food, not every dish at "Dosa Junction 7" (which sells desserts).
 * So a food word in a restaurant's name counts only when the user typed that whole name.
 */
export function matches(query: Understood, dish: Dish, r: Restaurant): boolean {
  const name = words(r.name);
  const said = new Set(query.terms.map((t) => t.said));
  const number = query.terms.find((t) => /^\d+$/.test(t.said))?.said;
  const named = name.every((w) => (/^\d+$/.test(w) ? number === undefined || number === w : said.has(w)));
  const target = new Set([...words(dish.name), ...words(r.cuisine), ...name.filter((w) => !foodWords.has(w))]);
  return query.terms.every((t) => (named && name.includes(t.said)) || t.any.some((w) => target.has(w)));
}
