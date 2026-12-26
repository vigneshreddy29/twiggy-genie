import type { Db, Sql } from './db.ts';
import { AppError } from './errors.ts';
import { isAllergy, normaliseAllergens, normaliseDiet, STRICTNESS, type Diet } from './safety.ts';
import { searchRestaurants, type Filters } from './search.ts';
import type { User } from './users.ts';

/**
 * The constraint ledger: every rule the user has stated, kept by the server instead of the AI's memory.
 * - protected (allergies): stay until the person removes them on their own screen. No tool can.
 * - strict (diet, spending limit, time limit): last for this order. Changing one keeps the old version as history.
 */
export type Source = 'chat' | 'app' | 'assistant';
export interface Stated { avoid_allergens?: string[]; diet?: string; max_total?: number; max_eta_minutes?: number }
export interface Limits {
  avoid_allergens: string[]; diet: Diet | null; max_total: number | null; max_eta_minutes: number | null; version: number;
}
type Type = 'allergen' | 'diet' | 'max_total' | 'max_eta_minutes';

export async function readLimits(sql: Sql, userId: string): Promise<Limits> {
  const [cart] = await sql.query<{ constraint_version: number }>('SELECT constraint_version FROM carts WHERE user_id=$1', [userId]);
  const rows = await sql.query<{ type: Type; value: string }>(
    `SELECT type, value FROM constraints WHERE user_id=$1 AND state='active' ORDER BY value`, [userId]);
  const one = (type: Type) => rows.find((r) => r.type === type)?.value;
  return {
    avoid_allergens: rows.filter((r) => r.type === 'allergen').map((r) => r.value),
    diet: (one('diet') as Diet | undefined) ?? null,
    max_total: one('max_total') ? Number(one('max_total')) : null,
    max_eta_minutes: one('max_eta_minutes') ? Number(one('max_eta_minutes')) : null,
    version: cart!.constraint_version,
  };
}

/**
 * Saves what the user said and returns every active limit. This commits before the cart is touched, on purpose:
 * a refused request must not make us forget the rule. Allergies and diet can only become stricter here.
 */
export async function recordConstraints(db: Db, user: User, stated: Stated, source: Source): Promise<Limits> {
  const wanted: { type: Type; value: string; said: string }[] = [];
  for (const said of stated.avoid_allergens ?? [])
    for (const value of normaliseAllergens([said])) if (isAllergy(value)) wanted.push({ type: 'allergen', value, said });
  if (stated.diet !== undefined) {
    const diet = normaliseDiet(stated.diet);
    if (!diet) throw new AppError('INVALID_DIET', `Unknown diet "${stated.diet}".`, 'Use veg, jain, eggetarian or nonveg.');
    wanted.push({ type: 'diet', value: diet, said: stated.diet });
  }
  for (const type of ['max_total', 'max_eta_minutes'] as const)
    if (stated[type] !== undefined) wanted.push({ type, value: String(stated[type]), said: String(stated[type]) });
  if (!wanted.length) return readLimits(db, user.id);

  return db.tx(async (sql) => {
    await sql.query('SELECT 1 FROM carts WHERE user_id=$1 FOR UPDATE', [user.id]);
    let now = await readLimits(sql, user.id);
    for (const { type, value, said } of wanted) {
      const known = type === 'allergen' ? now.avoid_allergens.includes(value)
        : type === 'diet' ? STRICTNESS[value as Diet] <= STRICTNESS[now.diet ?? user.diet]
        : String(now[type]) === value;
      if (known) continue;
      if (type !== 'allergen')
        await sql.query(`UPDATE constraints SET state='superseded', ended_at=now() WHERE user_id=$1 AND type=$2 AND state='active'`, [user.id, type]);
      const version = await nextVersion(sql, user.id);
      await sql.query(
        `INSERT INTO constraints (user_id, type, value, said, level, scope, source, version) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [user.id, type, value, said, type === 'allergen' ? 'protected' : 'strict', type === 'allergen' ? 'user' : 'order', source, version]);
      now = await readLimits(sql, user.id);
    }
    return now;
  });
}

async function nextVersion(sql: Sql, userId: string): Promise<number> {
  const [row] = await sql.query<{ constraint_version: number }>(
    'UPDATE carts SET constraint_version = constraint_version + 1 WHERE user_id=$1 RETURNING constraint_version', [userId]);
  return row!.constraint_version;
}

/** Limits said for one order end with that order. Allergies stay. */
export async function endOrderLimits(sql: Sql, userId: string): Promise<void> {
  const ended = await sql.query(
    `UPDATE constraints SET state='ended', ended_at=now() WHERE user_id=$1 AND scope='order' AND state='active' RETURNING id`, [userId]);
  if (ended.length) await nextVersion(sql, userId);
}

/** Only called for a person acting on their own screen, never for an assistant. */
export async function removeConstraint(db: Db, user: User, id: string): Promise<void> {
  await db.tx(async (sql) => {
    await sql.query('SELECT 1 FROM carts WHERE user_id=$1 FOR UPDATE', [user.id]);
    const removed = await sql.query(
      `UPDATE constraints SET state='removed', ended_at=now() WHERE id::text=$1 AND user_id=$2 AND state='active' RETURNING id`, [id, user.id]);
    if (!removed.length) throw new AppError('CONSTRAINT_NOT_FOUND', 'You have no such active requirement.');
    await nextVersion(sql, user.id);
  });
}

/** For the customer's screen: what applies now, where it came from, and what was changed before. */
export async function listConstraints(sql: Sql, user: User) {
  const rows = await sql.query<{ id: string; type: Type; value: string; said: string; level: string; scope: string; source: string; version: number; state: string }>(
    'SELECT id, type, value, said, level, scope, source, version, state FROM constraints WHERE user_id=$1 ORDER BY version DESC LIMIT 50', [user.id]);
  const profile = (type: Type, value: string, level: string) =>
    ({ id: `profile:${type}:${value}`, type, value, said: value, level, scope: 'user', source: 'profile', version: user.version, state: 'active' });
  return {
    active: [profile('diet', user.diet, 'strict'), ...user.allergens.map((a) => profile('allergen', a, 'protected')), ...rows.filter((r) => r.state === 'active')],
    history: rows.filter((r) => r.state !== 'active'),
  };
}

/** Search as every route must do it: with all remembered rules applied. */
export async function searchFor(db: Db, user: User, filters: Filters & { diet?: string }, source: Source) {
  const limits = await recordConstraints(db, user, { avoid_allergens: filters.avoid_allergens, diet: filters.diet }, source);
  return searchRestaurants(user, { ...filters, avoid_allergens: [...limits.avoid_allergens, ...(filters.avoid_allergens ?? [])] }, limits.diet);
}
