import type { Db, Sql } from './db.ts';
import { AppError } from './errors.ts';
import { understand } from './query.ts';
import { PREFERENCES, type Preference, type Taste } from './ranking.ts';
import { isAllergy, normaliseAllergens, normaliseDiet, STRICTNESS, type Diet } from './safety.ts';
import { searchRestaurants, type Filters } from './search.ts';
import type { User } from './users.ts';

/**
 * The constraint ledger: every rule the user has stated, kept by the server instead of the AI's memory.
 * - protected (allergies): stay until the person removes them on their own screen. No tool can.
 * - strict (diet, spending limit, time limit): last for this order. Changing one keeps the old version as history.
 * - preference (spicy or mild, cheapest first): lasts for this order and only changes the order of results. It is not part
 *   of `Limits`, so it can never loosen a rule or cancel an approval.
 */
export type Source = 'chat' | 'app' | 'assistant';
export interface Stated { avoid_allergens?: string[]; diet?: string; max_total?: number; max_eta_minutes?: number }
export interface Limits {
  avoid_allergens: string[]; diet: Diet | null; max_total: number | null; max_eta_minutes: number | null; version: number;
}
type Rule = 'allergen' | 'diet' | 'max_total' | 'max_eta_minutes';
type Type = Rule | 'taste' | 'prefer';
export interface Preferences { taste: Taste | null; prefer: Preference | null }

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
  const wanted: { type: Rule; value: string; said: string }[] = [];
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

async function readPreferences(sql: Sql, userId: string): Promise<Preferences> {
  const rows = await sql.query<{ type: Type; value: string }>(
    `SELECT type, value FROM constraints WHERE user_id=$1 AND level='preference' AND state='active'`, [userId]);
  const one = (type: Type) => rows.find((r) => r.type === type)?.value ?? null;
  return { taste: one('taste') as Taste | null, prefer: one('prefer') as Preference | null };
}

/** The tastes in one request. Spicy and mild together say nothing clear, so neither is kept. */
function preferencesIn(f: Filters): Partial<Preferences> {
  const said = understand(f.query ?? '');
  const spicy = f.min_spice !== undefined ? f.min_spice >= 3 : said.spicy;
  const mild = f.max_spice !== undefined ? f.max_spice <= 1 : said.mild;
  const prefer = f.prefer ?? said.prefer;
  return { ...(spicy !== mild && { taste: spicy ? 'spicy' as const : 'mild' as const }), ...(prefer && { prefer }) };
}

/** Saves a changed taste. Preferences count their own versions, so an approval never depends on one. */
async function recordPreferences(db: Db, user: User, said: Partial<Preferences>, source: Source): Promise<Preferences> {
  const known = await readPreferences(db, user.id);
  // Balanced is how results are ordered anyway, so asking for it just ends the old preference.
  const wanted = { ...known, ...said, ...(said.prefer === PREFERENCES[0] && { prefer: null }) };
  if (wanted.taste === known.taste && wanted.prefer === known.prefer) return known;
  return db.tx(async (sql) => {
    await sql.query('SELECT 1 FROM carts WHERE user_id=$1 FOR UPDATE', [user.id]);
    const now = await readPreferences(sql, user.id);
    for (const type of ['taste', 'prefer'] as const) {
      if (said[type] === undefined || wanted[type] === now[type]) continue;
      await sql.query(`UPDATE constraints SET state='superseded', ended_at=now() WHERE user_id=$1 AND type=$2 AND state='active'`, [user.id, type]);
      if (wanted[type]) await sql.query(
        `INSERT INTO constraints (user_id, type, value, said, level, scope, source, version)
         SELECT $1,$2,$3,$3,'preference','order',$4, coalesce(max(version),0)+1 FROM constraints WHERE user_id=$1 AND type=$2`, [user.id, type, wanted[type], source]);
    }
    return readPreferences(sql, user.id);
  });
}

/** Limits and preferences said for one order end with that order. Allergies stay. */
export async function endOrderLimits(sql: Sql, userId: string): Promise<void> {
  const ended = await sql.query(
    `UPDATE constraints SET state='ended', ended_at=now() WHERE user_id=$1 AND scope='order' AND state='active' RETURNING id`, [userId]);
  if (ended.length) await nextVersion(sql, userId);
}

/** The person said that a spending or time limit no longer applies. Allergies and diet cannot be ended this way. */
export async function endLimits(db: Db, user: User, types: ('max_total' | 'max_eta_minutes')[]): Promise<void> {
  if (types.length) await db.tx(async (sql) => {
    await sql.query('SELECT 1 FROM carts WHERE user_id=$1 FOR UPDATE', [user.id]);
    let ended = 0;
    for (const type of types)
      ended += (await sql.query(`UPDATE constraints SET state='removed', ended_at=now() WHERE user_id=$1 AND type=$2 AND state='active' RETURNING id`, [user.id, type])).length;
    if (ended) await nextVersion(sql, user.id);
  });
}

/** Only called for a person acting on their own screen, never for an assistant. */
export async function removeConstraint(db: Db, user: User, id: string): Promise<void> {
  await db.tx(async (sql) => {
    await sql.query('SELECT 1 FROM carts WHERE user_id=$1 FOR UPDATE', [user.id]);
    const [removed] = await sql.query<{ level: string }>(
      `UPDATE constraints SET state='removed', ended_at=now() WHERE id::text=$1 AND user_id=$2 AND state='active' RETURNING level`, [id, user.id]);
    if (!removed) throw new AppError('CONSTRAINT_NOT_FOUND', 'You have no such active requirement.');
    if (removed.level !== 'preference') await nextVersion(sql, user.id);
  });
}

/** For the customer's screen: what applies now, where it came from, and what was changed before. */
export async function listConstraints(sql: Sql, user: User) {
  const rows = await sql.query<{ id: string; type: Type; value: string; said: string; level: string; scope: string; source: string; version: number; state: string }>(
    'SELECT id, type, value, said, level, scope, source, version, state FROM constraints WHERE user_id=$1 ORDER BY (state = \'active\') DESC, version DESC LIMIT 50', [user.id]);
  const profile = (type: Type, value: string, level: string) =>
    ({ id: `profile:${type}:${value}`, type, value, said: value, level, scope: 'user', source: 'profile', version: user.version, state: 'active' });
  return {
    active: [profile('diet', user.diet, 'strict'), ...user.allergens.map((a) => profile('allergen', a, 'protected')), ...rows.filter((r) => r.state === 'active')],
    history: rows.filter((r) => r.state !== 'active'),
  };
}

/**
 * Search as every route must do it: with all remembered rules applied. Preferences are kept only from the person's own
 * chat and screens. An outside assistant's filters are its own choice of words, so its results depend only on what it sends.
 */
export async function searchFor(db: Db, user: User, filters: Filters & { diet?: string }, source: Source) {
  const limits = await recordConstraints(db, user, { avoid_allergens: filters.avoid_allergens, diet: filters.diet }, source);
  const preferences = source === 'assistant' ? undefined : await recordPreferences(db, user, preferencesIn(filters), source);
  // A dish above the order's total, or slower than its time, could not be added, so it is not suggested either.
  const within = (asked: number | undefined, limit: number | null) => (limit === null ? asked : Math.min(asked ?? Infinity, limit));
  const held = source === 'assistant' ? {} : {
    max_price: within(filters.max_price ?? understand(filters.query ?? '').maxPrice, limits.max_total), max_eta_minutes: within(filters.max_eta_minutes, limits.max_eta_minutes),
  };
  return searchRestaurants(user, { ...filters, ...held, avoid_allergens: [...limits.avoid_allergens, ...(filters.avoid_allergens ?? [])] }, limits.diet, preferences);
}
