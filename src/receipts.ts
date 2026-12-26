import { createHash, randomBytes } from 'node:crypto';
import type { Cart } from './cart.ts';
import { readCart, servings } from './cart.ts';
import { catalogue, DATA_VERSION } from './catalogue.ts';
import type { Db, Sql } from './db.ts';
import { AppError } from './errors.ts';
import { checkDish, RULES_VERSION, type Compatibility, type Eater } from './safety.ts';
import { lockUser, type User } from './users.ts';

/**
 * A receipt is the server's own record of one action: what it was given, which rules it checked, and what happened.
 * It shows what was checked at that moment. It is not a promise about a real kitchen.
 */
export type Operation = 'change_cart' | 'preview_order' | 'place_order' | 'cancel_order';
export type Outcome = 'awaiting_confirmation' | 'committed' | 'cancelled' | 'rejected' | 'needs_second_yes';
export interface Rule { rule: string; subject: string; state: Compatibility | 'warning'; code: string | null; source: string; detail: string }

export const HIGH_VALUE = 2000;
/** Shown with every preview, because a passed check is not a promise about a real kitchen. */
export const LIMITATIONS = [
  'Checks use the data restaurants gave us. It does not cover shared kitchens or cross-contact.',
  'Delivery is simulated.',
];
/** Refused attempts are kept for diagnosis, but only the newest, so nobody can fill the database with them. */
const KEEP_REJECTED = 50;

/** Every rule against every dish, with the data field that decided it. */
export function evaluate(user: User, cart: Cart): Rule[] {
  if (!cart.items.length) return [];
  const restaurant = catalogue.restaurant.get(cart.restaurant_id!)!;
  const ask = (rule: string, dishId: string, who: Eater, pass: string, source: string): Rule => {
    const { state, blocks } = checkDish(catalogue.dish.get(dishId)!, who);
    const block = blocks[0];
    return { rule, subject: dishId, state, code: block?.code ?? null, source: block?.source ?? source, detail: block?.reason ?? pass };
  };
  const limit = (rule: string, ok: boolean, code: string, source: string, detail: string): Rule =>
    ({ rule, subject: 'cart', state: ok ? 'compatible' : 'incompatible', code: ok ? null : code, source, detail });
  const { max_total, max_eta_minutes } = cart.limits;
  return [
    ...servings(cart).flatMap(({ dish_id, for_whom, eater }) => {
      const name = catalogue.dish.get(dish_id)!.name;
      if (for_whom !== null) {
        // The host reads this receipt, so it says that a person's rules were met without saying what they are.
        const { state, blocks } = checkDish(catalogue.dish.get(dish_id)!, eater);
        return [{ rule: 'person_rules', subject: dish_id, state, code: blocks[0]?.code ?? null, source: 'dish.veg_type, dish.jain_friendly, dish.allergens, dish.name',
          detail: `${name} ${blocks.length ? 'does not fit' : 'matches'} the diet and allergies given by ${for_whom === 'Everyone' ? 'everyone' : for_whom}.` }];
      }
      return [
        ask(`diet:${eater.diet}`, dish_id, { diet: eater.diet, allergens: [] }, `${name} is marked as fitting a ${eater.diet} diet.`, 'dish.veg_type, dish.jain_friendly'),
        ...eater.allergens.map((a) => ask(`allergen:${a}`, dish_id, { diet: 'nonveg', allergens: [a] }, `The data for ${name} does not list ${a}.`, 'dish.allergens, dish.name')),
      ];
    }),
    ...(cart.group ? [
      limit('group_up_to_date', cart.group.up_to_date, 'GROUP_CHANGED', 'group.version', cart.group.up_to_date ? 'Nobody has changed their entry since this proposal.' : 'Someone changed the group after this proposal.'),
      limit('group_budget', cart.total <= cart.group.budget, 'GROUP_BUDGET_EXCEEDED', 'set by the host', `₹${cart.total} against the group budget of ₹${cart.group.budget}.`),
      ...(cart.group.max_eta_minutes === null || cart.eta_minutes === null ? [] : [limit('group_time', cart.eta_minutes <= cart.group.max_eta_minutes, 'GROUP_ETA_LIMIT', 'set by the host', `${cart.eta_minutes} minutes against the group limit of ${cart.group.max_eta_minutes}.`)]),
    ] : []),
    limit('restaurant_open', restaurant.is_open, 'RESTAURANT_CLOSED', 'restaurant.is_open', `${restaurant.name} is ${restaurant.is_open ? 'open' : 'closed'}.`),
    limit('delivery_area', restaurant.city === user.city, 'OUT_OF_DELIVERY_AREA', 'restaurant.city', `${restaurant.name} is in ${restaurant.city}; delivery is to ${user.city}.`),
    ...(max_total === null ? [] : [limit('spending_limit', cart.total <= max_total, 'OVER_SPENDING_LIMIT', 'stated by the user', `₹${cart.total} against the stated limit of ₹${max_total}.`)]),
    ...(max_eta_minutes === null || cart.eta_minutes === null ? [] : [limit('time_limit', cart.eta_minutes <= max_eta_minutes, 'TOO_SLOW', 'stated by the user', `${cart.eta_minutes} minutes against the stated limit of ${max_eta_minutes}.`)]),
    { rule: 'usual_budget', subject: 'cart', state: cart.total > user.budget ? 'warning' : 'compatible', code: null, source: 'profile', detail: `₹${cart.total} against the usual budget of ₹${user.budget}.` },
    { rule: 'high_value', subject: 'cart', state: cart.total > HIGH_VALUE ? 'warning' : 'compatible', code: null, source: 'policy', detail: cart.total > HIGH_VALUE ? `Above ₹${HIGH_VALUE}: a second yes is required.` : `Not above ₹${HIGH_VALUE}.` },
  ];
}

/** Same content, same text, whatever order the keys are stored in. */
const canonical = (value: unknown): string =>
  Array.isArray(value) ? `[${value.map(canonical).join(',')}]`
    : value && typeof value === 'object'
      ? `{${Object.entries(value).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`
      : JSON.stringify(value);
/** Finds accidental changes. Anyone could recompute it, so it does not prove who wrote the receipt. */
export const digestOf = (body: unknown) => createHash('sha256').update(canonical(body)).digest('hex');

/** The address and confirmation id are left out: a receipt is meant to be shown. */
const snapshot = (user: User, cart: Cart) => ({
  inputs: {
    items: cart.items.map((i) => ({ dish_id: i.dish_id, name: i.name, quantity: i.quantity })),
    profile: { diet: user.diet, allergens: user.allergens, usual_budget: user.budget },
    stated_now: { avoid_allergens: cart.limits.avoid_allergens, diet: cart.limits.diet, max_total: cart.limits.max_total, max_eta_minutes: cart.limits.max_eta_minutes },
    ...(cart.group && { group: { group_id: cart.group.group_id, version: cart.group.version, assignments: cart.group.assignments } }),
  },
  commercial: {
    currency: 'INR', lines: cart.items.map((i) => ({ dish_id: i.dish_id, price: i.price, quantity: i.quantity, line_total: i.line_total })), total: cart.total,
    eta_minutes: cart.eta_minutes, restaurant_id: cart.restaurant_id, restaurant_name: cart.restaurant_name,
    restaurant_open: cart.restaurant_id ? catalogue.restaurant.get(cart.restaurant_id)!.is_open : null,
  },
  policy: evaluate(user, cart),
  versions: { data: DATA_VERSION, rules: RULES_VERSION, profile: user.version, cart: cart.version, constraints: cart.limits.version },
});

export interface Extra { consent: string; code?: string; reason?: string; request?: object; order_id?: string }
export async function saveReceipt(sql: Sql, user: User, cart: Cart, operation: Operation, outcome: Outcome, extra: Extra): Promise<string> {
  return insert(sql, user, operation, outcome, extra.order_id, { operation, outcome, at: new Date().toISOString(), ...extra, ...snapshot(user, cart), limitations: LIMITATIONS });
}

async function insert(sql: Sql, user: User, operation: Operation, outcome: Outcome, orderId: string | undefined, body: object): Promise<string> {
  const id = `rct_${randomBytes(9).toString('hex')}`;
  await sql.query('INSERT INTO receipts (id, user_id, operation, outcome, order_id, body, digest) VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7)',
    [id, user.id, operation, outcome, orderId ?? null, JSON.stringify(body), digestOf(body)]);
  return id;
}

/** Describes the order that is being cancelled, not whatever is in the cart now. */
export async function saveCancellation(sql: Sql, user: User, orderId: string, statusBefore: string): Promise<void> {
  const [placed] = await sql.query<{ body: Record<string, unknown> }>(`SELECT body FROM receipts WHERE order_id=$1 AND outcome='committed'`, [orderId]);
  await insert(sql, user, 'cancel_order', 'cancelled', orderId, { ...placed?.body, operation: 'cancel_order', outcome: 'cancelled',
    at: new Date().toISOString(), order_id: orderId, status_before: statusBefore, consent: 'cancel_requested', limitations: LIMITATIONS });
}

/** Runs an action. A refusal undoes the action, so its receipt is saved separately afterwards. */
export async function traced<T>(db: Db, who: User, operation: Operation, request: object, work: () => Promise<T>): Promise<T> {
  try { return await work(); } catch (error) {
    if (!(error instanceof AppError)) throw error;
    try {
      error.details = { ...error.details, receipt_id: await db.tx(async (sql) => {
        const user = await lockUser(sql, who.id);
        const id = await saveReceipt(sql, user, await readCart(sql, user), operation,
          error.code === 'HIGH_VALUE_CONFIRMATION_REQUIRED' ? 'needs_second_yes' : 'rejected',
          { consent: 'not_accepted', code: error.code, reason: error.message, request });
        await sql.query(`DELETE FROM receipts WHERE user_id=$1 AND outcome='rejected' AND id NOT IN
          (SELECT id FROM receipts WHERE user_id=$1 AND outcome='rejected' ORDER BY created_at DESC, id LIMIT ${KEEP_REJECTED})`, [user.id]);
        return id;
      }) };
    } catch (failure) { console.error('receipt not saved:', failure instanceof Error ? failure.message : 'unknown'); }
    throw error;
  }
}

interface Row { id: string; operation: Operation; outcome: Outcome; order_id: string | null; body: Record<string, unknown>; digest: string }
/** `outcome` is what happened then and never changes. `now` is worked out on reading: a preview can go stale later. */
const show = (row: Row, now: string) => ({ receipt_id: row.id, ...row.body, now, digest: row.digest, digest_matches: digestOf(row.body) === row.digest });

export async function readReceipt(db: Db, who: User, id: string, fingerprint: (user: User, cart: Cart) => string) {
  return db.tx(async (sql) => {
    const [row] = await sql.query<Row>('SELECT id, operation, outcome, order_id, body, digest FROM receipts WHERE id=$1 AND user_id=$2', [id, who.id]);
    if (!row) throw new AppError('RECEIPT_NOT_FOUND', 'You have no such receipt.');
    if (row.outcome !== 'awaiting_confirmation') return show(row, row.outcome);
    const user = await lockUser(sql, who.id);
    const [preview] = await sql.query<{ fingerprint: string; expires_at: Date; order_id: string | null }>(
      'SELECT fingerprint, expires_at, order_id FROM previews WHERE receipt_id=$1', [id]);
    const now = preview?.order_id ? 'ordered'
      : !preview || preview.fingerprint !== fingerprint(user, await readCart(sql, user)) ? 'stale'
        : preview.expires_at.getTime() <= Date.now() ? 'expired' : 'awaiting_confirmation';
    return show(row, now);
  });
}
export const listReceipts = (sql: Sql, user: User) => sql.query<{ receipt_id: string }>(
  `SELECT id AS receipt_id, operation, outcome, order_id, body->>'code' AS code, body->>'reason' AS reason, (body->'commercial'->>'total')::int AS total, created_at
   FROM receipts WHERE user_id=$1 ORDER BY created_at DESC, id LIMIT 30`, [user.id]);
