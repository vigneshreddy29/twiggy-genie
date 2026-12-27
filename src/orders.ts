import { createHash, randomBytes } from 'node:crypto';
import { assertLimits, clearCart, readCart, servings, type Cart } from './cart.ts';
import { catalogue, DATA_VERSION } from './catalogue.ts';
import type { Db, Sql } from './db.ts';
import { AppError } from './errors.ts';
import { HIGH_VALUE, LIMITATIONS, readReceipt, saveCancellation, saveReceipt, traced } from './receipts.ts';
import { checkDish } from './safety.ts';
import { eaterOf } from './search.ts';
import { lockUser, type TokenKind, type User } from './users.ts';

const PREVIEW_MINUTES = 10;

/**
 * How we know the user agreed. For an outside assistant we only have its word: the server cannot see that chat.
 * The order records which of these it was instead of claiming more than we know.
 */
const CONSENT: Record<TokenKind, string> = {
  genie: 'user_reply_in_genie', session: 'user_button_in_app', mcp: 'reported_by_outside_assistant', eval: 'reported_by_outside_assistant',
};

/** Seconds after placing. SIM_SCALE=2 makes the simulator twice as slow. */
const scale = Number(process.env.SIM_SCALE ?? 1);
const STAGES = [
  ['PLACED', 0], ['ACCEPTED', 20], ['PREPARING', 60], ['OUT_FOR_DELIVERY', 120], ['DELIVERED', 180],
] as const;
export const DELIVERED_AFTER_MS = STAGES.at(-1)![1] * scale * 1000;
export type Status = (typeof STAGES)[number][0] | 'CANCELLED';

/** Status depends only on time, so orders keep moving through restarts and need no background job. */
export function timeline(placedAt: Date, cancelledAt: Date | null, now = new Date()): { status: Status; at: string }[] {
  const until = cancelledAt ?? now;
  const reached: { status: Status; at: string }[] = STAGES
    .map(([status, seconds]) => ({ status: status as Status, time: placedAt.getTime() + seconds * scale * 1000 }))
    .filter((s) => s.time <= until.getTime() || s.status === 'PLACED')
    .map((s) => ({ status: s.status, at: new Date(s.time).toISOString() }));
  if (cancelledAt) reached.push({ status: 'CANCELLED', at: cancelledAt.toISOString() });
  return reached;
}

/** Everything the user agreed to. If any of it changes, the fingerprint changes and the old yes no longer counts. */
function fingerprint(user: User, cart: Cart): string {
  const agreed = [user.id, user.diet, user.allergens, user.address, user.lat, user.lng, cart.limits, cart.version, DATA_VERSION,
    cart.restaurant_id, cart.total, cart.eta_minutes, cart.items.map((i) => [i.dish_id, i.quantity, i.price]), cart.group];
  return createHash('sha256').update(JSON.stringify(agreed)).digest('hex');
}

/** Checks the whole cart again. Runs at preview and again at the moment of ordering. */
function assertOrderable(user: User, cart: Cart): void {
  if (!cart.items.length) throw new AppError('CART_EMPTY', 'The cart is empty.', 'Add a dish first.');
  const restaurant = catalogue.restaurant.get(cart.restaurant_id!)!;
  if (!restaurant.is_open) throw new AppError('RESTAURANT_CLOSED', `${restaurant.name} is closed and cannot take orders.`);
  if (restaurant.city !== user.city) throw new AppError('OUT_OF_DELIVERY_AREA', `${restaurant.name} cannot deliver to ${user.city}.`);
  if (cart.group && !cart.group.up_to_date)
    throw new AppError('GROUP_CHANGED', 'Someone joined, left or changed their entry after this proposal was made.', 'The host should ask for a new proposal and review it.');
  if (cart.group && cart.total > cart.group.budget) throw new AppError('GROUP_BUDGET_EXCEEDED', `₹${cart.total} is above the group budget of ₹${cart.group.budget}.`);
  for (const item of servings(cart)) {
    const verdict = checkDish(catalogue.dish.get(item.dish_id)!, item.eater);
    if (!verdict.ok && item.for_whom !== null)
      throw new AppError(verdict.blocks[0]!.code, `${catalogue.dish.get(item.dish_id)!.name} does not fit the rules given by ${item.for_whom}.`, 'Ask for a new proposal.');
    if (!verdict.ok)
      throw new AppError(verdict.blocks[0]!.code, verdict.blocks.map((b) => b.reason).join(' '),
        'Remove it with add_to_cart, mode "set", quantity 0.', { dish_id: item.dish_id });
  }
  assertLimits(cart);
}

function receipt(user: User, cart: Cart) {
  const { allergens, diet } = eaterOf(user, cart.limits.avoid_allergens, cart.limits.diet);
  const checks = [
    ...(cart.group ? [{ check: 'group', result: 'pass', detail: `Each person's dish matches the diet and allergies they gave. ₹${cart.total} is within the group budget of ₹${cart.group.budget}.` }] : [
    { check: 'allergens', result: 'pass', detail: allergens.length ? `The restaurant's data lists none of: ${allergens.join(', ')}.` : 'You have not told us about any allergy.' },
    { check: 'diet', result: 'pass', detail: diet === 'nonveg' ? 'You eat everything, so your diet rules nothing out.' : `Every dish is marked as fitting a ${diet} diet.` }]),
    { check: 'restaurant', result: 'pass', detail: `${cart.restaurant_name} is open and delivers to ${user.city}.` },
    cart.total > user.budget
      ? { check: 'budget', result: 'warning', detail: `₹${cart.total} is above your usual budget of ₹${user.budget}.` }
      : { check: 'budget', result: 'pass', detail: `₹${cart.total} is within your budget of ₹${user.budget}.` },
  ];
  if (cart.total > HIGH_VALUE)
    checks.push({ check: 'high_value', result: 'warning', detail: `Above ₹${HIGH_VALUE}, so you will be asked to confirm twice.` });
  return checks;
}

export const previewOrder = (db: Db, who: User) => traced(db, who, 'preview_order', {}, () => db.tx(async (sql) => {
    const user = await lockUser(sql, who.id);
    const cart = await readCart(sql, user);
    assertOrderable(user, cart);
    const id = `cnf_${randomBytes(16).toString('base64url')}`;
    const expires = new Date(Date.now() + PREVIEW_MINUTES * 60_000);
    const receiptId = await saveReceipt(sql, user, cart, 'preview_order', 'awaiting_confirmation', { consent: 'not_given_yet' });
    await sql.query('INSERT INTO previews (id, user_id, fingerprint, expires_at, receipt_id) VALUES ($1,$2,$3,$4,$5)',
      [id, user.id, fingerprint(user, cart), expires, receiptId]);
    return {
      confirmation_id: id, receipt_id: receiptId, expires_at: expires.toISOString(),
      restaurant_id: cart.restaurant_id!, restaurant_name: cart.restaurant_name!,
      items: cart.items, total: cart.total, eta_minutes: cart.eta_minutes!, address: user.address,
      group: cart.group, over_budget: cart.total > user.budget, needs_second_confirmation: cart.total > HIGH_VALUE,
      safety_receipt: receipt(user, cart), limitations: LIMITATIONS,
      next_step: `${cart.total > user.budget ? `The total of ₹${cart.total} is above the user's usual budget of ₹${user.budget}: tell them. ` : ''}Show this to the user and wait for a clear yes before calling place_order.`,
    };
  }));

/** Locking the cart row makes simultaneous calls wait in line, so one confirmation can create only one order. */
export const placeOrder = (db: Db, who: User, confirmationId: string, acknowledgeHighValue = false, via: TokenKind = 'mcp') =>
  traced(db, who, 'place_order', { acknowledge_high_value: acknowledgeHighValue }, () => commitOrder(db, who, confirmationId, acknowledgeHighValue, via));

async function commitOrder(db: Db, who: User, confirmationId: string, acknowledgeHighValue: boolean, via: TokenKind) {
  const result = await db.tx(async (sql) => {
    const user = await lockUser(sql, who.id);
    const cart = await readCart(sql, user);
    const [preview] = await sql.query<{ fingerprint: string; expires_at: Date; high_value_asked_at: Date | null; order_id: string | null }>(
      'SELECT fingerprint, expires_at, high_value_asked_at, order_id FROM previews WHERE id=$1 AND user_id=$2 FOR UPDATE',
      [confirmationId, user.id]);
    const again = 'Call preview_order again and show the user the new preview.';
    if (!preview) throw new AppError('CONFIRMATION_INVALID', 'This confirmation id is not valid.', again);
    if (preview.order_id)
      throw new AppError('CONFIRMATION_USED', `This confirmation was already used for order ${preview.order_id}.`, 'Use track_order to follow it.', { order_id: preview.order_id });
    if (preview.expires_at.getTime() <= Date.now()) throw new AppError('CONFIRMATION_EXPIRED', 'This confirmation has expired.', again);
    if (preview.fingerprint !== fingerprint(user, cart))
      throw new AppError('CART_CHANGED', 'The cart or profile changed after the preview.', again);
    assertOrderable(user, cart);

    if (cart.total > HIGH_VALUE && !(acknowledgeHighValue && preview.high_value_asked_at)) {
      // Returned, not thrown: the record that we asked must be saved, and throwing would undo it.
      await sql.query('UPDATE previews SET high_value_asked_at=now() WHERE id=$1', [confirmationId]);
      return { ask: new AppError('HIGH_VALUE_CONFIRMATION_REQUIRED', `This order is ₹${cart.total}, above ₹${HIGH_VALUE}.`,
        'Ask the user again. Only if they say yes, retry with acknowledge_high_value: true.', { total: cart.total }) };
    }

    const orderId = `ORD_${randomBytes(6).toString('hex')}`;
    await sql.query(
      `INSERT INTO orders (id, user_id, restaurant_id, restaurant_name, address, total, eta_minutes, placed_at, confirmation_id, consent, assignments)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb)`,
      [orderId, user.id, cart.restaurant_id, cart.restaurant_name, user.address, cart.total, cart.eta_minutes, new Date(), confirmationId, CONSENT[via], cart.group && JSON.stringify(cart.group.assignments)]);
    if (cart.group) {
      // Fails if anyone edited the group in this very moment, which undoes the order.
      const closed = await sql.query(`UPDATE groups SET state='ordered' WHERE id=$1 AND version=$2 AND state='open' RETURNING id`, [cart.group.group_id, cart.group.version]);
      if (!closed.length) throw new AppError('GROUP_CHANGED', 'Someone changed the group just now.', 'Ask for a new proposal and review it.');
    }
    for (const i of cart.items)
      await sql.query('INSERT INTO order_items (order_id, dish_id, name, price, quantity) VALUES ($1,$2,$3,$4,$5)',
        [orderId, i.dish_id, i.name, i.price, i.quantity]);
    await sql.query('UPDATE previews SET order_id=$2 WHERE id=$1', [confirmationId, orderId]);
    // Uses the cart as it was agreed, before it is emptied.
    await saveReceipt(sql, user, cart, 'place_order', 'committed', { consent: CONSENT[via], order_id: orderId });
    await clearCart(sql, user.id, true);
    return { orderId };
  });
  if (result.ask) throw result.ask;
  return trackOrder(db, who, result.orderId);
}

interface OrderRow {
  id: string; restaurant_name: string; address: string; total: number; eta_minutes: number;
  placed_at: Date; cancelled_at: Date | null; consent: string | null; assignments: NonNullable<Cart['group']>['assignments'] | null;
}
async function readOrder(sql: Sql, user: User, orderId: string | undefined, lock = false): Promise<OrderRow> {
  const [row] = await sql.query<OrderRow>(
    `SELECT id, restaurant_name, address, total, eta_minutes, placed_at, cancelled_at, consent, assignments FROM orders
     WHERE user_id=$1 AND ($2::text IS NULL OR id=$2) ORDER BY placed_at DESC LIMIT 1 ${lock ? 'FOR UPDATE' : ''}`,
    [user.id, orderId ?? null]);
  if (!row) throw new AppError('ORDER_NOT_FOUND', orderId ? `You have no order ${orderId}.` : 'You have no orders yet.');
  return row;
}

/** Without an order id, returns the latest order. */
export async function trackOrder(db: Db, user: User, orderId?: string) {
  const row = await readOrder(db, user, orderId);
  const items = await db.query<{ dish_id: string; name: string; price: number; quantity: number }>(
    'SELECT dish_id, name, price, quantity FROM order_items WHERE order_id=$1 ORDER BY dish_id', [row.id]);
  const [receipt] = await db.query<{ id: string }>(
    `SELECT id FROM receipts WHERE order_id=$1 AND outcome IN ('committed','cancelled') ORDER BY created_at DESC LIMIT 1`, [row.id]);
  const history = timeline(row.placed_at, row.cancelled_at);
  return {
    order_id: row.id, status: history.at(-1)!.status, restaurant_name: row.restaurant_name, address: row.address,
    items, total: row.total, eta_minutes: row.eta_minutes, history, consent: row.consent ?? 'not_recorded', receipt_id: receipt?.id ?? null, assignments: row.assignments,
  };
}

export const cancelOrder = (db: Db, who: User, orderId: string) =>
  traced(db, who, 'cancel_order', { order_id: orderId }, () => cancel(db, who, orderId));

async function cancel(db: Db, who: User, orderId: string) {
  await db.tx(async (sql) => {
    const user = await lockUser(sql, who.id);
    const row = await readOrder(sql, user, orderId, true);
    const status = timeline(row.placed_at, row.cancelled_at).at(-1)!.status;
    if (status !== 'PLACED' && status !== 'ACCEPTED')
      throw new AppError('CANNOT_CANCEL', `This order is already ${status}.`, 'Orders can be cancelled only before the kitchen starts preparing.');
    await sql.query('UPDATE orders SET cancelled_at=$2 WHERE id=$1', [orderId, new Date()]);
    await saveCancellation(sql, user, orderId, status);
  });
  return trackOrder(db, who, orderId);
}
export const getReceipt = (db: Db, who: User, id: string) => readReceipt(db, who, id, fingerprint);

/**
 * News about the latest order, for one open connection. `after` is the id of the last news the page received; whatever it missed comes
 * first, in order. The steps follow the clock, so it sleeps until the next one is due. It also looks every `everyMs`, to see a
 * cancellation made anywhere. The status always comes from the server, never from the page's guess.
 */
export async function* orderNews(db: Db, user: User, after: string | undefined, everyMs: number, goOn: () => Promise<boolean>) {
  let last = after;
  for (;;) {
    const order = await trackOrder(db, user);
    const ids = order.history.map((h) => `${order.order_id}:${h.status}`);
    const from = last === undefined || !last.startsWith(`${order.order_id}:`) ? ids.length - 1 : ids.indexOf(last) + 1;
    for (let i = from; i < ids.length; i++)
      yield { id: ids[i]!, order: { ...order, status: order.history[i]!.status, history: order.history.slice(0, i + 1) } };
    last = ids.at(-1);
    if (order.status === 'DELIVERED' || order.status === 'CANCELLED') return;
    const placed = Date.parse(order.history[0]!.at);
    const next = STAGES.map(([, seconds]) => placed + seconds * scale * 1000 - Date.now()).find((ms) => ms > 0) ?? everyMs;
    await new Promise((done) => setTimeout(done, Math.min(next + 20, everyMs)));
    if (!await goOn()) return;
  }
}

/** The steps of recent orders since a moment, so a reloaded chat can show the news again. Only steps that have happened. */
export async function newsSince(sql: Sql, user: User, since: string) {
  const rows = await sql.query<OrderRow>('SELECT * FROM orders WHERE user_id=$1 ORDER BY placed_at DESC LIMIT 5', [user.id]);
  return rows.flatMap((o) => timeline(o.placed_at, o.cancelled_at).slice(1).filter((s) => s.at > since).map((s) => ({ ...s, order_id: o.id, restaurant_name: o.restaurant_name })))
    .sort((a, b) => (a.at < b.at ? -1 : 1));
}

/** After a lost reply: did this confirmation become an order? */
export async function orderFrom(db: Db, user: User, confirmationId: string) {
  const [row] = await db.query<{ id: string }>('SELECT id FROM orders WHERE confirmation_id=$1 AND user_id=$2', [confirmationId, user.id]);
  return row && trackOrder(db, user, row.id);
}
