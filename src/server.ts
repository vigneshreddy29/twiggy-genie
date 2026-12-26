import { mkdirSync } from 'node:fs';
import { createApp } from './app.ts';
import { openDb } from './db.ts';
import { modelFromEnv } from './llm.ts';
import { stopServer } from './stop.ts';

if (process.env.NODE_ENV === 'production' && !process.env.DATABASE_URL)
  throw new Error('DATABASE_URL is required in production, otherwise orders would be lost on restart.');
if (!process.env.DATABASE_URL) mkdirSync('.data', { recursive: true });

const db = await openDb(process.env.DATABASE_URL, '.data/postgres');
const port = Number(process.env.PORT ?? 3000);
const model = modelFromEnv();
if (!model) console.warn('No LLM_API_KEY set: the chat is off, everything else works.');
const server = createApp(db, model).listen(port, () => console.log(`Twiggy is running on http://localhost:${port}`));

for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.once(signal, () => void stopServer(server, db).then(() => process.exit(0)));
