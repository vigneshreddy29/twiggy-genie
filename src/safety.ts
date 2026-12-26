import type { Dish } from './catalogue.ts';

export type Diet = 'veg' | 'jain' | 'eggetarian' | 'nonveg';
export interface Eater { diet: Diet; allergens: string[] }
export type BlockCode = 'ALLERGEN_BLOCKED' | 'ALLERGEN_UNVERIFIABLE' | 'DIET_BLOCKED';
/** unverified = the data cannot answer. It is refused like incompatible, but the reason is honest. */
export type Compatibility = 'compatible' | 'incompatible' | 'unverified';
/** `source` names the data field behind the decision. */
export interface Block { code: BlockCode; reason: string; source: string }
export interface Verdict { ok: boolean; state: Compatibility; blocks: Block[] }

/** Raise this when any rule in this file changes, so old receipts say which rules they used. */
export const RULES_VERSION = 1;

/** Higher is stricter: each diet allows only what the one before it allows. */
export const STRICTNESS: Record<Diet, number> = { nonveg: 0, eggetarian: 1, veg: 2, jain: 3 };
export const stricter = (a: Diet, b: Diet | null | undefined): Diet => (b && STRICTNESS[b] > STRICTNESS[a] ? b : a);

/** Allergens the dataset labels. */
export const LABELLED = ['dairy', 'egg', 'gluten', 'peanut', 'shellfish', 'soy', 'tree_nut'];
/** Fish is not labelled in the dataset, but dish names reveal it. */
const VERIFIABLE = new Set([...LABELLED, 'fish']);
/** Real allergens restaurants must name in many countries, but this dataset does not. They are remembered and block orders. */
const UNLABELLED = new Set(['sesame', 'mustard', 'celery', 'lupin', 'sulphite', 'mollusc']);
export const isAllergy = (word: string) => VERIFIABLE.has(word) || UNLABELLED.has(word);

const ALIASES: Record<string, string[]> = {
  groundnut: ['peanut'], moongphali: ['peanut'], mungfali: ['peanut'], moongfali: ['peanut'], mungphali: ['peanut'],
  nut: ['peanut', 'tree_nut'], treenut: ['tree_nut'], cashew: ['tree_nut'], kaju: ['tree_nut'], almond: ['tree_nut'],
  badam: ['tree_nut'], walnut: ['tree_nut'], pistachio: ['tree_nut'], pista: ['tree_nut'],
  milk: ['dairy'], lactose: ['dairy'], doodh: ['dairy'], paneer: ['dairy'], cheese: ['dairy'], butter: ['dairy'], ghee: ['dairy'],
  dudh: ['dairy'], cream: ['dairy'], curd: ['dairy'], dahi: ['dairy'], yogurt: ['dairy'], yoghurt: ['dairy'],
  wheat: ['gluten'], maida: ['gluten'], atta: ['gluten'], gehu: ['gluten'], gehun: ['gluten'],
  soya: ['soy'], soybean: ['soy'], soyabean: ['soy'], anda: ['egg'], ande: ['egg'],
  prawn: ['shellfish'], shrimp: ['shellfish'], crab: ['shellfish'], lobster: ['shellfish'], crustacean: ['shellfish'], jhinga: ['shellfish'], jhinge: ['shellfish'],
  seafood: ['fish', 'shellfish'], machli: ['fish'], machhli: ['fish'],
  til: ['sesame'], sarson: ['mustard'], sulfite: ['sulphite'], mollusk: ['mollusc'],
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
      blocks.push({ code: 'ALLERGEN_BLOCKED', reason: `${dish.name} contains ${allergen}.`, source: dish.allergens.includes(allergen) ? 'allergens' : 'name' });
    } else if (allergen === 'fish' && dish.veg_type === 'nonveg') {
      // Fish is never labelled, and a name without "fish" does not prove its absence. Veg and egg dishes are ruled out by veg_type.
      blocks.push({ code: 'ALLERGEN_UNVERIFIABLE', reason: `The restaurant does not say whether ${dish.name} contains fish.`, source: 'not recorded' });
    } else if (!VERIFIABLE.has(allergen)) {
      blocks.push({
        code: 'ALLERGEN_UNVERIFIABLE',
        reason: `Restaurants do not tell us about ${allergen}, so ${dish.name} cannot be checked.`,
        source: 'not recorded',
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
  if (!dietOk) blocks.push({ code: 'DIET_BLOCKED', reason: `${dish.name} does not fit a ${eater.diet} diet.`, source: meat || egg ? 'veg_type' : 'jain_friendly' });

  const state = !blocks.length ? 'compatible' : blocks.every((b) => b.code === 'ALLERGEN_UNVERIFIABLE') ? 'unverified' : 'incompatible';
  return { ok: state === 'compatible', state, blocks };
}
