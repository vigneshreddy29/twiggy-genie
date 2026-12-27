import { useEffect, useState } from 'react';
import { type ApiError, api, nice, rupees } from './api.ts';
import { asError, type Choices, DietAndAllergies, Dish, Photo, Problem } from './parts.tsx';
import { Checks, STAMP } from './Order.tsx';
import { type Asked, Evidence, Reading, Recovery, Rule } from './Rules.tsx';
import { CityField, keptCity } from './Location.tsx';
import { asSearch, FILTERS, type Start } from './cravings.ts';
import { MORE, PHOTOS, varied } from './photos.ts';
import { UsualSetting } from './Usual.tsx';

/** Works without any AI. */
export function Menu({ start, refresh, version, active }: { start: Start; refresh: () => Promise<unknown>; version: number; active: any[] }) {
  const [query, setQuery] = useState(start.query ?? '');
  const [asked, setAsked] = useState(start.query ?? '');
  const [on, setOn] = useState<string[]>(start.on ?? []);
  const [result, setResult] = useState<any>(null);
  const [menu, setMenu] = useState<any>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [tries, setTries] = useState(0);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let current = true; setError(null); setLoading(true);
    api('POST', '/search', asSearch({ query: asked, on }))
      .then((r) => { if (current) { setResult(r); setLoading(false); } }, (e) => { if (current) { setError(asError(e)); setLoading(false); } });
    return () => { current = false; };
  }, [asked, on, version, tries]);
  const open = async (id: string) => { setError(null); try { setMenu(await api('GET', `/restaurants/${id}/menu`)); window.scrollTo(0, 0); } catch (e) { setError(asError(e)); } };
  if (menu) return <section className="page"><button type="button" className="link" onClick={() => setMenu(null)}>Back to all restaurants</button><h1>{menu.name}</h1>
    <p>{menu.cuisine}, rated {menu.rating}, {menu.is_open ? `open ${menu.open_hours}` : 'closed now'}</p>
    <ul className="dishes">{[...menu.dishes].sort((a, b) => Number(b.can_order) - Number(a.can_order)).map((d) => <Dish key={d.dish_id} dish={d} refresh={menu.is_open ? refresh : undefined} />)}</ul></section>;
  const wanted: Asked[] = result?.asked ?? [];
  return <section className="page"><h1>Menu{result ? ` in ${result.city}` : ''}</h1>
    <form className="search" role="search" onSubmit={(e) => { e.preventDefault(); setAsked(query.trim()); }}><label className="sr" htmlFor="find">Search dishes</label>
      <input id="find" type="search" maxLength={100} value={query} onChange={(e) => { setQuery(e.target.value); if (!e.target.value) setAsked(''); }} placeholder="Dish, cuisine or restaurant" /><button type="submit" className="primary">Search</button></form>
    <div className="filters" role="group" aria-label="Limits">{FILTERS.map(([n]) => <button key={n} type="button" aria-pressed={on.includes(n)} onClick={() => setOn(on.includes(n) ? on.filter((x) => x !== n) : [...on, n])}>{n}</button>)}</div>
    <Problem error={error} retry={() => setTries(tries + 1)} />
    {!result && !error && <><p className="sr" role="status">Loading restaurants</p><div className="blank" aria-hidden="true"><i /><ul className="dishes shelf">{[1, 2, 3].map((n) => <li key={n} className="dish"><span className="photo" /><i /><i /></li>)}</ul></div></>}
    {result && <div className={loading ? 'results loading' : 'results'} aria-busy={loading}>
      <Reading asked={wanted} active={active} />
      {result.total > 0 ? <p role="status" className="muted">{result.total} open {result.total === 1 ? 'restaurant has' : 'restaurants have'} dishes that fit.</p> : <Recovery found={result} asked={wanted} active={active} refresh={refresh} />}
      {result.restaurants.map((r: any) => <article key={r.restaurant_id} className="place"><header><div><h2>{r.name}</h2><p className="muted">{r.cuisine}, rated {r.rating}, from {r.eta_minutes} min</p></div><button type="button" className="link" onClick={() => void open(r.restaurant_id)}>Whole menu<span className="sr"> of {r.name}</span></button></header>
        <ul className="dishes shelf">{varied<any>(r.dishes, 3).map((d: any) => <Dish key={d.dish_id} dish={d} refresh={refresh}>{d.dish_id === result.ranking.first_dish_id && <Evidence dish={d} asked={wanted} active={active} why={result.ranking.why_first} />}</Dish>)}</ul></article>)}
      <Credits />
    </div>}
  </section>;
}

/** The pictures' licences ask for the author's name. */
function Credits() {
  const list = [...Object.entries(PHOTOS), ...Object.entries(MORE)];
  if (!list.length) return null;
  return <details className="credits"><summary>About the pictures</summary><p>They show this kind of dish, not the restaurant’s own plate. From Wikimedia Commons, cropped and resized.</p>
    <ul>{list.map(([dish, p]) => <li key={p.file}><a href={p.page} rel="noreferrer">{dish}</a>, {p.author}, {p.licence}</li>)}</ul></details>;
}

export function Account({ user, choices, onSaved, onLogout }: { user: any; choices: Choices; onSaved: () => Promise<void>; onLogout: () => void }) {
  const [form, setForm] = useState({ name: user.name, diet: user.diet, allergens: user.allergens as string[], city: user.city, address: user.address, budget: String(user.budget) });
  const [state, setState] = useState<'idle' | 'busy' | 'saved'>('idle');
  const [error, setError] = useState<ApiError | null>(null);
  const [token, setToken] = useState('');
  const [note, setNote] = useState('');
  const removed = user.allergens.filter((a: string) => !form.allergens.includes(a));
  const set = (part: Partial<typeof form>) => { setForm({ ...form, ...part }); setState('idle'); };
  const save = async () => { setState('busy'); setError(null); try { await api('PUT', '/me', { ...form, budget: Number(form.budget) }); await onSaved(); setState('saved'); } catch (e) { setError(asError(e)); setState('idle'); } };
  const assistant = async (work: () => Promise<void>) => { setError(null); setNote(''); try { await work(); } catch (e) { setError(asError(e)); } };
  return <section className="page narrow"><h1>Your profile</h1>
    <form onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <label>Name<input value={form.name} maxLength={60} autoComplete="name" onChange={(e) => set({ name: e.target.value })} /></label>
      <DietAndAllergies choices={choices} diet={form.diet} allergens={form.allergens} onDiet={(diet) => set({ diet })} onAllergens={(allergens) => set({ allergens })} />
      {removed.length > 0 && <p className="reason" role="alert">After saving, dishes with {removed.map(nice).join(', ')} will be allowed.</p>}
      <label>City<select value={form.city} onChange={(e) => set({ city: e.target.value, address: '' })}>{choices.cities.map((c) => <option key={c}>{c}</option>)}</select></label>
      <label>Delivery address<input value={form.address} maxLength={200} autoComplete="street-address" onChange={(e) => set({ address: e.target.value })} /></label>
      <label>Usual budget for one order, in rupees<input type="number" inputMode="numeric" min={1} max={100000} required value={form.budget} onChange={(e) => set({ budget: e.target.value })} /></label>
      <Problem error={error} />
      <button type="submit" className="primary" disabled={state === 'busy'}>{state === 'busy' ? 'Saving' : 'Save profile'}</button> <span role="status">{state === 'saved' ? 'Profile saved' : ''}</span>
    </form>
    <UsualSetting />
    <h2>Use Twiggy from another AI assistant</h2>
    <p>Claude Desktop, Cursor and others can order for you through our MCP server. The same rules apply to them, and they cannot remove an allergy.</p>
    <p>Server address: <code>{location.origin}/mcp</code></p>
    <div className="row"><button type="button" className="secondary" onClick={() => void assistant(async () => { setToken((await api('POST', '/mcp-token')).token); })}>Create access token</button>
      <button type="button" className="link" onClick={() => void assistant(async () => { await api('DELETE', '/mcp-token'); setToken(''); setNote('All assistants are disconnected.'); })}>Disconnect all assistants</button></div>
    {token && <p>Copy it now; it is shown only once. Treat it like a password.<br /><code className="token">{token}</code></p>}
    <p role="status">{note}</p>
    <h2>This account</h2>{!user.email && <p>You are using Twiggy as a guest. After logging out, this cart and its receipts cannot be opened again.</p>}
    <button type="button" className="secondary" onClick={onLogout}>Log out</button> <a className="phone-only" href="/judge">Verification Lab</a>
  </section>;
}

const DID: Record<string, string> = { change_cart: 'Change the cart', preview_order: 'Preview', place_order: 'Place order', cancel_order: 'Cancel order' };
export function Receipts({ version }: { version: number }) {
  const [list, setList] = useState<any[] | null>(null);
  const [open, setOpen] = useState<any>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [tries, setTries] = useState(0);
  useEffect(() => { setError(null); api('GET', '/receipts').then(setList, (e) => setError(asError(e))); }, [version, tries]);
  return <section className="page"><h1>Decision receipts</h1><p>What the server decided about your orders, and why. Receipts are never changed afterwards.</p>
    <Problem error={error} retry={() => setTries(tries + 1)} />
    {!list && !error && <p role="status">Loading receipts</p>}
    {list?.length === 0 && <p>No decisions yet. They appear here once you preview an order or something is refused.</p>}
    <ul className="receipts">{list?.map((r) => <li key={r.receipt_id}><button type="button" aria-expanded={open?.receipt_id === r.receipt_id}
      onClick={() => { if (open?.receipt_id === r.receipt_id) setOpen(null); else api('GET', `/receipts/${r.receipt_id}`).then(setOpen, (e) => setError(asError(e))); }}>
      <b>{DID[r.operation]}</b><span className={`outcome ${r.outcome}`}>{r.outcome === 'awaiting_confirmation' ? 'Shown for approval' : STAMP[r.outcome]}</span><span className="muted">{new Date(r.created_at).toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}{r.total ? `, cart ${rupees(r.total)}` : ''}</span>{r.reason && <span className="reason">{r.reason}</span>}</button>
      {open?.receipt_id === r.receipt_id && <>{open.commercial?.restaurant_name && <p>{open.commercial.restaurant_name}{open.commercial.lines.length > 0 && `, ${open.commercial.lines.reduce((n: number, l: any) => n + l.quantity, 0)} items, ${rupees(open.commercial.total)}`}{r.order_id && <>. Order <code>{r.order_id}</code></>}</p>}<Checks receipt={open} /></>}</li>)}</ul>
  </section>;
}

const READ: [words: string, type: string, value: string, then: string][] = [
  ['no peanuts', 'allergen', 'peanut', 'Never relaxed. Not by the AI, not by anyone it talks to.'],
  ['under ₹300', 'max_price', '300', 'A limit. If nothing fits, you decide whether it moves.'],
  ['something spicy', 'spicy', 'spicy', 'A preference. Used to choose between dishes that fit.'],
];
export function Welcome({ choices, onIn, ended }: { choices: Choices; onIn: () => Promise<void>; ended?: boolean }) {
  const [mode, setMode] = useState<'guest' | 'signup' | 'login'>(ended ? 'login' : 'guest');
  const [form, setForm] = useState({ email: '', password: '', name: '', diet: 'nonveg', allergens: [] as string[], city: keptCity(choices.cities) ?? choices.cities[0]!, address: '', budget: '500' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const set = (part: Partial<typeof form>) => setForm({ ...form, ...part });
  const swap = (m: typeof mode) => { setMode(m); setError(null); };
  const go = async () => {
    setBusy(true); setError(null);
    try {
      const { email, password, name, address, budget, ...rest } = form;
      const profile = { ...rest, budget: Number(budget), ...(name && { name }), ...(address && { address }) };
      await (mode === 'login' ? api('POST', '/login', { email, password }) : mode === 'signup' ? api('POST', '/signup', { email, password, ...profile }) : api('POST', '/guest', profile));
      await onIn();
    } catch (e) { setError(asError(e)); }
    setBusy(false);
  };
  return <div className="front"><header className="top"><span className="brand">Twiggy Genie</span><a href="/judge">Verification Lab</a><button type="button" className="link" onClick={() => swap(mode === 'login' ? 'guest' : 'login')}>{mode === 'login' ? 'Start new' : 'Log in'}</button></header>
    <main><div className="pitch"><h1>Order food by asking. Your rules hold.</h1>
      <p className="lead">Genie suggests. Code checks every dish against your diet, allergies and limits. Nothing is ordered until you approve it.</p>
      <figure className="heard"><blockquote>“Something <u className="wish">spicy</u>, <u className="limit">under ₹300</u>, <u className="never">no peanuts</u>.”</blockquote>
        <figcaption><dl>{READ.map(([w, type, value, then]) => <div key={w}><dt><Rule type={type} value={value} /></dt><dd>{then}</dd></div>)}</dl></figcaption></figure>
      <div className="spread" aria-hidden="true">{['Masala Dosa', 'Pav Bhaji', 'Rogan Josh', 'Pani Puri', 'Gulab Jamun'].map((d) => <Photo key={d} name={d} />)}</div><Credits /></div>
      <form className="start" onSubmit={(e) => { e.preventDefault(); void go(); }}><h2>{mode === 'login' ? 'Log in' : 'Set your rules once'}</h2>
        {ended && <p className="caution" role="status">Your session ended. Log in to get your cart back. If you were a guest, start new.</p>}
        {mode !== 'login' && <><DietAndAllergies choices={choices} diet={form.diet} allergens={form.allergens} onDiet={(diet) => set({ diet })} onAllergens={(allergens) => set({ allergens })} />
          <div className="pair"><CityField places={choices.places} value={form.city} onChange={(city) => setForm((f) => ({ ...f, city }))} />
            <label>Usual budget, ₹<input type="number" inputMode="numeric" min={1} max={100000} required value={form.budget} onChange={(e) => set({ budget: e.target.value })} /></label></div></>}
        {mode === 'signup' && <><label>Name (optional)<input value={form.name} maxLength={60} autoComplete="name" onChange={(e) => set({ name: e.target.value })} /></label>
          <label>Delivery address (optional)<input value={form.address} maxLength={200} autoComplete="street-address" onChange={(e) => set({ address: e.target.value })} /></label></>}
        {mode !== 'guest' && <><label>Email<input type="email" required autoComplete="email" value={form.email} onChange={(e) => set({ email: e.target.value })} /></label>
          <label>Password<input type="password" required minLength={8} autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} value={form.password} onChange={(e) => set({ password: e.target.value })} />{mode === 'signup' && <span className="muted">At least 8 characters</span>}</label></>}
        <Problem error={error} />
        <button type="submit" className="primary wide" disabled={busy}>{busy ? 'One moment' : mode === 'login' ? 'Log in' : mode === 'signup' ? 'Create account' : 'Start ordering'}</button>
        <p className="muted">{mode === 'guest' ? <>No account needed. <button type="button" className="link" onClick={() => swap('signup')}>Create one</button> to come back to your orders.</> : mode === 'signup' ? <button type="button" className="link" onClick={() => swap('guest')}>Continue without an account</button> : <button type="button" className="link" onClick={() => swap('signup')}>Create an account</button>}</p>
      </form></main></div>;
}
