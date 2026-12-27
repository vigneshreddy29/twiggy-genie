import { catalogue } from './catalogue.ts';
import { endOrderLimits, readLimits, recordConstraints, type Source, type Stated } from './constraints.ts';
import type { Db, Sql } from './db.ts';
import { AppError } from './errors.ts';
import { traced } from './receipts.ts';
import { checkDish, stricter, type Eater } from './safety.ts';
import { eaterOf, showDish, travelMinutes } from './search.ts';
import { lockUser, type User } from './users.ts';

export interface CartChange extends Stated {
  dish_id: string; quantity?: number; mode?: 'add' | 'set' | 'replace'; replace_dish_id?: string;
  start_new_cart?: boolean;
}
const MAX_QUANTITY = 50;

/** One dish and the person whose rules it must meet. `for_whom` is null when the cart is not a group order. */
export interface Serving { dish_id: string; for_whom: string | null; eater: Eater }
/** Kept beside the cart instead of inside it, so other people's allergies can never reach a screen or an assistant. */
const servingsOf = new WeakMap<object, Serving[]>();
export function servings(cart: Cart): Serving[] {
  const list = servingsOf.get(cart);
  if (!list) throw new Error('this cart was not read with readCart'); // Never guess whose rules apply.
  return list;
}

async function readGroupPart(sql: Sql, user: User, cart: { group_id: string | null; group_version: number | null }, host: Eater) {
  if (!cart.group_id) return null;
  const [group] = await sql.query<{ version: number; budget: number; max_eta_minutes: number | null; state: string }>(
    'SELECT version, budget, max_eta_minutes, state FROM groups WHERE id=$1', [cart.group_id]);
  const members = await sql.query<{ id: string; name: string; diet: Eater['diet'] | null; allergens: string[]; is_host: boolean }>(
    'SELECT id, name, diet, allergens, is_host FROM group_members WHERE group_id=$1 ORDER BY is_host DESC, joined_at, id', [cart.group_id]);
  const people = members.map((m) => ({ ...m, eater: m.is_host ? host : { diet: m.diet!, allergens: m.allergens } }));
  const everyone: Eater = { diet: people.reduce<Eater['diet']>((d, p) => stricter(d, p.eater.diet), host.diet), allergens: [...new Set(people.flatMap((p) => p.eater.allergens))] };
  const rows = await sql.query<{ member_id: string | null; dish_id: string; quantity: number }>('SELECT member_id, dish_id, quantity FROM cart_assignments WHERE user_id=$1', [user.id]);
  const order = (id: string | null) => (id === null ? members.length : members.findIndex((m) => m.id === id));
  // Always the same order, because the confirmation covers this list exactly.
  rows.sort((a, b) => order(a.member_id) - order(b.member_id) || (a.dish_id < b.dish_id ? -1 : 1));
  const personFor = (id: string | null) => (id === null ? { name: 'Everyone', eater: everyone } : people.find((p) => p.id === id));
  return {
    view: {
      group_id: cart.group_id, budget: group!.budget, max_eta_minutes: group!.max_eta_minutes, version: cart.group_version!,
      // False as soon as anyone joins, leaves or edits after the proposal was made.
      up_to_date: group!.state === 'open' && group!.version === cart.group_version,
      assignments: rows.map((r) => ({ name: personFor(r.member_id)?.name ?? 'Someone who left', shared: r.member_id === null, dish_id: r.dish_id, dish_name: catalogue.dish.get(r.dish_id)!.name, quantity: r.quantity })),
    },
    servings: rows.flatMap((r): Serving[] => { const p = personFor(r.member_id); return p ? [{ dish_id: r.dish_id, for_whom: p.name, eater: p.eater }] : []; }),
  };
}

/** To change or order a cart, call lockUser first in the same transaction. */
export async function readCart(sql: Sql, user: User) {
  const [cart] = await sql.query<{ version: number; group_id: string | null; group_version: number | null }>('SELECT version, group_id, group_version FROM carts WHERE user_id=$1', [user.id]);
  const rows = await sql.query<{ dish_id: string; quantity: number }>(
    'SELECT dish_id, quantity FROM cart_items WHERE user_id=$1 ORDER BY dish_id', [user.id]);
  const items = rows.map(({ dish_id, quantity }) => {
    const dish = catalogue.dish.get(dish_id)!;
    return { ...showDish(dish), quantity, line_total: dish.price * quantity };
  });
  const first = rows[0] && catalogue.dish.get(rows[0].dish_id);
  const restaurant = first ? catalogue.restaurant.get(first.restaurant_id)! : null;
  const limits = await readLimits(sql, user.id);
  const host = eaterOf(user, limits.avoid_allergens, limits.diet);
  const group = await readGroupPart(sql, user, cart!, host);
  const result = {
    restaurant_id: restaurant?.id ?? null,
    restaurant_name: restaurant?.name ?? null,
    items,
    total: items.reduce((sum, i) => sum + i.line_total, 0),
    // No time is given for a restaurant in another city: it cannot deliver, so any number would mislead.
    eta_minutes: restaurant && restaurant.city === user.city ? Math.max(...items.map((i) => i.prep_minutes)) + travelMinutes(restaurant, user) : null,
    limits, version: cart!.version, group: group?.view ?? null,
  };
  servingsOf.set(result, group?.servings ?? items.map((i) => ({ dish_id: i.dish_id, for_whom: null, eater: host })));
  return result;
}
export type Cart = Awaited<ReturnType<typeof readCart>>;

/** Empties the cart. endLimits also ends the spending and time limits of this order. Allergies always stay. */
export async function clearCart(sql: Sql, userId: string, endLimits = false): Promise<void> {
  await sql.query('DELETE FROM cart_items WHERE user_id=$1', [userId]);
  await sql.query('DELETE FROM cart_assignments WHERE user_id=$1', [userId]);
  await sql.query('UPDATE carts SET group_id=NULL, group_version=NULL WHERE user_id=$1', [userId]);
  await bump(sql, userId);
  if (endLimits) await endOrderLimits(sql, userId);
}

/** Any refusal throws, which undoes the whole change, so a cart is never left half edited. */
export const changeCart = (db: Db, who: User, change: CartChange, source: Source = 'assistant'): Promise<Cart> =>
  traced(db, who, 'change_cart', change, () => applyChange(db, who, change, source));

async function applyChange(db: Db, who: User, change: CartChange, source: Source): Promise<Cart> {
  await recordConstraints(db, who, change, source);
  return db.tx(async (sql) => {
    const user = await lockUser(sql, who.id);
    const dish = catalogue.dish.get(change.dish_id);
    if (!dish) throw new AppError('DISH_NOT_FOUND', `There is no dish ${change.dish_id}.`, 'Use a dish_id from search_restaurants or get_menu.');
    const restaurant = catalogue.restaurant.get(dish.restaurant_id)!;

    let cart = await readCart(sql, user);
    if (change.start_new_cart) { await clearCart(sql, user.id); cart = await readCart(sql, user); }
    // Each dish here belongs to a person with their own rules, so it cannot be edited as if it were all for the host.
    if (cart.group) throw new AppError('GROUP_CART', 'This cart is a group order, so its dishes cannot be changed one by one.', 'The host can change the group and ask for a new proposal, or agree to start a new cart (start_new_cart: true).');

    const mode = change.mode ?? 'add';
    const current = cart.items.find((i) => i.dish_id === dish.id)?.quantity ?? 0;
    const replaced = cart.items.find((i) => i.dish_id === change.replace_dish_id);
    if (mode === 'replace' && !replaced)
      throw new AppError('NOT_IN_CART', 'The dish to replace is not in the cart.', 'Call view_cart and pass its dish_id as replace_dish_id.');
    if (mode === 'set' && change.quantity === undefined)
      throw new AppError('QUANTITY_REQUIRED', 'Mode "set" needs a quantity.', 'Pass quantity, or 0 to remove the dish.');

    const asked = change.quantity ?? (mode === 'replace' ? replaced!.quantity : 1);
    const alreadyThere = mode === 'set' || dish.id === change.replace_dish_id ? 0 : current;
    const quantity = asked + alreadyThere;

    if (mode === 'set' && quantity === 0) {
      await sql.query('DELETE FROM cart_items WHERE user_id=$1 AND dish_id=$2', [user.id, dish.id]);
      await bump(sql, user.id);
      return readCart(sql, user);
    }
    if (asked < 1 || quantity > MAX_QUANTITY)
      throw new AppError('INVALID_QUANTITY', `Quantity must be between 1 and ${MAX_QUANTITY} per dish.`);

    // Includes words that are not known allergens, such as "onion": those refuse this one request instead of guessing.
    const eater = eaterOf(user, [...cart.limits.avoid_allergens, ...(change.avoid_allergens ?? [])], cart.limits.diet);
    const verdict = checkDish(dish, eater);
    if (!verdict.ok) {
      const safe = (catalogue.menu.get(restaurant.id) ?? [])
        .filter((d) => restaurant.is_open && restaurant.city === user.city && checkDish(d, eater).ok)
        .sort((a, b) => b.rating - a.rating).slice(0, 3).map(showDish);
      throw new AppError(verdict.blocks[0]!.code, verdict.blocks.map((b) => b.reason).join(' '),
        'Do not try to work around this. Tell the user why, and offer a safe alternative.', { alternatives: safe });
    }
    if (restaurant.city !== user.city)
      throw new AppError('OUT_OF_DELIVERY_AREA', `${restaurant.name} is in ${restaurant.city} and cannot deliver to ${user.city}.`, 'Search again for restaurants in the user\'s city.');
    if (!restaurant.is_open)
      throw new AppError('RESTAURANT_CLOSED', `${restaurant.name} is closed and cannot take orders.`, 'Search for an open restaurant.');

    const staying = mode === 'replace' ? cart.items.filter((i) => i !== replaced) : cart.items;
    if (staying.length && cart.restaurant_id !== restaurant.id)
      throw new AppError('DIFFERENT_RESTAURANT', `The cart already has dishes from ${cart.restaurant_name}.`, 'Ask the user first. If they agree, retry with start_new_cart: true.');

    if (mode === 'replace')
      await sql.query('DELETE FROM cart_items WHERE user_id=$1 AND dish_id=$2', [user.id, change.replace_dish_id]);
    await sql.query(
      `INSERT INTO cart_items (user_id, dish_id, quantity) VALUES ($1,$2,$3)
       ON CONFLICT (user_id, dish_id) DO UPDATE SET quantity=EXCLUDED.quantity`, [user.id, dish.id, quantity]);
    await bump(sql, user.id);

    const updated = await readCart(sql, user);
    // A limit can be stated after the cart is full. Taking dishes out must then work; the preview still refuses until it fits.
    if (!(mode === 'set' && quantity < current)) assertLimits(updated);
    return updated;
  });
}

/** Any edit gives the cart a new version, so an older confirmation stops working even if the edit is undone. */
const bump = (sql: Sql, userId: string) => sql.query('UPDATE carts SET version = version + 1 WHERE user_id=$1', [userId]);

export function assertLimits(cart: Cart): void {
  const { max_total, max_eta_minutes } = cart.limits;
  if (max_total !== null && cart.total > max_total)
    throw new AppError('OVER_SPENDING_LIMIT', `The cart would be ₹${cart.total}, above the ₹${max_total} limit the user gave.`, 'Offer something cheaper, or ask the user for a new limit.');
  if (max_eta_minutes !== null && cart.eta_minutes !== null && cart.eta_minutes > max_eta_minutes)
    throw new AppError('TOO_SLOW', `This would take about ${cart.eta_minutes} minutes, above the ${max_eta_minutes} the user gave.`, 'Offer something faster, or ask the user for a new limit.');
}
