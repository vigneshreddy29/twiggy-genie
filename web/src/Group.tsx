import { useCallback, useEffect, useState } from 'react';
import { type ApiError, api, DIETS, rupees } from './api.ts';
import { asError, type Choices, DietAndAllergies, Problem } from './parts.tsx';

const Taste = ({ value, onChange }: { value: string; onChange: (v: string) => void }) => <label>Taste<select value={value} onChange={(e) => onChange(e.target.value)}><option value="">No preference</option><option value="spicy">Likes it spicy</option><option value="mild">Likes it mild</option></select></label>;
const Portions = ({ value, onChange }: { value: number; onChange: (v: number) => void }) => <label>Portions<select value={value} onChange={(e) => onChange(Number(e.target.value))}>{[1, 2, 3].map((n) => <option key={n}>{n}</option>)}</select></label>;

/** For the host. The server chooses the dishes; this page only shows and asks. */
export function Group({ refresh, onReady }: { refresh: () => Promise<void>; onReady: () => Promise<void> }) {
  const [group, setGroup] = useState<any>(undefined);
  const [form, setForm] = useState({ budget: '1000', minutes: '', shared: false });
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const load = useCallback(() => api('GET', '/groups').then((r) => setGroup(r.group), (e) => setError(asError(e))), []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { if (!group) return; const t = setInterval(() => void load(), 5000); return () => clearInterval(t); }, [Boolean(group), load]);
  const run = async (work: () => Promise<void>) => { setBusy(true); setError(null); try { await work(); } catch (e) { setError(asError(e)); } setBusy(false); };
  const patch = (body: object) => run(async () => { const g = await api('PATCH', `/groups/${group.group_id}`, body); setGroup(g.state === 'open' ? g : null); await refresh(); });
  const propose = (startNew = false) => run(async () => { await api('POST', `/groups/${group.group_id}/propose`, { ...(startNew && { start_new_cart: true }) }); await refresh(); await onReady(); });

  if (group === undefined) return <section className="page narrow"><h1>Group order</h1>{error ? <Problem error={error} retry={() => { setError(null); void load(); }} /> : <p role="status">Loading</p>}</section>;
  if (!group) return <section className="page narrow"><h1>One order, everyone happy</h1><p>The Jain friend, the spice lover, the one with the nut allergy: share a link and each adds their own rules. Genie picks a dish for every person from one restaurant, within your budget.</p>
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
    <p>{rupees(group.budget)} for everyone{group.max_eta_minutes ? `, within ${group.max_eta_minutes} minutes` : ''}{group.shared_dish ? ', with one dish to share' : ''}.</p>
    <h2>{group.members.length} {group.members.length === 1 ? 'person' : 'people'} so far</h2>
    <ul className="members" aria-live="polite">{group.members.map((m: any) => <li key={m.member_id}><span><b>{m.name}</b>{m.is_host ? ' (you)' : ''} <span className="muted">{[m.quantity > 1 && `${m.quantity} portions`, m.prefers && `likes it ${m.prefers}`, m.has_allergies && 'has allergies'].filter(Boolean).join(', ')}</span></span>
      {!m.is_host && <button type="button" className="link" disabled={busy} onClick={() => void run(async () => setGroup(await api('DELETE', `/groups/${group.group_id}/members/${m.member_id}`)))}>Remove<span className="sr"> {m.name}</span></button>}</li>)}</ul>
    <div className="row"><Taste value={host.prefers ?? ''} onChange={(v) => void patch({ host: { prefers: v || null, quantity: host.quantity } })} /><Portions value={host.quantity} onChange={(q) => void patch({ host: { prefers: host.prefers, quantity: q } })} /></div>
    <p className="muted">Your own diet and allergies come from your profile. Other people's allergies are checked but not shown to you.</p>
    <Problem error={error} />
    {error?.offersNewCart && <button type="button" onClick={() => void propose(true)}>Empty my cart and continue</button>}
    {error?.details.revisions?.map((r: any, i: number) => <p key={i}><button type="button" disabled={busy} onClick={() => void patch({ ...(r.budget && { budget: r.budget }), ...(r.max_eta_minutes && { max_eta_minutes: r.max_eta_minutes }) })}>
      Change to {[r.budget && `a ${rupees(r.budget)} budget`, r.max_eta_minutes && `${r.max_eta_minutes} minutes`].filter(Boolean).join(' and ')}</button> <span className="muted">Works: {rupees(r.total)}, about {r.eta_minutes} min, {r.restaurant_name}</span></p>)}
    <div className="row"><button type="button" className="primary" disabled={busy} onClick={() => void propose()}>{busy ? 'Working' : 'Choose dishes for everyone'}</button><button type="button" className="link" disabled={busy} onClick={() => void patch({ close: true })}>Close this group</button></div>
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
  const load = useCallback(() => { setError(null); Promise.all([api('GET', `/join/${code}`), api('GET', '/choices')]).then(([i, c]) => { setInfo(i); setChoices(c); }, (e) => setError(asError(e))); }, [code]);
  useEffect(load, [load]);
  const keep = (value: any) => { setSaved(value); try { if (value) localStorage.setItem(store, JSON.stringify(value)); else localStorage.removeItem(store); } catch { /* private browsing: it lasts until the page closes */ } };
  const run = async (work: () => Promise<void>) => { setBusy(true); setError(null); try { await work(); } catch (e) { setError(asError(e)); } setBusy(false); };
  const submit = () => run(async () => {
    const entry = { ...form, prefers: form.prefers || null };
    const r = saved ? await api('PUT', `/join/${code}/me`, entry, { 'x-member-key': saved.key }) : await api('POST', `/join/${code}`, entry);
    keep({ key: saved?.key ?? r.member_key, entry: r.saved }); setEditing(false); setInfo(await api('GET', `/join/${code}`));
  });
  const leave = () => run(async () => { await api('DELETE', `/join/${code}/me`, undefined, { 'x-member-key': saved.key }); keep(null); setEditing(true); setInfo(await api('GET', `/join/${code}`)); });
  return <><header className="plain-top"><span className="brand">Twiggy Genie</span></header><main className="page narrow">
    {!info || !choices ? error ? <Problem error={error} retry={load} /> : <p role="status">Opening the group</p> : <>
      <h1>{info.host_name}'s group order in {info.city}</h1>
      <p>In so far: {info.member_names.join(', ')}.</p>
      {info.state !== 'open' ? <p role="status">{info.state === 'ordered' ? 'This order has been placed.' : `${info.host_name} closed this group.`}</p>
        : !editing ? <><p role="status"><b>You are in, {saved.entry.name}.</b> {DIETS[saved.entry.diet]}{saved.entry.allergens.length ? `, no ${saved.entry.allergens.join(', no ').replace(/_/g, ' ')}` : ''}. {info.host_name} will choose when everyone has joined.</p><div className="row"><button type="button" className="secondary" onClick={() => setEditing(true)}>Change my entry</button><button type="button" className="link" disabled={busy} onClick={() => void leave()}>Leave the group</button></div><Problem error={error} /></>
          : <form onSubmit={(e) => { e.preventDefault(); void submit(); }}><label>Your name<input required maxLength={40} autoComplete="given-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
            <DietAndAllergies choices={choices} diet={form.diet} allergens={form.allergens} onDiet={(diet) => setForm({ ...form, diet })} onAllergens={(allergens) => setForm({ ...form, allergens })} />
            <div className="row"><Taste value={form.prefers} onChange={(prefers) => setForm({ ...form, prefers })} /><Portions value={form.quantity} onChange={(quantity) => setForm({ ...form, quantity })} /></div>
            <p className="muted">{info.host_name} sees your name, taste and whether you have allergies, but not which ones.</p>
            <Problem error={error} /><button type="submit" className="primary" disabled={busy}>{busy ? 'Saving' : saved ? 'Save my entry' : 'Join the group'}</button></form>}
    </>}
  </main></>;
}
