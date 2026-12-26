import type { Dish } from './catalogue.ts';

export type Diet = 'veg' | 'jain' | 'eggetarian' | 'nonveg';
export interface Eater { diet: Diet; allergens: string[] }
export type BlockCode = 'ALLERGEN_BLOCKED' | 'ALLERGEN_UNVERIFIABLE' | 'DIET_BLOCKED';
export interface Verdict { ok: boolean; blocks: { code: BlockCode; reason: string }[] }

/** Allergens the dataset labels. */
export const LABELLED = ['dairy', 'egg', 'gluten', 'peanut', 'shellfish', 'soy', 'tree_nut'];
/** Fish is not labelled in the dataset, but dish names reveal it. */
const VERIFIABLE = new Set([...LABELLED, 'fish']);
export const canVerify = (allergen: string) => VERIFIABLE.has(allergen);

const ALIASES: Record<string, string[]> = {
  groundnut: ['peanut'], moongphali: ['peanut'], mungfali: ['peanut'],
  nut: ['peanut', 'tree_nut'], treenut: ['tree_nut'], cashew: ['tree_nut'], kaju: ['tree_nut'], almond: ['tree_nut'],
  badam: ['tree_nut'], walnut: ['tree_nut'], pistachio: ['tree_nut'], pista: ['tree_nut'],
  milk: ['dairy'], lactose: ['dairy'], doodh: ['dairy'], paneer: ['dairy'], cheese: ['dairy'], butter: ['dairy'], ghee: ['dairy'],
  wheat: ['gluten'], maida: ['gluten'], atta: ['gluten'],
  soya: ['soy'], soybean: ['soy'], anda: ['egg'],
  prawn: ['shellfish'], shrimp: ['shellfish'], crab: ['shellfish'], lobster: ['shellfish'], crustacean: ['shellfish'],
  seafood: ['fish', 'shellfish'], machli: ['fish'],
};
const NOTHING = new Set(['', 'none', 'no', 'nil', 'na', 'n_a', 'nothing']);

/** Unknown words are kept, never dropped, so checkDish can refuse them. */
export function normaliseAllergens(input: string[]): string[] {
  const found = new Set<string>();
  for (const raw of input) {
    const word = raw.trim().toLowerCase().replace(/[\s/-]+/g, '_');
    if (NOTHING.has(word)) continue;
    const singular = word.replace(/s$/, '');
    if (VERIFIABLE.has(singular)) found.add(singular);
    else for (const name of ALIASES[singular] ?? ALIASES[word] ?? [word]) found.add(name);
  }
  return [...found].sort();
}

export function normaliseDiet(input: string): Diet | undefined {
  const word = input.trim().toLowerCase().replace(/[^a-z]/g, '');
  const diets: Record<string, Diet> = {
    veg: 'veg', vegetarian: 'veg', jain: 'jain', eggetarian: 'eggetarian', egg: 'eggetarian',
    nonveg: 'nonveg', nonvegetarian: 'nonveg',
  };
  return diets[word];
}

const NAME_CLUES: [RegExp, string][] = [
  [/\bpeanuts?\b/i, 'peanut'], [/\beggs?\b/i, 'egg'], [/\b(paneer|butter)\b/i, 'dairy'],
  [/\b(prawns?|crab|shrimp)\b/i, 'shellfish'], [/\bfish\b/i, 'fish'],
];

/** A second opinion taken from the dish name, in case a restaurant labelled it wrongly. */
export function nameSuggests(name: string): { allergens: string[]; meat: boolean; egg: boolean } {
  return {
    allergens: NAME_CLUES.filter(([clue]) => clue.test(name)).map(([, allergen]) => allergen),
    meat: /\b(chicken|mutton|fish|prawns?|crab|shrimp|lamb|rogan josh)\b/i.test(name),
    egg: /\beggs?\b/i.test(name),
  };
}

/** The single place that decides whether a person may have a dish. Search, cart, preview and order all use it. */
export function checkDish(dish: Dish, eater: Eater): Verdict {
  const clues = nameSuggests(dish.name);
  const contains = new Set([...dish.allergens, ...clues.allergens]);
  const blocks: Verdict['blocks'] = [];

  for (const allergen of eater.allergens) {
    if (contains.has(allergen)) {
      blocks.push({ code: 'ALLERGEN_BLOCKED', reason: `${dish.name} contains ${allergen}.` });
    } else if (!VERIFIABLE.has(allergen)) {
      blocks.push({
        code: 'ALLERGEN_UNVERIFIABLE',
        reason: `Restaurants do not tell us about ${allergen}, so ${dish.name} cannot be confirmed safe.`,
      });
    }
  }

  const meat = dish.veg_type === 'nonveg' || clues.meat;
  const egg = dish.veg_type === 'egg' || clues.egg;
  const dietOk = {
    nonveg: true,
    eggetarian: !meat,
    veg: !meat && !egg,
    jain: !meat && !egg && dish.jain_friendly,
  }[eater.diet];
  if (!dietOk) blocks.push({ code: 'DIET_BLOCKED', reason: `${dish.name} does not fit a ${eater.diet} diet.` });

  return { ok: blocks.length === 0, blocks };
}
