import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ApiError, DIETS, api, nice, rupees } from './api.ts';
import type { Place } from './location.ts';
import { pictureOf } from './photos.ts';

export const asError = (e: unknown) => (e instanceof ApiError ? e : new ApiError({ code: 'UNKNOWN', message: 'This page had a problem. Reload it and try again.' }));

const FORGOTTEN_MS = 10 * 60_000;
/**
 * Asks again every so often, but only while someone is there: not in a hidden tab, and not after ten minutes without a touch.
 * An open page nobody looks at would otherwise keep the database awake for days. It catches up when the person returns.
 */
export function usePoll(work: () => void, everyMs: number, on = true) {
  const latest = useRef(work); latest.current = work;
  useEffect(() => {
    if (!on) return;
    let seen = Date.now(); let missed = false;
    const tick = () => { if (document.visibilityState === 'visible' && Date.now() - seen < FORGOTTEN_MS) latest.current(); else missed = true; };
    const here = () => { if (document.visibilityState !== 'visible') return; seen = Date.now(); if (missed) { missed = false; latest.current(); } };
    const timer = setInterval(tick, everyMs);
    const signs = ['visibilitychange', 'pointerdown', 'keydown'];
    for (const s of signs) document.addEventListener(s, here);
    return () => { clearInterval(timer); for (const s of signs) document.removeEventListener(s, here); };
  }, [everyMs, on]);
}

export function Problem({ error, retry }: { error: ApiError | null; retry?: () => void }) {
  if (!error) return null;
  return <div className="problem" role="alert"><p>{error.message}</p>{retry && <button type="button" onClick={retry}>Try again</button>}</div>;
}

/** The square mark that every Indian food label carries, with words for screen readers. */
export function VegMark({ type }: { type: string }) {
  return <span className={`vegmark ${type}`} role="img" aria-label={type === 'veg' ? 'Vegetarian' : type === 'egg' ? 'Contains egg' : 'Non-vegetarian'} />;
}
/** An example picture of this kind of dish, not of the restaurant's own plate. The app says so wherever pictures appear. */
export function Photo({ name, id }: { name: string; id?: string }) {
  const photo = pictureOf(name, id);
  const [failed, setFailed] = useState('');
  return photo && failed !== photo.file ? <img onError={() => setFailed(photo.file)} className="photo" src={`/dishes/${photo.file}`} alt="" width="320" height="240" loading="lazy" decoding="async" /> : <span className="photo none" aria-hidden="true">{name[0]}</span>;
}

/** Adds a dish. If the cart holds another restaurant's food, the person decides here whether to start again. */
export function AddButton({ dish, refresh, label = 'Add' }: { dish: { dish_id: string; name: string }; refresh: () => Promise<unknown>; label?: string }) {
  const [state, setState] = useState<'idle' | 'busy' | 'added'>('idle');
  const [error, setError] = useState<ApiError | null>(null);
  const add = async (startNew = false) => {
    setState('busy'); setError(null);
    try {
      await api('POST', '/cart', { dish_id: dish.dish_id, ...(startNew && { start_new_cart: true }) });
      await refresh();
      setState('added'); setTimeout(() => setState('idle'), 1500);
    } catch (e) { setError(asError(e)); setState('idle'); }
  };
  return <div className="add">
    <button type="button" className="secondary" disabled={state === 'busy'} onClick={() => void add()} aria-label={`${label} ${dish.name}`}>{state === 'busy' ? 'Adding' : state === 'added' ? 'Added' : label}</button>
    <span className="sr" role="status">{state === 'added' ? `${dish.name} is in your cart` : ''}</span>
    {error && <div className="problem" role="alert"><p>{error.message}</p>
      {error.offersNewCart && <><button type="button" onClick={() => void add(true)}>Empty the cart and add this</button><button type="button" onClick={() => setError(null)}>Keep my cart</button></>}</div>}
  </div>;
}

export function Dish({ dish, refresh, first, children }: { dish: any; refresh?: () => Promise<unknown>; first?: boolean; children?: ReactNode }) {
  const blocked = dish.can_order === false;
  return <li className={`dish${blocked ? ' blocked' : ''}${first ? ' first' : ''}`}>
    <Photo name={dish.name} id={dish.dish_id} />
    <div className="grow">
      <h4><VegMark type={dish.veg_type} />{dish.name}</h4>
      {dish.restaurant_name && <p className="from">{dish.restaurant_name}</p>}
      <p className="muted"><b className="price">{rupees(dish.price)}</b> <span>{dish.eta_minutes} min</span> <span>Rated {dish.rating}</span></p>
      <p className="muted">{dish.allergens.length ? `Contains ${dish.allergens.map(nice).join(', ')}` : 'No allergens on record'}</p>
      {blocked && <p className="reason">{dish.why_not.join(' ')}</p>}
    </div>
    {refresh && !blocked && <AddButton dish={dish} refresh={refresh} />}
    {children}
  </li>;
}

export interface Choices { cities: string[]; places: Place[]; diets: string[]; allergens: string[] }
export function DietAndAllergies({ choices, diet, allergens, onDiet, onAllergens }: { choices: Choices; diet: string; allergens: string[]; onDiet: (d: string) => void; onAllergens: (a: string[]) => void }) {
  const others = allergens.filter((a) => !choices.allergens.includes(a));
  return <>
    <label>Diet<select value={diet} onChange={(e) => onDiet(e.target.value)}>{choices.diets.map((d) => <option key={d} value={d}>{DIETS[d]}</option>)}</select></label>
    <fieldset><legend>Allergies</legend>
      <div className="checks">{[...choices.allergens, ...others].map((a) => <label key={a}><input type="checkbox" checked={allergens.includes(a)}
        onChange={(e) => onAllergens(e.target.checked ? [...allergens, a] : allergens.filter((x) => x !== a))} />{nice(a)}</label>)}</div>
      <p className="muted">Dishes that contain these are refused, whoever asks for them.</p>
    </fieldset>
  </>;
}
