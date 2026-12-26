import { catalogue } from './catalogue.ts';
import type { Db, Sql } from './db.ts';
import { AppError } from './errors.ts';
import { canVerify, checkDish, normaliseAllergens } from './safety.ts';
import { eaterOf, showDish, travelMinutes } from './search.ts';
import type { User } from './users.ts';

export interface CartChange {
  dish_id: string; quantity?: number; mode?: 'add' | 'set' | 'replace'; replace_dish_id?: string;
  start_new_cart?: boolean; avoid_allergens?: string[]; max_total?: number; max_eta_minutes?: number;
}
interface CartRow { avoid_allergens: string[]; max_total: number | null; max_eta_minutes: number | null }
const MAX_QUANTITY = 50;

/** Reads the cart. With lock=true no other request can change it until the transaction ends. */
export async function readCart(sql: Sql, user: User, lock = false) {
  const [cart] = await sql.query<CartRow>(
    `SELECT avoid_allergens, max_total, max_eta_minutes FROM carts WHERE user_id=$1 ${lock ? 'FOR UPDATE' : ''}`, [user.id]);
  const rows = await sql.query<{ dish_id: string; quantity: number }>(
    'SELECT dish_id, quantity FROM cart_items WHERE user_id=$1 ORDER BY dish_id', [user.id]);
  const items = rows.map(({ dish_id, quantity }) => {
    const dish = catalogue.dish.get(dish_id)!;
    return { ...showDish(dish), quantity, line_total: dish.price * quantity };
  });
  const first = rows[0] && catalogue.dish.get(rows[0].dish_id);
  const restaurant = first ? catalogue.restaurant.get(first.restaurant_id)! : null;
  return {
    restaurant_id: restaurant?.id ?? null,
    restaurant_name: restaurant?.name ?? null,
    items,
    total: items.reduce((sum, i) => sum + i.line_total, 0),
    eta_minutes: restaurant ? Math.max(...items.map((i) => i.prep_minutes)) + travelMinutes(restaurant, user) : null,
    limits: cart!,
  };
}
export type Cart = Awaited<ReturnType<typeof readCart>>;

/** Empties the cart. Allergies said in chat survive unless forgetAllergens is set, which no tool can do. */
export async function clearCart(sql: Sql, userId: string, forgetAllergens = false): Promise<void> {
  await sql.query('DELETE FROM cart_items WHERE user_id=$1', [userId]);
  await sql.query(
    `UPDATE carts SET max_total=NULL, max_eta_minutes=NULL,
     avoid_allergens = CASE WHEN $2::boolean THEN '[]'::jsonb ELSE avoid_allergens END WHERE user_id=$1`, [userId, forgetAllergens]);
}

/**
 * Saves allergies said in chat and returns all of them. Runs outside the cart transaction on purpose:
 * a refused request must not make us forget the allergy. Words we cannot check are not saved, because
 * one stray word such as "onion" would then block every dish.
 */
export async function rememberAllergens(sql: Sql, userId: string, said: string[] = []): Promise<string[]> {
  const add = normaliseAllergens(said).filter(canVerify);
  const [row] = await sql.query<{ avoid_allergens: string[] }>(
    `UPDATE carts SET avoid_allergens =
       (SELECT COALESCE(jsonb_agg(DISTINCT a ORDER BY a), '[]') FROM jsonb_array_elements_text(avoid_allergens || $2::jsonb) a)
     WHERE user_id=$1 RETURNING avoid_allergens`, [userId, JSON.stringify(add)]);
  return row!.avoid_allergens;
}

/** Any refusal throws, which undoes the whole change, so a cart is never left half edited. */
export async function changeCart(db: Db, user: User, change: CartChange): Promise<Cart> {
  await rememberAllergens(db, user.id, change.avoid_allergens);
  return db.tx(async (sql) => {
    const dish = catalogue.dish.get(change.dish_id);
    if (!dish) throw new AppError('DISH_NOT_FOUND', `There is no dish ${change.dish_id}.`, 'Use a dish_id from search_restaurants or get_menu.');
    const restaurant = catalogue.restaurant.get(dish.restaurant_id)!;

    let cart = await readCart(sql, user, true);
    if (change.start_new_cart) { await clearCart(sql, user.id); cart = await readCart(sql, user); }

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
      return readCart(sql, user);
    }
    if (asked < 1 || quantity > MAX_QUANTITY)
      throw new AppError('INVALID_QUANTITY', `Quantity must be between 1 and ${MAX_QUANTITY} per dish.`);

    // Includes words we cannot check: those refuse this request instead of guessing.
    const avoid = normaliseAllergens([...cart.limits.avoid_allergens, ...(change.avoid_allergens ?? [])]);
    const verdict = checkDish(dish, eaterOf(user, avoid));
    if (!verdict.ok) {
      const safe = (catalogue.menu.get(restaurant.id) ?? [])
        .filter((d) => restaurant.is_open && restaurant.city === user.city && checkDish(d, eaterOf(user, avoid)).ok)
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
    await sql.query(
      'UPDATE carts SET max_total=COALESCE($2,max_total), max_eta_minutes=COALESCE($3,max_eta_minutes) WHERE user_id=$1',
      [user.id, change.max_total ?? null, change.max_eta_minutes ?? null]);

    const updated = await readCart(sql, user);
    assertLimits(updated);
    return updated;
  });
}

export function assertLimits(cart: Cart): void {
  const { max_total, max_eta_minutes } = cart.limits;
  if (max_total !== null && cart.total > max_total)
    throw new AppError('OVER_SPENDING_LIMIT', `The cart would be ₹${cart.total}, above the ₹${max_total} limit the user gave.`, 'Offer something cheaper, or ask the user for a new limit.');
  if (max_eta_minutes !== null && cart.eta_minutes !== null && cart.eta_minutes > max_eta_minutes)
    throw new AppError('TOO_SLOW', `This would take about ${cart.eta_minutes} minutes, above the ${max_eta_minutes} the user gave.`, 'Offer something faster, or ask the user for a new limit.');
}
