// npm run check:mcp   Drives the official MCP Inspector, an independent client, through all eight tools and saves a redacted trace.
// INSPECTOR is the path of its command-line file. TWIGGY_URL tests the live site instead of a private local server.
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { createApp } from '../src/app.ts';
import { openDb } from '../src/db.ts';

const inspector = process.env.INSPECTOR;
if (!inspector) { console.error('Set INSPECTOR to the path of the MCP Inspector command-line file. See docs/MCP.md.'); process.exit(1); }
let base = process.env.TWIGGY_URL?.replace(/\/$/, '');
let stop = async () => {};
if (!base) {
  const db = await openDb('');
  const server = createApp(db).listen(0);
  await new Promise((ready) => server.once('listening', ready));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  stop = async () => { server.closeAllConnections(); server.close(); await db.close(); };
}
const profile = { diet: 'veg', allergens: ['gluten'], city: 'Bengaluru', budget: 500 };
const res = await fetch(`${base}/api/eval/token`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(profile) });
const { token } = (await res.json()) as { token: string };

const run = (args: string[]) => new Promise<{ out: string; code: number | null }>((done) => {
  const child = spawn(process.execPath, [inspector, '--cli', `${base}/mcp`, '--transport', 'http', '--header', `Authorization: Bearer ${token}`, ...args], { timeout: 30_000 });
  let out = '';
  let notes = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { notes += d; }); // Inspector repeats a refusal here in its own words.
  child.on('close', (code) => done({ out: out || notes, code }));
});
const version = await run(['--version']);
const rows: { step: string; call: string; ok: boolean; result: string }[] = [];
let failed = false;
const hide = (text: string) => text.split(token).join('[token]').replace(/cnf_[\w-]+/g, 'cnf_[hidden]').replace(/\s+/g, ' ');
const check = (step: string, call: string, ok: boolean, result: string) => {
  rows.push({ step, call: hide(call), ok, result: hide(result).slice(0, 260) });
  failed ||= !ok;
  console.log(ok ? 'PASS' : 'FAIL', step, '|', hide(result).slice(0, ok ? 110 : 600));
};
/** `expected` is an error code when the call must be refused. */
async function tool(step: string, name: string, args: Record<string, string> = {}, expected?: string): Promise<any> {
  const { out } = await run(['--method', 'tools/call', '--tool-name', name, ...Object.entries(args).flatMap(([k, v]) => ['--tool-arg', `${k}=${v}`])]);
  let reply: any;
  try { reply = JSON.parse(out); } catch { check(step, name, false, out); return {}; }
  const text = reply.content?.[0]?.text ?? '';
  const refused = reply.isError ? JSON.parse(text).error?.code : undefined;
  check(step, `${name} ${JSON.stringify(args)}`, refused === expected, refused ? `Refused: ${refused}. ${JSON.parse(text).error.message}` : JSON.stringify(reply.structuredContent));
  return reply.structuredContent ?? {};
}

const list = await run(['--method', 'tools/list']);
const names = (() => { try { return JSON.parse(list.out).tools.map((t: { name: string }) => t.name) as string[]; } catch { return []; } })();
check('Lists exactly eight tools', 'tools/list', names.length === 8, names.join(', ') || list.out);
await tool('Search', 'search_restaurants', { query: 'idli', max_price: '300' });
await tool('Menu', 'get_menu', { restaurant_id: 'R001' });
await tool('A dish with the user\'s allergen is refused', 'add_to_cart', { dish_id: 'D0003' }, 'ALLERGEN_BLOCKED');
await tool('A meat dish is refused for a vegetarian', 'add_to_cart', { dish_id: 'D0002' }, 'DIET_BLOCKED');
await tool('Add two of an allowed dish', 'add_to_cart', { dish_id: 'D0005', quantity: '2' });
await tool('View cart', 'view_cart');
await tool('Ordering with an invented confirmation is refused', 'place_order', { confirmation_id: 'cnf_made_up' }, 'CONFIRMATION_INVALID');
const { confirmation_id } = await tool('Preview', 'preview_order');
const { order_id } = await tool('Place order', 'place_order', { confirmation_id });
await tool('Using the same confirmation again is refused', 'place_order', { confirmation_id }, 'CONFIRMATION_USED');
await tool('Track', 'track_order', { order_id });
await tool('Cancel', 'cancel_order', { order_id });
await stop();

const cell = (t: string) => t.replace(/\|/g, '/');
writeFileSync('docs/mcp-trace.md', `# Trace from an independent MCP client

MCP Inspector ${version.out.trim()} against ${process.env.TWIGGY_URL ? base : 'a local server'}, ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC. The user is made up: vegetarian, allergic to gluten. Tokens and confirmation ids are hidden and long results are cut. Repeat with \`npm run check:mcp\`; see [MCP.md](MCP.md).

| Step | Call | As expected | Result |
|---|---|---|---|
${rows.map((r) => `| ${r.step} | \`${cell(r.call)}\` | ${r.ok ? 'Yes' : '**No**'} | \`${cell(r.result).replace(/`/g, "'")}\` |`).join('\n')}
`);
process.exit(failed ? 1 : 0);
