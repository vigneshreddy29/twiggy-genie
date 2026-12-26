import type { Server } from 'node:http';
import type { Db } from './db.ts';

/**
 * Stops for a restart or a new version. Requests in progress get a short time to finish; a page that follows an order would
 * otherwise hold the old server open for minutes. Its browser reconnects to the new one and is told what it missed.
 */
export async function stopServer(server: Server, db: Db, graceMs = 8000): Promise<void> {
  const closed = new Promise<void>((done) => server.close(() => done()));
  const timer = setTimeout(() => server.closeAllConnections(), graceMs);
  await closed;
  clearTimeout(timer);
  await db.close();
}
