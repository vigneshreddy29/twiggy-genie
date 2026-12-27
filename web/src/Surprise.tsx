import { useEffect, useRef, useState } from 'react';
import { type ApiError, api } from './api.ts';
import { asError, Dish, Problem } from './parts.tsx';
import { Evidence } from './Rules.tsx';

/** One dish at random from what the ordinary search finds, so it has passed the same rules as every other dish. No AI is asked. */
export function Surprise({ refresh, active }: { refresh: () => Promise<unknown>; active: any[] }) {
  const [dish, setDish] = useState<any>(null);
  const [none, setNone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const seen = useRef<string[]>([]);
  const pick = async () => {
    setBusy(true); setError(null);
    try {
      const { restaurants } = await api('POST', '/search', { limit: 20 });
      const all: any[] = restaurants.flatMap((r: any) => r.dishes.map((d: any) => ({ ...d, restaurant_name: r.name })));
      const unseen = all.filter((d) => !seen.current.includes(d.dish_id));
      const from = unseen.length ? unseen : all;
      if (!unseen.length) seen.current = [];
      const next = from[Math.floor(Math.random() * from.length)];
      if (next) seen.current.push(next.dish_id);
      setDish(next ?? null); setNone(!next);
    } catch (e) { setError(asError(e)); }
    setBusy(false);
  };
  // The rules or the city may have changed since, so an old pick is taken away instead of being trusted.
  const rules = JSON.stringify(active.map((r) => [r.type, r.value]));
  useEffect(() => { setDish(null); setNone(false); }, [rules]);
  return <section className="surprise" aria-label="Surprise me">
    <div><h2>Can’t decide?</h2><p>One dish at random that fits your rules.</p></div>
    <button type="button" className="primary" disabled={busy} onClick={() => void pick()}>{busy ? 'Choosing' : dish ? 'Another one' : 'Surprise me'}</button>
    <div role="status">{dish && <ul className="dishes"><Dish key={dish.dish_id} dish={dish} refresh={refresh} first><Evidence dish={dish} asked={[]} active={active} /></Dish></ul>}
      {none && <p>Nothing open fits your rules right now. Try the menu to see what stands in the way.</p>}</div>
    <Problem error={error} />
  </section>;
}
