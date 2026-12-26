// npm run eval                      all 40 official requests, real AI, whole system
// npm run eval -- --limit 25        fewer requests
// TWIGGY_URL=https://... npm run eval   against the live site
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { start } from './harness.ts';
import { requestReport, type Row } from './report.ts';
import { judge, type Intent, type Run } from './judge.ts';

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
  return { run, trace, ms: first.ms, toolCalls: events.filter((e) => e.type === 'tool').length, cost, model: usage[0]?.model as string, models: usage.map((u) => u.models as Record<string, number>) };
}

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

const { report, summary } = requestReport(rows, new Date());
mkdirSync(new URL('.', `file:///${process.cwd().replace(/\\/g, '/')}/${args.out}`), { recursive: true });
writeFileSync(`${args.out}.md`, report);
writeFileSync(`${args.out}.json`, JSON.stringify(rows, null, 1));
console.log(`\n${summary.map(([k, v]) => `${k}: ${v}`).join('\n')}\nSaved ${args.out}.md`);
