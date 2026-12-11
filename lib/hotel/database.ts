import {
  createClient as createHostedClient,
  type Client,
} from '@libsql/client/web';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

let connection: Promise<Client> | undefined;

export async function setupHotelDatabase(db: Client) {
  await db.batch(
    [
      `CREATE TABLE IF NOT EXISTS inventory (
       room TEXT NOT NULL, night TEXT NOT NULL, available INTEGER NOT NULL CHECK(available >= 0),
       PRIMARY KEY(room, night))`,
      `CREATE TABLE IF NOT EXISTS desks (
       owner TEXT PRIMARY KEY, revision TEXT NOT NULL, data TEXT NOT NULL)`,
      `CREATE TABLE IF NOT EXISTS hotel_calls (
       id TEXT PRIMARY KEY, owner TEXT NOT NULL, agent TEXT NOT NULL, expires INTEGER NOT NULL)`,
      `CREATE TABLE IF NOT EXISTS reservations (
       reference TEXT PRIMARY KEY, owner TEXT NOT NULL, confirmation TEXT NOT NULL UNIQUE,
       quote TEXT NOT NULL UNIQUE, data TEXT NOT NULL)`,
      `CREATE TRIGGER IF NOT EXISTS deduct_reserved_nights AFTER INSERT ON reservations BEGIN
       UPDATE inventory SET available = available - json_array_length(NEW.data, '$.stay.guests')
       WHERE room = json_extract(NEW.data, '$.quote.room.id')
         AND night >= json_extract(NEW.data, '$.stay.checkIn') AND night < json_extract(NEW.data, '$.stay.checkOut');
     END`,
    ],
    'write',
  );
  return db;
}
export function hotelDatabase() {
  if (!connection)
    connection = open().catch((error) => {
      connection = undefined;
      throw error;
    });
  return connection;
}
async function open() {
  const url = process.env.TURSO_DATABASE_URL;
  const token = process.env.TURSO_AUTH_TOKEN;
  let db: Client;
  if (url || token || process.env.VERCEL) {
    if (!url || !token || !/^(libsql|https):\/\//.test(url))
      throw new Error('Shared hotel storage is unconfigured');
    db = createHostedClient({
      url: url.replace(/^libsql:/, 'https:'),
      authToken: token,
      fetch: (input: RequestInfo | URL, init?: RequestInit) =>
        fetch(input, {
          ...init,
          cache: 'no-store',
          signal: AbortSignal.timeout(5500),
        }),
    });
  } else {
    const file = path.resolve(
      /* turbopackIgnore: true */ process.env.HOTEL_SQLITE_FILE ||
        '.scenario-data/hotel.sqlite',
    );
    mkdirSync(path.dirname(file), { recursive: true });
    const { createClient } = await import('@libsql/client');
    db = createClient({ url: pathToFileURL(file).href, timeout: 3000 });
  }
  try {
    return await setupHotelDatabase(db);
  } catch (error) {
    db.close();
    throw error;
  }
}
