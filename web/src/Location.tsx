import { useEffect, useId, useRef, useState } from 'react';
import { type ApiError, api } from './api.ts';
import { explain, type Found, locate, type Place } from './location.ts';
import { asError, Problem } from './parts.tsx';

const KEPT = 'twiggy-city';
/** The city name only, so the front page remembers it before there is an account. */
export const keepCity = (city: string) => { try { localStorage.setItem(KEPT, city); } catch { /* private window: the account still remembers */ } };
export const keptCity = (cities: string[]): string | undefined => { try { return cities.find((c) => c === localStorage.getItem(KEPT)); } catch { return undefined; } };

function useLocate(places: Place[]) {
  const [state, setState] = useState<'idle' | 'asking' | Found>('idle');
  const turn = useRef(0);
  /** A late answer is ignored once the person has chosen for themselves or closed the panel. */
  const clear = () => { turn.current++; setState('idle'); };
  const ask = async () => {
    const mine = ++turn.current;
    setState('asking');
    const found = await locate(places, navigator.geolocation, window.isSecureContext);
    if (turn.current === mine) setState(found);
    return turn.current === mine ? found : null;
  };
  return { state, ask, clear };
}

/** The city to offer. When it is only the nearest one, the person decides: it is never filled in for them. */
const suggested = (s: 'idle' | 'asking' | Found) => (typeof s !== 'object' ? undefined : s.ok ? s.city : 'nearest' in s ? s.nearest : undefined);
const Pin = () => <svg className="pin" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M8 14.5S3 9.9 3 6.4a5 5 0 0 1 10 0c0 3.5-5 8.1-5 8.1Z" fill="none" stroke="currentColor" strokeWidth="1.5" /><circle cx="8" cy="6.4" r="1.6" fill="currentColor" /></svg>;
const PRIVATE = 'Your browser asks you first. Only the city is saved; your exact location stays on this device.';

/** In the header: where food goes, and how to change it. */
export function Locator({ user, places, onMove, onAddress }: { user: { city: string; address: string }; places: Place[]; onMove: (city: string) => Promise<void>; onAddress: () => void }) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState('');
  const [asked, setAsked] = useState('');
  const [error, setError] = useState<ApiError | null>(null);
  const { state, ask, clear } = useLocate(places);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const title = useId();
  const close = (back = true) => { setOpen(false); setAsked(''); setError(null); clear(); if (back) button.current?.focus(); };
  useEffect(() => {
    if (!open) return;
    const outside = (e: Event) => { if (!root.current?.contains(e.target as Node)) close(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    document.addEventListener('pointerdown', outside); document.addEventListener('focusin', outside); document.addEventListener('keydown', key);
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('focusin', outside); document.removeEventListener('keydown', key); };
  }, [open]);

  const near = suggested(state);
  const ownAddress = user.address !== `${user.city} city centre`;
  const move = async (city: string, sure = false) => {
    clear(); setError(null);
    if (city === user.city) return close();
    if (ownAddress && !sure) return setAsked(city);
    setSaving(city);
    try { await onMove(city); close(); } catch (e) { setError(asError(e)); setAsked(''); }
    setSaving('');
  };
  return <div className="locator" ref={root}>
    <button type="button" className="to-place" ref={button} aria-expanded={open} aria-label={`Delivery city: ${user.city}. Change`} onClick={() => (open ? close() : setOpen(true))}><Pin />{user.city}</button>
    {open && <div className="places" role="dialog" aria-labelledby={title}><h2 id={title}>Where should food go?</h2>
      <button type="button" className="secondary wide" disabled={state === 'asking' || saving !== ''} onClick={() => { setAsked(''); setError(null); void ask(); }}>{state === 'asking' ? 'Finding your city' : 'Use current location'}</button>
      <div role="status">{typeof state === 'object' ? <div className={state.ok ? 'nearby' : 'caution'}><p>{explain(state)}{state.ok && state.city === user.city && ' It is already selected.'}</p>
        {near && near !== user.city && <button type="button" className="primary" onClick={() => void move(near)}>Deliver in {near}</button>}</div> : <p className="muted">{PRIVATE}</p>}</div>
      {asked && <div className="caution" role="alert"><p>Changing to {asked} removes your address, “{user.address}”.</p><button type="button" className="primary" onClick={() => void move(asked, true)}>Change to {asked}</button> <button type="button" className="link" onClick={() => setAsked('')}>Keep {user.city}</button></div>}
      <Problem error={error} />
      <ul aria-label="Cities we deliver in">{places.map((p) => <li key={p.name}><button type="button" aria-pressed={p.name === user.city} disabled={saving !== ''} onClick={() => void move(p.name)}>{saving === p.name ? 'Changing' : p.name}</button></li>)}</ul>
      <p className="muted">Delivering to {user.address}. <button type="button" className="link" onClick={() => { close(false); onAddress(); }}>{ownAddress ? 'Change address' : 'Add your address'}</button></p>
    </div>}
  </div>;
}

/** On the front page, before there is an account: the same choice as a form field. */
export function CityField({ places, value, onChange }: { places: Place[]; value: string; onChange: (city: string) => void }) {
  const { state, ask, clear } = useLocate(places);
  const pick = (city: string) => { keepCity(city); onChange(city); };
  const near = suggested(state);
  return <div className="city-field"><label>City<select value={value} onChange={(e) => { clear(); pick(e.target.value); }}>{places.map((p) => <option key={p.name}>{p.name}</option>)}</select></label>
    <button type="button" className="link" disabled={state === 'asking'} title={PRIVATE} onClick={() => void ask().then((f) => { if (f?.ok) pick(f.city); })}><Pin />{state === 'asking' ? 'Finding your city' : 'Use current location'}</button>
    <div role="status">{typeof state === 'object' && <p className={state.ok ? 'muted' : 'caution'}>{explain(state)}{state.ok && ' You can change it.'}{!state.ok && near && (near === value ? ` ${near} is selected.` : <> <button type="button" onClick={() => { clear(); pick(near); }}>Use {near}</button></>)}</p>}</div></div>;
}
