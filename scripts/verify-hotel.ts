import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createClient } from '@libsql/client';
import { GET as startGuest } from '../app/api/hotel/session/route';
import { NextRequest } from 'next/server';
import { setupHotelDatabase } from '../lib/hotel/database';
import { guest, cookieName, ticket, agentGuest } from '../lib/hotel/access';
import { hotelAction, type HotelInput } from '../lib/hotel/service';
import { hotelCalendar, resolveHotelDate } from '../lib/hotel/calendar';
import { getDemoDates } from '../lib/prompt-context';
import { mock } from 'node:test';

import { verifyHotelBasics } from './verify-hotel-basics';

async function verifyDateInputs() {
  mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-24T15:00:00Z') });
  try {
    const calendar = hotelCalendar(new Date());
    const spokenDate = resolveHotelDate('December twenty fifth twenty twenty six', calendar);
    assert.equal('day' in spokenDate ? spokenDate.day.iso : undefined, '2026-12-25');

    const outsideWindow = resolveHotelDate('July first twenty twenty seven', calendar);
    assert.match(
      'clarification' in outsideWindow ? outsideWindow.clarification : '',
      /outside the rolling 28-day booking window/i,
    );

    const wrongWeekday = resolveHotelDate('Friday, July first twenty twenty seven', calendar);
    assert.match(
      'clarification' in wrongWeekday ? wrongWeekday.clarification : '',
      /Thursday/i,
    );
    assert.match(
      'clarification' in wrongWeekday ? wrongWeekday.clarification : '',
      /outside the rolling 28-day booking window/i,
    );

    const resolved = await hotelAction(
      'date-inputs',
      { action: 'resolve_stay_date', expression: 'December twenty fifth twenty twenty six' },
      async () => {
        throw new Error('Date resolution must not open the inventory database.');
      },
    );
    assert.equal(resolved.status, 'date_resolved');
    assert.equal(resolved.date, '2026-12-25');

    const unavailable = await hotelAction(
      'date-inputs',
      { action: 'find_rooms', checkIn: 'July first twenty twenty seven', checkOut: '2 nights', party: '2', preference: 'Any room' },
      async () => {
        throw new Error('A date outside the booking window must stop before inventory access.');
      },
    );
    assert.equal(unavailable.status, 'invalid');
    assert.match(unavailable.summary, /outside the rolling 28-day booking window/i);
  } finally {
    mock.timers.reset();
  }
}

async function verifyPendingRevision() {
  const db = createClient({url:':memory:'});
  const dates = getDemoDates('America/New_York');
  const call = (owner: string, input: HotelInput) => hotelAction(owner, input, async () => db);
  try {
    await setupHotelDatabase(db);
    // A correction must invalidate the old quote before asking the guest a question.
    const guest = 'changing-guest';
    const found = await call(guest, {action:'find_rooms', checkIn:dates[1], checkOut:dates[3],
      party:'2+0', preference:'King bed'});
    const priced = await call(guest, {action:'quote_room', offerId:found.desk!.offers[0].id});
    const originalQuote = priced.desk!.quote!;
    const beforeChange = (await call(guest, { action: 'view_stay' })).desk!;
    const confirmQuote = (q: typeof originalQuote) => call(guest, {
      action: 'reserve_room', confirmed: true, quoteId: q.id, confirmationId: q.confirmationId,
    });
    const stock = async () => (await db.execute(
      'SELECT room, night, available FROM inventory ORDER BY room, night',
    )).rows;
    const stockBefore = await stock();
    const change = { action: 'revise_stay', revision: beforeChange.revision, field: 'checkOut', value: 'Saturday' };
    const waiting = await call(guest, change);
    assert.equal((await confirmQuote(originalQuote)).status, 'changed', 'old confirmation succeeded while checkout was unclear');
    assert.equal(waiting.status, 'clarification');
    assert.match(waiting.summary, /Saturday.* or .*Saturday/);
    assert.equal(waiting.desk!.quote, undefined);
    assert.notEqual(waiting.desk!.revision, beforeChange.revision);
    assert.equal((await call(guest, {action:'quote_room', offerId:beforeChange.offers[0].id})).status, 'changed');
    assert.equal((await call(guest, {action:'view_stay'})).summary, waiting.summary);
    assert.equal((await db.execute('SELECT count(*) AS n FROM reservations')).rows[0].n, 0);
    assert.deepEqual(await stock(), stockBefore);
    const choices = waiting.desk!.pendingChange!.choices!;
    assert.equal(choices.length, 2);
    assert.equal(new Date(choices[1]+'T00:00:00Z').getUTCDay(), 6);
    const answered = await call(guest, {...change, revision:waiting.desk!.revision, value: choices[1]});
    assert.equal(answered.desk!.stay.checkOut, choices[1]);
    assert.equal(answered.status, 'quoted');
    const replacement = answered.desk!.quote!;
    assert.equal(replacement.room.id, originalQuote.room.id);
    assert.equal(replacement.totalCents, 17490 * (dates.indexOf(choices[1]) - 1));
    assert.notEqual(replacement.confirmationId, originalQuote.confirmationId);
    assert.equal((await confirmQuote(originalQuote)).status, 'changed');
    assert.equal((await db.execute('SELECT count(*) AS n FROM reservations')).rows[0].n, 0);
    const receipt = (await confirmQuote(replacement)).desk!.reference;
    assert.ok(receipt);
    assert.equal((await confirmQuote(replacement)).desk!.reference, receipt);
    assert.equal((await call(guest, {...change, revision:answered.desk!.revision})).status, 'changed');
    assert.equal((await call(guest, {action:'view_stay'})).desk!.reference, receipt);

  } finally {
    db.close();
  }
}

async function main() {
  await verifyDateInputs();
  await verifyHotelBasics();
  await verifyPendingRevision();
  const directory = mkdtempSync(path.join(tmpdir(), 'hotel-reception-'));
  const url = pathToFileURL(path.join(directory, 'desk.sqlite')).href;
  const first = createClient({ url });
  const second = createClient({ url });
  try {
    // The guest corrected the weekday. Resolve it before either speaking a date or searching.
    mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-10T15:00:00Z') });
    try {
      const resolve = (expression: string) =>
        hotelAction('calendar', { action: 'resolve_stay_date', expression }, async () => {
          throw new Error('Calendar lookup must work independently of inventory');
        });
      for (const [expression, date, weekday] of [
        ['this Saturday', '2026-12-12', 'Saturday'],
        ['Saturday this week', '2026-12-12', 'Saturday'],
        ['Monday next week', '2026-12-14', 'Monday'],
        ['Sat., Dec. 12th', '2026-12-12', 'Saturday'],
        ["next week's Thursday", '2026-12-17', 'Thursday'],
        ['Friday, December 11, 2026', '2026-12-11', 'Friday'],
      ]) {
        const answer = await resolve(expression);
        assert.equal(answer.status, 'date_resolved', expression);
        assert.equal(answer.date, date);
        assert.ok(answer.summary.includes(weekday));
      }
      assert.equal((await resolve('Monday, December 11, 2026')).status, 'invalid');
      await setupHotelDatabase(first);
      const input = { action: 'find_rooms', checkIn: 'Monday next week', checkOut: 'December 16',
        party: '2+0', preference: 'Any room' };
      const found = await hotelAction('calendar', input, async () => first);
      assert.equal(found.desk?.stay.checkIn, '2026-12-14');
      assert.equal(found.desk?.stay.checkOut, '2026-12-16');
      assert.equal((await hotelAction('calendar', { ...input, checkIn: 'Monday, December 11' }, async () => first)).status, 'invalid');
      await first.execute("DELETE FROM desks WHERE owner='calendar'");
      // Keep the last-room fixture below independent of these injected calendar dates.
      await first.execute('DELETE FROM inventory');
      mock.timers.setTime(new Date('2027-01-01T02:00:00Z').getTime());
      assert.equal((await resolve('tomorrow')).date, '2027-01-01'); // Still Dec 31 in Boston.
      mock.timers.setTime(new Date('2026-03-07T18:00:00Z').getTime());
      assert.equal((await resolve('Monday next week')).date, '2026-03-09'); // Crosses spring DST.
    } finally {
      mock.timers.reset();
    }
    const call = (owner: string, input: HotelInput) =>
      hotelAction(owner, input, async () => (owner === 'A' ? first : second));
    const dates = getDemoDates('America/New_York');
    const search = {
      action: 'find_rooms',
      checkIn: dates[1],
      checkOut: dates[3],
      party: '2+0',
      preference: 'King bed',
    };
    assert.equal(
      (await call('A', { ...search, party: '0+2' })).status,
      'invalid',
    );
    assert.equal(
      (await call('A', { ...search, preference: 'Verified accessible room' }))
        .status,
      'no_match',
    );
    assert.equal(
      (await call('A', { ...search, party: '2+3,1+0' })).status,
      'no_match',
    );
    const find = async (owner: string) => {
      const found = await call(owner, search);
      assert.equal(found.status, 'available', JSON.stringify(found));
      return found.desk!.offers[0].id;
    };
    const quote = async (owner: string) => {
      const id = await find(owner);
      const quoted = await call(owner, { action: 'quote_room', offerId: id });
      assert.equal(quoted.status, 'quoted');
      assert.equal(quoted.desk!.quote!.totalCents, 34980);
      return quoted.desk!.quote!;
    };
    await find('A');
    await first.execute({
      sql: 'UPDATE inventory SET available=CASE night WHEN ? THEN 2 ELSE 1 END WHERE room=?',
      args: [dates[1], 'standard-king'],
    });
    const a = await quote('A'),
      b = await quote('B');
    const accept = (q: typeof a) => ({
      action: 'reserve_room',
      confirmed: true,
      quoteId: q.id,
      confirmationId: q.confirmationId,
    });
    assert.equal(
      (await call('A', { ...accept(a), confirmed: false })).status,
      'invalid',
    );
    assert.equal((await call('B', accept(a))).status, 'changed');
    const replies = await Promise.all([
      call('A', accept(a)),
      call('B', accept(b)),
    ]);
    assert.deepEqual(replies.map((r) => r.status).sort(), [
      'saved',
      'sold_out',
    ]);
    const index = replies.findIndex((r) => r.status === 'saved');
    const owner = index === 0 ? 'A' : 'B',
      other = index === 0 ? 'B' : 'A';
    const committed = replies[index].desk!,
      original = index === 0 ? a : b;
    // Discard the original receipt, reopen the file and reconcile by the original confirmation.
    const reopened = createClient({ url });
    try {
      const recovered = await hotelAction(
        owner,
        { action: 'get_reservation', confirmationId: original.confirmationId },
        async () => reopened,
      );
      assert.equal(recovered.desk?.reference, committed.reference);
      assert.equal(
        (await call(owner, accept(original))).desk?.reference,
        committed.reference,
      );
      assert.equal(
        (
          await call(other, {
            action: 'get_reservation',
            reference: committed.reference,
          })
        ).status,
        'not_found',
      );
      assert.equal(
        (await call(owner, { action: 'view_stay' })).desk?.reference,
        committed.reference,
      );
      assert.deepEqual(
        (
          await reopened.execute(
            "SELECT available FROM inventory WHERE room='standard-king' ORDER BY night",
          )
        ).rows.map((r) => r.available),
        [1, 0],
      );
      assert.equal(
        (await reopened.execute('SELECT COUNT(*) AS count FROM reservations'))
          .rows[0].count,
        1,
      );
    } finally {
      reopened.close();
    }
    const middle = await call('C', {
      ...search,
      checkOut: dates[4],
      party: '2+0,2+0',
    });
    assert.equal(middle.status, 'available');
    assert.deepEqual(middle.desk!.offers.map(o => o.room.id), ['family-suite']);
    const after = await call('C', {
      ...search,
      checkIn: dates[3],
      checkOut: dates[4],
    });
    assert(after.desk?.offers.some((o) => o.room.id === 'standard-king'));
    const fresh = await call('C', {
      action: 'quote_room',
      offerId: after.desk!.offers[0].id,
    });
    const stale = fresh.desk!.quote!;
    await first.execute(
      "UPDATE desks SET data=json_set(data,'$.quote.expiresAt',1) WHERE owner='C'",
    );
    assert.equal((await call('C', accept(stale))).status, 'expired');
    await call('C', { action: 'edit_stay', revision: fresh.desk!.revision });
    assert.equal((await call('C', accept(stale))).status, 'changed');
    const offline = async () => {
      throw new Error('BLOCKED');
    };
    for (const input of [
      search,
      { action: 'get_reservation', reference: committed.reference },
      { action: 'view_stay' },
    ])
      assert.equal(
        (await hotelAction(owner, input, offline)).status,
        'unavailable',
      );
    assert.equal(
      (await hotelAction(owner, accept(original), offline)).status,
      'pending',
    );
    process.env.HOTEL_SESSION_SECRET = 'fixture-secret';
    const sessionUrl = 'https://example.test/api/hotel/session';
    const standalone = await startGuest(new NextRequest(sessionUrl));
    assert.match(standalone.headers.get('set-cookie')!, /SameSite=Strict/i);
    const framed = await startGuest(new NextRequest(sessionUrl, { headers: { 'x-recipe-frame': '1' } }));
    for (const flag of ['Partitioned', 'HttpOnly', 'Secure', 'SameSite=None']) {
      assert.match(framed.headers.get('set-cookie')!, new RegExp(flag, 'i'));
    }
    const browser = ticket('guest');
    const request = new NextRequest('http://localhost/api/hotel', {
      headers: { cookie: cookieName + '=' + browser },
    });
    const signedOwner = guest(request)!;
    assert(signedOwner);
    const voice = ticket('agent', signedOwner);
    assert.equal(
      agentGuest(
        new NextRequest(request.url, {
          headers: { authorization: 'Bearer ' + voice },
        }),
      ),
      signedOwner,
    );
    assert.equal(
      agentGuest(
        new NextRequest(request.url, {
          headers: { authorization: 'Bearer ' + browser },
        }),
      ),
      null,
    );
    console.log(
      'Hotel SQLite availability, consent, tax, expiry, last room, replay, reopened receipt, access and outage checks passed.',
    );
  } finally {
    first.close();
    second.close();
    rmSync(directory, { recursive: true, force: true });
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
