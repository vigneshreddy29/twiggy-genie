import { createHash, randomBytes } from 'node:crypto';
import { allocate, MAX_MEMBERS, type Diner, type Pick, type Revision } from './allocate.ts';
import { clearCart, readCart } from './cart.ts';
import { catalogue } from './catalogue.ts';
import { readLimits } from './constraints.ts';
import type { Db, Sql } from './db.ts';
import { AppError } from './errors.ts';
import { checkDish, normaliseAllergens, normaliseDiet, type Diet, type Eater } from './safety.ts';
import { eaterOf, showDish } from './search.ts';
import { lockUser, type User } from './users.ts';

/**
 * A group order. The host creates it and shares a link; each person adds their own diet, allergies and taste.
 * If the host picks a restaurant, people may also choose their own dishes there. Whoever does not gets an automatic choice.
 * Only the host, signed in, can ask for a proposal, review it and order. Any change by anyone makes an old proposal invalid.
 */
export interface MemberInput { name: string; diet: string; allergens?: string[]; prefers?: 'spicy' | 'mild' | null; quantity?: number }
export interface GroupInput { budget: number; max_eta_minutes?: number | null; shared_dish?: boolean; restaurant_id?: string | null; invite_open?: boolean }
interface GroupRow { id: string; host_id: string; code: string; budget: number; max_eta_minutes: number | null; shared_dish: boolean; state: 'open' | 'ordered' | 'closed'; version: number; restaurant_id: string | null; invite_open: boolean; expires_at: Date; expired: boolean }
interface MemberRow { id: string; name: string; diet: Diet | null; allergens: string[]; prefers: 'spicy' | 'mild' | null; quantity: number; is_host: boolean; picks: Pick[] }

const hash = (key: string) => createHash('sha256').update(key).digest('hex');
const COLUMNS = 'id, host_id, code, budget, max_eta_minutes, shared_dish, state, version, restaurant_id, invite_open, expires_at, expires_at <= now() AS expired';

function clean(input: MemberInput) {
  const diet = normaliseDiet(input.diet);
  if (!diet) throw new AppError('INVALID_DIET', `Unknown diet "${input.diet}".`, 'Use veg, jain, eggetarian or nonveg.');
  return { name: input.name.trim().slice(0, 40), diet, allergens: normaliseAllergens(input.allergens ?? []), prefers: input.prefers ?? null, quantity: input.quantity ?? 1 };
}
const membersOf = (sql: Sql, groupId: string) => sql.query<MemberRow>(
  'SELECT id, name, diet, allergens, prefers, quantity, is_host, picks FROM group_members WHERE group_id=$1 ORDER BY is_host DESC, joined_at, id', [groupId]);

/** Locks the group, so joining, editing and ordering happen one after another. */
async function lockGroup(sql: Sql, by: 'id' | 'code', value: string, hostId?: string): Promise<GroupRow> {
  const [group] = await sql.query<GroupRow>(`SELECT ${COLUMNS} FROM groups WHERE ${by}=$1 FOR UPDATE`, [value]);
  if (!group || (hostId && group.host_id !== hostId)) throw new AppError('GROUP_NOT_FOUND', 'There is no such group order.');
  return group;
}
function assertOpen(group: GroupRow): void {
  if (group.state !== 'open') throw new AppError('GROUP_CLOSED', group.state === 'ordered' ? 'This group order has already been placed.' : 'This group order was closed by its host.');
}
/** For people using the link. The host can still finish the order after the link has run out. */
function assertLinkWorks(group: GroupRow): void {
  assertOpen(group);
  if (group.expired) throw new AppError('GROUP_LINK_EXPIRED', 'This group link has expired.', 'The host can create a new group.');
}
const touch = (sql: Sql, id: string) => sql.query('UPDATE groups SET version = version + 1 WHERE id=$1', [id]);

export async function createGroup(db: Db, host: User, input: GroupInput) {
  const id = `grp_${randomBytes(8).toString('hex')}`;
  await db.tx(async (sql) => {
    await sql.query('INSERT INTO groups (id, host_id, code, budget, max_eta_minutes, shared_dish) VALUES ($1,$2,$3,$4,$5,$6)',
      [id, host.id, randomBytes(12).toString('base64url'), input.budget, input.max_eta_minutes ?? null, input.shared_dish ?? false]);
    await sql.query('INSERT INTO group_members (id, group_id, name, is_host) VALUES ($1,$2,$3,true)', [`mem_${randomBytes(8).toString('hex')}`, id, host.name || 'Host']);
  });
  return readGroup(db, host, id);
}

const showRestaurant = (id: string | null) => (id ? { restaurant_id: id, name: catalogue.restaurant.get(id)!.name } : null);
const showPicks = (picks: Pick[]) => picks.map((p) => { const d = catalogue.dish.get(p.dish_id)!; return { ...p, name: d.name, price: d.price }; });
const placesFor = (host: User) => catalogue.restaurants.filter((r) => r.city === host.city && r.is_open);

/** What the host sees: who is in and whether they have rules, but not which allergies other people have. */
export async function readGroup(sql: Sql, host: User, id: string) {
  const [g] = await sql.query<GroupRow>(`SELECT ${COLUMNS} FROM groups WHERE id=$1 AND host_id=$2`, [id, host.id]);
  if (!g) throw new AppError('GROUP_NOT_FOUND', 'There is no such group order.');
  return {
    group_id: g.id, code: g.code, invite_open: g.invite_open && !g.expired, expires_at: g.expires_at, restaurant: showRestaurant(g.restaurant_id), state: g.state, budget: g.budget, max_eta_minutes: g.max_eta_minutes, shared_dish: g.shared_dish, version: g.version,
    members: (await membersOf(sql, id)).map((m) => ({ member_id: m.id, name: m.name, is_host: m.is_host, prefers: m.prefers, quantity: m.quantity, has_allergies: m.is_host ? host.allergens.length > 0 : m.allergens.length > 0, picks: showPicks(m.picks) })),
  };
}
export async function latestGroup(sql: Sql, host: User) {
  const [g] = await sql.query<{ id: string }>(`SELECT id FROM groups WHERE host_id=$1 AND state='open' ORDER BY created_at DESC LIMIT 1`, [host.id]);
  return g ? readGroup(sql, host, g.id) : null;
}
export async function changeGroup(db: Db, host: User, id: string, input: Partial<GroupInput> & { close?: boolean; host?: { prefers?: 'spicy' | 'mild' | null; quantity?: number } }) {
  await db.tx(async (sql) => {
    const g = await lockGroup(sql, 'id', id, host.id);
    assertOpen(g);
    const { invite_open, ...rest } = input;
    if (invite_open !== undefined) await sql.query('UPDATE groups SET invite_open=$2 WHERE id=$1', [id, invite_open]);
    if (!Object.keys(rest).length) return; // Nobody's food changed, so a proposal still holds.
    const restaurant = input.restaurant_id === undefined ? g.restaurant_id : input.restaurant_id;
    if (input.restaurant_id && !placesFor(host).some((r) => r.id === input.restaurant_id)) throw new AppError('RESTAURANT_NOT_FOUND', `There is no such open restaurant in ${host.city}.`);
    // Dishes chosen at another restaurant cannot be ordered here.
    if (restaurant !== g.restaurant_id) await sql.query(`UPDATE group_members SET picks='[]' WHERE group_id=$1`, [id]);
    await sql.query('UPDATE groups SET budget=$2, max_eta_minutes=$3, shared_dish=$4, state=$5, restaurant_id=$6, version=version+1 WHERE id=$1',
      [id, input.budget ?? g.budget, input.max_eta_minutes === undefined ? g.max_eta_minutes : input.max_eta_minutes, input.shared_dish ?? g.shared_dish, input.close ? 'closed' : 'open', restaurant]);
    if (input.host) await sql.query('UPDATE group_members SET prefers=$2, quantity=$3 WHERE group_id=$1 AND is_host', [id, input.host.prefers ?? null, input.host.quantity ?? 1]);
  });
  return readGroup(db, host, id);
}
export async function removeMember(db: Db, host: User, id: string, memberId: string) {
  await db.tx(async (sql) => {
    assertOpen(await lockGroup(sql, 'id', id, host.id));
    const gone = await sql.query('DELETE FROM group_members WHERE group_id=$1 AND id=$2 AND NOT is_host RETURNING id', [id, memberId]);
    if (!gone.length) throw new AppError('MEMBER_NOT_FOUND', 'That person is not in this group.');
    await touch(sql, id);
  });
  return readGroup(db, host, id);
}

// --- People with the link. They need no account, and each gets a private key for their own entry only. ---

/** Names only: no diets, no allergies, no address, no email. */
export async function peek(sql: Sql, code: string) {
  const [g] = await sql.query<GroupRow & { city: string }>(`SELECT g.id, g.state, g.shared_dish, g.restaurant_id, g.invite_open, g.expires_at <= now() AS expired, u.city FROM groups g JOIN users u ON u.id = g.host_id WHERE g.code=$1`, [code]);
  if (!g) throw new AppError('GROUP_NOT_FOUND', 'This group link does not work.');
  const members = await membersOf(sql, g.id);
  const state = g.state === 'open' && g.expired ? 'expired' : g.state;
  return { state, city: g.city, shared_dish: g.shared_dish, invite_open: g.invite_open, restaurant: showRestaurant(g.restaurant_id), host_name: members.find((m) => m.is_host)!.name,
    // A link that no longer lets anyone in tells nobody who is there.
    member_names: state === 'open' && g.invite_open ? members.map((m) => m.name) : [], places_left: MAX_MEMBERS - members.length };
}
export async function join(db: Db, code: string, input: MemberInput) {
  const m = clean(input);
  const key = randomBytes(24).toString('base64url');
  const id = `mem_${randomBytes(8).toString('hex')}`;
  await db.tx(async (sql) => {
    const g = await lockGroup(sql, 'code', code);
    assertLinkWorks(g);
    if (!g.invite_open) throw new AppError('INVITE_STOPPED', 'The host has stopped letting new people in.');
    const members = await membersOf(sql, g.id);
    if (members.length >= MAX_MEMBERS) throw new AppError('GROUP_FULL', `A group can have at most ${MAX_MEMBERS} people.`);
    if (members.some((x) => x.name.toLowerCase() === m.name.toLowerCase())) throw new AppError('NAME_TAKEN', `Someone called ${m.name} has already joined.`, 'Add a last initial.');
    await sql.query('INSERT INTO group_members (id, group_id, name, diet, allergens, prefers, quantity, key_hash) VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7,$8)',
      [id, g.id, m.name, m.diet, JSON.stringify(m.allergens), m.prefers, m.quantity, hash(key)]);
    await touch(sql, g.id);
  });
  return { member_id: id, member_key: key, saved: m };
}
/** Changes or removes your own entry. The key proves that it is yours. */
export async function changeOwnEntry(db: Db, code: string, key: string, input: MemberInput | null) {
  const m = input && clean(input);
  return db.tx(async (sql) => {
    const g = await lockGroup(sql, 'code', code);
    assertLinkWorks(g);
    const own = await ownEntry(sql, g.id, key);
    // A stricter rule always saves. Dishes chosen earlier that break it are taken out, and the person is told.
    const kept = m ? own.picks.filter((p) => checkDish(catalogue.dish.get(p.dish_id)!, m).ok) : [];
    if (m) await sql.query('UPDATE group_members SET name=$2, diet=$3, allergens=$4::jsonb, prefers=$5, quantity=$6, picks=$7::jsonb WHERE id=$1', [own.id, m.name, m.diet, JSON.stringify(m.allergens), m.prefers, m.quantity, JSON.stringify(kept)]);
    else await sql.query('DELETE FROM group_members WHERE id=$1', [own.id]);
    await touch(sql, g.id);
    return { member_id: own.id, saved: m, removed: showPicks(own.picks.filter((p) => !kept.includes(p))).map((p) => p.name) };
  });
}
async function ownEntry(sql: Sql, groupId: string, key: string): Promise<MemberRow> {
  const [own] = await sql.query<MemberRow>('SELECT id, name, diet, allergens, prefers, quantity, is_host, picks FROM group_members WHERE group_id=$1 AND key_hash=$2', [groupId, hash(key)]);
  if (!own) throw new AppError('MEMBER_NOT_FOUND', 'You are not in this group.');
  return own;
}

// --- Choosing dishes. A friend proves who they are with their key, the host with their login; both choose only for themselves. ---
export type Chooser = { code: string; key: string } | { host: User; id: string };

async function chooser(sql: Sql, who: Chooser) {
  if ('host' in who) {
    const g = await lockGroup(sql, 'id', who.id, who.host.id);
    assertOpen(g);
    const own = (await membersOf(sql, g.id)).find((m) => m.is_host)!;
    const limits = await readLimits(sql, who.host.id);
    return { g, own, eater: eaterOf(who.host, limits.avoid_allergens, limits.diet) };
  }
  const g = await lockGroup(sql, 'code', who.code);
  assertLinkWorks(g);
  const own = await ownEntry(sql, g.id, who.key);
  return { g, own, eater: { diet: own.diet!, allergens: own.allergens } satisfies Eater };
}
async function choiceView(sql: Sql, g: GroupRow, own: MemberRow, eater: Eater) {
  const picks = showPicks(own.picks);
  return {
    restaurant: showRestaurant(g.restaurant_id), picks, picks_total: picks.reduce((n, p) => n + p.price * p.quantity, 0),
    dishes: (g.restaurant_id ? catalogue.menu.get(g.restaurant_id)! : []).map((d) => {
      const verdict = checkDish(d, eater);
      return { ...showDish(d), can_order: verdict.ok, why_not: verdict.blocks.map((b) => b.reason) };
    }),
    // Names and dishes, never anyone's diet or allergies.
    others: (await membersOf(sql, g.id)).filter((m) => m.id !== own.id).map((m) => ({ name: m.name, picks: showPicks(m.picks) })),
  };
}
/** The chosen restaurant's menu, checked against this one person's rules. */
export const readChoices = (db: Db, who: Chooser) => db.tx(async (sql) => { const { g, own, eater } = await chooser(sql, who); return choiceView(sql, g, own, eater); });

/** Replaces this person's own dishes. Nothing is saved unless every dish fits them. */
export const choose = (db: Db, who: Chooser, picks: Pick[]) => db.tx(async (sql) => {
  const { g, own, eater } = await chooser(sql, who);
  if (!g.restaurant_id) throw new AppError('NO_RESTAURANT_CHOSEN', 'The host has not chosen a restaurant yet.', 'Dishes can be chosen after that, or left to the automatic choice.');
  if (new Set(picks.map((p) => p.dish_id)).size !== picks.length) throw new AppError('INVALID_INPUT', 'Each dish can be listed once, with a quantity.');
  for (const { dish_id } of picks) {
    const dish = catalogue.dish.get(dish_id);
    if (dish?.restaurant_id !== g.restaurant_id) throw new AppError('DISH_NOT_FOUND', 'That dish is not on this menu.');
    const verdict = checkDish(dish, eater);
    if (!verdict.ok) throw new AppError(verdict.blocks[0]!.code, verdict.blocks.map((b) => b.reason).join(' '));
  }
  await sql.query('UPDATE group_members SET picks=$2::jsonb WHERE id=$1', [own.id, JSON.stringify(picks)]);
  await touch(sql, g.id);
  return choiceView(sql, g, { ...own, picks }, eater);
});

/** Open restaurants the host can choose. It says whether everyone has something there, not who does not or why. */
export async function placesToChoose(sql: Sql, host: User, id: string) {
  await readGroup(sql, host, id);
  const limits = await readLimits(sql, host.id);
  const eaters = (await membersOf(sql, id)).map((m): Eater => (m.is_host ? eaterOf(host, limits.avoid_allergens, limits.diet) : { diet: m.diet!, allergens: m.allergens }));
  const restaurants = placesFor(host).map((r) => ({
    restaurant_id: r.id, name: r.name, cuisine: r.cuisine, rating: r.rating,
    suits_everyone: eaters.every((e) => catalogue.menu.get(r.id)!.some((d) => checkDish(d, e).ok)),
  }));
  return { restaurants: restaurants.sort((a, b) => Number(b.suits_everyone) - Number(a.suits_everyone) || b.rating - a.rating || (a.restaurant_id < b.restaurant_id ? -1 : 1)) };
}

/** Works out a meal for everyone and puts it in the host's cart for review. It orders nothing. */
export async function propose(db: Db, who: User, id: string, startNewCart = false) {
  return db.tx(async (sql) => {
    const host = await lockUser(sql, who.id);
    const g = await lockGroup(sql, 'id', id, host.id);
    assertOpen(g);
    const cart = await readCart(sql, host);
    if (cart.items.length && cart.group?.group_id !== id && !startNewCart)
      throw new AppError('CART_NOT_EMPTY', 'Your cart already has dishes in it.', 'Ask first. If they agree, send start_new_cart: true.');
    const limits = await readLimits(sql, host.id);
    const own = eaterOf(host, limits.avoid_allergens, limits.diet);
    const people: Diner[] = (await membersOf(sql, id)).map((m) => ({
      id: m.id, name: m.name, prefers: m.prefers, quantity: m.quantity, picks: m.picks, eater: m.is_host ? own : { diet: m.diet!, allergens: m.allergens },
    }));
    // The host's own stated limits for this order still hold, whichever is tighter.
    const rules = {
      budget: Math.min(g.budget, limits.max_total ?? Infinity), shared_dish: g.shared_dish, restaurant_id: g.restaurant_id,
      max_eta_minutes: g.max_eta_minutes === null ? limits.max_eta_minutes : Math.min(g.max_eta_minutes, limits.max_eta_minutes ?? Infinity),
    };
    const result = allocate(host, people, rules);
    if (!result.ok) {
      // The group's budget is its own. If the host's personal limit is what stops it, a larger group budget would not help.
      const own = [
        ...(rules.budget < g.budget ? [`Your own limit of ₹${limits.max_total} for this order is lower than the group budget of ₹${g.budget}. Remove it from your requirements to use the group budget.`] : []),
        ...(limits.max_eta_minutes !== null && limits.max_eta_minutes < (g.max_eta_minutes ?? Infinity) ? [`Your own limit of ${limits.max_eta_minutes} minutes for this order also applies. Remove it from your requirements to allow longer.`] : []),
      ];
      result.revisions = result.revisions.filter((r) => (r.budget ?? 0) <= (limits.max_total ?? Infinity) && (r.max_eta_minutes ?? 0) <= (limits.max_eta_minutes ?? Infinity));
      throw new AppError('GROUP_NOT_POSSIBLE', [...result.obstacles.map((o) => o.detail), ...own].join(' '), result.revisions.length
        ? 'Show these options to the host. Change the group only if they choose one.' : 'The people it names can check their entry, or the group can order separately.',
      { obstacles: result.obstacles, revisions: result.revisions as Revision[] });
    }

    await clearCart(sql, host.id);
    await sql.query('UPDATE carts SET group_id=$2, group_version=$3 WHERE user_id=$1', [host.id, id, g.version]);
    const totals = new Map<string, number>();
    for (const a of result.allocation.assignments) {
      totals.set(a.dish_id, (totals.get(a.dish_id) ?? 0) + a.quantity);
      await sql.query('INSERT INTO cart_assignments (user_id, member_id, dish_id, quantity) VALUES ($1,$2,$3,$4)', [host.id, a.member_id, a.dish_id, a.quantity]);
    }
    for (const [dishId, quantity] of totals) await sql.query('INSERT INTO cart_items (user_id, dish_id, quantity) VALUES ($1,$2,$3)', [host.id, dishId, quantity]);
    return readCart(sql, host);
  });
}
