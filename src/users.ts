import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { cities, findCity } from './catalogue.ts';
import type { Db, Sql } from './db.ts';
import { AppError } from './errors.ts';
import { normaliseAllergens, normaliseDiet, type Diet } from './safety.ts';
import { travelMinutes } from './search.ts';

export interface User {
  id: string; email: string | null; name: string; diet: Diet; allergens: string[]; budget: number;
  address: string; city: string; lat: number; lng: number; version: number;
}
export interface ProfileInput {
  diet: string; allergens?: string[]; city: string; budget?: number; address?: string; name?: string;
  lat?: number; lng?: number;
}
/**
 * Who is behind a request. session = a person in the browser. mcp and eval = outside assistants.
 * genie = our own chat, for one message; it is made only from a session, so its yes always traces back to a login.
 */
export type TokenKind = 'session' | 'mcp' | 'eval' | 'genie';

const COLUMNS = 'id, email, name, diet, allergens, budget, address, city, lat, lng, version';
const DAY = 86_400_000;
const MAX_TRAVEL_MINUTES = 150;
const LIFETIME: Record<TokenKind, number> = { session: 14 * DAY, mcp: 60 * DAY, eval: 7 * DAY, genie: 10 * 60_000 };

const hashPassword = promisify(scrypt) as (password: string, salt: Buffer, length: number) => Promise<Buffer>;
const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

function cleanProfile(input: ProfileInput) {
  const diet = normaliseDiet(input.diet);
  if (!diet) throw new AppError('INVALID_DIET', `Unknown diet "${input.diet}".`, 'Use veg, jain, eggetarian or nonveg.');
  const city = findCity(input.city);
  if (!city)
    throw new AppError('INVALID_CITY', `Twiggy does not deliver in "${input.city}".`, `Use one of: ${cities.map((c) => c.name).join(', ')}.`);
  const exact = input.lat !== undefined && input.lng !== undefined;
  if (exact && travelMinutes({ lat: input.lat!, lng: input.lng! }, city) > MAX_TRAVEL_MINUTES)
    throw new AppError('INVALID_LOCATION', `That map location is too far from ${city.name}.`, 'Send coordinates inside the city, or leave them out.');
  return {
    diet, city: city.name,
    allergens: normaliseAllergens(input.allergens ?? []),
    budget: input.budget ?? 500,
    address: input.address?.trim() || `${city.name} city centre`,
    name: input.name?.trim() || 'Guest',
    lat: exact ? input.lat! : city.lat,
    lng: exact ? input.lng! : city.lng,
  };
}

export async function createUser(db: Db, input: ProfileInput, login?: { email: string; password: string }): Promise<User> {
  const p = cleanProfile(input);
  let passwordHash: string | null = null;
  if (login) {
    const salt = randomBytes(16);
    passwordHash = `${salt.toString('hex')}:${(await hashPassword(login.password, salt, 64)).toString('hex')}`;
  }
  return db.tx(async (sql) => {
  const [user] = await sql.query<User>(
    `INSERT INTO users (email, password_hash, name, diet, allergens, budget, address, city, lat, lng)
     VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9,$10) ON CONFLICT (email) DO NOTHING RETURNING ${COLUMNS}`,
    [login?.email.trim().toLowerCase() ?? null, passwordHash, p.name, p.diet, JSON.stringify(p.allergens), p.budget, p.address, p.city, p.lat, p.lng],
  );
  if (!user) throw new AppError('EMAIL_TAKEN', 'An account with this email already exists.', 'Log in instead.');
  await sql.query('INSERT INTO carts (user_id) VALUES ($1)', [user.id]);
  return user;
  });
}

/** Locks this user's cart and reads their profile as it is now, not as it was when they logged in. */
export async function lockUser(sql: Sql, userId: string): Promise<User> {
  await sql.query('SELECT 1 FROM carts WHERE user_id=$1 FOR UPDATE', [userId]);
  return (await sql.query<User>(`SELECT ${COLUMNS} FROM users WHERE id=$1`, [userId]))[0]!;
}

/** A field that is left out keeps its value, so editing a name can never erase an allergy. */
export async function updateProfile(db: Db, userId: string, input: Partial<ProfileInput>): Promise<User> {
  return db.tx(async (sql) => {
  const old = await lockUser(sql, userId);
  const sameCity = input.city === undefined || findCity(input.city)?.name === old.city;
  const samePlace = sameCity && (input.address === undefined || input.address.trim() === old.address);
  const p = cleanProfile({
    name: old.name, diet: old.diet, allergens: old.allergens, budget: old.budget, city: old.city,
    ...(sameCity && { address: old.address }), ...(samePlace && { lat: old.lat, lng: old.lng }), ...input,
  });
  const [user] = await sql.query<User>(    `UPDATE users SET name=$2, diet=$3, allergens=$4::jsonb, budget=$5, address=$6, city=$7, lat=$8, lng=$9, version=version+1
     WHERE id=$1 RETURNING ${COLUMNS}`,
    [userId, p.name, p.diet, JSON.stringify(p.allergens), p.budget, p.address, p.city, p.lat, p.lng],
  );
  return user!;
  });
}

export async function logIn(db: Db, email: string, password: string): Promise<User> {
  const [row] = await db.query<User & { password_hash: string | null }>(
    `SELECT ${COLUMNS}, password_hash FROM users WHERE email=$1`, [email.trim().toLowerCase()]);
  // Hash even when the email is unknown, so response time does not reveal who has an account.
  const [salt, stored] = (row?.password_hash ?? `${'00'.repeat(16)}:${'00'.repeat(64)}`).split(':');
  const actual = await hashPassword(password, Buffer.from(salt!, 'hex'), 64);
  if (!timingSafeEqual(actual, Buffer.from(stored!, 'hex')) || !row)
    throw new AppError('BAD_LOGIN', 'Email or password is incorrect.');
  const { password_hash: _, ...user } = row;
  return user;
}

/** The token is shown once. Only its hash is stored, so a leaked database cannot be used to log in. */
export async function issueToken(db: Db, userId: string, kind: TokenKind): Promise<string> {
  const token = `twg_${kind}_${randomBytes(32).toString('base64url')}`;
  await db.query('INSERT INTO tokens (hash, user_id, kind, expires_at) VALUES ($1,$2,$3,$4)',
    [hashToken(token), userId, kind, new Date(Date.now() + LIFETIME[kind])]);
  return token;
}

export async function verifyToken(db: Db, token: string): Promise<{ user: User; kind: TokenKind; expiresAt: Date } | undefined> {
  const [row] = await db.query<User & { kind: TokenKind; expires_at: Date }>(
    `SELECT u.id, u.email, u.name, u.diet, u.allergens, u.budget, u.address, u.city, u.lat, u.lng, u.version, t.kind, t.expires_at
     FROM tokens t JOIN users u ON u.id = t.user_id WHERE t.hash=$1 AND t.expires_at > now()`, [hashToken(token)]);
  if (!row) return undefined;
  const { kind, expires_at, ...user } = row;
  return { user, kind, expiresAt: expires_at };
}

export async function revokeToken(db: Db, token: string): Promise<void> {
  await db.query('DELETE FROM tokens WHERE hash=$1', [hashToken(token)]);
}

/** Lets a person cut off every assistant they connected. */
export async function revokeAssistants(db: Db, userId: string): Promise<void> {
  await db.query(`DELETE FROM tokens WHERE user_id=$1 AND kind='mcp'`, [userId]);
}
