// Plan items Q-01 and Q-03: what a hosting service relies on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stopServer } from '../src/stop.ts';
import { createServer, type AddressInfo, type Socket } from 'node:net';
import { openDb } from '../src/db.ts';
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
test('behind several proxies, limits count the visitor: not a shared proxy, and not an address the visitor invents', async () => {
  process.env.PROXY_HOPS = '3'; // As on Render: visitor, Cloudflare, Render.
  const db = await testDb(); const app = await serve(db); delete process.env.PROXY_HOPS;
  const ask = async (invented: string, visitor: string, proxy: number) => (await fetch(`${app.base}/readyz`, { headers: { 'x-forwarded-for': `${invented}, ${visitor}, 172.70.0.${proxy}, 10.0.0.${proxy}` } })).status;
  try {
    const one: number[] = []; for (let i = 0; i < 31; i++) one.push(await ask(`203.0.113.${i}`, '198.51.100.1', i));
    assert.deepEqual([one.slice(0, 30).every((s) => s === 200), one[30]], [true, 429]);
    assert.equal(await ask('203.0.113.1', '198.51.100.2', 1), 200, 'another visitor through the same proxy is not affected');
  } finally { app.close(); await db.close(); }
});
test('a database that signs in but never answers cannot hold up the start for ever: it tries again, then gives up', { timeout: 20_000 }, async () => {
  let tries = 0; const sockets: Socket[] = [];
  const signedIn = Buffer.from([0x52, 0, 0, 0, 8, 0, 0, 0, 0, 0x5a, 0, 0, 0, 5, 0x49]); // "You are signed in. Ready for a query."
  const silent = createServer((c) => { tries++; sockets.push(c); c.on('error', () => {}); c.once('data', () => c.write(signedIn)); }).listen(0, '127.0.0.1');
  await new Promise((r) => silent.once('listening', r));
  try {
    const outcome = await Promise.race([openDb(`postgres://u:p@127.0.0.1:${(silent.address() as AddressInfo).port}/d`, undefined, 200).then(() => 'opened', () => 'gave up'), new Promise((r) => setTimeout(r, 9000, 'still waiting'))]);
    assert.deepEqual([outcome, tries], ['gave up', 3]);
  } finally { for (const s of sockets) s.destroy(); silent.close(); }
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
