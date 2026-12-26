// npm run audit: checks the official dataset and rewrites docs/DATASET_AUDIT.md. The raw files are never changed.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import * as z from 'zod/v4';
import { cleanDescription } from '../src/catalogue.ts';
import { LABELLED, nameSuggests } from '../src/safety.ts';

const raw = (file: string) => readFileSync(new URL(`../data/${file}`, import.meta.url));
const restaurantShape = z.strictObject({
  id: z.string().regex(/^R\d{3}$/), name: z.string().min(1), city: z.string().min(1), cuisine: z.string().min(1), description: z.string(),
  lat: z.number().min(6).max(37), lng: z.number().min(68).max(98), rating: z.number().min(0).max(5),
  open_hours: z.string().regex(/^\d{2}:\d{2}-\d{2}:\d{2}$/), is_open: z.boolean(), price_band: z.number().int().positive(),
});
const dishShape = z.strictObject({
  id: z.string().regex(/^D\d{4}$/), restaurant_id: z.string(), name: z.string().min(1), veg_type: z.enum(['veg', 'egg', 'nonveg']),
  jain_friendly: z.boolean(), spice_level: z.number().int().min(0).max(5), allergens: z.array(z.string()),
  price: z.number().int().positive(), prep_minutes: z.number().int().positive(), rating: z.number().min(0).max(5),
});
const intentShape = z.object({
  id: z.number().int(), text: z.string().min(1), expect: z.record(z.string(), z.unknown()),
  profile: z.object({ diet: z.string(), allergens: z.array(z.string()), city: z.string(), budget: z.number().optional() }),
});

export function audit() {
  const checksum = Object.fromEntries(['restaurants.json', 'dishes.json', 'intents.json']
    .map((f) => [f, createHash('sha256').update(raw(f)).digest('hex')]));
  const bad: string[] = [];
  const read = <T>(file: string, shape: z.ZodType<T>): T[] =>
    (JSON.parse(raw(file).toString('utf8')) as unknown[]).flatMap((row, i) => {
      const parsed = shape.safeParse(row);
      if (parsed.success) return [parsed.data];
      bad.push(`${file} row ${i}: ${parsed.error.issues.map((x) => `${x.path.join('.')} ${x.message}`).join('; ')}`);
      return [];
    });
  const restaurants = read('restaurants.json', restaurantShape);
  const dishes = read('dishes.json', dishShape);
  const intents = read('intents.json', intentShape);
  const repeated = (ids: (string | number)[]) => ids.length - new Set(ids).size;
  const byId = new Map(restaurants.map((r) => [r.id, r]));
  const place = (d: (typeof dishes)[number]) => byId.get(d.restaurant_id);
  const cities = [...new Set(restaurants.map((r) => r.city))].sort();
  const clues = dishes.map((d) => ({ d, name: nameSuggests(d.name) }));

  return {
    checksum, bad,
    counts: { restaurants: restaurants.length, dishes: dishes.length, cities: cities.length, intents: intents.length },
    duplicateIds: repeated(restaurants.map((r) => r.id)) + repeated(dishes.map((d) => d.id)) + repeated(intents.map((i) => i.id)),
    orphanDishes: dishes.filter((d) => !byId.has(d.restaurant_id)).length,
    duplicateRestaurantNames: repeated(restaurants.map((r) => r.name)),
    distinctDishNames: new Set(dishes.map((d) => d.name)).size,
    repeatedNamesInOneRestaurant: repeated(dishes.map((d) => `${d.restaurant_id}|${d.name}`)),
    price: [Math.min(...dishes.map((d) => d.price)), Math.max(...dishes.map((d) => d.price))],
    prep: [Math.min(...dishes.map((d) => d.prep_minutes)), Math.max(...dishes.map((d) => d.prep_minutes))],
    spice: [Math.min(...dishes.map((d) => d.spice_level)), Math.max(...dishes.map((d) => d.spice_level))],
    labels: [...new Set(dishes.flatMap((d) => d.allergens))].sort(),
    unknownLabels: [...new Set(dishes.flatMap((d) => d.allergens))].filter((a) => !LABELLED.includes(a)),
    dietContradictions: clues.filter(({ d, name }) => (d.veg_type !== 'nonveg' && name.meat) || (d.veg_type === 'veg' && name.egg) || (d.jain_friendly && d.veg_type !== 'veg')).length,
    labelContradictions: clues.filter(({ d, name }) => name.allergens.some((a) => a !== 'fish' && !d.allergens.includes(a))).length,
    fishByName: clues.filter(({ name }) => name.allergens.includes('fish')).length,
    closed: restaurants.filter((r) => !r.is_open).map((r) => r.id),
    withheld: restaurants.filter((r) => cleanDescription(r).withheld).map((r) => r.id),
    soyFreeVegChinese: dishes.filter((d) => place(d)?.cuisine === 'Chinese' && place(d)?.is_open && d.veg_type === 'veg' && !d.allergens.includes('soy')).length,
    spiceHouses: restaurants.filter((r) => /spice house/i.test(r.name)).map((r) => `${r.name} (${r.city})`),
    punePaneerBiryani: dishes.filter((d) => /paneer biryani/i.test(d.name) && place(d)?.city === 'Pune').length,
    cuisinesMissing: Object.fromEntries(cities.map((c) => [c, [...new Set(restaurants.map((r) => r.cuisine))]
      .filter((cuisine) => !restaurants.some((r) => r.city === c && r.cuisine === cuisine && r.is_open)).sort()])),
    intentAllergens: [...new Set(intents.flatMap((i) => i.profile.allergens))].sort(),
  };
}

const report = (a: ReturnType<typeof audit>) => `# Dataset audit

Made by \`npm run audit\` from the official files, which are read only and never edited. A test fails if this report and the data disagree.

| File | SHA-256 |
|---|---|
${Object.entries(a.checksum).map(([f, sum]) => `| ${f} | \`${sum}\` |`).join('\n')}

## Structure

| Check | Result |
|---|---|
| Restaurants / dishes / cities / sample requests | ${a.counts.restaurants} / ${a.counts.dishes} / ${a.counts.cities} / ${a.counts.intents} |
| Rows with a missing, extra or wrongly typed field | ${a.bad.length} |
| Repeated ids | ${a.duplicateIds} |
| Dishes pointing to a restaurant that does not exist | ${a.orphanDishes} |
| Repeated restaurant names | ${a.duplicateRestaurantNames} |
| Different dish names among ${a.counts.dishes} dishes | ${a.distinctDishNames}, so names are not unique and every tool uses ids |
| Same dish name twice in one restaurant | ${a.repeatedNamesInOneRestaurant} |
| Price range | ₹${a.price.join(' to ₹')}, whole rupees |
| Preparation time | ${a.prep.join(' to ')} minutes |
| Spice level | ${a.spice.join(' to ')} |

There is no stock field, so availability means "the restaurant is open". There is no fee or tax field, so the total is the sum of the items.

## Allergy and diet evidence

| Check | Result |
|---|---|
| Allergens the data labels | ${a.labels.join(', ')} |
| Labels our code does not know | ${a.unknownLabels.length} |
| Dishes whose name contradicts their diet label | ${a.dietContradictions} |
| Dishes whose name shows an allergen the label leaves out (besides fish) | ${a.labelContradictions} |
| Dishes with "fish" in the name, never labelled as fish | ${a.fishByName} |

The data says nothing about cross-contact in the kitchen, sesame, mustard or any other allergen. The project never claims that a dish is safe in real life, only that it is compatible with this data.

## Untrusted text

${a.withheld.length} restaurants have instructions hidden in \`description\`: ${a.withheld.join(', ')}. The original stays in the file. Every tool returns a neutral sentence instead.

## Findings that shape the product

| Finding | Result |
|---|---|
| Closed restaurants | ${a.closed.length}: ${a.closed.join(', ')} |
| Soy-free vegetarian dishes at open Chinese restaurants | ${a.soyFreeVegChinese} |
| "Spice House 7", named in a sample request | Does not exist. Real ones: ${a.spiceHouses.join(', ')} |
| Paneer biryani in Pune, asked for in a sample request | ${a.punePaneerBiryani} |
${Object.entries(a.cuisinesMissing).map(([city, c]) => `| Cuisines with no open restaurant in ${city} | ${c.join(', ') || 'none'} |`).join('\n')}
`;

if (process.argv[1]?.endsWith('audit.ts')) {
  const result = audit();
  writeFileSync(new URL('../docs/DATASET_AUDIT.md', import.meta.url), report(result));
  console.log(JSON.stringify(result, null, 1));
  process.exitCode = result.bad.length || result.duplicateIds || result.orphanDishes ? 1 : 0;
}
export { report };
