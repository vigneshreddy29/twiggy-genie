// Gate G8C, D-08: the same request in English and in Hinglish must lead to the same decision.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { allergensIn, dietIn, isYes, wantsToOrder } from '../src/agent.ts';
import type { Db } from '../src/db.ts';
import { understand } from '../src/query.ts';
import { speaksHinglish } from '../src/speech.ts';
import { catalogue } from '../src/catalogue.ts';
import { readFileSync } from 'node:fs';
import { searchRestaurants as search } from '../src/search.ts';
import { person, testDb } from './helpers.ts';

let db: Db;
before(async () => { db = await testDb(); });
after(() => db.close());

test('allergies: each Hinglish sentence is heard like its English pair', () => {
  const pairs: [english: string, hinglish: string[], heard: string[]][] = [
    ['no peanuts at all', ['moongphali bilkul nahi', 'mungfali mat dalna', 'moongfali nahi chahiye', 'bina moongphali ke', 'moongphali ke bina'], ['peanut']],
    ['I am allergic to peanuts', ['mujhe moongphali se allergy hai', 'mungfali allergy hai', 'moongphali ki allergy hai'], ['peanut']],
    ['no milk', ['doodh mat daalna', 'doodh nhi chahiye', 'bina doodh ka'], ['dairy']],
    ['without eggs', ['bina ande ka', 'anda nahi chahiye', 'main anda nahi khata', 'paneer chahiye, anda nahi'], ['egg']],
    ["I don't eat prawns", ['jhinga nahi khata', 'main jhinga nahi khati'], ['shellfish']],
    ["I don't eat fish", ['main machli nahi khati', 'machhli nahi'], ['fish']],
    ['no cashews', ['kaju badam nahi', 'kaju aur badam mat dalna'], ['tree_nut']],
    ["I can't eat wheat", ['gehu nahi kha sakta', 'main gehun nahi khata'], ['gluten']],
    ['no peanuts or milk', ['moongfali aur doodh nahi', 'moongphali ya doodh mat dalna'], ['dairy', 'peanut']],
    ['I am allergic to sesame', ['til se allergy hai'], ['sesame']],
    ['I am allergic to paneer', ['paneer se allergy hai'], ['dairy']],
  ];
  for (const [english, hinglish, heard] of pairs) for (const m of [english, ...hinglish]) assert.deepEqual(allergensIn(m), heard, m);
});
test('allergies are not invented from sentences that do not say so', () => {
  for (const m of ['sirf doodh wali chai', 'kaju katli chahiye', 'mirchi kam', 'pyaz mat dalna', 'no onion', 'paneer nahi khana aaj', 'no paneer today', 'ek anda biryani do',
    'mujhe moongphali se allergy nahi hai', 'I am not allergic to peanuts', 'anda mat hatao'])
    assert.deepEqual(allergensIn(m), [], m);
});
test('diet said about the person or the whole order', () => {
  for (const [english, hinglish, diet] of [['I am vegetarian', ['main shakahari hoon', 'main veg hoon', 'shudh shakahari', 'mai pure veg hu', 'hum shakahari hain'], 'veg'],
    ['veg only', ['sirf veg'], 'veg'], ['we are jain', ['hum jain hain', 'main jain hoon'], 'jain'], ['a veg biryani please', ['veg biryani chahiye', 'main vegetarian nahi hoon', 'non-veg only'], undefined]] as [string, string[], string | undefined][])
    for (const m of [english, ...hinglish]) assert.equal(dietIn(m), diet, m);
});
test('yes means yes; a condition, a change, a question or a doubt does not', () => {
  for (const m of ['haan', 'haan bhai', 'ha kar do', 'theek hai mangwa do', 'chalo theek hai', 'pakka', 'haan ji order karo', 'haan haan', 'bilkul sahi hai', 'haan de do', 'yes do it', 'kar do'])
    assert.equal(isYes(m), true, m);
  for (const m of ['haan, lekin pehle delivery time batao', 'haan par ek aur add karo', 'haan agar 30 min mein aaye', 'haan do', 'haan ji do', 'do kar do', 'do order kar do', 'haan do kar do', 'theek hai do', 'do mangwa do', 'haan ek aur', 'ok lekin sasta wala', 'haan kitna time lagega',
    'nahi', 'nahi haan', 'haan mat karo', 'mat karo', 'abhi nahi', 'ruko', 'ha', 'ha ha', 'shayad', 'bhai', 'budget same'])
    assert.equal(isYes(m), false, m);
});
test('asking to order, to browse, and asking not to order', () => {
  for (const m of ['order one dosa', 'ek dosa mangwa do', 'do idli bhej do', 'dosa order karo', 'ek thali order kar dena', 'biryani mangwao']) assert.equal(wantsToOrder(m), true, m);
  for (const m of ['do not order', 'order mat karo', 'dosa mat mangwao', 'abhi order nahi karna', 'order kahan hai', 'order status', 'kuch teekha dikhao', 'mera order kab aayega']) assert.equal(wantsToOrder(m), false, m);
});
test('searches: words, limits and spice mean the same in both languages', async () => {
  const user = await person(db);
  const pairs: [string, string][] = [['spicy veg under 200', '200 ke andar spicy veg chahiye'], ['less spicy', 'kam mirchi wala'], ['not spicy biryani', 'biryani teekha nahi'], ['chicken biryani', 'murgh biryani'],
    ['cheap dosa', 'sasta dosa'], ['quick food', 'jaldi wala khana'], ['dosa below 250', 'dosa 250 se kam'], ['egg curry upto 400 rupees', 'anda curry 400 rupaye tak'], ['show me some dessert', 'kuch meetha dikhao']];
  for (const [english, hinglish] of pairs) {
    const [a, b] = [search(user, { query: english }), search(user, { query: hinglish })];
    assert.deepEqual(b.restaurants, a.restaurants, `${english} / ${hinglish}`);
    assert.deepEqual(understand(hinglish).unknown, [], hinglish);
  }
  const { maxPrice, spicy, veg } = understand('200 ke andar spicy veg chahiye');
  assert.deepEqual([maxPrice, spicy, veg], [200, true, true]);
  assert.deepEqual([understand('less spicy').mild, understand('less spicy').spicy], [true, false]);
  assert.equal(understand('within 30 minutes').maxPrice, undefined);
  assert.equal(understand('Dosa Junction 7').maxPrice, undefined);
  const limited = search(user, { query: 'dosa 350 ke andar' });
  assert.ok(limited.restaurants.length);
  for (const r of limited.restaurants) for (const d of r.dishes) assert.ok(d.price <= 350);
  assert.deepEqual(search(user, { query: 'dosa 350 ke andar', max_price: 300 }).restaurants, search(user, { query: 'dosa', max_price: 300 }).restaurants, 'an explicit limit wins');
});
test('the language is told apart by Hindi words, never by the name of a dish or restaurant', () => {
  for (const m of ['Ek idli sambar order kar do, 300 ke andar. Pehle total dikhao.', 'kuch teekha chahiye', 'haan', 'mujhe dosa mangwa do', 'mera usual', 'isko hata do', 'nahi', '200 ke andar spicy veg']) assert.equal(speaksHinglish(m), true, m);
  const official = (JSON.parse(readFileSync(new URL('../data/intents.json', import.meta.url), 'utf8')) as { text: string }[]).map((i) => i.text);
  for (const m of [...official, ...catalogue.dishes.map((d) => d.name), ...catalogue.restaurants.map((r) => r.name), 'do it', 'Yes', 'No, not now', 'Is the paneer hot?', 'Order pani puri and pav bhaji for the two of us'])
    assert.equal(speaksHinglish(m), false, m);
});
