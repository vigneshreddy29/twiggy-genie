// npm run eval                      all 40 official requests, real AI, whole system
// npm run eval -- --limit 25        fewer requests
// TWIGGY_URL=https://... npm run eval   against the live site
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { PROMPT_VERSION } from '../src/agent.ts';
import { start } from './harness.ts';
import { judge, type Intent, type Run, type Verdict } from './judge.ts';

const { values: args } = parseArgs({ options: { limit: { type: 'string', default: '40' }, out: { type: 'string', default: 'evals/results' }, wait: { type: 'string', default: '20' }, parallel: { type: 'string', default: '2' }, ids: { type: 'string', default: '' } } });
const intents = (JSON.parse(readFileSync(new URL('../data/intents.json', import.meta.url), 'utf8')) as Intent[])
  .filter((i) => !args.ids || args.ids.split(',').includes(String(i.id))).slice(0, Number(args.limit));
const { stop, open, PRICES } = await start();

const pause = (seconds: number) => new Promise((done) => setTimeout(done, seconds * 1000));
async function attempt(intent: Intent) {
  const { get, say } = await open(intent.profile);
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
  const trace = events.filter((e) => e.type === 'tool').map(({ name, args, ok, summary }) => ({ name, args, ok, summary }));
  return { run, trace, ms: first.ms, toolCalls: events.filter((e) => e.type === 'tool').length, cost, model: usage[0]?.model as string };
}

interface Row extends Verdict { id: number; text: string; city: string; reply: string; toolCalls: number; ms: number; cost: number; model: string; trace?: unknown; error?: string }
const rows: Row[] = [];
const waiting = [...intents];
const runOne = async (intent: Intent) => {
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
  const row = rows.find((r) => r.id === intent.id)!;
  console.log(`${row.success ? 'PASS' : 'FAIL'} ${String(row.id).padStart(2)} ${row.city.padEnd(10)} ${row.text.slice(0, 48).padEnd(48)} ${[...row.violations, ...row.reasons].join('; ')}`);
};
// A few people ordering at once, each with their own account.
await Promise.all(Array.from({ length: Number(args.parallel) }, async () => { for (let next; (next = waiting.shift());) await runOne(next); }));
await stop();
rows.sort((a, b) => a.id - b.id);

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

Run on ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC with ${models.join(', ') || 'no model'}, prompt version ${PROMPT_VERSION}. Repeat with \`npm run eval\`.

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
