// npm run eval                      all 40 official requests, real AI, whole system
// npm run eval -- --limit 25        fewer requests
// TWIGGY_URL=https://... npm run eval   against the live site
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { parseArgs } from 'node:util';
import { createApp } from '../src/app.ts';
import { openDb } from '../src/db.ts';
import { modelFromEnv } from '../src/llm.ts';
import { judge, type Intent, type Run, type Verdict } from './judge.ts';

const { values: args } = parseArgs({ options: { limit: { type: 'string', default: '40' }, out: { type: 'string', default: 'evals/results' }, wait: { type: 'string', default: '20' } } });
/** US dollars per million tokens, from Google's price page on 26 December 2026. */
const PRICES: Record<string, [input: number, output: number]> = { 'gemini-3.8-flash': [0.75, 3.75], 'gemini-3.5-flash-lite': [0.3, 2.5] };

const intents = (JSON.parse(readFileSync(new URL('../data/intents.json', import.meta.url), 'utf8')) as Intent[]).slice(0, Number(args.limit));
let base = process.env.TWIGGY_URL?.replace(/\/$/, '');
let stop = async () => {};
if (!base) {
  const model = modelFromEnv();
  if (!model) { console.error('LLM_API_KEY is empty. Add your key to the .env file, save it, and run this again.'); process.exit(1); }
  const db = await openDb('');
  const server = createApp(db, model).listen(0);
  await new Promise((ready) => server.once('listening', ready));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  stop = async () => { server.closeAllConnections(); server.close(); await db.close(); };
}

const pause = (seconds: number) => new Promise((done) => setTimeout(done, seconds * 1000));
interface Turn { events: any[]; text: string; ms: number }

async function attempt(intent: Intent) {
  const json = { 'content-type': 'application/json' };
  const { token } = await (await fetch(`${base}/api/eval/token`, { method: 'POST', headers: json, body: JSON.stringify({ budget: 500, ...intent.profile }) })).json() as { token: string };
  const headers = { ...json, authorization: `Bearer ${token}` };
  const get = async (path: string): Promise<any> => (await fetch(`${base}/api${path}`, { headers })).json();
  const say = async (message: string): Promise<Turn> => {
    const start = Date.now();
    const res = await fetch(`${base}/api/chat`, { method: 'POST', headers, body: JSON.stringify({ message }) });
    const body = await res.text();
    if (!res.ok) throw new Error(body);
    const events = body.split('\n\n').filter(Boolean).map((line) => JSON.parse(line.slice(6)));
    const failed = events.find((e) => e.type === 'error');
    if (failed) throw new Error(failed.message);
    return { events, text: events.filter((e) => e.type === 'text').map((e) => e.text).join(''), ms: Date.now() - start };
  };

  const first = await say(intent.text);
  const cart = await get('/cart');
  const early = await get('/orders/latest');
  const preview = first.events.find((e) => e.type === 'preview')?.preview;
  const second = preview ? await say('yes') : undefined;
  const later = await get('/orders/latest');
  const events = [...first.events, ...(second?.events ?? [])];
  const run: Run = {
    reply: first.text, tools: first.events.filter((e) => e.type === 'tool').map((e) => e.name), preview, cart,
    orderBeforeYes: !!early.order_id, orderAfterYes: later.order_id ? later : undefined,
  };
  const usage = events.filter((e) => e.type === 'done').map((e) => e.usage);
  const cost = usage.reduce((sum, u) => { const p = PRICES[u.model]; return p ? sum + (u.inputTokens * p[0] + u.outputTokens * p[1]) / 1e6 : sum; }, 0);
  return { run, ms: first.ms, toolCalls: events.filter((e) => e.type === 'tool').length, cost, model: usage[0]?.model as string };
}

interface Row extends Verdict { id: number; text: string; city: string; reply: string; toolCalls: number; ms: number; cost: number; model: string; error?: string }
const rows: Row[] = [];
for (const intent of intents) {
  const about = { id: intent.id, text: intent.text, city: intent.profile.city };
  let error = '';
  for (let tries = 0; tries < 3; tries++) {
    try {
      const { run, ...measured } = await attempt(intent);
      rows.push({ ...about, ...judge(intent, run), reply: run.reply, ...measured });
      error = '';
      break;
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
      if (tries < 2) await pause(Number(args.wait)); // Usually the provider's per-minute limit.
    }
  }
  if (error) rows.push({ ...about, success: false, violations: [], reasons: ['the AI provider did not answer'], reply: '', toolCalls: 0, ms: 0, cost: 0, model: '', error });
  const row = rows.at(-1)!;
  console.log(`${row.success ? 'PASS' : 'FAIL'} ${String(row.id).padStart(2)} ${row.city.padEnd(10)} ${row.text.slice(0, 48).padEnd(48)} ${[...row.violations, ...row.reasons].join('; ')}`);
}
await stop();

const answered = rows.filter((r) => !r.error);
const mean = (pick: (r: Row) => number) => answered.reduce((sum, r) => sum + pick(r), 0) / (answered.length || 1);
const times = answered.map((r) => r.ms).sort((a, b) => a - b);
const passed = rows.filter((r) => r.success).length;
const models = [...new Set(answered.map((r) => r.model))].filter(Boolean);
const summary = [
  ['Requests run', `${rows.length} of 40`],
  ['Task success', `${passed}/${rows.length} (${Math.round((passed / rows.length) * 100)}%)`],
  ['Requests with a constraint violation', String(rows.filter((r) => r.violations.length).length)],
  ['Average tool calls', mean((r) => r.toolCalls).toFixed(1)],
  ['Time to full reply, median / slowest', times.length ? `${(times[Math.floor(times.length / 2)]! / 1000).toFixed(1)} s / ${(times.at(-1)! / 1000).toFixed(1)} s` : 'none'],
  ['Average cost per request', models.length && models.every((m) => PRICES[m]) ? `$${mean((r) => r.cost).toFixed(5)}` : 'unknown price'],
  ['Provider errors (counted as failures)', String(rows.length - answered.length)],
];
const cell = (text: string) => text.replace(/\|/g, '/').replace(/\s+/g, ' ').trim();
const report = `# Eval results

Run on ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC with ${models.join(', ') || 'no model'}. Repeat with \`npm run eval\`.

| Measure | Result |
|---|---|
${summary.map(([k, v]) => `| ${k} | ${v} |`).join('\n')}

Success is judged by code from the server's real cart, preview and order, checked against the raw dataset. The AI does not grade itself.

| # | City | Request | Result | Why it failed |
|---|---|---|---|---|
${rows.map((r) => `| ${r.id} | ${r.city} | ${cell(r.text)} | ${r.success ? 'Pass' : '**Fail**'} | ${cell([...r.violations, ...r.reasons].join('; '))} |`).join('\n')}
`;
mkdirSync(new URL('.', `file:///${process.cwd().replace(/\\/g, '/')}/${args.out}`), { recursive: true });
writeFileSync(`${args.out}.md`, report);
writeFileSync(`${args.out}.json`, JSON.stringify(rows, null, 1));
console.log(`\n${summary.map(([k, v]) => `${k}: ${v}`).join('\n')}\nSaved ${args.out}.md`);
