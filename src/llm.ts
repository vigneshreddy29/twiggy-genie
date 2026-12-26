/** Talks to any OpenAI-compatible API (Gemini, Groq and OpenRouter all offer one), so changing provider is only a setting. */
export interface ToolCall { id: string; type: 'function'; function: { name: string; arguments: string }; extra_content?: unknown }
export type Message =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string; tool_calls?: ToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string };
export interface ToolSpec { type: 'function'; function: { name: string; description: string; parameters: unknown } }
export interface Reply { text: string; toolCalls: ToolCall[]; inputTokens: number; outputTokens: number; model: string; /** The provider stopped before finishing the answer. */ cutOff?: boolean }
export type Model = (messages: Message[], tools: ToolSpec[], onText: (piece: string) => void) => Promise<Reply>;

/** `waitSeconds` is set when the provider says how soon its limit frees up. */
class ModelError extends Error {
  waitSeconds: number;
  constructor(message: string, waitSeconds: number) { super(message); this.waitSeconds = waitSeconds; }
}
/** How long a user waits in total for a per-minute limit before seeing an honest error. */
const PATIENCE_MS = 25_000;
/** A used-up model is not asked again until its limit frees up, but checked at least this often in case that changed. */
const LONGEST_REST_MS = 3_600_000;
/** "retry in 14h15m0.03s", "1m5s" or "12.5s", in seconds. */
function waitIn(text: string): number {
  const found = /retry in (?:(\d+)h)?(?:(\d+)m)?([\d.]+)s/.exec(text);
  return found ? Number(found[1] ?? 0) * 3600 + Number(found[2] ?? 0) * 60 + Number(found[3]) : NaN;
}

interface Provider { baseUrl: string; key: string; model: string; restUntil?: number; why?: unknown }
/** A model that has not started answering by then is treated as down, so the backup can take over. */
const FIRST_WORD_MS = 12_000;
const TIMEOUT_MS = 30_000;

async function stream(p: Provider, messages: Message[], tools: ToolSpec[], onText: (piece: string) => void, firstWordMs: number): Promise<Reply> {
  const quiet = new AbortController();
  const timer = setTimeout(() => quiet.abort(new Error(`${p.model} did not start answering in time`)), firstWordMs);
  const res = await fetch(`${p.baseUrl.replace(/\/$/, '')}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${p.key}` },
    body: JSON.stringify({ model: p.model, messages, tools, stream: true, stream_options: { include_usage: true }, max_tokens: 2000 }),
    signal: AbortSignal.any([quiet.signal, AbortSignal.timeout(TIMEOUT_MS)]),
  }).finally(() => clearTimeout(timer));
  if (!res.ok || !res.body) {
    const wait = res.status === 429 ? waitIn(await res.text()) : NaN;
    // These mean the key, model name or request is wrong. Waiting will not help, so the owner must be able to tell them from an outage.
    const setup = [400, 401, 403, 404].includes(res.status) ? '; check the AI settings' : '';
    throw new ModelError(`${p.model} answered ${res.status}${setup}`, wait);
  }

  const reply: Reply = { text: '', toolCalls: [], inputTokens: 0, outputTokens: 0, model: p.model };
  let finish = '';
  const read = (line: string) => {
    if (!line.startsWith('data:')) return;
    const data = line.slice(5).trim();
    if (!data || data === '[DONE]') return;
    const chunk = JSON.parse(data);
    if (chunk.usage) {
      reply.inputTokens = chunk.usage.prompt_tokens ?? 0;
      // Gemini bills hidden thinking as output but leaves it out of completion_tokens, so take it from the total.
      reply.outputTokens = Math.max(chunk.usage.completion_tokens ?? 0, (chunk.usage.total_tokens ?? 0) - reply.inputTokens);
    }
    finish = chunk.choices?.[0]?.finish_reason ?? finish;
    const delta = chunk.choices?.[0]?.delta;
    if (delta?.content) { reply.text += delta.content; onText(delta.content); }
    for (const part of delta?.tool_calls ?? []) {
      const call = (reply.toolCalls[part.index ?? reply.toolCalls.length] ??=
        { id: '', type: 'function', function: { name: '', arguments: '' } });
      if (part.id) call.id = part.id;
      if (part.function?.name) call.function.name = part.function.name;
      if (part.function?.arguments) call.function.arguments += part.function.arguments;
      // Gemini rejects the next request unless this signature is sent back unchanged.
      if (part.extra_content) call.extra_content = part.extra_content;
    }
  };
  const decoder = new TextDecoder();
  let buffer = '';
  for await (const bytes of res.body) {
    buffer += decoder.decode(bytes, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop()!;
    lines.forEach(read);
  }
  read(buffer);
  if (!finish || finish === 'length') {
    // Nothing is on screen yet, so the backup can still answer. A half-received tool call must never run.
    if (!reply.text) throw new ModelError(`${p.model} stopped before finishing`, NaN);
    return { ...reply, toolCalls: [], cutOff: true };
  }
  reply.toolCalls = reply.toolCalls.filter(Boolean);
  reply.toolCalls.forEach((c, i) => { c.id ||= `call_${Date.now()}_${i}`; });
  return reply;
}

/** Reads LLM_* and LLM_BACKUP_*. The backup shares the main address and key unless it has its own. Undefined when no key is set. */
export function modelFromEnv(env = process.env, firstWordMs = FIRST_WORD_MS): Model | undefined {
  const providers = ['LLM', 'LLM_BACKUP'].flatMap((name): Provider[] => {
    const [baseUrl, key, model] = [env[`${name}_BASE_URL`] || env.LLM_BASE_URL, env[`${name}_API_KEY`] || env.LLM_API_KEY, env[`${name}_MODEL`]];
    return baseUrl && key && model ? [{ baseUrl, key, model }] : [];
  });
  if (!providers.length) return undefined;
  return async (messages, tools, onText) => {
    const giveUpAt = Date.now() + PATIENCE_MS;
    let repeated = false;
    for (;;) {
      const awake = providers.filter((p) => (p.restUntil ?? 0) <= Date.now());
      let stalled = false;
      let last: unknown;
      let freeAt = Infinity;
      for (const provider of providers) {
        if ((provider.restUntil ?? 0) > Date.now()) { last ??= provider.why; continue; }
        let started = false;
        try {
          return await stream(provider, messages, tools, (piece) => { started = true; onText(piece); }, firstWordMs);
        } catch (error) {
          console.error('model call failed:', error instanceof Error ? error.message : 'unknown');
          if (started) throw error; // Half an answer is already on screen; a second model would repeat it.
          last = error;
          stalled = !(error instanceof ModelError);
          if (!(error instanceof ModelError) || !(error.waitSeconds >= 0)) continue;
          const wait = error.waitSeconds * 1000 + 300;
          if (wait > PATIENCE_MS) { provider.restUntil = Date.now() + Math.min(wait, LONGEST_REST_MS); provider.why = error; }
          freeAt = Math.min(freeAt, Date.now() + wait);
        }
      }
      // Now and then a call never answers although the next one does. With no other model to turn to, try once more.
      if (stalled && awake.length === 1 && !repeated) { repeated = true; continue; }
      // Every model refused. If one says it is free again soon, wait for it, but never past the user's patience.
      if (freeAt > giveUpAt) throw last;
      await new Promise((done) => setTimeout(done, Math.max(0, freeAt - Date.now())));
    }
  };
}
