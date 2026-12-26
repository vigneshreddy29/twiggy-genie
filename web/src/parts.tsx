import { useState, type ReactNode } from 'react';
import { DishArt } from './Art.tsx';
import { ApiError, DIETS, api, nice, rupees } from './api.ts';

export const asError = (e: unknown) => (e instanceof ApiError ? e : new ApiError({ code: 'UNKNOWN', message: 'This page had a problem. Reload it and try again.' }));

export function Problem({ error, retry }: { error: ApiError | null; retry?: () => void }) {
  if (!error) return null;
  return <div className="problem" role="alert"><p>{error.message}</p>{retry && <button type="button" onClick={retry}>Try again</button>}</div>;
}

/** The green or red square that every Indian food label carries, with words for screen readers. */
export function VegMark({ type }: { type: string }) {
  return <span className={`vegmark ${type}`} role="img" aria-label={type === 'veg' ? 'Vegetarian' : type === 'egg' ? 'Contains egg' : 'Non-vegetarian'} />;
}
const SPICE = ['not spicy', 'mild', 'a little spicy', 'spicy', 'very spicy', 'extremely spicy'];

export interface Shared { refresh: () => Promise<void>; version: number }

/** Adds a dish. If the cart holds another restaurant's food, the person decides here whether to start again. */
export function AddButton({ dish, refresh, label = 'Add' }: { dish: { dish_id: string; name: string }; refresh: () => Promise<void>; label?: string }) {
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
    {error && <div className="problem" role="alert"><p>{error.message}</p>
      {error.offersNewCart && <><button type="button" onClick={() => void add(true)}>Empty the cart and add this</button><button type="button" onClick={() => setError(null)}>Keep my cart</button></>}</div>}
  </div>;
}

export function Dish({ dish, refresh, why, children }: { dish: any; refresh?: () => Promise<void>; why?: string[]; children?: ReactNode }) {
  const blocked = dish.can_order === false;
  return <li className={blocked ? 'dish blocked' : 'dish'}>
    <DishArt name={dish.name} size={72} />
    <div className="grow">
      <div className="name"><VegMark type={dish.veg_type} /><strong>{dish.name}</strong></div>
      {dish.restaurant_name && <div>{dish.restaurant_name}</div>}
      <div><b className="price">{rupees(dish.price)}</b> <span className="muted">about {dish.eta_minutes} min, rated {dish.rating}, {SPICE[dish.spice_level]}</span></div>
      <div className="muted">{dish.allergens.length ? `Contains ${dish.allergens.map(nice).join(', ')}` : 'No allergens listed by the restaurant'}</div>
      {blocked && <div className="reason">{dish.why_not.join(' ')}</div>}
      {children}
    </div>
    {refresh && !blocked && <AddButton dish={dish} refresh={refresh} />}
    {why && why.length > 0 && <div className="why">Why Genie picked this first<ul>{why.map((w) => <li key={w}>{w}</li>)}</ul></div>}
  </li>;
}

export interface Choices { cities: string[]; diets: string[]; allergens: string[] }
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
