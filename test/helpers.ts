import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { createApp } from '../src/app.ts';
import { openDb, type Db } from '../src/db.ts';
import type { Model } from '../src/llm.ts';
import { createUser, issueToken, type ProfileInput, type TokenKind } from '../src/users.ts';

/** A private in-memory database, or a dedicated test PostgreSQL. Tests must never touch the real one. */
export function testDb(): Promise<Db> {
  const url = process.env.TEST_DATABASE_URL ?? '';
  if (url && url === process.env.DATABASE_URL) throw new Error('TEST_DATABASE_URL must not be the production database.');
  return openDb(url);
}
export const person = (db: Db, over: Partial<ProfileInput> = {}) =>
  createUser(db, { diet: 'nonveg', allergens: [], city: 'Bengaluru', budget: 500, ...over });
export const refuses = (work: Promise<unknown>, code: string) =>
  assert.rejects(work, (e: { code?: string }) => { assert.equal(e.code, code); return true; });

export async function serve(db: Db, model?: Model) {
  const server = createApp(db, model).listen(0);
  await new Promise((ready) => server.once('listening', ready));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const http = async (method: string, path: string, token?: string, body?: unknown): Promise<{ status: number; body: any }> => {
    const res = await fetch(base + path, { method, body: body === undefined ? undefined : JSON.stringify(body),
      headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) } });
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  return {
    base, http, token: (userId: string, kind: TokenKind) => issueToken(db, userId, kind),
    close: () => { server.closeAllConnections(); server.close(); },
  };
}
