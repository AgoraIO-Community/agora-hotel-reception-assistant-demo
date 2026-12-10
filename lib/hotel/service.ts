import { randomUUID } from 'node:crypto';
import type { Client, Row } from '@libsql/client';
import { hotelDatabase } from './database';
import {
  matches,
  money,
  preferences,
  result,
  rooms,
  stayNights,
  terms,
  type Desk,
  type HotelResult,
  type Stay,
} from './model';

export type HotelInput = Record<string, unknown>;
const invalid = (message: string) => result('invalid', message);
const changed = () =>
  result(
    'changed',
    'The selection has changed. Review the current stay and request a fresh quote.',
  );
function saved(row: Row) {
  const desk: Desk = JSON.parse(String(row.data));
  desk.reference = String(row.reference);
  return result(
    'saved',
    'Sandbox reservation saved. Reference ' + desk.reference + '.',
    desk,
  );
}
function present(desk: Desk, now: number) {
  if (desk.quote) {
    if (desk.quote.expiresAt <= now)
      return result(
        'expired',
        'This quote has expired. Request a fresh quote.',
        desk,
      );
    return result(
      'quoted',
      'Review the Sandbox quote for ' +
        money(desk.quote.totalCents) +
        ' including tax. ' +
        terms,
      desk,
    );
  }
  return desk.offers.length
    ? result('available', 'Rooms available for every night of your stay.', desk)
    : result(
        'sold_out',
        'No matching rooms for the entire stay. Try other dates or preferences.',
        desk,
      );
}
async function readDesk(db: Client, owner: string, now: number) {
  const { rows } = await db.execute({
    sql: `SELECT d.data, r.reference FROM desks d LEFT JOIN reservations r
    ON r.quote=json_extract(d.data,'$.quote.id') AND r.owner=d.owner WHERE d.owner=?`,
    args: [owner],
  });
  if (!rows.length)
    return result('ready', 'Choose dates to check availability.');
  if (rows[0].reference) return saved(rows[0]);
  return present(JSON.parse(String(rows[0].data)), now);
}
function parseStay(input: HotelInput, now: number): Stay | null {
  // One adults+children pair per room, e.g. "2+1,1+0". Infants count as children.
  if (
    typeof input.party !== 'string' ||
    !/^\s*[1-4]\+[0-3](\s*,\s*[1-4]\+[0-3]){0,3}\s*$/.test(input.party)
  )
    return null;
  if (
    typeof input.checkIn !== 'string' ||
    typeof input.checkOut !== 'string' ||
    !preferences.includes(input.preference as Stay['preference'])
  )
    return null;
  const guests = input.party.split(',').map((room) => {
    const [adults, children] = room.split('+').map(Number);
    return { adults, children };
  });
  const stay = {
    checkIn: input.checkIn,
    checkOut: input.checkOut,
    guests,
    preference: input.preference as Stay['preference'],
  };
  return stayNights(stay, new Date(now)).length ? stay : null;
}
async function findRooms(db: Client, owner: string, stay: Stay, now: number) {
  const nights = stayNights(stay, new Date(now));
  const [, counts] = await db.batch(
    [
      {
        sql: `INSERT OR IGNORE INTO inventory(room,night,available)
      SELECT json_extract(r.value,'$.id'), n.value, json_extract(r.value,'$.initialDemoRoomsPerNight')
      FROM json_each(?) r CROSS JOIN json_each(?) n`,
        args: [JSON.stringify(rooms), JSON.stringify(nights)],
      },
      {
        sql: 'SELECT room, MIN(available) AS available FROM inventory WHERE night>=? AND night<? GROUP BY room',
        args: [stay.checkIn, stay.checkOut],
      },
    ],
    'write',
  );
  const revision = randomUUID();
  const offers = rooms
    .filter((room) => matches(room, stay))
    .map((room) => ({
      room,
      id: revision + '/' + room.id,
      available: Number(
        counts.rows.find((r) => r.room === room.id)?.available ?? 0,
      ),
    }))
    .filter((offer) => offer.available >= stay.guests.length)
    .slice(0, 2);
  const desk: Desk = { revision, updatedAt: now, stay, offers };
  await db.execute({
    sql: 'INSERT INTO desks VALUES(?,?,?) ON CONFLICT(owner) DO UPDATE SET revision=excluded.revision,data=excluded.data',
    args: [owner, revision, JSON.stringify(desk)],
  });
  return present(desk, now);
}
async function quoteRoom(
  db: Client,
  owner: string,
  offerId: unknown,
  now: number,
) {
  const current = await readDesk(db, owner, now);
  const desk = current.desk;
  const offer = desk?.offers.find((o) => o.id === offerId);
  if (!desk || !offer || desk.reference) return changed();
  const nights = stayNights(desk.stay, new Date(now));
  if (!nights.length)
    return result(
      'expired',
      'The stay is outside the booking window. Search again.',
    );
  const subtotalCents =
    offer.room.nightlyRateUsd * 100 * nights.length * desk.stay.guests.length;
  const taxCents = Math.round(subtotalCents * 0.1);
  const previous = desk.revision;
  desk.revision = randomUUID();
  desk.updatedAt = now;
  desk.quote = {
    id: randomUUID(),
    confirmationId: randomUUID(),
    room: offer.room,
    expiresAt: now + 10 * 60_000,
    subtotalCents,
    taxCents,
    totalCents: subtotalCents + taxCents,
  };
  const updated = await db.execute({
    sql: `UPDATE desks SET revision=?,data=? WHERE owner=? AND revision=?
    AND NOT EXISTS(SELECT 1 FROM reservations WHERE quote=json_extract(desks.data,'$.quote.id'))
    AND (SELECT MIN(available) FROM inventory WHERE room=? AND night>=? AND night<?)>=?`,
    args: [
      desk.revision,
      JSON.stringify(desk),
      owner,
      previous,
      offer.room.id,
      desk.stay.checkIn,
      desk.stay.checkOut,
      desk.stay.guests.length,
    ],
  });
  return updated.rowsAffected
    ? present(desk, now)
    : result('changed', 'Availability or selection changed. Search again.');
}
async function reserve(
  db: Client,
  owner: string,
  quote: string,
  confirmation: string,
) {
  // Both connections contend on this one write. The trigger deducts every occupied night
  // in the same transaction. A replay always reads the previously committed receipt.
  const [, receipt, current] = await db.batch(
    [
      {
        sql: `INSERT INTO reservations(reference,owner,confirmation,quote,data)
      SELECT ?,owner,?,?,data FROM desks d WHERE owner=?
        AND json_extract(data,'$.quote.id')=? AND json_extract(data,'$.quote.confirmationId')=?
        AND json_extract(data,'$.quote.expiresAt') > (unixepoch('subsec') * 1000)
        AND (SELECT COUNT(*) FROM inventory
              WHERE room=json_extract(d.data,'$.quote.room.id')
                AND night>=json_extract(d.data,'$.stay.checkIn') AND night<json_extract(d.data,'$.stay.checkOut')
                AND available>=json_array_length(d.data,'$.stay.guests'))
            = julianday(json_extract(data,'$.stay.checkOut')) - julianday(json_extract(data,'$.stay.checkIn'))
      ON CONFLICT(quote) DO NOTHING`,
        args: [
          'SB-' + randomUUID(),
          confirmation,
          quote,
          owner,
          quote,
          confirmation,
        ],
      },
      {
        sql: 'SELECT reference,data FROM reservations WHERE owner=? AND quote=? AND confirmation=?',
        args: [owner, quote, confirmation],
      },
      {
        sql: 'SELECT data FROM desks WHERE owner=?',
        args: [owner],
      },
    ],
    'write',
  );
  if (receipt.rows.length) return saved(receipt.rows[0]);
  const desk: Desk | undefined = current.rows.length
    ? JSON.parse(String(current.rows[0].data))
    : undefined;
  if (
    !desk?.quote ||
    desk.quote.id !== quote ||
    desk.quote.confirmationId !== confirmation
  )
    return changed();
  if (desk.quote.expiresAt <= Date.now()) return present(desk, Date.now());
  return result(
    'sold_out',
    'The requested rooms are no longer available for every night. Search again.',
  );
}
export async function hotelAction(
  owner: string,
  input: HotelInput,
  connect = hotelDatabase,
): Promise<HotelResult> {
  const action = input.action;
  const now = Date.now();
  try {
    switch (action) {
      case 'find_rooms': {
        const stay = parseStay(input, now);
        if (!stay)
          return invalid(
            'Choose a 1–14 night stay in the next 28 days and allocate at least one adult to each room.',
          );
        return await findRooms(await connect(), owner, stay, now);
      }
      case 'quote_room':
        return await quoteRoom(await connect(), owner, input.offerId, now);
      case 'reserve_room':
        if (
          input.confirmed !== true ||
          typeof input.quoteId !== 'string' ||
          typeof input.confirmationId !== 'string'
        )
          return invalid(
            'Confirm the complete current quote before reserving.',
          );
        return await reserve(
          await connect(),
          owner,
          input.quoteId,
          input.confirmationId,
        );
      case 'get_reservation': {
        const byReference =
          typeof input.reference === 'string' && input.reference.length > 0;
        const key = byReference ? input.reference : input.confirmationId;
        if (typeof key !== 'string' || !key || key.length > 100)
          return invalid('Enter a Sandbox reference or confirmation ID.');
        const found = await (
          await connect()
        ).execute({
          sql:
            'SELECT reference,data FROM reservations WHERE owner=? AND ' +
            (byReference ? 'reference' : 'confirmation') +
            '=?',
          args: [owner, key],
        });
        return found.rows.length
          ? saved(found.rows[0])
          : result(
              'not_found',
              'No saved reservation found for this reference in this browser.',
            );
      }
      case 'view_stay':
        return await readDesk(await connect(), owner, now);
      case 'edit_stay': {
        if (typeof input.revision !== 'string')
          return invalid('Select a current stay to edit.');
        const erased = await (
          await connect()
        ).execute({
          sql: 'DELETE FROM desks WHERE owner=? AND revision=?',
          args: [owner, input.revision],
        });
        return erased.rowsAffected
          ? result('ready', 'Choose your new stay details.')
          : changed();
      }
      default:
        return invalid('Unknown hotel action.');
    }
  } catch {
    if (action === 'reserve_room')
      return result(
        'pending',
        'Confirmation outcome unknown. Check this confirmation before trying again.',
      );
    if (action === 'get_reservation' || action === 'view_stay')
      return result(
        'unavailable',
        'Reservation lookup is temporarily unavailable. Try again later.',
      );
    return result(
      'unavailable',
      'Availability is temporarily unavailable. You can still ask about the hotel and reference rates.',
    );
  }
}
