/** Talks to any OpenAI-compatible API (Gemini, Groq and OpenRouter all offer one), so changing provider is only a setting. */
export interface ToolCall { id: string; type: 'function'; function: { name: string; arguments: string }; extra_content?: unknown }
export type Message =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string; tool_calls?: ToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string };
export interface ToolSpec { type: 'function'; function: { name: string; description: string; parameters: unknown } }
export interface Reply { text: string; toolCalls: ToolCall[]; inputTokens: number; outputTokens: number; model: string }
export type Model = (messages: Message[], tools: ToolSpec[], onText: (piece: string) => void) => Promise<Reply>;

interface Provider { baseUrl: string; key: string; model: string }
const TIMEOUT_MS = 30_000;

async function stream(p: Provider, messages: Message[], tools: ToolSpec[], onText: (piece: string) => void): Promise<Reply> {
  const res = await fetch(`${p.baseUrl.replace(/\/$/, '')}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${p.key}` },
    body: JSON.stringify({ model: p.model, messages, tools, stream: true, stream_options: { include_usage: true } }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok || !res.body) throw new Error(`${p.model} answered ${res.status}`);

  const reply: Reply = { text: '', toolCalls: [], inputTokens: 0, outputTokens: 0, model: p.model };
  const read = (line: string) => {
    if (!line.startsWith('data:')) return;
    const data = line.slice(5).trim();
    if (!data || data === '[DONE]') return;
    const chunk = JSON.parse(data);
    if (chunk.usage) {
      reply.inputTokens = chunk.usage.prompt_tokens ?? 0;
      reply.outputTokens = chunk.usage.completion_tokens ?? 0;
    }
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
  reply.toolCalls = reply.toolCalls.filter(Boolean);
  reply.toolCalls.forEach((c, i) => { c.id ||= `call_${Date.now()}_${i}`; });
  return reply;
}

/** Reads LLM_* and LLM_BACKUP_*. The backup shares the main address and key unless it has its own. Undefined when no key is set. */
export function modelFromEnv(env = process.env): Model | undefined {
  const providers = ['LLM', 'LLM_BACKUP'].flatMap((name): Provider[] => {
    const [baseUrl, key, model] = [env[`${name}_BASE_URL`] || env.LLM_BASE_URL, env[`${name}_API_KEY`] || env.LLM_API_KEY, env[`${name}_MODEL`]];
    return baseUrl && key && model ? [{ baseUrl, key, model }] : [];
  });
  if (!providers.length) return undefined;
  return async (messages, tools, onText) => {
    let last: unknown;
    for (const provider of providers) {
      let started = false;
      try {
        return await stream(provider, messages, tools, (piece) => { started = true; onText(piece); });
      } catch (error) {
        console.error('model call failed:', error instanceof Error ? error.message : error);
        last = error;
        if (started) break; // Half an answer is already on screen; a second model would repeat it.
      }
    }
    throw last;
  };
}
