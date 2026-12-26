import { useEffect, useRef, useState } from 'react';
import { DishArt } from './Art.tsx';
import { ApiError, talk } from './api.ts';
import { asError, Dish, Problem } from './parts.tsx';

export interface Line { who: 'you' | 'genie' | 'news'; text: string; tools?: any[]; options?: { dishes: any[]; why_first: string[] }; fallback?: boolean; ordered?: boolean }
const TOOL: Record<string, string> = { search_restaurants: 'Searched dishes', get_menu: 'Read a menu', add_to_cart: 'Changed the cart', view_cart: 'Looked at the cart', preview_order: 'Prepared a preview', place_order: 'Placed the order', track_order: 'Checked the order', cancel_order: 'Cancelled the order' };
/** Each city serves different food, so only suggest what an open restaurant there really has. */
const ideas = (city: string): [say: string, picture: string][] => [
  ['Something spicy and veg under 300', 'Kadai Paneer'],
  city === 'Delhi' ? ['Order one chole bhature', 'Chole Bhature'] : ['Order one idli sambar', 'Idli'],
  ['Chennai', 'Hyderabad'].includes(city) ? ['No peanuts, show me biryani', 'Hyderabadi Chicken Biryani'] : ['No peanuts, show me pani puri', 'Pani Puri'],
  ['Bengaluru', 'Delhi', 'Pune'].includes(city) ? ['Show me something sweet', 'Gulab Jamun'] : ['Show me a veg thali', 'Veg Thali'],
];
const greeting = () => { const h = new Date().getHours(); return h < 5 ? 'Midnight cravings' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'; };

export function Chat({ lines, setLines, waiting, setWaiting, refresh, onPreview, onSlip, name, city }: { name: string; city: string; lines: Line[]; setLines: (f: (l: Line[]) => Line[]) => void; waiting: boolean; setWaiting: (w: boolean) => void; refresh: () => Promise<void>; onPreview: (p: any) => void; onSlip?: () => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ error: ApiError; message: string } | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [lines, busy, error]);

  const send = async (message: string) => {
    if (!message.trim() || busy) return;
    setBusy(true); setError(null); setText(''); setWaiting(false);
    setLines((l) => [...l, { who: 'you', text: message }, { who: 'genie', text: '', tools: [] }]);
    const change = (f: (line: Line) => Line) => setLines((l) => { const i = l.findLastIndex((x) => x.who === 'genie'); return l.map((x, n) => (n === i ? f(x) : x)); });
    let failed: ApiError | null = null;
    try {
      await talk(message, (e) => {
        if (e.type === 'text') change((l) => ({ ...l, text: l.text + e.text }));
        else if (e.type === 'tool') change((l) => ({ ...l, tools: [...l.tools!, e] }));
        else if (e.type === 'options') change((l) => ({ ...l, options: e }));
        else if (e.type === 'fallback') change((l) => ({ ...l, fallback: true }));
        else if (e.type === 'cart') void refresh();
        else if (e.type === 'preview') { onPreview(e.preview); setWaiting(true); }
        else if (e.type === 'order') { change((l) => ({ ...l, ordered: true })); onPreview(null); }
        else if (e.type === 'error') failed = new ApiError({ code: 'CHAT_FAILED', message: e.message });
      });
    } catch (e) { failed = asError(e); }
    if (failed) { setError({ error: failed, message }); setLines((l) => l.filter((x) => x.who !== 'genie' || x.text || x.tools?.length)); }
    setBusy(false);
    await refresh();
    box.current?.focus();
  };

  return <section className="chat" aria-label="Chat with Genie">
    <div className="lines-area" role="log" aria-live="polite" aria-busy={busy}>
      {!lines.length && <div className="hello"><h1>{greeting()}{name && `, ${name}`}. What are you craving?</h1><p>Type it like you’d tell a friend. Genie finds dishes that suit you and always asks before ordering. You can write in Hinglish too.</p>
        <ul>{ideas(city).map(([t, picture]) => <li key={t}><button type="button" onClick={() => void send(t)}><DishArt name={picture} size={76} /><span>{t}</span></button></li>)}</ul></div>}
      {lines.map((l, i) => <div key={i} className={`line ${l.who}`}>
        <span className="sr">{l.who === 'you' ? 'You said' : l.who === 'genie' ? 'Genie said' : 'Order update'}</span>
        {l.fallback && <p className="fallback">Answered without AI</p>}
        {l.text ? <p className="said">{l.text.trim()}</p> : busy && l.who === 'genie' && <p className="said thinking">{l.tools?.length ? 'Peeking into the kitchens…' : 'Hmm, let me think…'}</p>}
        {l.options && <ul className="dishes">{l.options.dishes.map((d, n) => <Dish key={d.dish_id} dish={d} refresh={refresh} why={n === 0 ? l.options!.why_first : undefined} />)}</ul>}
        {l.tools && l.tools.length > 0 && <details className="trace"><summary>{l.tools.length === 1 ? '1 step' : `${l.tools.length} steps`} Genie took</summary><ol>{l.tools.map((t, n) => <li key={n} className={t.ok ? '' : 'refused'}><b>{TOOL[t.name] ?? t.name}</b>{t.ok ? '' : ', refused'}. {t.summary} <span className="muted">({t.name}, {t.ms} ms)</span></li>)}</ol></details>}
      </div>)}
      {error && <Problem error={error.error} retry={() => void send(error.message)} />}
      {waiting && !busy && <div className="answers"><button type="button" className="primary" onClick={() => void send('Yes')}>Yes, place the order</button><button type="button" className="secondary" onClick={() => void send('No, not now')}>Not now</button>{onSlip && <button type="button" className="link phone-only" onClick={onSlip}>See the full order slip</button>}</div>}
      <div ref={end} />
    </div>
    <form onSubmit={(e) => { e.preventDefault(); void send(text); }}>
      <label className="sr" htmlFor="say">Message to Genie</label>
      <textarea id="say" ref={box} rows={1} maxLength={1000} value={text} placeholder="What would you like to eat?" onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(text); } }} />
      <button type="submit" className="primary" disabled={busy || !text.trim()}>{busy ? 'Answering' : 'Send'}</button>
    </form>
  </section>;
}
