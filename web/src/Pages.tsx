import { useEffect, useState } from 'react';
import { Thali } from './Art.tsx';
import { type ApiError, api, nice, rupees } from './api.ts';
import { asError, type Choices, DietAndAllergies, Dish, Problem } from './parts.tsx';
import { Checks } from './Order.tsx';

/** Works without any AI. */
export function Menu({ refresh, version }: { refresh: () => Promise<void>; version: number }) {
  const [query, setQuery] = useState('');
  const [asked, setAsked] = useState('');
  const [result, setResult] = useState<any>(null);
  const [menu, setMenu] = useState<any>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let current = true; setError(null);
    api('POST', '/search', { ...(asked && { query: asked }), limit: 20 }).then((r) => { if (current) setResult(r); }, (e) => { if (current) setError(asError(e)); });
    return () => { current = false; };
  }, [asked, version, tries]);
  const open = async (id: string) => { setError(null); try { setMenu(await api('GET', `/restaurants/${id}/menu`)); window.scrollTo(0, 0); } catch (e) { setError(asError(e)); } };
  if (menu) return <section className="page"><button type="button" className="link" onClick={() => setMenu(null)}>Back to restaurants</button><h1>{menu.name}</h1>
    <p>{menu.cuisine}, rated {menu.rating}, {menu.is_open ? `open ${menu.open_hours}` : 'closed now'}</p>
    <ul className="dishes">{[...menu.dishes].sort((a, b) => Number(b.can_order) - Number(a.can_order)).map((d) => <Dish key={d.dish_id} dish={d} refresh={menu.is_open ? refresh : undefined} />)}</ul></section>;
  return <section className="page"><h1>What’s cooking{result ? ` in ${result.city}` : ''}</h1>
    <form className="search" role="search" onSubmit={(e) => { e.preventDefault(); setAsked(query.trim()); }}><label className="sr" htmlFor="find">Search dishes</label>
      <input id="find" type="search" maxLength={100} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Dish, cuisine or “spicy veg under 300”" /><button type="submit" className="primary">Search</button></form>
    <Problem error={error} retry={() => setTries(tries + 1)} />
    {!result && !error && <p role="status">Loading restaurants</p>}
    {result && <>
      <p role="status" className="muted">{result.total ? `${result.total} open ${result.total === 1 ? 'restaurant has' : 'restaurants have'} dishes that fit your rules in ${result.city}.` : result.explanation}</p>
      {result.alternatives.length > 0 && <><h2>You could have</h2><ul className="dishes">{result.alternatives.slice(0, 5).map((d: any) => <Dish key={d.dish_id} dish={d} refresh={refresh} />)}</ul></>}
      {result.restaurants.map((r: any) => <article key={r.restaurant_id} className="place"><header><h2>{r.name}</h2><button type="button" className="link" onClick={() => void open(r.restaurant_id)}>Whole menu<span className="sr"> of {r.name}</span></button></header>
        <p className="muted">{r.cuisine}, rated {r.rating}, from {r.eta_minutes} min</p>
        <ul className="dishes">{r.dishes.slice(0, 3).map((d: any) => <Dish key={d.dish_id} dish={d} refresh={refresh} why={d.dish_id === result.ranking.first_dish_id ? result.ranking.why_first : undefined} />)}</ul></article>)}
    </>}
  </section>;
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
    <h2>Use Twiggy from another AI assistant</h2>
    <p>Claude Desktop, Cursor and others can order for you through our MCP server. The same rules apply to them, and they cannot remove an allergy.</p>
    <p>Server address: <code>{location.origin}/mcp</code></p>
    <div className="row"><button type="button" className="secondary" onClick={() => void assistant(async () => { setToken((await api('POST', '/mcp-token')).token); })}>Create access token</button>
      <button type="button" className="link" onClick={() => void assistant(async () => { await api('DELETE', '/mcp-token'); setToken(''); setNote('All assistants are disconnected.'); })}>Disconnect all assistants</button></div>
    {token && <p>Copy it now; it is shown only once. Treat it like a password.<br /><code className="token">{token}</code></p>}
    <p role="status">{note}</p>
    <button type="button" className="link" onClick={onLogout}>Log out</button>
  </section>;
}

const DID: Record<string, string> = { change_cart: 'Change the cart', preview_order: 'Preview', place_order: 'Place order', cancel_order: 'Cancel order' };
const OUTCOME: Record<string, string> = { awaiting_confirmation: 'shown to you', committed: 'done', cancelled: 'done', rejected: 'refused', needs_second_yes: 'asked for a second yes' };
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
      <b>{DID[r.operation]}: {OUTCOME[r.outcome]}</b><span className="muted">{new Date(r.created_at).toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}{r.total ? `, cart ${rupees(r.total)}` : ''}</span>{r.reason && <span className="reason">{r.reason}</span>}</button>
      {open?.receipt_id === r.receipt_id && <Checks receipt={open} />}</li>)}</ul>
  </section>;
}

export function Welcome({ choices, onIn }: { choices: Choices; onIn: () => Promise<void> }) {
  const [fresh, setFresh] = useState(true);
  const [form, setForm] = useState({ email: '', password: '', name: '', diet: 'nonveg', allergens: [] as string[], city: choices.cities[0]!, address: '', budget: '500' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const set = (part: Partial<typeof form>) => setForm({ ...form, ...part });
  const go = async () => {
    setBusy(true); setError(null);
    try {
      const { email, password, name, address, budget, ...rest } = form;
      await (fresh ? api('POST', '/signup', { email, password, ...rest, budget: Number(budget), ...(name && { name }), ...(address && { address }) }) : api('POST', '/login', { email, password }));
      await onIn();
    } catch (e) { setError(asError(e)); }
    setBusy(false);
  };
  return <main className="welcome"><div className="pitch"><p className="brand">Twiggy Genie</p><h1>Bhookh lagi? Just tell Genie.</h1>
    <p>Craving something spicy under ₹300? No peanuts, please? Say it like you’d say it to a friend. Genie finds it, checks it against your diet and allergies, and orders only when you say yes.</p><p><a href="/judge">Watch our safety checks run live</a></p><Thali /></div>
    <form onSubmit={(e) => { e.preventDefault(); void go(); }}><h2>{fresh ? 'Create your account' : 'Log in'}</h2>
      <label>Email<input type="email" required autoComplete="email" value={form.email} onChange={(e) => set({ email: e.target.value })} /></label>
      <label>Password<input type="password" required minLength={8} autoComplete={fresh ? 'new-password' : 'current-password'} value={form.password} onChange={(e) => set({ password: e.target.value })} /><span className="muted">At least 8 characters</span></label>
      {fresh && <><label>Name (optional)<input value={form.name} maxLength={60} autoComplete="name" onChange={(e) => set({ name: e.target.value })} /></label>
        <DietAndAllergies choices={choices} diet={form.diet} allergens={form.allergens} onDiet={(diet) => set({ diet })} onAllergens={(allergens) => set({ allergens })} />
        <label>City<select value={form.city} onChange={(e) => set({ city: e.target.value })}>{choices.cities.map((c) => <option key={c}>{c}</option>)}</select></label>
        <label>Delivery address (optional)<input value={form.address} maxLength={200} autoComplete="street-address" onChange={(e) => set({ address: e.target.value })} /></label>
        <label>Usual budget for one order, in rupees<input type="number" inputMode="numeric" min={1} max={100000} required value={form.budget} onChange={(e) => set({ budget: e.target.value })} /></label></>}
      <Problem error={error} />
      <button type="submit" className="primary" disabled={busy}>{busy ? 'One moment' : fresh ? 'Create account' : 'Log in'}</button>
      <button type="button" className="link" onClick={() => { setFresh(!fresh); setError(null); }}>{fresh ? 'I already have an account' : 'I need an account'}</button>
    </form></main>;
}
