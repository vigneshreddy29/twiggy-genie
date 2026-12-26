import { mkdirSync } from 'node:fs';
import { createApp } from './app.ts';
import { openDb } from './db.ts';

if (process.env.NODE_ENV === 'production' && !process.env.DATABASE_URL)
  throw new Error('DATABASE_URL is required in production, otherwise orders would be lost on restart.');
if (!process.env.DATABASE_URL) mkdirSync('.data', { recursive: true });

const db = await openDb(process.env.DATABASE_URL, '.data/postgres');
const port = Number(process.env.PORT ?? 3000);
const server = createApp(db).listen(port, () => console.log(`Twiggy is running on http://localhost:${port}`));

for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.once(signal, () => server.close(() => void db.close().then(() => process.exit(0))));
