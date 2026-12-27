import { useEffect, useRef, useState } from 'react';
import { ApiError, savedChat, talk } from './api.ts';
import { asError, Dish, Photo, Problem } from './parts.tsx';
import { type Asked, Evidence, merged, Reading, Recovery, Rule } from './Rules.tsx';
import { STAGE_WORDS } from './Order.tsx';
import { Usual } from './Usual.tsx';
import { cravings, greeting, type Start } from './cravings.ts';
import { Surprise } from './Surprise.tsx';

export interface Line { who: 'you' | 'genie' | 'news'; text: string; tools?: any[]; doing?: string; options?: { dishes: any[]; why_first: string[] }; search?: { asked: Asked[]; found: any }; active?: any[]; fallback?: boolean; ordered?: boolean; /** Which step of which order a news line tells. */ news?: string; /** An old answer whose ways out no longer apply. */ closed?: boolean }
export const orderNews = (n: { order_id: string; restaurant_name: string; status: string }): Line => ({ who: 'news', news: `${n.order_id}:${n.status}`, text: `Order ${n.order_id} from ${n.restaurant_name}: ${STAGE_WORDS[n.status]!.toLowerCase()}.` });
/** One saved message, with what the screen showed under it. It shows the past; it cannot approve or relax anything by itself. */
const savedLine = (h: any, open: boolean): Line => {
  if (h.role === 'user') return { who: 'you', text: h.content };
  const { tools, options, search, fallback, ordered, active } = h.view ?? {};
  return { who: 'genie', text: h.content, tools, options, search, fallback, ordered, active, closed: !open };
};
/** The saved chat as lines, with the news about orders between the messages where it belongs. */
export function restored(c: { history: any[]; news?: any[]; offers_open?: boolean }): Line[] {
  const lines = c.history.map((h, i) => ({ at: h.at ?? '', line: savedLine(h, Boolean(c.offers_open) && i === c.history.length - 1) }));
  for (const n of c.news ?? []) lines.splice(lines.findLastIndex((l) => l.at <= n.at) + 1, 0, { at: n.at, line: orderNews(n) });
  return lines.map((l) => l.line);
}
const TOOL: Record<string, string> = { search_restaurants: 'Searched dishes', get_menu: 'Read a menu', add_to_cart: 'Changed the cart', view_cart: 'Looked at the cart', preview_order: 'Prepared a preview', place_order: 'Placed the order', track_order: 'Checked the order', cancel_order: 'Cancelled the order' };
const DOING: Record<string, string> = { search_restaurants: 'Searching dishes', get_menu: 'Reading a menu', add_to_cart: 'Changing the cart', view_cart: 'Looking at the cart', preview_order: 'Preparing a preview', place_order: 'Placing the order', track_order: 'Checking the order', cancel_order: 'Cancelling the order' };
/** Each city serves different food, so only suggest what an open restaurant there really has. */
const ideas = (city: string): string[] => [
  'Something spicy and veg under 300',
  city === 'Delhi' ? 'Order one chole bhature' : 'Order one idli sambar',
  ['Chennai', 'Hyderabad'].includes(city) ? 'No peanuts, show me biryani' : 'No peanuts, show me pani puri',
];

export function Chat({ onMenu, lines, setLines, waiting, setWaiting, busy, setBusy, version, refresh, onPreview, onReview, name, city, active }: { /** Opens the menu at a craving. */ onMenu: (from: Start) => void; busy: boolean; setBusy: (b: boolean) => void; version: number; name: string; city: string; active: any[]; lines: Line[]; setLines: (f: (l: Line[]) => Line[]) => void; waiting: boolean; setWaiting: (w: boolean) => void; refresh: () => Promise<any>; onPreview: (p: any) => void; onReview?: () => void }) {
  const [text, setText] = useState('');
  const [error, setError] = useState<{ error: ApiError; message: string } | null>(null);
  const area = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  // Bring the latest question to the top, so its answer reads from the start.
  const asks = lines.filter((l) => l.who === 'you').length;
  useEffect(() => { const a = area.current; const last = a && [...a.querySelectorAll<HTMLElement>('.line.you')].at(-1); if (a) a.scrollTo({ top: last ? last.offsetTop - a.offsetTop - 16 : a.scrollHeight }); }, [asks, busy]);
  useEffect(() => { if (waiting || error || lines.at(-1)?.who === 'news') area.current?.scrollTo({ top: area.current.scrollHeight }); }, [waiting, error, lines.length]);

  const send = async (message: string) => {
    if (!message.trim() || busy) return;
    setBusy(true); setError(null); setText(''); setWaiting(false);
    setLines((l) => [...l, { who: 'you', text: message }, { who: 'genie', text: '', tools: [] }]);
    const change = (f: (line: Line) => Line) => setLines((l) => { const i = l.findLastIndex((x) => x.who === 'genie'); return l.map((x, n) => (n === i ? f(x) : x)); });
    let failed: ApiError | null = null;
    try {
      await talk(message, (e) => {
        if (e.type === 'text') change((l) => ({ ...l, text: l.text + e.text }));
        else if (e.type === 'tool_start') change((l) => ({ ...l, doing: e.name }));
        else if (e.type === 'tool') change((l) => ({ ...l, doing: undefined, tools: [...(l.tools ?? []), e] }));
        else if (e.type === 'search') change((l) => ({ ...l, search: e }));
        else if (e.type === 'options') change((l) => ({ ...l, options: e }));
        else if (e.type === 'fallback') change((l) => ({ ...l, fallback: true }));
        else if (e.type === 'cart') void refresh();
        else if (e.type === 'preview') { onPreview(e.preview); setWaiting(true); }
        else if (e.type === 'order') { change((l) => ({ ...l, ordered: true })); onPreview(null); }
        else if (e.type === 'error') failed = new ApiError({ code: 'CHAT_FAILED', message: e.message });
      });
    } catch (e) {
      failed = asError(e);
      // The server finishes and saves the answer without us, so fetch it. The message is never sent twice.
      if (failed.code === 'ANSWER_CUT') try {
        const chat = await savedChat();
        if (chat.turns >= failed.details.turn) { failed = null; onPreview(null); change(() => savedLine(chat.history.at(-1), chat.offers_open)); setWaiting(chat.waiting_for_yes); }
      } catch { /* the message above says what to do */ }
    }
    change((l) => ({ ...l, doing: undefined }));
    if (failed) { setError({ error: failed, message }); setLines((l) => l.filter((x) => x.who !== 'genie' || x.text || x.tools?.length)); }
    setBusy(false);
    // Keep the rules as they were for this answer, so an old message never shows a rule that came later.
    const now = await refresh();
    if (now) change((l) => ({ ...l, active: now.rules.active }));
    box.current?.focus();
  };

  const lastGenie = lines.findLastIndex((l) => l.who === 'genie');
  // On a phone the ticket with the rules is on another tab, so they are repeated here. They are changed there.
  const now = merged([], active);
  const rulesNow = now.length > 0 && <ul className="rules-now" aria-label="Your current rules">{now.map((r) => <li key={r.type + r.value}><Rule {...r} /></li>)}</ul>;
  const form = <form className="say" onSubmit={(e) => { e.preventDefault(); void send(text); }}>
    <label className="sr" htmlFor="say">Message to Genie</label>
    <textarea id="say" ref={box} rows={1} maxLength={1000} value={text} placeholder="Tell Genie what you want" onChange={(e) => setText(e.target.value)}
      onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(text); } }} />
    <button type="submit" className="primary" disabled={busy || !text.trim()}>{busy ? 'Answering' : 'Ask'}</button>
  </form>;

  if (!lines.length) return <section className="chat fresh" aria-label="Chat with Genie">
    <h1><span>{greeting(new Date().getHours())}{name && `, ${name}`}</span> What are you craving today?</h1>
    <p className="lead">Tell me in English or Hinglish. I find dishes that fit your rules, and nothing is ordered until you approve it.</p>
    {rulesNow}
    {form}
    <ul className="ideas" aria-label="Ask Genie for example">{ideas(city).map((t) => <li key={t}><button type="button" onClick={() => void send(t)}>{t}</button></li>)}</ul>
    <Usual refresh={refresh} version={version} />
    <h2>Or start from a craving</h2>
    <ul className="cravings">{cravings(city).map(({ label, picture, ...from }) => <li key={label}><button type="button" onClick={() => onMenu(from)}><Photo name={picture} /><span>{label}</span></button></li>)}</ul>
    <Surprise key={city} refresh={refresh} active={active} />
  </section>;

  return <section className="chat" aria-label="Chat with Genie">
    <div className="lines-area" role="log" aria-live="polite" aria-busy={busy} ref={area}>
      {lines.map((l, i) => { const rules = l.active ?? active; return <div key={i} className={`line ${l.who}`}>
        <span className="sr">{l.who === 'you' ? 'You said' : l.who === 'genie' ? 'Genie said' : 'Order update'}</span>
        {l.search && <Reading asked={l.search.asked} active={rules} />}
        {l.fallback && <p className="fallback">Answered without AI</p>}
        {l.text && <p className="said">{l.text.trim()}</p>}
        {busy && l.who === 'genie' && i === lastGenie && (l.doing || !l.text) && <p className="said thinking">{l.doing ? DOING[l.doing] ?? 'Working' : l.tools?.length ? 'Writing the answer' : 'Reading your request'}</p>}
        {l.search && l.search.found.total === 0 ? <Recovery found={l.search.found} asked={l.search.asked} active={rules} refresh={refresh} closed={l.closed} />
          : l.options && <ul className="dishes">{l.options.dishes.map((d, n) => <Dish key={d.dish_id} dish={d} refresh={refresh} first={n === 0}><Evidence dish={d} asked={l.search?.asked ?? []} active={rules} why={n === 0 ? l.options!.why_first : undefined} /></Dish>)}</ul>}
        {l.tools && l.tools.length > 0 && <details className="trace"><summary>{l.tools.length === 1 ? '1 step' : `${l.tools.length} steps`} Genie took</summary><ol>{l.tools.map((t, n) => <li key={n}><b>{TOOL[t.name] ?? t.name}</b>{t.ok ? '' : <span className="reason">, refused</span>}. {t.summary} <code>{t.name}</code> <span className="muted">{t.ms} ms</span></li>)}</ol></details>}
      </div>; })}
      {error && <Problem error={error.error} retry={() => void send(error.message)} />}
      {waiting && !busy && <div className="answers"><button type="button" className="primary" onClick={() => void send('Yes')}>Yes, place the order</button><button type="button" className="secondary" onClick={() => void send('No, not now')}>Not now</button>{onReview && <button type="button" className="link" onClick={onReview}>See every check first</button>}</div>}
    </div>
    {rulesNow}
    {form}
  </section>;
}
