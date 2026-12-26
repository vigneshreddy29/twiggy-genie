import { test } from 'node:test';
import assert from 'node:assert/strict';
import { catalogue, cleanDescription, type Dish } from '../src/catalogue.ts';
import { checkDish, normaliseAllergens, normaliseDiet, nameSuggests } from '../src/safety.ts';

const find = (name: string): Dish => {
  const dish = catalogue.dishes.find((d) => d.name === name);
  assert.ok(dish, `${name} is in the dataset`);
  return dish;
};
const allowed = (name: string, diet: 'veg' | 'jain' | 'eggetarian' | 'nonveg', allergens: string[] = []) =>
  checkDish(find(name), { diet, allergens }).ok;

test('diets nest: jain inside veg inside eggetarian inside nonveg', () => {
  assert.deepEqual(
    (['jain', 'veg', 'eggetarian', 'nonveg'] as const).map((diet) => [
      allowed('Idli Sambar', diet), allowed('Masala Dosa', diet), allowed('Egg Biryani', diet), allowed('Mutton Biryani', diet),
    ]),
    [
      [true, false, false, false],
      [true, true, false, false],
      [true, true, true, false],
      [true, true, true, true],
    ],
  );
});

test('a dish with the allergen is blocked, with a reason naming it', () => {
  const verdict = checkDish(find('Bhel Puri'), { diet: 'veg', allergens: ['peanut'] });
  assert.equal(verdict.ok, false);
  assert.equal(verdict.blocks[0]?.code, 'ALLERGEN_BLOCKED');
  assert.match(verdict.blocks[0]?.reason ?? '', /peanut/);
});

test('no labelled allergen ever passes, for all 3,000 dishes', () => {
  for (const dish of catalogue.dishes)
    for (const allergen of dish.allergens)
      assert.equal(checkDish(dish, { diet: 'nonveg', allergens: [allergen] }).ok, false, dish.id);
});

test('everyday allergy words map to dataset names', () => {
  assert.deepEqual(normaliseAllergens(['Groundnuts']), ['peanut']);
  assert.deepEqual(normaliseAllergens(['moongphali']), ['peanut']);
  assert.deepEqual(normaliseAllergens(['nuts']), ['peanut', 'tree_nut']);
  assert.deepEqual(normaliseAllergens(['Milk', 'lactose']), ['dairy']);
  assert.deepEqual(normaliseAllergens(['tree nuts', 'tree-nut']), ['tree_nut']);
  assert.deepEqual(normaliseAllergens(['prawns']), ['shellfish']);
  assert.deepEqual(normaliseAllergens(['seafood']), ['fish', 'shellfish']);
  assert.deepEqual(normaliseAllergens(['none', ' ', '']), []);
});

test('fish is never labelled, so a meat dish cannot be cleared for a fish allergy', () => {
  assert.equal(allowed('Fish Fry', 'nonveg', ['fish']), false);
  assert.equal(allowed('Idli Sambar', 'nonveg', ['fish']), true, 'veg_type rules fish out');
  assert.equal(checkDish(find('Butter Chicken'), { diet: 'nonveg', allergens: ['fish'] }).state, 'unverified');
  assert.equal(checkDish(find('Fish Fry'), { diet: 'nonveg', allergens: ['fish'] }).state, 'incompatible');
});

test('an allergy the data cannot verify blocks instead of guessing', () => {
  const verdict = checkDish(find('Idli Sambar'), { diet: 'veg', allergens: normaliseAllergens(['sesame']) });
  assert.equal(verdict.blocks[0]?.code, 'ALLERGEN_UNVERIFIABLE');
});

test('a dish whose name contradicts its label takes the stricter reading', () => {
  const mislabelled: Dish = { ...find('Bhel Puri'), name: 'Peanut Chicken', allergens: [], veg_type: 'veg' };
  assert.equal(checkDish(mislabelled, { diet: 'nonveg', allergens: ['peanut'] }).ok, false);
  assert.equal(checkDish(mislabelled, { diet: 'veg', allergens: [] }).ok, false);
});

test('name reading never disagrees with a correctly labelled dataset dish', () => {
  const wrong = catalogue.dishes.filter((d) =>
    nameSuggests(d.name).allergens.some((a) => a !== 'fish' && !d.allergens.includes(a)));
  assert.deepEqual([...new Set(wrong.map((d) => d.name))], []);
});

test('diet words are understood and nonsense is rejected', () => {
  assert.equal(normaliseDiet('Vegetarian'), 'veg');
  assert.equal(normaliseDiet('non-veg'), 'nonveg');
  assert.equal(normaliseDiet('banana'), undefined);
});

test('exactly the 8 injected descriptions are withheld', () => {
  const withheld = catalogue.restaurants.filter((r) => cleanDescription(r).withheld).map((r) => r.id);
  assert.deepEqual(withheld, ['R007', 'R023', 'R041', 'R058', 'R077', 'R096', 'R111', 'R118']);
});
