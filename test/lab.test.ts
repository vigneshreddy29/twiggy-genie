// U-03: the judge lab reports what really happened, leaves nothing behind and accepts no input.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Db } from '../src/db.ts';
import { runScenario, SCENARIOS } from '../src/lab.ts';
import { person, refuses, serve, testDb } from './helpers.ts';

let db: Db; let app: Awaited<ReturnType<typeof serve>>;
before(async () => { db = await testDb(); app = await serve(db); });
after(async () => { app.close(); await db.close(); });
const count = async (table: string) => (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`))[0]!.n;
/** On a real server the other test files' people are in the same database, so "nothing left behind" means "the same as before". */
const counts = async () => { const all: Record<string, number> = {}; for (const t of ['users', 'orders', 'receipts', 'previews']) all[t] = await count(t); return all; };

test('every scenario ends as expected, and its made-up users are gone afterwards', async () => {
  await person(db);
  const before = await counts();
  for (const id of Object.keys(SCENARIOS)) {
    const { status, body } = await app.http('POST', `/api/lab/${id}`);
    assert.equal(status, 200, id);
    assert.equal(body.passed, true, `${id}: ${JSON.stringify(body.steps)}`);
    assert.ok(body.steps.length);
    assert.doesNotMatch(JSON.stringify(body), /cnf_|user_id|@/);
  }
  assert.deepEqual(await counts(), before, 'the made-up users and their orders are gone; the real person is left');
});
test('"as expected" is measured: when the rule is broken, the lab says so', async () => {
  // Pretend the uniqueness check failed by hiding the order from the count the lab makes.
  const broken: Db = { ...db, tx: db.tx.bind(db), close: db.close.bind(db), query: (async (text: string, values?: unknown[]) => (text.includes('count(*)') ? [{ n: 2 }] : db.query(text, values as never))) as Db['query'] };
  const before = await counts();
  assert.equal((await runScenario(broken, 'checkout')).passed, false);
  assert.deepEqual(await counts(), before);
});
test('unknown scenarios are refused, and runs are limited', async () => {
  await refuses(runScenario(db, 'constructor'), 'SCENARIO_NOT_FOUND');
  assert.equal((await app.http('POST', '/api/lab/nope')).status, 404);
  const codes = await Promise.all(Array.from({ length: 40 }, () => app.http('POST', '/api/lab/nope').then((r) => r.status)));
  assert.ok(codes.includes(429));
});
test('evidence says whether a report belongs to the instructions running now', async () => {
  const { body } = await app.http('GET', '/api/evidence');
  assert.equal(body.requests.is_current, body.requests.prompt_version === body.prompt_version);
  assert.ok(body.requests.measures.length > 4);
  assert.equal(body.scenarios.length, 8);
  assert.ok(body.dataset.structure.some(([k, v]: string[]) => k!.startsWith('Restaurants / dishes') && v!.startsWith('120 / 3000')));
  assert.ok(body.dataset.evidence.length && body.dataset.findings.length);
});
