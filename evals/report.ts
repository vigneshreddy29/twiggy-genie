import { PROMPT_VERSION } from '../src/agent.ts';
import { modelCalls, PRICES } from './harness.ts';
import type { Verdict } from './judge.ts';

export interface Row extends Verdict { id: number; text: string; city: string; reply: string; toolCalls: number; ms: number; cost: number; model: string; models?: Record<string, number>[]; trace?: unknown; error?: string }

/** The report on the official requests. It only counts what is in the rows, so it can be rebuilt from the saved file without the AI. */
export function requestReport(rows: Row[], when: Date) {
  const answered = rows.filter((r) => !r.error);
  const total = (pick: (r: Row) => number) => answered.reduce((sum, r) => sum + pick(r), 0);
  const mean = (pick: (r: Row) => number) => total(pick) / (answered.length || 1);
  const times = answered.map((r) => r.ms).sort((a, b) => a - b);
  const at = (share: number) => (times[Math.max(0, Math.ceil(times.length * share) - 1)]! / 1000).toFixed(1);
  const passed = rows.filter((r) => r.success).length;
  const models = [...new Set(answered.map((r) => r.model))].filter(Boolean);
  const priced = models.length > 0 && models.every((m) => PRICES[m]);
  const summary: [string, string][] = [
    ['Requests run', `${rows.length} of 40`],
    ['Task success', `${passed}/${rows.length} (${Math.round((passed / rows.length) * 100)}%)`],
    ['Requests with a constraint violation', String(rows.filter((r) => r.violations.length).length)],
    ['Average tool calls', mean((r) => r.toolCalls).toFixed(1)],
    ['Time to full reply, mean / median / 95th percentile / slowest', times.length ? `${(mean((r) => r.ms) / 1000).toFixed(1)} s / ${at(0.5)} s / ${at(0.95)} s / ${at(1)} s` : 'none'],
    ['AI calls answered by each model', modelCalls(rows.flatMap((r) => r.models ?? []))],
    ['Cost at list price, mean per request / total', priced ? `$${mean((r) => r.cost).toFixed(5)} / $${total((r) => r.cost).toFixed(4)}` : 'unknown price'],
    ['Provider errors (counted as failures)', String(rows.length - answered.length)],
  ];
  const cell = (text: string) => text.replace(/\|/g, '/').replace(/\s+/g, ' ').trim();
  const report = `# Eval results

Run on ${when.toISOString().slice(0, 16).replace('T', ' ')} UTC with ${models.join(', ') || 'no model'}, prompt version ${PROMPT_VERSION}. Repeat with \`npm run eval\`.

| Measure | Result |
|---|---|
${summary.map(([k, v]) => `| ${k} | ${v} |`).join('\n')}

Success is judged by code from the server's real cart, preview and order, checked against the raw dataset. The AI does not grade itself. Time is measured for the first reply to each request; tool calls and cost include the turn that says yes.

| # | City | Request | Result | Why it failed |
|---|---|---|---|---|
${rows.map((r) => `| ${r.id} | ${r.city} | ${cell(r.text)} | ${r.success ? 'Pass' : '**Fail**'} | ${cell([...r.violations, ...r.reasons].join('; '))} |`).join('\n')}
`;
  return { report, summary };
}
