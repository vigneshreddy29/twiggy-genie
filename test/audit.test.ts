import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { audit, report } from '../scripts/audit.ts';

test('the official dataset is intact and every reported finding is reproduced', () => {
  const a = audit();
  assert.deepEqual(a.counts, { restaurants: 120, dishes: 3000, cities: 6, intents: 40 });
  assert.deepEqual([a.bad.length, a.duplicateIds, a.orphanDishes, a.unknownLabels.length, a.dietContradictions], [0, 0, 0, 0, 0]);
  assert.equal(a.closed.length, 9);
  assert.equal(a.withheld.length, 8);
  assert.ok(a.fishByName > 0 && !a.labels.includes('fish'));
  assert.equal(a.soyFreeVegChinese, 0);
  assert.equal(a.punePaneerBiryani, 0);
  assert.ok(!a.spiceHouses.some((name) => /House 7 /.test(name)));
  const saved = readFileSync(new URL('../docs/DATASET_AUDIT.md', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  assert.equal(saved, report(a), 'run npm run audit');
});
