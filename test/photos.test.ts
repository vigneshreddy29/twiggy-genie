// The pictures of dishes: each file is there and credited, and a dish always shows the same picture of its own kind.
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { test } from 'node:test';
import { catalogue } from '../src/catalogue.ts';
import { MORE, PHOTOS, pictureOf, varied } from '../web/src/photos.ts';

const kind = (name: string) => name.replace(/ \([^)]*\)$/, '');
test('every picture is a file of ours with an author, a free licence and its source', () => {
  const all = [...Object.values(PHOTOS), ...Object.values(MORE)];
  assert.deepEqual(all.map((p) => p.file).sort(), readdirSync(new URL('../web/public/dishes', import.meta.url)).sort());
  assert.equal(new Set(all.map((p) => p.page)).size, all.length, 'no photo is used twice');
  for (const p of all) { assert.ok(p.author, p.file); assert.match(p.licence, /^(CC BY(-SA)? \d\.\d|CC0)$/, p.file); assert.match(p.page, /^https:\/\/commons\.wikimedia\.org\/wiki\/File:/); }
});
test('a dish shows its own kind of food, the same picture each time, and two pictures share the work', () => {
  for (const [second] of Object.entries(MORE)) assert.ok(PHOTOS[second], second);
  const used = new Map<string, number>();
  for (const d of catalogue.dishes) {
    const p = pictureOf(d.name, d.id);
    assert.equal(p, pictureOf(d.name, d.id));
    if (p) { assert.ok([PHOTOS, MORE].some((m) => (m[d.name] ?? m[kind(d.name)]) === p), d.name); used.set(p.file, (used.get(p.file) ?? 0) + 1); }
  }
  for (const [name, p] of Object.entries(MORE)) assert.ok(Math.min(used.get(p.file) ?? 0, used.get(PHOTOS[name]!.file) ?? 0) >= 10, name);
  console.log(`${used.size} pictures, at most ${Math.max(...used.values())} dishes share one`);
});
test('a shelf shows different foods first, keeps the best match in front and loses nothing', () => {
  const named = (...names: string[]) => names.map((name) => ({ name }));
  assert.deepEqual(varied(named('Dosa (Regular)', 'Dosa (Large)', 'Idli', 'Vada'), 3), named('Dosa (Regular)', 'Idli', 'Vada'));
  assert.deepEqual(varied(named('Dosa (Regular)', 'Dosa (Large)', 'Dosa'), 3), named('Dosa (Regular)', 'Dosa (Large)', 'Dosa'));
});
