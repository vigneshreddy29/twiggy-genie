import { useState } from 'react';
import { type ApiError, api, nice, rupees } from './api.ts';
import { asError, Dish, Photo, Problem } from './parts.tsx';

/**
 * Every requirement is one of three kinds, and looks the same everywhere:
 * "never" (allergies, never relaxed), "limit" (only the person can change it) and "wish" (a taste).
 */
export type Kind = 'never' | 'limit' | 'wish';
export interface Asked { type: string; value: string; level: 'limit' | 'wish'; from_total?: boolean }
const PREFER: Record<string, string> = { cheapest: 'Cheapest first', fastest: 'Fastest first', best_rated: 'Best rated first' };

export function ruleWords(type: string, value: string): string {
  if (type === 'allergen') return `No ${nice(value)}`;
  if (type === 'diet') return value === 'nonveg' ? 'Eats everything' : value === 'jain' ? 'Jain' : value === 'eggetarian' ? 'Vegetarian with egg' : 'Vegetarian';
  if (type === 'max_total') return `Up to ${rupees(Number(value))} in total`;
  if (type === 'max_price') return `Up to ${rupees(Number(value))} a dish`;
  if (type === 'max_eta_minutes') return `Within ${value} minutes`;
  if (type === 'min_rating') return `Rated ${value} or more`;
  if (type === 'prefer') return PREFER[value] ?? nice(value);
  if (type === 'veg') return 'Vegetarian';
  return value[0]!.toUpperCase() + value.slice(1);
}
export const kindOf = (type: string): Kind => (type === 'allergen' ? 'never' : ['taste', 'spicy', 'mild', 'cuisine', 'food', 'prefer'].includes(type) ? 'wish' : 'limit');
const KIND: Record<Kind, string> = { never: 'Never relaxed', limit: 'Only you can change it', wish: 'Preference' };

export function Rule({ type, value }: { type: string; value: string }) {
  const kind = kindOf(type);
  return <span className={`rule ${kind}`} title={KIND[kind]}>{ruleWords(type, value)}<span className="sr"> ({KIND[kind]})</span></span>;
}

/** The same rule can stand in the profile and be said again in the chat. Both are kept; it is shown once. The profile comes first. */
const once = (rules: any[]): any[] => rules.filter((r, i) => rules.findIndex((x) => x.type === r.type && x.value === r.value) === i);
const ALSO: Record<string, string> = { chat: 'Also said in this chat', app: 'Also chosen in the app', assistant: 'Also given by your assistant' };

/** Profile and stated rules, plus what this one request asked for, without saying anything twice. */
export function merged(asked: Asked[], active: any[]): { type: string; value: string }[] {
  const saved = once(active).filter((r) => !(r.type === 'diet' && r.value === 'nonveg'));
  const vegSaved = saved.some((r) => r.type === 'diet' && r.value !== 'eggetarian');
  // What this request said may also be in the ledger by now, so show it once.
  const known = new Set(saved.map((r) => ruleWords(r.type, r.value)));
  // The server marks a dish price that only came from the total. One that the person named is always shown, even with the same number.
  const repeats = (a: Asked) => a.type === 'max_price' && a.from_total === true && saved.some((r) => r.type === 'max_total' && r.value === a.value);
  const all = [...saved.map((r) => ({ type: r.type, value: r.value })), ...asked.filter((a) => !((a.type === 'veg' || a.type === 'jain') && vegSaved) && !known.has(ruleWords(a.type, a.value)) && !repeats(a))];
  const order: Kind[] = ['never', 'limit', 'wish'];
  return all.sort((a, b) => order.indexOf(kindOf(a.type)) - order.indexOf(kindOf(b.type)));
}

/** Shown under a request: how the server read it. */
export function Reading({ asked, active }: { asked: Asked[]; active: any[] }) {
  const rules = merged(asked, active);
  if (!rules.length) return null;
  return <div className="reading"><span className="label">Checked against</span><ul>{rules.map((r) => <li key={r.type + r.value}><Rule {...r} /></li>)}</ul></div>;
}

const SPICE = ['not spicy', 'mild', 'a little spicy', 'spicy', 'very spicy', 'extremely spicy'];
const MARK: Record<string, string> = { veg: 'vegetarian', egg: 'contains egg', nonveg: 'non-vegetarian' };
/** What the dish's own record says about each requirement. It shows data; the server has already decided. */
export function Evidence({ dish, asked, active, why }: { dish: any; asked: Asked[]; active: any[]; why?: string[] }) {
  const says = (type: string): string | null => {
    if (type === 'allergen') return dish.allergens.length ? `Record lists ${dish.allergens.map(nice).join(', ')}` : 'Record lists no allergens';
    if (type === 'diet' || type === 'veg') return `Marked ${MARK[dish.veg_type] ?? dish.veg_type}${dish.jain_friendly ? ', Jain friendly' : ''}`;
    if (type === 'jain') return dish.jain_friendly ? 'Marked Jain friendly' : 'Not marked Jain friendly';
    if (type === 'max_price' || type === 'max_total') return rupees(dish.price);
    if (type === 'max_eta_minutes') return `About ${dish.eta_minutes} minutes`;
    if (type === 'taste' || type === 'spicy' || type === 'mild') return `Spice ${dish.spice_level} of 5, ${SPICE[dish.spice_level]}`;
    return null;
  };
  const rows = merged(asked, active).flatMap((r) => { const text = says(r.type); return text ? [{ ...r, text }] : []; });
  return <details className="evidence"><summary>Why this recommendation?</summary>
    {rows.length > 0 && <table><thead><tr><th scope="col">You need</th><th scope="col">Restaurant’s record</th></tr></thead><tbody>{rows.map((r) => <tr key={r.type + r.value}><th scope="row"><Rule type={r.type} value={r.value} /></th><td>{r.text}</td></tr>)}</tbody></table>}
    {why && why.length > 0 && <><p>Ranked first among everything that fits:</p><ul>{why.map((w) => <li key={w}>{w}</li>)}</ul></>}
    <p className="muted">Records do not cover shared kitchens or cross-contact.</p>
  </details>;
}

const REASON: Record<string, string> = {
  ALLERGEN_BLOCKED: 'contain something you are allergic to', ALLERGEN_UNVERIFIABLE: 'have no record for one of your allergies', DIET_BLOCKED: 'do not fit your diet', RESTAURANT_CLOSED: 'closed right now',
};
const LIMIT: Record<string, { is: string; words: (v: string) => string; allow: (v: string) => string }> = {
  max_price: { is: 'Price limit', words: (v) => rupees(Number(v)), allow: (v) => `Allow ${rupees(Number(v))}` },
  max_eta_minutes: { is: 'Time limit', words: (v) => `${v} minutes`, allow: (v) => `Wait ${v} minutes` },
  min_spice: { is: 'Spice', words: (v) => `level ${v} or more`, allow: () => 'Accept it milder' },
  max_spice: { is: 'Spice', words: (v) => `level ${v} or less`, allow: () => 'Accept it spicier' },
  min_rating: { is: 'Rating', words: (v) => `${v} or more`, allow: (v) => `Accept ${v}` },
  cuisine: { is: 'Cuisine', words: (v) => v, allow: () => 'Accept this cuisine' },
};
/** Allergies and diet can never be in "closest": the server does not offer them, so nothing here can loosen them. */
export function Recovery({ found, asked, active, refresh, closed }: { found: any; asked: Asked[]; active: any[]; refresh: () => Promise<unknown>; closed?: boolean }) {
  const blocked = found.reasons.filter((r: any) => REASON[r.code]);
  const unknown = found.reasons.find((r: any) => r.code === 'NOT_ON_ANY_MENU');
  return <section className="recovery" aria-label="No exact match">
    <h3>Nothing fits every requirement</h3>
    <ul className="blockers">
      {found.closest.map((c: any) => <li key={c.change}><b>{LIMIT[c.change]!.is}</b> of {LIMIT[c.change]!.words(c.from)} is in the way.</li>)}
      {blocked.map((r: any) => <li key={r.code}><b>{r.count}</b> {r.code === 'RESTAURANT_CLOSED' ? `${r.count === 1 ? 'restaurant that has it is' : 'restaurants that have it are'} closed right now.` : `matching ${r.count === 1 ? 'dish was' : 'dishes were'} left out: they ${REASON[r.code]}.`}</li>)}
      {unknown && <li>Not on any menu here: <b>{unknown.source.replace('asked for: ', '')}</b>.</li>}
      {!found.closest.length && !blocked.length && !unknown && <li>{found.explanation}</li>}
    </ul>
    {found.closest.map((c: any) => <Change key={c.change} c={c} asked={asked} active={active} refresh={refresh} closed={closed} />)}
    {found.alternatives.length > 0 && <><h4>{found.closest.length ? 'Or keep every limit and have' : 'These do fit your limits'}</h4>
      <ul className="dishes">{found.alternatives.map((d: any) => <Dish key={d.dish_id} dish={d} refresh={refresh} />)}</ul></>}
  </section>;
}

function Change({ c, asked, active, refresh, closed }: { c: any; asked: Asked[]; active: any[]; refresh: () => Promise<unknown>; closed?: boolean }) {
  const [state, setState] = useState<'idle' | 'busy' | 'done'>('idle');
  const [error, setError] = useState<ApiError | null>(null);
  const limit = LIMIT[c.change]!;
  const spice = c.change === 'min_spice' || c.change === 'max_spice';
  // The button names the new number, so pressing it is the person's own permission to raise that one limit of the order.
  const type = c.change === 'max_price' ? 'max_total' : c.change;
  const raise = active.some((r) => r.type === type && Number(r.value) < Number(c.to)) && { [type]: Number(c.to) };
  const stays = merged(asked, active).filter((r) => r.type !== c.change && !(raise && r.type === type) && !(spice && ['taste', 'spicy', 'mild'].includes(r.type)) && r.type !== 'food' && r.type !== 'prefer');
  const allow = async (fresh = false) => {
    setState('busy'); setError(null);
    try { await api('POST', '/cart', { dish_id: c.dish.dish_id, ...raise, ...(fresh && { start_new_cart: true }) }); await refresh(); setState('done'); } catch (e) { setError(asError(e)); setState('idle'); }
  };
  return <article className="change"><Photo name={c.dish.name} id={c.dish.dish_id} />
    <div className="grow"><h4>{c.dish.name}</h4><p className="muted">{c.dish.restaurant_name}, {rupees(c.dish.price)}, about {c.dish.eta_minutes} min</p>
      <p className="trade"><s>{limit.words(c.from)}</s> <span aria-hidden="true">to</span><span className="sr">would become</span> <b>{c.change === 'cuisine' ? c.to.split(', ')[0] : limit.words(c.to)}</b> <span className="impact">{c.impact}</span></p>
      {stays.length > 0 && <div className="stays"><span className="label">Stays the same</span><ul>{stays.map((r) => <li key={r.type + r.value}><Rule {...r} /></li>)}</ul></div>}
      {state === 'done' ? <p role="status"><b>Added to your cart</b> with your permission.</p> : closed ? <p className="muted">This was offered earlier. Ask Genie again to use it.</p> : <button type="button" className="secondary" disabled={state === 'busy'} onClick={() => void allow()}>{state === 'busy' ? 'Adding' : `${limit.allow(c.to)} and add it`}</button>}
      {error && <div className="problem" role="alert"><p>{error.message}</p>{error.offersNewCart && <><button type="button" onClick={() => void allow(true)}>Empty the cart and add this</button><button type="button" onClick={() => setError(null)}>Keep my cart</button></>}</div>}
    </div></article>;
}

/** The ledger as it stands, on the ticket. A rule is removed only here, by the person. */
export function Ledger({ active, refresh, onEditProfile }: { active: any[]; refresh: () => Promise<unknown>; onEditProfile: () => void }) {
  const [asking, setAsking] = useState<string | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const remove = async (id: string) => { setError(null); try { await api('DELETE', `/constraints/${id}`); setAsking(null); await refresh(); } catch (e) { setError(asError(e)); } };
  const group = (kind: Kind, name: string) => {
    const list = once(active.filter((r) => kindOf(r.type) === kind));
    const also = (r: any) => active.find((x) => x.type === r.type && x.value === r.value && x.id !== r.id);
    return list.length > 0 && <div className="ledger-group"><h3>{name}</h3><ul>{list.map((r) => <li key={r.id} className={r.source === 'profile' ? '' : 'said-now'}>
      <Rule type={r.type} value={r.value} />{also(r) && <span className="muted">{ALSO[also(r).source]}</span>}
      {r.source === 'profile' ? <button type="button" className="link" onClick={onEditProfile} aria-label={`Change ${ruleWords(r.type, r.value)} in your profile`}>Profile</button>
        : asking === r.id ? <span className="ask">{r.type === 'allergen' ? `Allow dishes with ${nice(r.value)}?` : 'Remove it?'} <button type="button" onClick={() => void remove(r.id)}>Remove</button><button type="button" onClick={() => setAsking(null)}>Keep</button></span>
          : <button type="button" className="link" onClick={() => setAsking(r.id)} aria-label={`Remove ${ruleWords(r.type, r.value)}`}>Remove</button>}
    </li>)}</ul></div>;
  };
  return <section className="ledger" aria-label="Your requirements">{group('never', 'Never')}{group('limit', 'Only you can change')}{group('wish', 'Preferences for this order')}<Problem error={error} /></section>;
}
