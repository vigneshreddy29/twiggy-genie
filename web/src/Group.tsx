import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { type ApiError, api, DIETS, rupees } from './api.ts';
import { asError, type Choices, DietAndAllergies, Photo, Problem, VegMark, usePoll } from './parts.tsx';

const Taste = ({ value, onChange }: { value: string; onChange: (v: string) => void }) => <label>Taste<select value={value} onChange={(e) => onChange(e.target.value)}><option value="">No preference</option><option value="spicy">Likes it spicy</option><option value="mild">Likes it mild</option></select></label>;
const Portions = ({ value, onChange }: { value: number; onChange: (v: number) => void }) => <label>Portions<select value={value} onChange={(e) => onChange(Number(e.target.value))}>{[1, 2, 3].map((n) => <option key={n}>{n}</option>)}</select></label>;

const picked = (picks: any[]) => picks.map((p) => `${p.quantity} × ${p.name}`).join(', ');

/** One person's own dishes at the chosen restaurant. Every tap is checked and saved by the server, which answers with what it kept. */
function Picker({ path, headers, onChange }: { path: string; headers?: Record<string, string>; onChange?: () => void }) {
  const [choice, setChoice] = useState<any>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);
  const turn = useRef(0); // An answer that was overtaken by a newer tap is ignored.
  const send = useCallback(async (picks?: { dish_id: string; quantity: number }[]) => {
    const mine = ++turn.current;
    if (picks) { setBusy(true); setError(null); }
    try {
      const now = picks ? await api('PUT', `${path}/picks`, { picks }, headers) : await api('GET', `${path}/menu`, undefined, headers);
      if (mine === turn.current) { setChoice(now); if (picks) onChange?.(); }
    } catch (e) { if (mine === turn.current) setError(asError(e)); }
    if (picks) setBusy(false);
  }, [path, headers, onChange]);
  useEffect(() => { void send(); }, [send]);
  usePoll(() => { if (!busy) void send(); }, 10_000);
  if (!choice) return error ? <Problem error={error} retry={() => { setError(null); void send(); }} /> : <p role="status">Loading the menu</p>;
  if (!choice.restaurant) return null;
  const quantity = (id: string) => choice.picks.find((p: any) => p.dish_id === id)?.quantity ?? 0;
  const set = (id: string, n: number) => void send([...choice.picks.filter((p: any) => p.dish_id !== id), ...(n > 0 ? [{ dish_id: id, quantity: n }] : [])].map(({ dish_id, quantity: q }: any) => ({ dish_id, quantity: q })));
  const others = choice.others.filter((o: any) => o.picks.length);
  return <div className="picker">
    <h2>Your dishes from {choice.restaurant.name}</h2>
    <p role="status">{choice.picks.length ? `You chose ${picked(choice.picks)}, ${rupees(choice.picks_total)}.` : 'Nothing chosen yet. If you leave it, a dish that fits you is chosen for you.'}</p>
    {others.length > 0 && <ul className="people">{others.map((o: any) => <li key={o.name}><b>{o.name}</b><span>{picked(o.picks)}</span></li>)}</ul>}
    <Problem error={error} />
    <ul className="dishes">{[...choice.dishes].sort((a, b) => Number(b.can_order) - Number(a.can_order)).map((d: any) => { const n = quantity(d.dish_id); return <li key={d.dish_id} className={`dish${d.can_order ? '' : ' blocked'}`}><Photo name={d.name} />
      <div className="grow"><h4><VegMark type={d.veg_type} />{d.name}</h4><p className="muted"><b className="price">{rupees(d.price)}</b> <span>Rated {d.rating}</span></p>
        <p className="muted">{d.allergens.length ? `Contains ${d.allergens.join(', ').replace(/_/g, ' ')}` : 'No allergens on record'}</p>{!d.can_order && <p className="reason">{d.why_not.join(' ')}</p>}</div>
      {d.can_order && (n ? <span className="stepper"><button type="button" disabled={busy} onClick={() => set(d.dish_id, n - 1)} aria-label={n === 1 ? `Remove ${d.name}` : `One less ${d.name}`}>−</button><span>{n}</span><button type="button" disabled={busy || n >= 3} onClick={() => set(d.dish_id, n + 1)} aria-label={`One more ${d.name}`}>+</button></span>
        : <div className="add"><button type="button" className="secondary" disabled={busy || choice.picks.length >= 5} onClick={() => set(d.dish_id, 1)} aria-label={`Choose ${d.name}`}>Choose</button></div>)}</li>; })}</ul>
  </div>;
}

/** For the host. The server chooses the dishes; this page only shows and asks. */
export function Group({ refresh, onReady }: { refresh: () => Promise<unknown>; onReady: () => Promise<void> }) {
  const [group, setGroup] = useState<any>(undefined);
  const [form, setForm] = useState({ budget: '1000', minutes: '', shared: false });
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [places, setPlaces] = useState<any[] | null>(null);
  const [choosing, setChoosing] = useState(false);
  const load = useCallback(() => api('GET', '/groups').then((r) => setGroup(r.group), (e) => setError(asError(e))), []);
  useEffect(() => { void load(); }, [load]);
  usePoll(() => void load(), 5000, Boolean(group));
  const id = group?.group_id; const people = group?.members.length;
  useEffect(() => { if (id) api('GET', `/groups/${id}/restaurants`).then((r) => setPlaces(r.restaurants), () => setPlaces(null)); }, [id, people]);
  const run = async (work: () => Promise<void>) => { setBusy(true); setError(null); try { await work(); } catch (e) { setError(asError(e)); } setBusy(false); };
  const patch = (body: object) => run(async () => { const g = await api('PATCH', `/groups/${group.group_id}`, body); setGroup(g.state === 'open' ? g : null); await refresh(); });
  const propose = (startNew = false) => run(async () => { await api('POST', `/groups/${group.group_id}/propose`, { ...(startNew && { start_new_cart: true }) }); await refresh(); await onReady(); });

  if (group === undefined) return <section className="page narrow"><h1>Group order</h1>{error ? <Problem error={error} retry={() => { setError(null); void load(); }} /> : <p role="status">Loading</p>}</section>;
  if (!group) return <section className="page narrow"><h1>One order that fits everyone</h1><p>Share a link and each person adds their own diet, allergies and taste. Choose a restaurant and let people pick their own dishes, or let the server find one with a dish for every person. Either way it stays within your budget.</p>
    <form onSubmit={(e) => { e.preventDefault(); void run(async () => setGroup(await api('POST', '/groups', { budget: Number(form.budget), max_eta_minutes: form.minutes ? Number(form.minutes) : null, shared_dish: form.shared }))); }}>
      <label>Budget for the whole group, in rupees<input type="number" inputMode="numeric" min={1} max={20000} required value={form.budget} onChange={(e) => setForm({ ...form, budget: e.target.value })} /></label>
      <label>Deliver within, in minutes (optional)<input type="number" inputMode="numeric" min={1} max={300} value={form.minutes} onChange={(e) => setForm({ ...form, minutes: e.target.value })} /></label>
      <label className="tick"><input type="checkbox" checked={form.shared} onChange={(e) => setForm({ ...form, shared: e.target.checked })} />Add one dish to share that suits everyone</label>
      <Problem error={error} /><button type="submit" className="primary" disabled={busy}>Create group</button></form></section>;

  const link = `${location.origin}/join/${group.code}`;
  const host = group.members.find((m: any) => m.is_host);
  return <section className="page narrow"><h1>Order together</h1>
    <label htmlFor="link">Send this link to your group</label>
    <div className="link-box"><input id="link" readOnly value={link} onFocus={(e) => e.target.select()} /><button type="button" className="secondary" onClick={() => { navigator.clipboard?.writeText(link).then(() => setCopied(true), () => document.querySelector<HTMLInputElement>('#link')?.select()); }}>{copied ? 'Copied' : 'Copy'}</button></div>
    <p className="muted">{group.invite_open ? `New people can join until ${new Date(group.expires_at).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}.` : 'Nobody new can join with this link.'} {new Date(group.expires_at).getTime() > Date.now() && <button type="button" className="link" disabled={busy} onClick={() => void patch({ invite_open: !group.invite_open })}>{group.invite_open ? 'Stop new people joining' : 'Let new people join'}</button>}</p>
    <p>{rupees(group.budget)} for everyone{group.max_eta_minutes ? `, within ${group.max_eta_minutes} minutes` : ''}{group.shared_dish ? ', with one dish to share' : ''}.</p>
    <h2>{group.members.length} {group.members.length === 1 ? 'person' : 'people'} so far</h2>
    <ul className="members" aria-live="polite">{group.members.map((m: any) => <li key={m.member_id}><span><b>{m.name}</b>{m.is_host ? ' (you)' : ''} <span className="muted">{[m.quantity > 1 && `${m.quantity} portions`, m.prefers && `likes it ${m.prefers}`, m.has_allergies && 'has allergies'].filter(Boolean).join(', ')}</span>{group.restaurant && <span className="chose">{m.picks.length ? picked(m.picks) : 'No dish chosen yet'}</span>}</span>
      {!m.is_host && <button type="button" className="link" disabled={busy} onClick={() => void run(async () => setGroup(await api('DELETE', `/groups/${group.group_id}/members/${m.member_id}`)))}>Remove<span className="sr"> {m.name}</span></button>}</li>)}</ul>
    <div className="row"><Taste value={host.prefers ?? ''} onChange={(v) => void patch({ host: { prefers: v || null, quantity: host.quantity } })} /><Portions value={host.quantity} onChange={(q) => void patch({ host: { prefers: host.prefers, quantity: q } })} /></div>
    {places && <label>Restaurant<select value={group.restaurant?.restaurant_id ?? ''} disabled={busy} onChange={(e) => void patch({ restaurant_id: e.target.value || null })}><option value="">Let the server choose the best one</option>
      {places.map((p) => <option key={p.restaurant_id} value={p.restaurant_id}>{p.name}, {p.cuisine}, rated {p.rating}{p.suits_everyone ? '' : ' (not for everyone)'}</option>)}</select></label>}
    <p className="muted">{group.restaurant ? 'Everyone can now choose their own dishes. Whoever does not gets one chosen for them. Changing the restaurant clears what people chose.' : 'Choose a restaurant if you want people to pick their own dishes.'}</p>
    {group.restaurant && <p><button type="button" className="secondary" aria-expanded={choosing} onClick={() => setChoosing(!choosing)}>{choosing ? 'Hide the menu' : 'Choose my dishes'}</button></p>}
    {group.restaurant && choosing && <Picker key={group.restaurant.restaurant_id} path={`/groups/${group.group_id}`} onChange={load} />}
    <p className="muted">Your own diet and allergies come from your profile. Other people's allergies are checked but not shown to you.</p>
    <Problem error={error} />
    {error?.offersNewCart && <button type="button" onClick={() => void propose(true)}>Empty my cart and continue</button>}
    {error?.details.revisions?.map((r: any, i: number) => <p key={i}><button type="button" disabled={busy} onClick={() => void patch({ ...(r.budget && { budget: r.budget }), ...(r.max_eta_minutes && { max_eta_minutes: r.max_eta_minutes }) })}>
      Change to {[r.budget && `a ${rupees(r.budget)} budget`, r.max_eta_minutes && `${r.max_eta_minutes} minutes`].filter(Boolean).join(' and ')}</button> <span className="muted">Works: {rupees(r.total)}, about {r.eta_minutes} min, {r.restaurant_name}</span></p>)}
    <div className="row"><button type="button" className="primary" disabled={busy} onClick={() => void propose()}>{busy ? 'Working' : group.restaurant ? 'Review the group order' : 'Choose dishes for everyone'}</button><button type="button" className="link" disabled={busy} onClick={() => void patch({ close: true })}>Close this group</button></div>
  </section>;
}

/** For someone who opened the link. No account; a private key kept on this device opens only their own entry. */
export function Join({ code }: { code: string }) {
  const store = `twiggy-group-${code}`;
  const [saved, setSaved] = useState<any>(() => { try { return JSON.parse(localStorage.getItem(store) ?? 'null'); } catch { return null; } });
  const [info, setInfo] = useState<any>(null);
  const [choices, setChoices] = useState<Choices | null>(null);
  const [form, setForm] = useState({ name: saved?.entry.name ?? '', diet: saved?.entry.diet ?? 'nonveg', allergens: (saved?.entry.allergens ?? []) as string[], prefers: saved?.entry.prefers ?? '', quantity: saved?.entry.quantity ?? 1 });
  const [editing, setEditing] = useState(!saved);
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);
  const [removed, setRemoved] = useState<string[]>([]);
  const load = useCallback(() => { setError(null); Promise.all([api('GET', `/join/${code}`), api('GET', '/choices')]).then(([i, c]) => { setInfo(i); setChoices(c); }, (e) => setError(asError(e))); }, [code]);
  useEffect(load, [load]);
  usePoll(() => { api('GET', `/join/${code}`).then(setInfo, () => { /* the next try may work */ }); }, 10_000);
  const key = saved?.key as string | undefined;
  const headers = useMemo(() => ({ 'x-member-key': key ?? '' }), [key]);
  const keep = (value: any) => { setSaved(value); try { if (value) localStorage.setItem(store, JSON.stringify(value)); else localStorage.removeItem(store); } catch { /* private browsing: it lasts until the page closes */ } };
  const run = async (work: () => Promise<void>) => { setBusy(true); setError(null); try { await work(); } catch (e) { setError(asError(e)); } setBusy(false); };
  const submit = () => run(async () => {
    const entry = { ...form, prefers: form.prefers || null };
    const r = saved ? await api('PUT', `/join/${code}/me`, entry, { 'x-member-key': saved.key }) : await api('POST', `/join/${code}`, entry);
    keep({ key: saved?.key ?? r.member_key, entry: r.saved }); setRemoved(r.removed ?? []); setEditing(false); setInfo(await api('GET', `/join/${code}`));
  });
  const leave = () => run(async () => { await api('DELETE', `/join/${code}/me`, undefined, { 'x-member-key': saved.key }); keep(null); setEditing(true); setInfo(await api('GET', `/join/${code}`)); });
  return <><header className="top"><span className="brand">Twiggy Genie</span></header><main className="page narrow">
    {!info || !choices ? error ? <Problem error={error} retry={load} /> : <p role="status">Opening the group</p> : <>
      <h1>{info.host_name}'s group order in {info.city}</h1>
      {info.member_names.length > 0 && <p>In so far: {info.member_names.join(', ')}.</p>}
      {info.state !== 'open' ? <p role="status">{info.state === 'ordered' ? 'This order has been placed.' : info.state === 'expired' ? 'This link has expired. Ask for a new one.' : `${info.host_name} closed this group.`}</p>
        : !saved && !info.invite_open ? <p role="status">{info.host_name} has stopped letting new people in.</p>
        : !editing ? <><p role="status"><b>You are in, {saved.entry.name}.</b> {DIETS[saved.entry.diet]}{saved.entry.allergens.length ? `, no ${saved.entry.allergens.join(', no ').replace(/_/g, ' ')}` : ''}. {info.restaurant ? `${info.host_name} places the order.` : `${info.host_name} will choose when everyone has joined.`}</p>{removed.length > 0 && <p className="reason" role="alert">{removed.join(', ')} no longer fits your entry and was removed.</p>}<div className="row"><button type="button" className="secondary" onClick={() => setEditing(true)}>Change my entry</button><button type="button" className="link" disabled={busy} onClick={() => void leave()}>Leave the group</button></div><Problem error={error} />{info.restaurant && <Picker key={`${info.restaurant.restaurant_id} ${JSON.stringify(saved.entry)}`} path={`/join/${code}/me`} headers={headers} />}</>
          : <form onSubmit={(e) => { e.preventDefault(); void submit(); }}><label>Your name<input required maxLength={40} autoComplete="given-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
            <DietAndAllergies choices={choices} diet={form.diet} allergens={form.allergens} onDiet={(diet) => setForm({ ...form, diet })} onAllergens={(allergens) => setForm({ ...form, allergens })} />
            <div className="row"><Taste value={form.prefers} onChange={(prefers) => setForm({ ...form, prefers })} /><Portions value={form.quantity} onChange={(quantity) => setForm({ ...form, quantity })} /></div>
            <p className="muted">{info.host_name} sees your name, taste, dishes and whether you have allergies, but not which ones. Others in the group see your name and dishes.</p>
            <Problem error={error} /><button type="submit" className="primary" disabled={busy}>{busy ? 'Saving' : saved ? 'Save my entry' : 'Join the group'}</button></form>}
    </>}
  </main></>;
}
