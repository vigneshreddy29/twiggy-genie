import { lazy, StrictMode, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { type ApiError, api, rupees, savedChat } from './api.ts';
import { Chat, type Line, orderNews, restored } from './Chat.tsx';
import { Checkout, Ticket, Tracking, useReceipt } from './Order.tsx';
import { Group, Join } from './Group.tsx';
import { keepCity, Locator } from './Location.tsx';
import { Account, Menu, Receipts, Welcome } from './Pages.tsx';
import { asError, type Choices, Problem } from './parts.tsx';
import type { Start } from './cravings.ts';
import './style.css';

/** Only judges open this page, so only they download it. */
const Lab = lazy(() => import('./Lab.tsx').then((m) => ({ default: m.Lab })));

type View = 'chat' | 'menu' | 'group' | 'cart' | 'receipts' | 'account' | 'review';
const VIEWS: [View, string][] = [['chat', 'Genie'], ['menu', 'Menu'], ['group', 'Group'], ['cart', 'Cart'], ['receipts', 'Receipts']];

function Home({ user, choices, reload, onOut }: { user: any; choices: Choices; reload: () => Promise<void>; onOut: (expired?: boolean) => void }) {
  const [view, setView] = useState<View>('chat');
  const [data, setData] = useState<{ cart: any; rules: any; order: any } | null>(null);
  const [version, setVersion] = useState(0);
  const [preview, setPreview] = useState<any>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const shown = useRef(lines); shown.current = lines;
  const [waiting, setWaiting] = useState(false);
  const [busy, setBusy] = useState(false);
  const onStatus = useCallback((now: string) => { if (now !== 'awaiting_confirmation') setWaiting(false); }, []);
  const status = useReceipt(preview, version, onStatus);
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState<ApiError | null>(null);
  const city = useRef(user.city); city.current = user.city;
  const last = useRef<{ id: string; steps: number } | null>(null);

  // The welcome form is further down on a phone, and this screen must not start in its middle.
  useLayoutEffect(() => { window.scrollTo(0, 0); }, []);
  const latest = useCallback(() => api('GET', '/orders/latest').catch((e) => { if (asError(e).code === 'ORDER_NOT_FOUND') return null; throw e; }), []);
  /** News about the order appears in the chat as it happens. */
  const notice = useCallback((order: any) => {
    const known = last.current?.id === order?.order_id ? last.current?.steps : undefined;
    // The same news can come twice, by push and by a refresh. Only steps not told yet are added, in the order they happened.
    const news: Line[] = order && known !== undefined ? order.history.slice(known).map((h: any) => orderNews({ ...order, status: h.status })) : [];
    if (news.length) setLines((l) => (l.length ? [...l, ...news.filter((n) => !l.some((x) => x.news === n.news))] : l));
    last.current = order && { id: order.order_id, steps: Math.max(known ?? 0, order.history.length) };
  }, []);
  const refresh = useCallback(async () => {
    try {
      const [cart, rules, order] = await Promise.all([api('GET', '/cart'), api('GET', '/constraints'), latest()]);
      notice(order); setData({ cart, rules, order }); setVersion((v) => v + 1); setError(null);
      if (cart.deliver_to !== city.current) void reload(); // changed in another tab
      return { cart, rules, order };
    } catch (e) { const problem = asError(e); if (problem.code === 'LOGIN_REQUIRED') onOut(true); else setError(problem); return null; }
  }, [latest, notice, onOut, reload]);
  useEffect(() => {
    void refresh();
    const show = (c: any, open: Line[] = []) => setLines(() => [...restored(open.length ? { ...c, offers_open: false } : c), ...open]);
    api('GET', '/chat').then(async (c) => {
      // On a slow connection the person may already have asked something. Then only put the earlier chat above it.
      if (shown.current.length) {
        const asked = shown.current.find((l) => l.who === 'you')?.text;
        const saved = c.history.findLastIndex((h: any) => h.role === 'user' && h.content === asked);
        const earlier = c.answering || saved < 0 ? c.history : c.history.slice(0, saved);
        setLines((l) => [...restored({ ...c, history: earlier, offers_open: false }).filter((x) => !x.news || !l.some((y) => y.news === x.news)), ...l]);
        return;
      }
      // The page was reloaded in the middle of an answer: show the open question, then the answer once it is saved.
      if (c.answering) { show(c, [{ who: 'you', text: c.answering }, { who: 'genie', text: '' }]); setBusy(true); try { c = await savedChat(); } finally { setBusy(false); } void refresh(); }
      show(c); setWaiting(c.waiting_for_yes);
    }).catch(() => {});
  }, [refresh]);
  // An outside assistant can change the same cart, so look again when the person comes back.
  useEffect(() => { const back = () => void refresh(); window.addEventListener('focus', back); return () => window.removeEventListener('focus', back); }, [refresh]);
  // After a reload there is no preview here to follow, so ask the server whether the question still stands.
  useEffect(() => { if (waiting && !preview) api('GET', '/chat').then((c) => setWaiting(c.waiting_for_yes), () => {}); }, [version, waiting, preview]);
  const following = data?.order && !['DELIVERED', 'CANCELLED'].includes(data.order.status) ? data.order.order_id : null;
  useEffect(() => {
    if (!following) return;
    let again: ReturnType<typeof setTimeout> | undefined;
    // The server pushes each step. After a break the browser reconnects by itself and says which step it saw last.
    const news = new EventSource('/api/orders/events');
    news.onmessage = (e) => {
      const order = JSON.parse(e.data);
      notice(order);
      setData((d) => (d && !(d.order?.order_id === order.order_id && d.order.history.length > order.history.length) ? { ...d, order } : d));
      if (['DELIVERED', 'CANCELLED'].includes(order.status)) news.close();
    };
    // Closed for good means the server refused: logged out, or too many tries. A refresh finds out which.
    news.onerror = () => { if (news.readyState === EventSource.CLOSED) again = setTimeout(() => { void refresh(); setRetry((n) => n + 1); }, 5000); };
    return () => { news.close(); clearTimeout(again); };
  }, [following, retry, notice, refresh]);

  const [start, setStart] = useState<Start>({});
  const go = useCallback((v: View, from: Start = {}) => { setStart(from); setView(v); window.scrollTo(0, 0); void refresh(); }, [refresh]);
  const review = async () => { setPreview(await api('POST', '/orders/preview')); setWaiting(false); await refresh(); };
  const open = async () => { await review(); go('review'); };
  /** The server clears the old address and makes any open preview invalid; this shows it everywhere at once. */
  const move = async (to: string) => {
    try { await api('PUT', '/me', { city: to }); } catch (e) { if (asError(e).code === 'LOGIN_REQUIRED') return onOut(true); throw e; }
    keepCity(to); setWaiting(false);
    const note = 'Now delivering in ';
    setLines((l) => { const before = l.at(-1)?.who === 'news' && l.at(-1)!.text.startsWith(note) ? l.slice(0, -1) : l; return before.length ? [...before, { who: 'news', text: `${note}${to}. Dishes shown earlier may not be available here.` }] : l; });
    await reload(); await refresh();
  };
  const count = data?.cart.items.reduce((n: number, i: any) => n + i.quantity, 0) ?? 0;
  const active = data?.rules.active ?? [];
  const withTicket = ['chat', 'menu', 'group', 'cart'].includes(view);
  const fresh = view === 'chat' && !lines.length; // The empty chat already offers the usual.
  const ticket = !data ? !error && <p role="status">Loading your cart</p> : <Ticket usual={fresh ? undefined : version} data={data} preview={preview} status={status} refresh={refresh} onReview={open} onOpen={() => go('review')} onMenu={() => go('menu')} onProfile={() => go('account')} onMove={move} />;
  return <div className={`app show-${view}${withTicket ? '' : ' alone'}`}>
    <header className="top"><span className="brand">Twiggy Genie</span><Locator user={user} places={choices.places} onMove={move} onAddress={() => go('account')} />
      <nav aria-label="Main">{VIEWS.map(([v, name]) => <button key={v} type="button" className={`to-${v}`} aria-current={view === v || (v === 'cart' && view === 'review') ? 'page' : undefined} onClick={() => go(v)}>{name}{v === 'cart' && count > 0 && <b>{rupees(data!.cart.total)}</b>}</button>)}</nav>
      <a href="/judge">Verification Lab</a><button type="button" className="to-account" aria-current={view === 'account' ? 'page' : undefined} onClick={() => go('account')}>{user.name || 'Profile'}</button></header>
    <main>
      {view === 'menu' ? <Menu start={start} refresh={refresh} version={version} active={active} /> : view === 'group' ? <Group refresh={refresh} onReady={open} /> : view === 'receipts' ? <Receipts version={version} />
        : view === 'account' ? <Account user={user} choices={choices} onSaved={async () => { await reload(); await refresh(); }} onLogout={() => { api('POST', '/logout').then(() => onOut(), (e) => setError(asError(e))); }} />
          : view === 'review' ? (preview ? <Checkout cart={data?.cart} onCart={() => go('cart')} preview={preview} status={status} active={active} refresh={refresh} onAgain={review} onPlaced={(order) => { setData((d) => d && { ...d, order }); setPreview(null); setWaiting(false); }} onBack={() => go('chat')} onProfile={() => go('account')} />
            : data?.order ? <Tracking full order={data.order} refresh={refresh} /> : <section className="page narrow"><h1>Nothing to review</h1><p>Your cart has no preview yet.</p><button type="button" className="primary" onClick={() => go('chat')}>Ask Genie</button></section>)
            : <Chat onMenu={(from) => go('menu', from)} name={user.email ? user.name : ''} city={user.city} active={active} lines={lines} setLines={setLines} waiting={waiting} setWaiting={setWaiting} busy={busy} setBusy={setBusy} version={version} refresh={refresh} onPreview={setPreview} onReview={preview ? () => go('review') : undefined} />}
      {!withTicket && <Problem error={error} retry={() => void refresh()} />}
    </main>
    {withTicket && <aside aria-label="Your order"><Problem error={error} retry={() => void refresh()} />{ticket}</aside>}
  </div>;
}

function App() {
  const [choices, setChoices] = useState<Choices | null>(null);
  const [user, setUser] = useState<any>(undefined);
  const [error, setError] = useState<ApiError | null>(null);
  const load = useCallback(async () => {
    setError(null);
    try {
      setChoices(await api('GET', '/choices'));
      setUser((await api('GET', '/me').catch((e) => { if (asError(e).code === 'LOGIN_REQUIRED') return { user: null }; throw e; })).user);
    } catch (e) { setError(asError(e)); }
  }, []);
  const [ended, setEnded] = useState(false);
  const out = useCallback((expired = false) => { setEnded(expired); setUser(null); }, []);
  useEffect(() => { void load(); }, [load]);
  // The opening picture is in the page itself, so it is there before this script is. It goes the moment there is something to show.
  const ready = Boolean(error || (choices && user !== undefined));
  useLayoutEffect(() => { if (ready) document.getElementById('opening')?.remove(); }, [ready]);
  if (error) return <main className="page narrow"><Problem error={error} retry={() => void load()} /></main>;
  if (!choices || user === undefined) return <main><p className="sr" role="status">Opening Twiggy</p></main>;
  return user ? <Home key={user.id} user={user} choices={choices} reload={load} onOut={out} /> : <Welcome choices={choices} onIn={load} ended={ended} />;
}
const [page, code] = location.pathname.split('/').filter(Boolean);
if (page === 'join' || page === 'judge') document.getElementById('opening')?.remove();
createRoot(document.getElementById('root')!).render(<StrictMode>{page === 'join' && code ? <Join code={code} /> : page === 'judge' ? <Suspense fallback={<main className="page narrow"><p role="status">Opening the lab</p></main>}><Lab /></Suspense> : <App />}</StrictMode>);
