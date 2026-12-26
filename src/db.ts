import pg from 'pg';

export interface Sql { query<T>(text: string, params?: unknown[]): Promise<T[]> }
export interface Db extends Sql {
  /** Everything inside `work` is saved together, or not at all. */
  tx<T>(work: (sql: Sql) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

const SCHEMA = `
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
);`;

/** Real Postgres when DATABASE_URL is set; otherwise an embedded Postgres, so tests run the same SQL. */
export async function openDb(url = process.env.DATABASE_URL, dataDir?: string): Promise<Db> {
  if (url) {
    const pool = new pg.Pool({ connectionString: url, max: 8 });
    pool.on('error', (error) => console.error('idle database connection failed:', error.message));
    await pool.query(SCHEMA);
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
  await lite.exec(SCHEMA);
  return {
    query: async <T>(text: string, params: unknown[] = []) => (await lite.query(text, params)).rows as T[],
    tx: (work) =>
      lite.transaction((t) =>
        work({ query: async <T>(text: string, params: unknown[] = []) => (await t.query(text, params)).rows as T[] })),
    close: () => lite.close(),
  };
}
