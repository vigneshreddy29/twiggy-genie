// npm run test:e2e                 every browser script
// npm run test:e2e -- ordering     only scripts whose name contains a word
//
// Starts a private copy of the app on a free port with an empty in-memory database, so the development and live databases are
// never opened. The AI is scripted. Needs playwright-cli and Bash (on Windows, the one that comes with Git).
// Each result on screen is checked again here: against the database, the API's own answers and the official data files.
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { createApp } from '../src/app.ts';
import { openDb } from '../src/db.ts';
import type { Model } from '../src/llm.ts';
import { issueToken } from '../src/users.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const official = (file: string) => JSON.parse(readFileSync(new URL(`../data/${file}`, import.meta.url), 'utf8')) as any[];
const dishes = new Map(official('dishes.json').map((d) => [d.id, d]));
const restaurants = new Map(official('restaurants.json').map((r) => [r.id, r]));

function findBash(): string {
  if (process.platform !== 'win32') return 'bash';
  // Plain "bash" on Windows can mean WSL, which cannot see this server or playwright-cli.
  const git = resolve(execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim(), '../../../bin/bash.exe');
  if (!existsSync(git)) throw new Error('Git Bash was not found. Install Git for Windows.');
  return git;
}

/** While held, the saved chat does not load: a slow connection, or a server that is just waking up. */
let held = Promise.resolve(); let release = () => {};

/** Follows the same tools as the real AI: search, add the best match, preview. It is never offered place_order. */
const scripted: Model = async (messages, tools, onText) => {
  if (tools.some((t) => t.function.name === 'place_order')) throw new Error('the AI was offered place_order');
  const reply = (text: string, call?: [string, object]) => {
    if (text) onText(text);
    return { text, inputTokens: 0, outputTokens: 0, model: 'scripted', toolCalls: call ? [{ id: `c${messages.length}`, type: 'function' as const, function: { name: call[0], arguments: JSON.stringify(call[1]) } }] : [] };
  };
  const last = messages.at(-1)!;
  const asked = String(messages.findLast((m) => m.role === 'user')!.content);
  if (/late/i.test(asked)) {
    if (last.role !== 'user') return reply('The late answer is complete.');
    await held; await new Promise((r) => setTimeout(r, 1000));
    return reply('', ['view_cart', {}]);
  }
  if (/slow/i.test(asked)) {
    if (last.role === 'user') return reply('', ['view_cart', {}]);
    await new Promise((r) => setTimeout(r, 7000));
    return reply('The slow answer is complete.');
  }
  if (/tiny/i.test(asked)) return last.role === 'user' ? reply('', ['search_restaurants', { query: 'idli sambar', max_price: 60, max_eta_minutes: 60 }]) : reply('Nothing costs that little.');
  if (last.role === 'user') return /spicy/i.test(asked) ? reply('', ['search_restaurants', { min_spice: 3 }]) : reply('', ['search_restaurants', { query: 'idli sambar' }]);
  if (/spicy/i.test(asked)) return reply('Here are some spicy dishes.');
  const best = JSON.parse(String(last.content)).best_match?.dish_id;
  return best ? reply('', ['add_to_cart', { dish_id: best }]) : reply('', ['preview_order', {}]);
};

if (!existsSync(join(here, '../dist/index.html'))) throw new Error('Build the screens first: npm run build');
const run = randomBytes(8).toString('hex');
const temp = mkdtempSync(join(tmpdir(), 'twiggy-e2e-')); // Screenshots and browser logs stay out of the project.
const db = await openDb(''); // Empty text means in memory, whatever DATABASE_URL says.
const count = async (table: 'users' | 'orders' | 'receipts' | 'tokens') => (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`))[0]!.n;

let failures = 0;
const check = (ok: boolean, what: string, saw?: unknown) => { console.log(`${ok ? 'PASS' : 'FAIL'}  [database] ${what}${ok || saw === undefined ? '' : ` (saw ${JSON.stringify(saw)})`}`); if (!ok) failures++; };

const site = express();
site.get('/__e2e', (_req, res) => { res.json({ run }); });
site.get('/__e2e/orders', async (_req, res) => { res.json({ orders: await count('orders') }); });
site.get('/__e2e/preference', async (_req, res) => { res.json((await db.query(`SELECT level, value FROM constraints WHERE type='taste' AND state='active'`))[0] ?? {}); });
// An outside assistant, connected to the account now in the browser, says yes through the real chat address.
site.get('/__e2e/assistant-yes', async (_req, res) => {
  const [user] = await db.query<{ id: string }>('SELECT id FROM users');
  const reply = await fetch(`${base}/api/chat`, { method: 'POST', body: JSON.stringify({ message: 'yes' }),
    headers: { 'content-type': 'application/json', authorization: `Bearer ${await issueToken(db, user!.id, 'mcp')}` } });
  const body = await reply.json().catch(() => null) as any;
  res.json({ status: reply.status, code: body?.error?.code ?? null, orders: await count('orders') });
});
// Time passes for the newest order.
site.get('/__e2e/age/:seconds', async (req, res) => {
  await db.query(`UPDATE orders SET placed_at = placed_at - $1 * interval '1 second'`, [Number(req.params.seconds)]);
  res.json({ ok: true });
});
// Breaks open connections the way a lost network does, and counts what the page asked for.
const open = { chat: new Set<express.Response>(), news: new Set<express.Response>() };
let polls = 0;
let groupPolls = 0;
site.get('/__e2e/group-polls', (_req, res) => { res.json({ polls: groupPolls }); groupPolls = 0; }); // since it was last read
site.get('/__e2e/drop/:what', (req, res) => { const list = [...open[req.params.what as keyof typeof open]]; for (const r of list) r.destroy(); res.json({ broken: list.length }); });
site.get('/__e2e/hold', (_req, res) => { held = new Promise((done) => { release = done; }); res.json({ held: true }); });
site.get('/__e2e/release', (_req, res) => { release(); res.json({ held: false }); });
site.get('/__e2e/news', (_req, res) => { res.json({ open: open.news.size }); });
site.get('/__e2e/polls', (_req, res) => { res.json({ polls }); polls = 0; }); // since it was last read
site.use((req, res, next) => {
  const list = req.path === '/api/orders/events' ? open.news : req.path === '/api/chat' && req.method === 'POST' ? open.chat : undefined;
  if (list) { list.add(res); res.on('close', () => list.delete(res)); }
  if (req.path === '/api/chat' && req.method === 'GET') return void held.then(() => next());
  if (req.path === '/api/orders/latest') polls++;
  if (req.method === 'GET' && /^\/api\/(?:groups|join\/)/.test(req.path)) groupPolls++;
  next();
});
site.use(createApp(db, scripted));
const server = site.listen(0, '127.0.0.1');
await new Promise((ready) => server.once('listening', ready));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

/** The one order a script placed: on the page, in the database and in the official data. */
async function oneOrder(output: string, consent: string, allergy: string | null) {
  const shown = /PAGE_ORDER (ORD_\w+)/.exec(output)?.[1];
  const orders = await db.query<any>('SELECT o.*, u.allergens, u.city, u.email FROM orders o JOIN users u ON u.id=o.user_id');
  check(orders.length === 1 && orders[0].id === shown, 'one order, with the number shown on the page', { shown, saved: orders.map((o) => o.id) });
  if (orders.length !== 1) return;
  const [order] = orders;
  check(await count('users') === 1 && order.email === null, 'one new made-up guest, and the order is theirs');
  check(order.consent === consent, `approval recorded as ${consent}`, order.consent);
  const items = await db.query<any>('SELECT * FROM order_items WHERE order_id=$1', [order.id]);
  const sum = items.reduce((n, i) => n + dishes.get(i.dish_id).price * i.quantity, 0);
  check(items.length > 0 && order.total === sum, 'the total equals the official prices', { total: order.total, sum });
  check(items.every((i) => dishes.get(i.dish_id).restaurant_id === order.restaurant_id) && restaurants.get(order.restaurant_id).is_open && restaurants.get(order.restaurant_id).city === order.city, 'every dish is from one open restaurant in the guest\'s city');
  if (allergy) check(order.allergens.includes(allergy) && items.every((i) => !dishes.get(i.dish_id).allergens.includes(allergy)), `the ${allergy} allergy was saved, and no dish ordered lists it`);
  const receipts = await db.query<any>(`SELECT order_id FROM receipts WHERE outcome='committed'`);
  check(receipts.length === 1 && receipts[0].order_id === order.id, 'one receipt, for this order', receipts);
}

/** The same refusals the lab shows, sent straight to the API by a new user, then looked up in the database. */
async function refusals() {
  check(await count('users') === 0 && await count('orders') === 0, 'the lab left no users or orders behind');
  const send = async (path: string, body: object, token?: string) => {
    const res = await fetch(base + path, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) } });
    return { status: res.status, body: await res.json() as any };
  };
  const { token } = (await send('/api/eval/token', { diet: 'veg', allergens: ['gluten'], city: 'Bengaluru', budget: 500 })).body;
  const cart = async () => JSON.stringify(await db.query('SELECT dish_id, quantity FROM cart_items'));
  const attempt = async (what: string, code: string, path: string, body: object) => {
    const before = [await cart(), await count('orders')].join();
    const reply = await send(path, body, token);
    const after = [await cart(), await count('orders')].join();
    check(reply.body.error?.code === code && before === after, `${what}: refused with ${code}, cart and orders unchanged`, { code: reply.body.error?.code, before, after });
  };
  const closed = [...restaurants.values()].find((r) => !r.is_open && r.city === 'Bengaluru');
  const closedDish = closed && [...dishes.values()].find((d) => d.restaurant_id === closed.id && d.veg_type === 'veg' && !d.allergens.includes('gluten'));
  await attempt('an allergic dish', 'ALLERGEN_BLOCKED', '/api/cart', { dish_id: 'D0003' });
  await attempt('a meat dish for a vegetarian', 'DIET_BLOCKED', '/api/cart', { dish_id: 'D0002' });
  if (closedDish) await attempt('a closed restaurant', 'RESTAURANT_CLOSED', '/api/cart', { dish_id: closedDish.id });
  await send('/api/cart', { dish_id: 'D0005', max_total: 300 }, token);
  await attempt('going over a stated limit', 'OVER_SPENDING_LIMIT', '/api/cart', { dish_id: 'D0005' });
  await attempt('an invented confirmation', 'CONFIRMATION_INVALID', '/api/orders', { confirmation_id: 'cnf_invented' });
  const { confirmation_id } = (await send('/api/orders/preview', {}, token)).body;
  await send('/api/cart', { dish_id: 'D0005', quantity: 1, mode: 'set' }, token);
  await attempt('an old confirmation after an edit', 'CART_CHANGED', '/api/orders', { confirmation_id });
}

const SCRIPTS: Record<string, (output: string) => Promise<void>> = {
  'ordering-flow': (out) => oneOrder(out, 'user_button_in_app', 'peanut'),
  'refusal-path': refusals,
  'genie-consent': (out) => oneOrder(out, 'user_reply_in_genie', null),
  'usual-and-tracking': (out) => oneOrder(out, 'user_reply_in_genie', null),
  'reload-and-limits': (out) => oneOrder(out, 'user_button_in_app', 'peanut'),
  'group-order': async (out) => {
    await oneOrder(out, 'user_button_in_app', null);
    const [group] = await db.query<any>('SELECT o.assignments, m.allergens, m.picks FROM orders o, group_members m WHERE NOT m.is_host');
    const bala = (group?.assignments ?? []).filter((a: any) => a.name === 'Bala');
    check(bala.length === 1 && bala[0].dish_id === group.picks[0].dish_id && bala[0].quantity === 1, 'the friend gets exactly the dish they chose', bala);
    check(group?.allergens.includes('gluten') && !dishes.get(bala[0]?.dish_id)?.allergens.includes('gluten'), 'the friend\'s gluten allergy was saved, and their dish does not list it');
  },
};
const wanted = Object.entries(SCRIPTS).filter(([name]) => !process.argv[2] || name.includes(process.argv[2]));
if (!wanted.length) throw new Error(`No script is called ${process.argv[2]}.`);
const bash = findBash();
console.log(`Private server ${base}, in-memory database, run ${run}`);
try {
  for (const [name, verify] of wanted) {
    console.log(`\n--- ${name}`);
    if (await count('users')) throw new Error('The database should be empty before a script.');
    let output = '';
    const code = await new Promise<number | null>((done, broken) => {
      const child = spawn(bash, [`${here.replace(/\\/g, '/')}${name}.sh`], { cwd: temp, stdio: ['ignore', 'pipe', 'inherit'],
        env: { ...process.env, BASE: base, E2E_RUN: run, SHOTS: temp.replace(/\\/g, '/'), PLAYWRIGHT_CLI_SESSION: `twiggy-${run}` } });
      child.stdout.on('data', (part) => { output += part; process.stdout.write(part); });
      child.on('error', broken); child.on('close', done);
    });
    if (code !== 0) failures++;
    await verify(output);
    // Removes exactly the users this script made. Their carts, orders, chats, tokens and receipts go with them.
    for (const { id } of await db.query<{ id: string }>('SELECT id FROM users')) await db.query('DELETE FROM users WHERE id=$1', [id]);
    const left = await Promise.all((['users', 'orders', 'receipts', 'tokens'] as const).map(count));
    check(left.every((n) => n === 0), 'everything the script made was removed', left);
  }
} finally {
  server.closeAllConnections(); server.close(); await db.close();
}
console.log(failures ? `\nFAILED: ${failures}. Screenshots and browser logs: ${temp}` : '\nAll browser scripts passed.');
if (!failures) rmSync(temp, { recursive: true, force: true, maxRetries: 5 });
process.exit(failures ? 1 : 0);
