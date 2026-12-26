import { catalogue } from './catalogue.ts';
import { readLimits } from './constraints.ts';
import type { Db } from './db.ts';
import { DELIVERED_AFTER_MS } from './orders.ts';
import { checkDish } from './safety.ts';
import { eaterOf, showDish, travelMinutes } from './search.ts';
import type { User } from './users.ts';

const MOST = 3;
/**
 * "Your usual?" Counted from this person's own delivered orders each time it is read, so there is no second copy to go wrong.
 * Group orders are left out, because their dishes were for other people too. It only suggests: it never saves a rule, and a dish
 * that today's diet, allergies, city or limits do not allow is not shown at all.
 */
export async function readUsual(db: Db, user: User) {
  const [setting] = await db.query<{ usual_on: boolean; usual_since: Date | null }>('SELECT usual_on, usual_since FROM users WHERE id=$1', [user.id]);
  if (!setting?.usual_on) return { enabled: false, suggestions: [] };
  const past = await db.query<{ dish_id: string; order_id: string; placed_at: Date }>(
    `SELECT i.dish_id, o.id AS order_id, o.placed_at FROM orders o JOIN order_items i ON i.order_id = o.id
     WHERE o.user_id=$1 AND o.cancelled_at IS NULL AND o.assignments IS NULL AND o.placed_at <= $2 AND ($3::timestamptz IS NULL OR o.placed_at > $3)
     ORDER BY o.placed_at DESC LIMIT 200`, [user.id, new Date(Date.now() - DELIVERED_AFTER_MS), setting.usual_since]);
  const limits = await readLimits(db, user.id);
  const eater = eaterOf(user, limits.avoid_allergens, limits.diet);
  const visits = (restaurantId: string) => new Set(past.filter((p) => catalogue.dish.get(p.dish_id)?.restaurant_id === restaurantId).map((p) => p.order_id)).size;
  const suggestions = [...Map.groupBy(past, (p) => p.dish_id)].flatMap(([dishId, orders]) => {
    const dish = catalogue.dish.get(dishId);
    const r = dish && catalogue.restaurant.get(dish.restaurant_id);
    if (!dish || !r || !r.is_open || r.city !== user.city || !checkDish(dish, eater).ok) return [];
    const eta = dish.prep_minutes + travelMinutes(r, user);
    if (dish.price > (limits.max_total ?? Infinity) || eta > (limits.max_eta_minutes ?? Infinity)) return [];
    return [{ ...showDish(dish), eta_minutes: eta, restaurant_id: r.id, restaurant_name: r.name,
      times: orders.length, restaurant_times: visits(r.id), last_ordered_at: orders[0]!.placed_at.toISOString(), last_order_id: orders[0]!.order_id }];
  });
  suggestions.sort((a, b) => b.times - a.times || b.restaurant_times - a.restaurant_times || b.last_ordered_at.localeCompare(a.last_ordered_at) || (a.dish_id < b.dish_id ? -1 : 1));
  return { enabled: true, suggestions: suggestions.slice(0, MOST) };
}
/** Clearing starts the count again from now. The orders and their receipts stay. */
export async function changeUsual(db: Db, user: User, change: { enabled?: boolean; clear?: boolean }) {
  await db.query('UPDATE users SET usual_on = coalesce($2, usual_on), usual_since = CASE WHEN $3 THEN now() ELSE usual_since END WHERE id=$1', [user.id, change.enabled ?? null, change.clear ?? false]);
  return readUsual(db, user);
}
