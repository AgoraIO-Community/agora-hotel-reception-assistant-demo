import assert from 'node:assert/strict';
import { mock } from 'node:test';
import { createClient } from '@libsql/client';
import { setupHotelDatabase } from '../lib/hotel/database';
import { hotelAction, type HotelInput } from '../lib/hotel/service';

// Exercise the tool boundary with a real SQLite database and a fixed Boston clock.
// These cases test booking rules after speech has been interpreted by the agent.
export async function verifyHotelBasics() {
  const db = createClient({ url: ':memory:' });
  const call = (input: HotelInput) => hotelAction('guest', input, async () => db);
  const search = (checkIn: string, checkOut: string, party = '2+0') =>
    call({ action: 'find_rooms', checkIn, checkOut, party, preference: 'Any room' });
  mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-10T15:00:00Z') });
  try {
    await setupHotelDatabase(db);
    const ambiguous = await search('Saturday', 'two nights');
    assert.match(ambiguous.summary, /December 12.* or .*December 19/);
    assert.equal(ambiguous.desk, undefined);
    assert.equal((await call({action:'view_stay'})).status, 'ready');
    assert.equal(ambiguous.status, 'clarification');
    const later = await search(ambiguous.choices![1], 'two nights');
    assert.equal(later.desk?.stay.checkIn, '2026-12-19');
    assert.equal(later.desk?.stay.checkOut, '2026-12-21');
    const unclearCheckout = await search('December 14', 'Friday');
    assert.match(unclearCheckout.summary, /December 18.* or .*December 25/);
    assert.equal((await call({action:'view_stay'})).desk?.revision, later.desk?.revision);
    for (const [arrival, departure, expectedIn, expectedOut] of [
      ['Monday next week', 'Friday next week', '2026-12-14', '2026-12-18'],
      ['Dec 14', 'Friday next week', '2026-12-14', '2026-12-18'],
      ['December 11', 'two nights', '2026-12-11', '2026-12-13'],
      ['December 11', '1 night', '2026-12-11', '2026-12-12'],
      ['Dec 11', 'Friday next week', '2026-12-11', '2026-12-18'],
      ['December 31', '2 nights', '2026-12-31', '2027-01-02'],
      ['December 11', '14 nights', '2026-12-11', '2026-12-25'],
    ]) {
      const found = await search(arrival, departure);
      assert.equal(found.desk?.stay.checkIn, expectedIn, arrival + ' to ' + departure);
      assert.equal(found.desk?.stay.checkOut, expectedOut, arrival + ' to ' + departure);
    }
    for (const [arrival, departure] of [
      ['December 14', 'December 11'], ['December 14', 'tomorrow'], ['December 11', '0 nights'],
      ['December 11', '15 nights'], ['January 6', '2 nights'], ['December 11', 'Monday December 11'],
    ]) assert.equal((await search(arrival, departure)).status, 'invalid', arrival + ' to ' + departure);

    const tooMany = await search('December 11', '2 nights', '2+3');
    assert.equal(tooMany.status, 'no_match');
    assert.match(tooMany.summary, /capacity|at most|up to/i);
    assert.equal((await search('December 11','2 nights','0+2')).status,'invalid');

    // Just confirming occupancy and asking the price must leave the reservation table empty.
    const found = await search('December 11', 'two nights', '1+0,1+0');
    const twin = found.desk!.offers.find(o => o.room.id === 'standard-twin')!;
    const quote = (await call({action: 'quote_room', offerId: twin.id})).desk!;
    assert.equal(quote.quote!.totalCents, 74360); // $169 × 2 nights × 2 rooms + 10% tax.
    const confirm = { action: 'reserve_room', confirmed: true,
      quoteId: quote.quote!.id, confirmationId: quote.quote!.confirmationId };
    assert.equal((await call({...confirm, confirmed: false})).status, 'invalid');
    assert.equal((await db.execute('SELECT count(*) AS n FROM reservations')).rows[0].n, 0);

    // "Change checkout to Monday. Everything else stays the same."
    const patch = {action: 'revise_stay', revision: quote.revision, field: 'checkOut', value: 'Monday next week'};
    const revised = await call(patch);
    assert.equal(revised.status, 'quoted');
    assert.deepEqual(revised.desk!.stay, {...quote.stay, checkOut:'2026-12-14'});
    assert.equal(revised.desk!.quote!.room.id, twin.room.id);
    assert.equal(revised.desk!.quote!.totalCents, 111540);
    assert.notEqual(revised.desk!.quote!.id, quote.quote!.id);
    assert.equal((await call(confirm)).status, 'changed');
    assert.equal((await call(patch)).status, 'changed');
    assert.equal((await db.execute('SELECT count(*) AS n FROM reservations')).rows[0].n, 0);

    const newParty = await call({...patch, revision:revised.desk!.revision, field:'party', value:'2+1'});
    assert.equal(newParty.status, 'available');
    assert.deepEqual(newParty.desk!.offers.map(o => o.room.id), ['family-suite']);
    assert.equal(newParty.desk!.quote, undefined);
    const preferred = await call({...patch, revision:newParty.desk!.revision, field:'preference', value:'High floor'});
    assert.equal(preferred.desk!.stay.preference, 'High floor');
    assert.deepEqual(preferred.desk!.stay.guests, [{adults:2,children:1}]);
    const moved = await call({...patch, revision:preferred.desk!.revision, field:'checkIn', value:'Saturday this week'});
    assert.equal(moved.desk!.stay.checkIn, '2026-12-12');
    assert.equal(moved.desk!.stay.checkOut, '2026-12-14');
    assert.equal((await search('December 11','two nights','1+4')).status, 'no_match');

    await db.execute("UPDATE inventory SET available=0 WHERE night='2026-12-12'");
    assert.equal((await search('December 11', 'two nights')).status, 'sold_out');
    console.log('Hotel basics passed: weekday ranges, night counts, capacity, nightly stock, totals, draft corrections and consent.');
  } finally {
    mock.timers.reset();
    db.close();
  }
}
