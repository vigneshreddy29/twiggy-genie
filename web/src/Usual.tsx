import { useEffect, useState } from 'react';
import { type ApiError, api } from './api.ts';
import { asError, Dish, Problem } from './parts.tsx';

const day = (at: string) => new Date(at).toLocaleDateString([], { day: 'numeric', month: 'short' });
/** Dishes from this person's own delivered orders. The server has already left out everything today's rules do not allow. */
export function Usual({ refresh, version }: { refresh: () => Promise<unknown>; version: number }) {
  const [list, setList] = useState<any[]>([]);
  // Only an extra: if it cannot be read, the page works without it.
  useEffect(() => { let current = true; api('GET', '/usual').then((r) => { if (current) setList(r.suggestions); }, () => {}); return () => { current = false; }; }, [version]);
  if (!list.length) return null;
  return <section className="usual" aria-label="Your usual"><h3>Your usual?</h3>
    <ul className="dishes">{list.map((d) => <Dish key={d.dish_id} dish={d} refresh={refresh}><p className="muted why">Ordered {d.times === 1 ? 'once' : `${d.times} times`}, last on {day(d.last_ordered_at)}</p></Dish>)}</ul></section>;
}

export function UsualSetting() {
  const [on, setOn] = useState<boolean | null>(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState<ApiError | null>(null);
  useEffect(() => { api('GET', '/usual').then((r) => setOn(r.enabled), (e) => setError(asError(e))); }, []);
  const change = async (what: object, done: string) => { setError(null); setNote(''); try { setOn((await api('PUT', '/usual', what)).enabled); setNote(done); } catch (e) { setError(asError(e)); } };
  return <><h2>Your usual</h2><p>Twiggy can suggest dishes from your own delivered orders. It never adds a rule or orders by itself, and your diet and allergies always come first.</p>
    {on !== null && <><div className="checks"><label><input type="checkbox" checked={on} onChange={(e) => void change({ enabled: e.target.checked }, e.target.checked ? 'Suggestions are on.' : 'Suggestions are off.')} />Suggest my usual dishes</label></div>
      <button type="button" className="link" onClick={() => void change({ clear: true }, 'Forgotten. New orders count from now on; your past orders and receipts are kept.')}>Forget my usual dishes</button></>}
    <p role="status">{note}</p><Problem error={error} /></>;
}
