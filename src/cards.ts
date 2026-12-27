/** Matches the dishes an answer names to the real dishes the search returned, so words and cards can never be about different food. */
export interface Found { dish_id: string; name: string; price: number; eta_minutes: number; restaurant_name: string }

const base = (name: string) => name.replace(/ \(.*\)$/, '');
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const numbers = (text: string, pattern: RegExp) => [...text.matchAll(pattern)].map((m) => Number((m[1] ?? m[2])!.replace(/,/g, '')));

/**
 * The named dishes, in the order they are named. Longer names are read first, so "Mysore Masala Dosa" is never also "Masala
 * Dosa". `wrong` lists dishes whose price, restaurant or time was not told as it is; `known` holds the user's own limits,
 * which an answer may repeat.
 */
export function namedDishes<T extends Found>(text: string, pool: T[], known: number[] = []): { dishes: T[]; wrong: T[] } {
  let rest = text;
  const mentions: { at: number; end: number; name: string }[] = [];
  const names = [...new Set(pool.flatMap((d) => [d.name, base(d.name)]))].sort((a, b) => b.length - a.length);
  for (const name of names)
    for (const m of rest.matchAll(new RegExp(`(?<![\\p{L}\\p{N}])${escape(name)}(?![\\p{L}\\p{N}])`, 'giu'))) {
      mentions.push({ at: m.index, end: m.index + name.length, name: name.toLowerCase() });
      rest = rest.slice(0, m.index) + '\0'.repeat(name.length) + rest.slice(m.index + name.length);
    }
  mentions.sort((a, b) => a.at - b.at);
  const places = [...new Set(pool.map((d) => d.restaurant_name))].sort((a, b) => b.length - a.length);
  const placesIn = (part: string) => { let left = part; return places.filter((p) => { const there = new RegExp(`${escape(p)}(?!\\d)`, 'i').test(left); if (there) left = left.replace(p, ''); return there; }); };
  const everywhere = placesIn(text);

  const [dishes, wrong]: [T[], T[]] = [[], []];
  mentions.forEach(({ end, name }, i) => {
    const about = text.slice(end, mentions[i + 1]?.at ?? end + 160);
    const prices = numbers(about, /₹\s*([\d,]*\d)|\brs\.?\s*([\d,]*\d)/gi).filter((n) => !known.includes(n));
    const times = numbers(about, /\b(\d{1,3})\s*min/gi).filter((n) => !known.includes(n));
    const here = placesIn(about);
    const same = pool.filter((d) => d.name.toLowerCase() === name || base(d.name).toLowerCase() === name);
    const score = (d: T) => (prices.includes(d.price) ? 16 : 0) + (here.includes(d.restaurant_name) ? 8 : everywhere.includes(d.restaurant_name) ? 4 : 0)
      + (times.includes(d.eta_minutes) ? 2 : 0) + (d.name.toLowerCase() === name ? 1 : 0);
    const best = same.reduce((a, b) => (score(b) > score(a) ? b : a));
    if (dishes.some((d) => d.dish_id === best.dish_id)) return;
    dishes.push(best);
    if ((prices.length && !prices.includes(best.price)) || (here.length && !here.includes(best.restaurant_name)) || (times.length && !times.includes(best.eta_minutes))) wrong.push(best);
  });
  return { dishes, wrong };
}
