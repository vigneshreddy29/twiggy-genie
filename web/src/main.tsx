import { StrictMode, useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { type ApiError, api, rupees } from './api.ts';
import { Chat, type Line } from './Chat.tsx';
import { CartPanel, Requirements, Slip, STAGE_WORDS, Tracking } from './Order.tsx';
import { Group, Join } from './Group.tsx';
import { Judge } from './Judge.tsx';
import { Account, Menu, Receipts, Welcome } from './Pages.tsx';
import { asError, type Choices, Problem } from './parts.tsx';
import './style.css';

type View = 'chat' | 'menu' | 'group' | 'cart' | 'receipts' | 'account';
const VIEWS: [View, string][] = [['chat', 'Genie'], ['menu', 'Menu'], ['group', 'Group'], ['cart', 'Cart'], ['receipts', 'Receipts'], ['account', 'Profile']];

function Home({ user, choices, reload, onOut }: { user: any; choices: Choices; reload: () => Promise<void>; onOut: () => void }) {
  const [view, setView] = useState<View>('chat');
  const [data, setData] = useState<{ cart: any; rules: any; order: any } | null>(null);
  const [version, setVersion] = useState(0);
  const [preview, setPreview] = useState<any>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [waiting, setWaiting] = useState(false);
  const onStatus = useCallback((now: string) => { if (now !== 'awaiting_confirmation') setWaiting(false); }, []);
  const [error, setError] = useState<ApiError | null>(null);
  const last = useRef<{ id: string; status: string } | null>(null);

  const latest = useCallback(() => api('GET', '/orders/latest').catch((e) => { if (asError(e).code === 'ORDER_NOT_FOUND') return null; throw e; }), []);
  /** News about the order appears in the chat as it happens. */
  const notice = useCallback((order: any) => {
    if (order && last.current?.id === order.order_id && last.current!.status !== order.status)
      setLines((l) => [...l, { who: 'news', text: `Order ${order.order_id} from ${order.restaurant_name}: ${STAGE_WORDS[order.status]!.toLowerCase()}.` }]);
    last.current = order && { id: order.order_id, status: order.status };
  }, []);
  const refresh = useCallback(async () => {
    try {
      const [cart, rules, order] = await Promise.all([api('GET', '/cart'), api('GET', '/constraints'), latest()]);
      notice(order); setData({ cart, rules, order }); setVersion((v) => v + 1); setError(null);
    } catch (e) { const problem = asError(e); if (problem.code === 'LOGIN_REQUIRED') onOut(); else setError(problem); }
  }, [latest, notice, onOut]);
  useEffect(() => {
    void refresh();
    api('GET', '/chat').then((c) => { setLines(c.history.map((h: any) => ({ who: h.role === 'user' ? 'you' : 'genie', text: h.content }))); setWaiting(c.waiting_for_yes); }, () => {});
  }, [refresh]);
  // An outside assistant can change the same cart, so look again when the person comes back.
  useEffect(() => { const back = () => void refresh(); window.addEventListener('focus', back); return () => window.removeEventListener('focus', back); }, [refresh]);
  const moving = data?.order && !['DELIVERED', 'CANCELLED'].includes(data.order.status);
  useEffect(() => {
    if (!moving) return;
    const t = setInterval(() => { latest().then((order) => { notice(order); setData((d) => d && { ...d, order }); }, () => {}); }, 4000);
    return () => clearInterval(t);
  }, [moving, latest, notice]);

  const review = async () => { setPreview(await api('POST', '/orders/preview')); setWaiting(false); await refresh(); };
  const again = () => { review().catch((e) => { setPreview(null); setError(asError(e)); }); };
  const go = (v: View) => { setView(v); window.scrollTo(0, 0); void refresh(); };
  const count = data?.cart.items.reduce((n: number, i: any) => n + i.quantity, 0) ?? 0;
  return <div className={`app show-${view}`} data-view={view}>
    <header className="top"><span className="brand">Twiggy Genie</span><span className="muted">{user.city}</span></header>
    <nav aria-label="Main">{VIEWS.map(([v, name]) => <button key={v} type="button" className={`to-${v}`} aria-current={view === v ? 'page' : undefined} onClick={() => go(v)}>{name}{v === 'cart' && count > 0 && <b> {rupees(data!.cart.total)}</b>}</button>)}</nav>
    <main>
      {view === 'menu' ? <Menu refresh={refresh} version={version} /> : view === 'group' ? <Group refresh={refresh} onReady={async () => { await review(); go('cart'); }} /> : view === 'receipts' ? <Receipts version={version} />
        : view === 'account' ? <Account user={user} choices={choices} onSaved={async () => { await reload(); await refresh(); }} onLogout={() => { api('POST', '/logout').then(onOut, (e) => setError(asError(e))); }} />
          : <Chat name={user.name} city={user.city} lines={lines} setLines={setLines} waiting={waiting} setWaiting={setWaiting} refresh={refresh} onPreview={setPreview} onSlip={preview ? () => go('cart') : undefined} />}
    </main>
    <aside aria-label="Your order">
      <Problem error={error} retry={() => void refresh()} />
      {!data ? !error && <p role="status">Loading your cart</p> : <>
        {preview && <Slip preview={preview} version={version} refresh={refresh} onAgain={again} onStatus={onStatus} onPlaced={() => { setPreview(null); setWaiting(false); }} />}
        {data.order && (moving || !preview) && <Tracking order={data.order} refresh={refresh} />}
        <CartPanel cart={data.cart} refresh={refresh} onReview={review} onMenu={() => go('menu')} />
        <Requirements rules={data.rules} refresh={refresh} onEditProfile={() => go('account')} />
      </>}
    </aside>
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
  const out = useCallback(() => setUser(null), []);
  useEffect(() => { void load(); }, [load]);
  if (error) return <main className="page narrow"><Problem error={error} retry={() => void load()} /></main>;
  if (!choices || user === undefined) return <main className="page narrow"><p role="status">Opening Twiggy</p></main>;
  return user ? <Home key={user.id} user={user} choices={choices} reload={load} onOut={out} /> : <Welcome choices={choices} onIn={load} />;
}
const [page, code] = location.pathname.split('/').filter(Boolean);
createRoot(document.getElementById('root')!).render(<StrictMode>{page === 'join' && code ? <Join code={code} /> : page === 'judge' ? <Judge /> : <App />}</StrictMode>);
