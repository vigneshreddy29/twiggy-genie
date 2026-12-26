import type { AddressInfo } from 'node:net';
import { createApp } from '../src/app.ts';
import { openDb } from '../src/db.ts';
import { modelFromEnv } from '../src/llm.ts';

/** US dollars per million tokens, from Google's price page on 26 December 2026. */
const PRICES: Record<string, [input: number, output: number]> = {
  'gemini-3.5-flash-lite': [0.3, 2.5], 'gemini-3.1-flash-lite': [0.25, 1.5], 'gemini-3.6-flash': [0.75, 3.75], 'gemini-3.8-flash': [0.75, 3.75],
};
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
    const res = await fetch(`${base}/api/eval/token`, { method: 'POST', headers: json, body: JSON.stringify({ budget: 500, ...profile }) });
    const headers = { ...json, authorization: `Bearer ${((await res.json()) as { token: string }).token}` };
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
