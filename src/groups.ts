import { createHash, randomBytes } from 'node:crypto';
import { allocate, MAX_MEMBERS, type Diner, type Revision } from './allocate.ts';
import { clearCart, readCart } from './cart.ts';
import { readLimits } from './constraints.ts';
import type { Db, Sql } from './db.ts';
import { AppError } from './errors.ts';
import { normaliseAllergens, normaliseDiet, type Diet } from './safety.ts';
import { eaterOf } from './search.ts';
import { lockUser, type User } from './users.ts';

/**
 * A group order. The host creates it and shares a link; each person adds their own diet, allergies and taste.
 * Only the host, signed in, can ask for a proposal, review it and order. Any change by anyone makes an old proposal invalid.
 */
export interface MemberInput { name: string; diet: string; allergens?: string[]; prefers?: 'spicy' | 'mild' | null; quantity?: number }
export interface GroupInput { budget: number; max_eta_minutes?: number | null; shared_dish?: boolean }
interface GroupRow { id: string; host_id: string; code: string; budget: number; max_eta_minutes: number | null; shared_dish: boolean; state: 'open' | 'ordered' | 'closed'; version: number }
interface MemberRow { id: string; name: string; diet: Diet | null; allergens: string[]; prefers: 'spicy' | 'mild' | null; quantity: number; is_host: boolean }

const hash = (key: string) => createHash('sha256').update(key).digest('hex');
const COLUMNS = 'id, host_id, code, budget, max_eta_minutes, shared_dish, state, version';

function clean(input: MemberInput) {
  const diet = normaliseDiet(input.diet);
  if (!diet) throw new AppError('INVALID_DIET', `Unknown diet "${input.diet}".`, 'Use veg, jain, eggetarian or nonveg.');
  return { name: input.name.trim().slice(0, 40), diet, allergens: normaliseAllergens(input.allergens ?? []), prefers: input.prefers ?? null, quantity: input.quantity ?? 1 };
}
const membersOf = (sql: Sql, groupId: string) => sql.query<MemberRow>(
  'SELECT id, name, diet, allergens, prefers, quantity, is_host FROM group_members WHERE group_id=$1 ORDER BY is_host DESC, joined_at, id', [groupId]);

/** Locks the group, so joining, editing and ordering happen one after another. */
async function lockGroup(sql: Sql, by: 'id' | 'code', value: string, hostId?: string): Promise<GroupRow> {
  const [group] = await sql.query<GroupRow>(`SELECT ${COLUMNS} FROM groups WHERE ${by}=$1 FOR UPDATE`, [value]);
  if (!group || (hostId && group.host_id !== hostId)) throw new AppError('GROUP_NOT_FOUND', 'There is no such group order.');
  return group;
}
function assertOpen(group: GroupRow): void {
  if (group.state !== 'open') throw new AppError('GROUP_CLOSED', group.state === 'ordered' ? 'This group order has already been placed.' : 'This group order was closed by its host.');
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

/** What the host sees: who is in and whether they have rules, but not which allergies other people have. */
export async function readGroup(sql: Sql, host: User, id: string) {
  const [g] = await sql.query<GroupRow>(`SELECT ${COLUMNS} FROM groups WHERE id=$1 AND host_id=$2`, [id, host.id]);
  if (!g) throw new AppError('GROUP_NOT_FOUND', 'There is no such group order.');
  return {
    group_id: g.id, code: g.code, state: g.state, budget: g.budget, max_eta_minutes: g.max_eta_minutes, shared_dish: g.shared_dish, version: g.version,
    members: (await membersOf(sql, id)).map((m) => ({ member_id: m.id, name: m.name, is_host: m.is_host, prefers: m.prefers, quantity: m.quantity, has_allergies: m.is_host ? host.allergens.length > 0 : m.allergens.length > 0 })),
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
    await sql.query('UPDATE groups SET budget=$2, max_eta_minutes=$3, shared_dish=$4, state=$5, version=version+1 WHERE id=$1',
      [id, input.budget ?? g.budget, input.max_eta_minutes === undefined ? g.max_eta_minutes : input.max_eta_minutes, input.shared_dish ?? g.shared_dish, input.close ? 'closed' : 'open']);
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
  const [g] = await sql.query<GroupRow & { city: string }>(`SELECT g.id, g.state, g.shared_dish, u.city FROM groups g JOIN users u ON u.id = g.host_id WHERE g.code=$1`, [code]);
  if (!g) throw new AppError('GROUP_NOT_FOUND', 'This group link does not work.');
  const members = await membersOf(sql, g.id);
  return { state: g.state, city: g.city, shared_dish: g.shared_dish, host_name: members.find((m) => m.is_host)!.name, member_names: members.map((m) => m.name), places_left: MAX_MEMBERS - members.length };
}
export async function join(db: Db, code: string, input: MemberInput) {
  const m = clean(input);
  const key = randomBytes(24).toString('base64url');
  const id = `mem_${randomBytes(8).toString('hex')}`;
  await db.tx(async (sql) => {
    const g = await lockGroup(sql, 'code', code);
    assertOpen(g);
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
    assertOpen(g);
    const [own] = await sql.query<{ id: string }>('SELECT id FROM group_members WHERE group_id=$1 AND key_hash=$2', [g.id, hash(key)]);
    if (!own) throw new AppError('MEMBER_NOT_FOUND', 'You are not in this group.');
    if (m) await sql.query('UPDATE group_members SET name=$2, diet=$3, allergens=$4::jsonb, prefers=$5, quantity=$6 WHERE id=$1', [own.id, m.name, m.diet, JSON.stringify(m.allergens), m.prefers, m.quantity]);
    else await sql.query('DELETE FROM group_members WHERE id=$1', [own.id]);
    await touch(sql, g.id);
    return { member_id: own.id, saved: m };
  });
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
      id: m.id, name: m.name, prefers: m.prefers, quantity: m.quantity, eater: m.is_host ? own : { diet: m.diet!, allergens: m.allergens },
    }));
    // The host's own stated limits for this order still hold, whichever is tighter.
    const rules = {
      budget: Math.min(g.budget, limits.max_total ?? Infinity), shared_dish: g.shared_dish,
      max_eta_minutes: g.max_eta_minutes === null ? limits.max_eta_minutes : Math.min(g.max_eta_minutes, limits.max_eta_minutes ?? Infinity),
    };
    const result = allocate(host, people, rules);
    if (!result.ok)
      throw new AppError('GROUP_NOT_POSSIBLE', result.obstacles.map((o) => o.detail).join(' '), result.revisions.length
        ? 'Show these options to the host. Change the group only if they choose one.' : 'The people it names can check their entry, or the group can order separately.',
      { obstacles: result.obstacles, revisions: result.revisions as Revision[] });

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
