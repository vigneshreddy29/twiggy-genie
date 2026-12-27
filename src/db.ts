import pg from 'pg';

export interface Sql { query<T>(text: string, params?: unknown[]): Promise<T[]> }
type Script = Sql & { exec(text: string): Promise<unknown> };
export interface Db extends Sql {
  /** Everything inside `work` is saved together, or not at all. */
  tx<T>(work: (sql: Sql) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

/** Applied once each, in order. Never edit one that has been released: add another. */
export const MIGRATIONS = [`
CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text UNIQUE,
  password_hash text,
  name text NOT NULL,
  diet text NOT NULL CHECK (diet IN ('veg','jain','eggetarian','nonveg')),
  allergens jsonb NOT NULL DEFAULT '[]',
  budget integer NOT NULL CHECK (budget > 0),
  address text NOT NULL,
  city text NOT NULL,
  lat double precision NOT NULL,
  lng double precision NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS tokens (
  hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('session','mcp','eval')),
  expires_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS carts (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  avoid_allergens jsonb NOT NULL DEFAULT '[]',
  max_total integer,
  max_eta_minutes integer
);
CREATE TABLE IF NOT EXISTS cart_items (
  user_id uuid NOT NULL REFERENCES carts(user_id) ON DELETE CASCADE,
  dish_id text NOT NULL,
  quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 50),
  PRIMARY KEY (user_id, dish_id)
);
CREATE TABLE IF NOT EXISTS previews (
  id text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  fingerprint text NOT NULL,
  expires_at timestamptz NOT NULL,
  high_value_asked_at timestamptz,
  order_id text
);
CREATE TABLE IF NOT EXISTS orders (
  id text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  restaurant_id text NOT NULL,
  restaurant_name text NOT NULL,
  address text NOT NULL,
  total integer NOT NULL,
  eta_minutes integer NOT NULL,
  placed_at timestamptz NOT NULL,
  cancelled_at timestamptz
);
CREATE INDEX IF NOT EXISTS orders_by_user ON orders (user_id, placed_at DESC);
CREATE TABLE IF NOT EXISTS chats (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  state jsonb NOT NULL
);
CREATE TABLE IF NOT EXISTS order_items (
  order_id text NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  dish_id text NOT NULL,
  name text NOT NULL,
  price integer NOT NULL,
  quantity integer NOT NULL,
  PRIMARY KEY (order_id, dish_id)
);`,
`ALTER TABLE users ADD COLUMN version integer NOT NULL DEFAULT 1;
ALTER TABLE carts ADD COLUMN version integer NOT NULL DEFAULT 1;
ALTER TABLE carts ADD COLUMN constraint_version integer NOT NULL DEFAULT 1;
CREATE TABLE constraints (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type text NOT NULL CHECK (type IN ('allergen','diet','max_total','max_eta_minutes')),
  value text NOT NULL,
  said text NOT NULL,
  level text NOT NULL CHECK (level IN ('protected','strict')),
  scope text NOT NULL CHECK (scope IN ('user','order')),
  source text NOT NULL CHECK (source IN ('chat','app','assistant')),
  version integer NOT NULL,
  state text NOT NULL DEFAULT 'active' CHECK (state IN ('active','superseded','ended','removed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz
);
CREATE UNIQUE INDEX one_active_allergen ON constraints (user_id, value) WHERE type = 'allergen' AND state = 'active';
CREATE UNIQUE INDEX one_active_limit ON constraints (user_id, type) WHERE type <> 'allergen' AND state = 'active';
CREATE INDEX constraints_by_user ON constraints (user_id, version DESC);
INSERT INTO constraints (user_id, type, value, said, level, scope, source, version)
  SELECT user_id, 'allergen', a, a, 'protected', 'user', 'assistant', 1 FROM carts, jsonb_array_elements_text(avoid_allergens) a;
INSERT INTO constraints (user_id, type, value, said, level, scope, source, version)
  SELECT user_id, 'max_total', max_total::text, max_total::text, 'strict', 'order', 'assistant', 1 FROM carts WHERE max_total IS NOT NULL;
INSERT INTO constraints (user_id, type, value, said, level, scope, source, version)
  SELECT user_id, 'max_eta_minutes', max_eta_minutes::text, max_eta_minutes::text, 'strict', 'order', 'assistant', 1 FROM carts WHERE max_eta_minutes IS NOT NULL;
ALTER TABLE carts DROP COLUMN avoid_allergens, DROP COLUMN max_total, DROP COLUMN max_eta_minutes;
ALTER TABLE tokens DROP CONSTRAINT tokens_kind_check;
ALTER TABLE tokens ADD CONSTRAINT tokens_kind_check CHECK (kind IN ('session','mcp','eval','genie'));
ALTER TABLE orders ADD COLUMN confirmation_id text UNIQUE;
ALTER TABLE orders ADD COLUMN consent text;`,
`CREATE TABLE receipts (
  id text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  operation text NOT NULL,
  outcome text NOT NULL,
  order_id text,
  body jsonb NOT NULL,
  digest text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX receipts_by_user ON receipts (user_id, created_at DESC);
CREATE INDEX receipts_by_order ON receipts (order_id) WHERE order_id IS NOT NULL;
ALTER TABLE previews ADD COLUMN receipt_id text;`,
`CREATE TABLE groups (
  id text PRIMARY KEY,
  host_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code text NOT NULL UNIQUE,
  budget integer NOT NULL CHECK (budget > 0),
  max_eta_minutes integer,
  shared_dish boolean NOT NULL DEFAULT false,
  state text NOT NULL DEFAULT 'open' CHECK (state IN ('open','ordered','closed')),
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE group_members (
  id text PRIMARY KEY,
  group_id text NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  name text NOT NULL,
  diet text,
  allergens jsonb NOT NULL DEFAULT '[]',
  prefers text CHECK (prefers IN ('spicy','mild')),
  quantity integer NOT NULL DEFAULT 1 CHECK (quantity BETWEEN 1 AND 3),
  is_host boolean NOT NULL DEFAULT false,
  key_hash text,
  joined_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (is_host OR diet IS NOT NULL)
);
CREATE INDEX members_by_group ON group_members (group_id);
ALTER TABLE carts ADD COLUMN group_id text REFERENCES groups(id) ON DELETE SET NULL, ADD COLUMN group_version integer;
CREATE TABLE cart_assignments (
  user_id uuid NOT NULL REFERENCES carts(user_id) ON DELETE CASCADE,
  member_id text,
  dish_id text NOT NULL,
  quantity integer NOT NULL
);
CREATE INDEX assignments_by_cart ON cart_assignments (user_id);
ALTER TABLE orders ADD COLUMN assignments jsonb;`,
`ALTER TABLE constraints DROP CONSTRAINT constraints_type_check, DROP CONSTRAINT constraints_level_check;
ALTER TABLE constraints ADD CONSTRAINT constraints_type_check CHECK (type IN ('allergen','diet','max_total','max_eta_minutes','taste','prefer')),
  ADD CONSTRAINT constraints_level_check CHECK (level IN ('protected','strict','preference')),
  ADD CONSTRAINT constraints_preference_check CHECK ((type IN ('taste','prefer')) = (level = 'preference'));`,
`ALTER TABLE groups ADD COLUMN restaurant_id text, ADD COLUMN invite_open boolean NOT NULL DEFAULT true,
  ADD COLUMN expires_at timestamptz NOT NULL DEFAULT now() + interval '24 hours';
ALTER TABLE group_members ADD COLUMN picks jsonb NOT NULL DEFAULT '[]';`,
`ALTER TABLE users ADD COLUMN usual_on boolean NOT NULL DEFAULT true, ADD COLUMN usual_since timestamptz;`];

async function migrate(sql: Script): Promise<void> {
  await sql.query('CREATE TABLE IF NOT EXISTS migrations (version integer PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
  const done = (await sql.query<{ version: number }>('SELECT version FROM migrations')).map((r) => r.version);
  for (const [i, script] of MIGRATIONS.entries()) {
    if (done.includes(i + 1)) continue;
    await sql.exec(script);
    await sql.query('INSERT INTO migrations (version) VALUES ($1)', [i + 1]);
  }
}

/** Creates or updates the tables, all or nothing. */
async function prepare(pool: pg.Pool): Promise<void> {
  const setup = await pool.connect();
  let broken = false;
  try {
    await setup.query('BEGIN');
    await setup.query('SELECT pg_advisory_xact_lock(4207)'); // Two servers starting together must not both migrate.
    await migrate({ exec: (text) => setup.query(text), query: async <T>(text: string, params: unknown[] = []) => (await setup.query(text, params)).rows as T[] });
    await setup.query('COMMIT');
  } catch (error) {
    broken = true; // Closing the connection undoes everything.
    throw error;
  } finally { setup.release(broken); }
}

const TRIES = 3;
/**
 * Real Postgres when DATABASE_URL is set; otherwise an embedded Postgres, so tests run the same SQL.
 * No wait on a real server is endless: a sleeping free database can take the connection and then stay silent, and the site would never start.
 */
export async function openDb(url = process.env.DATABASE_URL, dataDir?: string, waitMs = 10_000): Promise<Db> {
  if (url) {
    const pool = new pg.Pool({ connectionString: url, max: 8, connectionTimeoutMillis: waitMs, query_timeout: waitMs, keepAlive: true });
    pool.on('error', (error) => console.error('idle database connection failed:', error.message));
    for (let attempt = 1; ; attempt++) try { await prepare(pool); break; } catch (error) {
      console.error(`database not ready, try ${attempt} of ${TRIES}:`, error instanceof Error ? error.message : 'unknown');
      if (attempt === TRIES) { void pool.end(); throw error; }
      await new Promise((done) => setTimeout(done, 1000));
    }
    return {
      query: async <T>(text: string, params: unknown[] = []) => (await pool.query(text, params)).rows as T[],
      async tx(work) {
        const client = await pool.connect();
        let broken = false;
        try {
          await client.query('BEGIN');
          const result = await work({
            query: async <T>(text: string, params: unknown[] = []) => (await client.query(text, params)).rows as T[],
          });
          await client.query('COMMIT');
          return result;
        } catch (error) {
          await client.query('ROLLBACK').catch(() => { broken = true; });
          throw error;
        } finally {
          client.release(broken);
        }
      },
      close: () => pool.end(),
    };
  }
  const { PGlite } = await import('@electric-sql/pglite');
  const lite = new PGlite(dataDir);
  await lite.transaction((t) => migrate({ exec: (text) => t.exec(text), query: async <T>(text: string, params: unknown[] = []) => (await t.query(text, params)).rows as T[] }));
  return {
    query: async <T>(text: string, params: unknown[] = []) => (await lite.query(text, params)).rows as T[],
    tx: (work) =>
      lite.transaction((t) =>
        work({ query: async <T>(text: string, params: unknown[] = []) => (await t.query(text, params)).rows as T[] })),
    close: () => lite.close(),
  };
}
