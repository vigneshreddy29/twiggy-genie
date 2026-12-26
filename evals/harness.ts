import type { AddressInfo } from 'node:net';
import { createApp } from '../src/app.ts';
import { openDb } from '../src/db.ts';
import { modelFromEnv } from '../src/llm.ts';

/** US dollars per million tokens, from Google's price page on 26 December 2026. */
export const PRICES: Record<string, [input: number, output: number]> = {
  'gemini-3.5-flash-lite': [0.3, 2.5], 'gemini-3.1-flash-lite': [0.25, 1.5], 'gemini-3.6-flash': [0.75, 3.75], 'gemini-3.8-flash': [0.75, 3.75],
};
/** How many AI calls each model answered, for a report that shows when the backup stepped in. */
export function modelCalls(all: (Record<string, number> | undefined)[]): string {
  const total: Record<string, number> = {};
  for (const one of all) for (const [name, n] of Object.entries(one ?? {})) total[name] = (total[name] ?? 0) + n;
  return Object.entries(total).map(([name, n]) => `${name} ${n}`).join(', ') || 'none';
}
export interface Turn { events: any[]; text: string; ms: number }

/** Starts a private server with an empty database, or uses the live site when TWIGGY_URL is set. Users are always new and made up. */
export async function start() {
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
  const json = { 'content-type': 'application/json' };
  const open = async (profile: object) => {
    // Genie takes a yes only from a person's own login, so each made-up customer signs in as a guest, like anyone on the site.
    const guest = () => fetch(`${base}/api/guest`, { method: 'POST', headers: json, body: JSON.stringify({ budget: 500, ...profile }) });
    let res = await guest();
    if (res.status === 429) { await new Promise((ready) => setTimeout(ready, Number(res.headers.get('retry-after') ?? 60) * 1000)); res = await guest(); }
    const cookie = res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
    if (!res.ok || !cookie) throw new Error(`Could not start a guest: ${res.status}`);
    const headers = { ...json, cookie };
    const get = async (path: string): Promise<any> => (await fetch(`${base}/api${path}`, { headers })).json();
    const say = async (message: string): Promise<Turn> => {
      const began = Date.now();
      const reply = await fetch(`${base}/api/chat`, { method: 'POST', headers, body: JSON.stringify({ message }) });
      const body = await reply.text();
      if (!reply.ok) throw new Error(body);
      const events = body.split('\n\n').filter(Boolean).map((line) => JSON.parse(line.slice(6)));
      const failed = events.find((e) => e.type === 'error');
      if (failed) throw new Error(failed.message);
      // A plain search is not the AI's work, so it must never count as a pass.
      if (events.some((e) => e.type === 'fallback')) throw new Error('The AI was unavailable, so Genie used a plain search.');
      return { events, text: events.filter((e) => e.type === 'text').map((e) => e.text).join(''), ms: Date.now() - began };
    };
    return { get, say };
  };
  return { stop, open, PRICES };
}
