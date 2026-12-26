// Plan items Q-01 and Q-03: what a hosting service relies on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stopServer } from '../src/stop.ts';
import type { AddressInfo } from 'node:net';
import { createApp } from '../src/app.ts';
import { person, serve, testDb } from './helpers.ts';

test('ready means the database answers; alive does not depend on it', async () => {
  const db = await testDb(); const app = await serve(db);
  assert.deepEqual(await app.http('GET', '/readyz'), { status: 200, body: { ready: true } });
  await db.close();
  const down = await app.http('GET', '/readyz');
  assert.deepEqual(down, { status: 503, body: { ready: false } }, 'and it says nothing about why');
  assert.equal((await app.http('GET', '/healthz')).status, 200);
  app.close();
});
test('stopping does not wait forever for a page that follows an order', async () => {
  const db = await testDb();
  const server = createApp(db).listen(0); await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const { issueToken } = await import('../src/users.ts');
  const token = await issueToken(db, (await person(db)).id, 'session');
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const post = async (path: string, body: object) => (await fetch(base + path, { method: 'POST', headers, body: JSON.stringify(body) })).json() as any;
  await post('/api/cart', { dish_id: 'D0005' });
  await post('/api/orders', { confirmation_id: (await post('/api/orders/preview', {})).confirmation_id });
  const news = await fetch(`${base}/api/orders/events`, { headers });
  assert.equal(news.status, 200);
  const ended = news.text().catch(() => 'cut');
  const began = Date.now();
  await stopServer(server, db, 300);
  assert.ok(Date.now() - began < 3000);
  await ended;
  await assert.rejects(fetch(`${base}/healthz`));
});
