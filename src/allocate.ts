import { catalogue, type Restaurant } from './catalogue.ts';
import { checkDish, stricter, type Eater } from './safety.ts';
import { travelMinutes } from './search.ts';

/**
 * Chooses one restaurant and one dish per person. A restaurant the host chose and dishes people chose themselves are kept exactly.
 * Rules are never traded: a dish that does not suit a person is not in their list at all.
 * Among what is left: the best total fit within the budget, then the lower price, then the faster, then the lower ids.
 */
export interface Diner { id: string; name: string; eater: Eater; prefers: 'spicy' | 'mild' | null; quantity: number; picks?: Pick[] }
/** A dish someone chose for themselves. */
export interface Pick { dish_id: string; quantity: number }
export interface GroupRules { budget: number; max_eta_minutes: number | null; shared_dish: boolean; restaurant_id?: string | null }
export interface Assignment { member_id: string | null; dish_id: string; quantity: number }
export interface Allocation { restaurant_id: string; assignments: Assignment[]; total: number; eta_minutes: number; fit: number }
export interface Obstacle { code: 'NO_DISH_FOR_MEMBER' | 'NO_COMMON_RESTAURANT' | 'GROUP_ETA_LIMIT' | 'GROUP_BUDGET_EXCEEDED'; who: string | null; detail: string }
export interface Revision { max_eta_minutes?: number; budget?: number; total: number; eta_minutes: number; restaurant_name: string }
export type Result = { ok: true; allocation: Allocation } | { ok: false; obstacles: Obstacle[]; revisions: Revision[] };

export const MAX_MEMBERS = 10;
export const MAX_QUANTITY_EACH = 3;

/** 0 to 100: the dish's rating, and for people who said spicy or mild, how well the spice level fits. */
export const fitOf = (d: { rating: number; spice_level: number }, prefers: Diner['prefers']) =>
  Math.round(prefers ? 12 * d.rating + 8 * (prefers === 'spicy' ? d.spice_level : 5 - d.spice_level) : 20 * d.rating);

interface Option { dish_id: string; cost: number; eta: number; fit: number }
interface Seat { member_id: string | null; quantity: number; options: Option[] }

/** What each person may have here, before any choosing. A shared dish must suit everybody at once. */
function seatsAt(r: Restaurant, travel: number, people: Diner[], rules: GroupRules): Seat[] {
  const everyone: Eater = {
    diet: people.reduce((d, p) => stricter(d, p.eater.diet), people[0]!.eater.diet), allergens: [...new Set(people.flatMap((p) => p.eater.allergens))],
  };
  const optionsFor = (eater: Eater, prefers: Diner['prefers'], quantity: number) => (catalogue.menu.get(r.id) ?? [])
    .map((d) => ({ d, eta: d.prep_minutes + travel }))
    .filter(({ d, eta }) => eta <= (rules.max_eta_minutes ?? Infinity) && checkDish(d, eater).ok)
    .map(({ d, eta }) => ({ dish_id: d.id, cost: d.price * quantity, eta, fit: fitOf(d, prefers) * quantity }))
    .sort((a, b) => a.cost - b.cost || a.eta - b.eta || (a.dish_id < b.dish_id ? -1 : 1));
  return [
    // A chosen dish is a seat with one option, or none if it no longer fits, so it is never swapped for another.
    ...people.flatMap((p): Seat[] => (p.picks?.length
      ? p.picks.map(({ dish_id, quantity }) => ({ member_id: p.id, quantity, options: optionsFor(p.eater, p.prefers, quantity).filter((o) => o.dish_id === dish_id) }))
      : [{ member_id: p.id, quantity: p.quantity, options: optionsFor(p.eater, p.prefers, p.quantity) }])),
    ...(rules.shared_dish ? [{ member_id: null, quantity: 1, options: optionsFor(everyone, null, 1) }] : []),
  ];
}
const cheapestTotal = (seats: Seat[]) => seats.reduce((t, s) => t + s.options[0]!.cost, 0);

/** For each exact total cost, keep only the best fit. Work is at most seats x 25 dishes x budget, so it cannot run away. */
function bestWithin(seats: Seat[], budget: number): { picks: Option[]; total: number; fit: number } {
  let states = new Map<number, { fit: number; eta: number; picks: Option[] }>([[0, { fit: 0, eta: 0, picks: [] }]]);
  let stillNeeded = cheapestTotal(seats);
  for (const seat of seats) {
    stillNeeded -= seat.options[0]!.cost;
    const next: typeof states = new Map();
    for (const [cost, state] of states) for (const option of seat.options) {
      const total = cost + option.cost;
      if (total + stillNeeded > budget) break; // Options are sorted by cost, so the rest are too expensive as well.
      const [fit, eta] = [state.fit + option.fit, Math.max(state.eta, option.eta)];
      const known = next.get(total);
      if (!known || fit > known.fit || (fit === known.fit && eta < known.eta)) next.set(total, { fit, eta, picks: [...state.picks, option] });
    }
    states = next;
  }
  const [total, best] = [...states].sort(([ca, a], [cb, b]) => b.fit - a.fit || ca - cb)[0]!;
  return { picks: best.picks, total, fit: best.fit };
}

function solve(place: { city: string; lat: number; lng: number }, people: Diner[], rules: GroupRules): { best?: Allocation; cheapest?: number } {
  let best: Allocation | undefined;
  let cheapest: number | undefined;
  for (const r of catalogue.restaurants) {
    if (r.city !== place.city || !r.is_open || (rules.restaurant_id && r.id !== rules.restaurant_id)) continue;
    const seats = seatsAt(r, travelMinutes(r, place), people, rules);
    if (seats.some((s) => !s.options.length)) continue;
    const least = cheapestTotal(seats);
    cheapest = Math.min(cheapest ?? Infinity, least);
    if (least > rules.budget) continue;
    // Skip the search when even everyone's favourite here could not beat the best so far.
    if (best && seats.reduce((t, s) => t + Math.max(...s.options.map((o) => o.fit)), 0) < best.fit) continue;
    const { picks, total, fit } = bestWithin(seats, rules.budget);
    const eta = Math.max(...picks.map((p) => p.eta));
    if (!best || fit > best.fit || (fit === best.fit && (total < best.total || (total === best.total && (eta < best.eta_minutes || (eta === best.eta_minutes && r.id < best.restaurant_id))))))
      best = { restaurant_id: r.id, total, eta_minutes: eta, fit, assignments: picks.map((p, i) => ({ member_id: seats[i]!.member_id, dish_id: p.dish_id, quantity: seats[i]!.quantity })) };
  }
  return { best, cheapest };
}

/** Says exactly what stands in the way, and offers only a longer time or a larger budget, each proven to work. */
export function allocate(place: { city: string; lat: number; lng: number }, people: Diner[], rules: GroupRules): Result {
  const found = solve(place, people, rules);
  if (found.best) return { ok: true, allocation: found.best };

  const anything: GroupRules = { budget: Number.MAX_SAFE_INTEGER, max_eta_minutes: null, shared_dish: false, restaurant_id: rules.restaurant_id };
  const where = rules.restaurant_id ? catalogue.restaurant.get(rules.restaurant_id)!.name : `open restaurant in ${place.city}`;
  const stuck = people.filter((p) => !solve(place, [p], anything).best);
  if (stuck.length) return { ok: false, revisions: [], obstacles: stuck.map((p) => ({ code: 'NO_DISH_FOR_MEMBER', who: p.name, detail: p.picks?.length ? `A dish ${p.name} chose can no longer be ordered for them. They can choose again.`
    : rules.restaurant_id ? `${where} has no dish that is confirmed to fit ${p.name}'s diet and allergies.` : `No ${where} has a dish that is confirmed to fit ${p.name}'s diet and allergies.` })) };
  if (!solve(place, people, { ...anything, shared_dish: rules.shared_dish }).best)
    return { ok: false, revisions: [], obstacles: [{ code: 'NO_COMMON_RESTAURANT', who: null, detail: rules.restaurant_id ? `${where} has no single dish that suits all of you to share.` : `No single ${where} has something for everyone${rules.shared_dish ? ', including one dish that suits all of you' : ''}.` }] };

  const obstacles: Obstacle[] = [];
  const revisions: Revision[] = [];
  const offer = (change: { budget?: number; max_eta_minutes?: number }) => {
    const { best } = solve(place, people, { ...rules, ...change });
    if (best) revisions.push({ ...change, total: best.total, eta_minutes: best.eta_minutes, restaurant_name: catalogue.restaurant.get(best.restaurant_id)!.name });
  };
  /** The shortest time that works for a budget: each possible delivery time is tried in order. */
  const shortest = (budget: number) => {
    const times = new Set(catalogue.restaurants.filter((r) => r.city === place.city && r.is_open && (!rules.restaurant_id || r.id === rules.restaurant_id))
      .flatMap((r) => { const t = travelMinutes(r, place); return (catalogue.menu.get(r.id) ?? []).map((d) => d.prep_minutes + t); }));
    return [...times].filter((t) => t > rules.max_eta_minutes!).sort((a, b) => a - b).find((t) => solve(place, people, { ...rules, budget, max_eta_minutes: t }).best);
  };
  if (found.cheapest === undefined) obstacles.push({ code: 'GROUP_ETA_LIMIT', who: null, detail: `Nobody can deliver something for everyone within ${rules.max_eta_minutes} minutes.` });
  else {
    obstacles.push({ code: 'GROUP_BUDGET_EXCEEDED', who: null, detail: `The least this group can pay${rules.max_eta_minutes ? ' within that time' : ''} is ₹${found.cheapest}, above ₹${rules.budget}.` });
    offer({ budget: found.cheapest });
  }
  if (rules.max_eta_minutes !== null) {
    const time = shortest(rules.budget);
    if (time !== undefined) offer({ max_eta_minutes: time });
    else if (found.cheapest === undefined) {
      const anyTime = shortest(Number.MAX_SAFE_INTEGER)!;
      offer({ max_eta_minutes: anyTime, budget: solve(place, people, { ...rules, max_eta_minutes: anyTime }).cheapest! });
    }
  }
  return { ok: false, obstacles, revisions };
}
