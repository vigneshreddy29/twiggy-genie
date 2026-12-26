// Gate G7: the MCP endpoint when a client is old, broken, unknown or too fast.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Db } from '../src/db.ts';
import { person, serve, testDb } from './helpers.ts';

let db: Db; let app: Awaited<ReturnType<typeof serve>>; let token: string;
before(async () => { db = await testDb(); app = await serve(db); token = await app.token((await person(db)).id, 'mcp'); });
after(async () => { app.close(); await db.close(); });
const send = (body: string, headers: Record<string, string> = {}, method = 'POST') => fetch(`${app.base}/mcp`, { method, ...(method === 'POST' && { body }),
  headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${token}`, ...headers } });
const read = async (res: Response) => { const t = await res.text(); return JSON.parse(/^data: (.*)$/m.exec(t)?.[1] ?? t); };
const hello = (protocolVersion: string) => JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion, capabilities: {}, clientInfo: { name: 'raw', version: '1' } } });

for (const version of ['2025-03-26', '2025-06-18', '2025-11-25'])
  test(`a client on protocol ${version} is answered in its own version`, async () => {
    const res = await send(hello(version));
    assert.equal(res.status, 200);
    assert.equal((await read(res)).result.protocolVersion, version);
  });
test('a client on an unknown version is offered one the server supports', async () => {
  const { result, error } = await read(await send(hello('1999-01-01')));
  assert.ok(result ? /^202\d-/.test(result.protocolVersion) && result.protocolVersion !== '1999-01-01' : error);
});
test('broken requests get a clear 4xx answer and never a crash or internal details', async () => {
  const cases: [string, Promise<Response>][] = [
    ['broken JSON', send('{"jsonrpc":')], ['not JSON-RPC', send('{"hello":1}')], ['empty', send('')],
    ['too large', send(JSON.stringify({ x: 'a'.repeat(200_000) }))], ['wrong type', send('hi', { 'content-type': 'text/plain' })],
    ['no login', send(hello('2025-06-18'), { authorization: '' })],
  ];
  for (const [name, work] of cases) {
    const res = await work;
    const text = await res.text();
    assert.ok(res.status >= 400 && res.status < 500, `${name}: ${res.status} ${text.slice(0, 200)}`);
    assert.doesNotMatch(text, /node_modules|\.ts:\d|at async/, name);
  }
  assert.equal((await send(hello('2025-06-18'))).status, 200);
});
test('an unknown method and an unknown tool are JSON-RPC errors', async () => {
  const headers = { 'mcp-protocol-version': '2025-06-18' };
  const method = await read(await send('{"jsonrpc":"2.0","id":2,"method":"orders/steal"}', headers));
  assert.equal(method.error.code, -32601);
  const tool = await read(await send('{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"delete_user","arguments":{}}}', headers));
  assert.ok(tool.error || tool.result.isError);
});
test('one user calling too fast is slowed down; others are not affected', async () => {
  const fast = await app.token((await person(db)).id, 'mcp');
  const statuses: number[] = [];
  let slowed: Response | undefined;
  for (let i = 0; i < 13; i++) {
    const batch = await Promise.all(Array.from({ length: 50 }, () => send('{"hello":1}', { authorization: `Bearer ${fast}` })));
    statuses.push(...batch.map((r) => r.status));
    slowed ??= batch.find((r) => r.status === 429);
  }
  assert.equal(statuses.slice(0, 600).includes(429), false);
  assert.equal(slowed?.headers.get('retry-after'), '60');
  assert.equal((await send(hello('2025-06-18'))).status, 200);
});
