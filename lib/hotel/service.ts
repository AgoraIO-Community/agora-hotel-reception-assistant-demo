import { randomInt, randomUUID } from 'node:crypto';
import type { Client, Row } from '@libsql/client';
import { SCENARIO_KNOWLEDGE } from '../scenario-knowledge';
import { hotelCalendar, resolveHotelDate, resolveCheckout, type DateQuestion } from './calendar';
import { bookingQuestion, validConsent, type BookingConsent } from './consent';
import { hotelDatabase } from './database';
import {
  editableFields,
  matches,
  money,
  preferences,
  result,
  rooms,
  stayNights,
  terms,
  type Desk,
  type HotelResult,
  type Stay, type StayField,
} from './model';

export type HotelInput = Record<string, unknown>;
const invalid = (message: string) => result('invalid', message);
function dateQuestion(question: DateQuestion): HotelResult {
  return question.choices
    ? { ...result('clarification', question.clarification), choices: question.choices }
    : invalid(question.clarification);
}
const changed = () =>
  result(
    'changed',
    'The selection has changed. Review the current stay and request a fresh quote.',
  );
function saved(row: Row) {
  const snapshot: Desk = JSON.parse(String(row.data));
  const desk: Desk = {
    revision: snapshot.revision, updatedAt: snapshot.updatedAt, stay: snapshot.stay,
    offers: snapshot.offers, quote: snapshot.quote, reference: String(row.reference),
  };
  return result(
    'saved',
    'Sandbox reservation saved. Reference ' + desk.reference + '.',
    desk,
  );
}
function present(desk: Desk, now: number) {
  if (desk.pendingChange) return result('clarification', desk.pendingChange.question, desk);
  if (desk.quote) {
    if (desk.quote.expiresAt <= now)
      return result(
        'expired',
        'This quote has expired. Request a fresh quote.',
        desk,
      );
    const q = desk.quote;
    const expiry = new Intl.DateTimeFormat('en-US', {
      timeZone: SCENARIO_KNOWLEDGE.timeZone, hour:'numeric', minute:'2-digit', timeZoneName:'short',
    }).format(q.expiresAt);
    const party = desk.stay.guests.map(g => g.adults + ' adult' + (g.adults === 1 ? '' : 's') +
      (g.children ? ' and ' + g.children + ' child' + (g.children === 1 ? '' : 'ren') : '')).join('; ');
    const details = `At the Agora Riverside Hotel in Boston, the party per room is ${party}. ${q.room.bedding}, floor ${q.room.floor}. Check-in is from 3 PM and checkout is by noon. The nightly rate is ${money(q.room.nightlyRateUsd * 100)}. The subtotal is ${money(q.subtotalCents)}, plus ${money(q.taxCents)} tax. Breakfast is extra. This quote expires at ${expiry}. ${terms}`;
    return result('quoted', details + ' ' + (q.reviewQuestion ?? 'Confirm using the current quote card.'), desk);
  }
  if (desk.offers.length) return result('available', 'Rooms available for every night of your stay.', desk);
  const capacity = Math.max(...rooms.map(room => room.maxGuests));
  if (desk.stay.guests.some(party => party.adults + party.children > capacity)) {
    return result('no_match', 'Each room can hold at most ' + capacity + ' guests, including infants. How would you split the party across rooms?', desk);
  }
  if (!rooms.some(room => matches(room, desk.stay))) {
    return result('no_match', 'No configured room meets that combination of guests and preferences. Which requirements can change?', desk);
  }
  return result('sold_out', 'The matching rooms are sold out for one or more nights. Try different dates.', desk);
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
function parseParty(party: unknown): Stay['guests'] | undefined {
  if (typeof party !== 'string' || !/^\s*[1-9]\d?(?:\+\d{1,2})?(\s*,\s*[1-9]\d?(?:\+\d{1,2})?){0,3}\s*$/.test(party)) return;
  return party.split(',').map(room => {
    const [adults, children = 0] = room.split('+').map(Number);
    return {adults, children};
  });
}
// Only the current unsaved revision may be replaced. A reservation that committed first wins.
async function replaceDraft(db: Client, owner: string, revision: string, next: Desk, startAfterReceipt = false) {
  const updated = await db.execute({
    sql: `UPDATE desks SET revision=?,data=? WHERE owner=? AND revision=?
      AND (? OR NOT EXISTS (SELECT 1 FROM reservations WHERE quote=json_extract(desks.data,'$.quote.id')))`,
    args: [next.revision, JSON.stringify(next), owner, revision, Number(startAfterReceipt)],
  });
  return updated.rowsAffected === 1;
}

function resolveStay(fields: HotelInput, now: number): Stay | (DateQuestion & {field: StayField}) {
  const calendar = hotelCalendar(new Date(now));
  const checkIn = resolveHotelDate(fields.checkIn, calendar);
  if ('clarification' in checkIn) return { ...checkIn, field:'checkIn', clarification: 'Check-in: ' + checkIn.clarification };
  const checkOut = resolveCheckout(fields.checkOut, calendar, checkIn.day);
  if ('clarification' in checkOut) return { ...checkOut, field:'checkOut', clarification: 'Checkout: ' + checkOut.clarification };
  const guests = parseParty(fields.party);
  if (!guests) return {field:'party', clarification:'How many adults and children will stay in each room? Each room needs an adult.'};
  const preference = fields.preference as Stay['preference'];
  if (!preferences.includes(preference)) return {field:'preference', clarification:'Please choose a listed room type or preference.'};
  const stay: Stay = {checkIn:checkIn.day.iso, checkOut:checkOut.day.iso, guests, preference};
  if (!stayNights(stay,new Date(now)).length) return {field:'checkOut', clarification:'Checkout must follow check-in by 1–14 nights within the booking window.'};
  return stay;
}

async function findRooms(db: Client, owner: string, stay: Stay, now: number, previous?: Desk): Promise<HotelResult> {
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
    .filter((offer) => offer.available >= stay.guests.length);
  const selected = offers.find(offer => offer.room.id === previous?.pendingChange?.roomId);
  const displayed = selected ? [selected, ...offers.filter(o => o !== selected)] : offers;
  const desk: Desk = { revision, updatedAt: now, stay, offers: displayed.slice(0, 2) };
  if (previous) {
    if (!await replaceDraft(db, owner, previous.revision, desk, Boolean(previous.reference))) return changed();
    return selected ? quoteRoom(db, owner, selected.id, now) : present(desk, now);
  }
  const created = await db.execute({
    sql: 'INSERT INTO desks VALUES(?,?,?) ON CONFLICT(owner) DO NOTHING',
    args: [owner, revision, JSON.stringify(desk)],
  });
  return created.rowsAffected ? present(desk, now) : changed();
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
  const taxCents = Math.round(subtotalCents * SCENARIO_KNOWLEDGE.demoPricing.taxPercent / 100);
  const previous = { ...desk };
  desk.revision = randomUUID();
  desk.updatedAt = now;
  const voiceCode = String(randomInt(1000, 10000));
  desk.quote = {
    voiceCode,
    id: randomUUID(),
    confirmationId: randomUUID(),
    room: offer.room,
    expiresAt: now + 10 * 60_000,
    subtotalCents,
    taxCents,
    totalCents: subtotalCents + taxCents,
    reviewQuestion: bookingQuestion(desk.stay, offer.room.name, subtotalCents + taxCents) + ' Confirm booking ' + voiceCode + '?',
  };
  const updated = await db.execute({
    sql: `UPDATE desks SET revision=?,data=? WHERE owner=? AND revision=?
    AND NOT EXISTS(SELECT 1 FROM reservations WHERE quote=json_extract(desks.data,'$.quote.id'))
    AND (SELECT MIN(available) FROM inventory WHERE room=? AND night>=? AND night<?)>=?`,
    args: [
      desk.revision,
      JSON.stringify(desk),
      owner,
      previous.revision,
      offer.room.id,
      desk.stay.checkIn,
      desk.stay.checkOut,
      desk.stay.guests.length,
    ],
  });
  if (updated.rowsAffected) return present(desk, now);
  return refreshAfterConflict(db, owner, previous, now);
}

async function refreshAfterConflict(db: Client, owner: string, previous: Desk, now: number) {
  const refreshed = await findRooms(db, owner, previous.stay, now, previous);
  if (refreshed.status === 'changed') {
    const latest = await readDesk(db, owner, now);
    return result('changed', 'The stay changed during this request. Review its current state.', latest.desk);
  }
  if (refreshed.status === 'available') {
    return result('sold_out', 'That room sold out. Choose one of the available alternatives.', refreshed.desk);
  }
  return refreshed;
}
async function reserve(
  db: Client,
  owner: string,
  quote: string,
  confirmation: string,
  consent: BookingConsent,
) {
  // Both connections contend on this one write. The trigger deducts every occupied night
  // in the same transaction. A replay always reads the previously committed receipt.
  const [, receipt, current] = await db.batch(
    [
      {
        sql: `INSERT INTO reservations(reference,owner,confirmation,quote,data)
      SELECT ?,owner,?,?,json_set(data,'$.consent',json(?),'$.confirmedAt',unixepoch('subsec')*1000)
        FROM desks d WHERE owner=?
        AND (? IS NULL OR (json_extract(data,'$.updatedAt') <= ? AND ? <= unixepoch('subsec')*1000 + 1000
          AND json_extract(data,'$.quote.id')=?))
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
          JSON.stringify(consent.method === 'voice' ? {
            method: consent.method, session: consent.session, quoteId: consent.quoteId, review: consent.review, answer: consent.answer,
          } : {method:'button'}),
          owner,
          consent.method === 'voice' ? consent.review.at : null,
          consent.method === 'voice' ? consent.review.at : null,
          consent.method === 'voice' ? consent.answer.at : null,
          consent.method === 'voice' ? consent.quoteId : null,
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
  if (consent.method === 'voice' && (consent.quoteId !== desk.quote.id || consent.review.at < desk.updatedAt || consent.answer.at > Date.now()+1000))
    return invalid('Please review the current quote and confirm again.');
  return refreshAfterConflict(db, owner, desk, Date.now());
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
      case 'resolve_stay_date': {
        const match = resolveHotelDate(input.expression, hotelCalendar(new Date(now)));
        if ('clarification' in match) return dateQuestion(match);
        return { ...result('date_resolved', match.day.spoken), date: match.day.iso };
      }
      case 'find_rooms': {
        const stay = resolveStay(input, now);
        if ('clarification' in stay) return dateQuestion(stay);
        const db = await connect();
        const current = await readDesk(db, owner, now);
        if (current.desk?.pendingChange) return current;
        if (current.desk?.quote && !current.desk.reference)
          return result('changed', 'A quote is already open. Revise the current stay or discard it to start over.', current.desk);
        return await findRooms(db, owner, stay, now, current.desk);
      }
      case 'revise_stay': {
        const field = input.field as StayField;
        const value = input.value;
        if (!editableFields.includes(field) || typeof value !== 'string' || value.length > 100 ||
            (input.previousChange !== undefined && !['keep','replace'].includes(String(input.previousChange))))
          return invalid('Specify the stay detail the guest wants to change.');
        const db = await connect();
        const current = await readDesk(db, owner, now);
        const previous = current.desk;
        if (!previous || previous.reference) return changed();
        if (previous.revision !== input.revision) {
          return result('changed', 'The revision is stale. Review the returned stay. If the requested edit still applies, call revise_stay with the returned desk.revision.', previous);
        }
        const pending = previous.pendingChange;
        const edits = input.previousChange === 'replace' ? {} : { ...pending?.edits };
        if (field === 'checkIn' || field === 'checkOut') delete edits.date;
        edits[field] = value;
        const party = previous.stay.guests.map(p => p.adults + '+' + p.children).join(',');
        let stay: ReturnType<typeof resolveStay>;
        if (edits.date !== undefined) {
          stay = { field:'date', clarification:'Which date would you like to change: check-in or checkout?' };
        } else if (pending && !pending.edits && pending.field !== 'date' && pending.field !== field && input.previousChange !== 'replace') {
          // Drafts created before raw pending fields were saved still need their original answer.
          stay = {field:pending.field, clarification:pending.question, choices:pending.choices};
          edits[pending.field] = '';
        } else {
          stay = resolveStay({ ...previous.stay, party, ...edits }, now);
        }
        const waiting: Desk = {
          revision: randomUUID(), updatedAt: now, stay: previous.stay, offers: [],
          pendingChange: {
            field: 'clarification' in stay ? stay.field : field, edits, roomId: previous.quote?.room.id ?? previous.pendingChange?.roomId,
            question: 'clarification' in stay ? stay.clarification : 'Please review the requested change for a new quote.',
            choices: 'clarification' in stay ? stay.choices : undefined,
          },
        };
        // Revoke old quote, consent and offer IDs before returning a question or contacting inventory.
        if (!await replaceDraft(db, owner, previous.revision, waiting)) return changed();
        if ('clarification' in stay) return present(waiting, now);
        return await findRooms(db, owner, stay, now, waiting);
      }
      case 'quote_room':
        return await quoteRoom(await connect(), owner, input.offerId, now);
      case 'reserve_room': {
        // Older browser clients used confirmed=true for the dedicated confirmation button.
        const consent = input.consent === undefined ? {method:'button'} : input.consent;
        if (
          input.confirmed !== true || !validConsent(consent) ||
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
          consent,
        );
      }
      case 'get_reservation': {
        const key = input.reference || input.confirmationId;
        const byReference = typeof key === 'string' && key.startsWith('SB-');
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
      case 'discard_stay': {
        const db = await connect();
        if (typeof input.confirmationId === 'string') {
          // A lost response can race with abandonment. A committed receipt wins.
          const [, receipts] = await db.batch([{
            sql: `DELETE FROM desks WHERE owner=? AND json_extract(data,'$.quote.confirmationId')=?
              AND NOT EXISTS (SELECT 1 FROM reservations WHERE quote=json_extract(desks.data,'$.quote.id'))`,
            args: [owner, input.confirmationId],
          }, {
            sql: 'SELECT reference,data FROM reservations WHERE owner=? AND confirmation=?',
            args: [owner, input.confirmationId],
          }], 'write');
          if (receipts.rows.length) return saved(receipts.rows[0]);
          return readDesk(db, owner, now);
        }
        if (typeof input.revision !== 'string') return invalid('Use the current draft revision.');
        const erased = await db.execute({
          sql: `DELETE FROM desks WHERE owner=? AND revision=?
            AND NOT EXISTS (SELECT 1 FROM reservations WHERE quote=json_extract(desks.data,'$.quote.id'))`,
          args: [owner, input.revision],
        });
        if (erased.rowsAffected) return result('ready', 'Draft discarded. You can start another stay.');
        return readDesk(db, owner, now);
      }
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
