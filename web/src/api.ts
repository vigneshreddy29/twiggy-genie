/** The screens hold no rules of their own. Prices, checks and statuses are shown exactly as the server sends them. */
export class ApiError extends Error {
  code: string; hint?: string; details: any;
  constructor(body: any) { super(body.message); this.code = body.code; this.hint = body.hint; this.details = body; }
  /** The server says the person may agree to empty the cart first. */
  get offersNewCart() { return Boolean(this.hint?.includes('start_new_cart')); }
}
const OFFLINE = { code: 'OFFLINE', message: 'No connection to Twiggy. Check your internet and try again. Your cart is saved.' };

export async function api<T = any>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, { method, headers: { ...(body !== undefined && { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch { throw new ApiError(OFFLINE); }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(data?.error ?? { code: 'UNAVAILABLE', message: 'Twiggy did not answer. Wait a moment and try again.' });
  return data;
}

/** Waits for an answer that is still being written on the server, and returns the saved chat. Gives up after about 90 seconds. */
export async function savedChat(): Promise<any> {
  for (let tries = 0; ; tries++) {
    const chat = await api('GET', '/chat').catch((e) => { if (e.code !== 'OFFLINE' || tries > 45) throw e; return null; });
    if (chat && (!chat.answering || tries > 45)) return chat;
    await new Promise((done) => setTimeout(done, 2000));
  }
}

/** Reads Genie's reply piece by piece as it is written. */
export async function talk(message: string, onEvent: (event: any) => void): Promise<void> {
  let res: Response;
  try { res = await fetch('/api/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ message }) }); } catch { throw new ApiError(OFFLINE); }
  if (!res.ok || !res.body) throw new ApiError((await res.json().catch(() => null))?.error ?? OFFLINE);
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let waiting = ''; let finished = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      waiting += value;
      const parts = waiting.split('\n\n');
      waiting = parts.pop()!;
      for (const part of parts) { const event = JSON.parse(part.slice(6)); finished ||= event.type === 'done' || event.type === 'error'; onEvent(event); }
    }
  } catch { /* handled below: the answer stopped early */ }
  if (!finished) throw new ApiError({ code: 'ANSWER_CUT', turn: Number(res.headers.get('x-turn')), message: 'The connection broke while Genie was answering. Your cart is saved; check it before asking again.' });
}

export const rupees = (n: number) => `₹${n.toLocaleString('en-IN')}`;
export const nice = (word: string) => word.replace(/_/g, ' ');
export const DIETS: Record<string, string> = { nonveg: 'Eats everything', eggetarian: 'Vegetarian with egg', veg: 'Vegetarian', jain: 'Jain' };
