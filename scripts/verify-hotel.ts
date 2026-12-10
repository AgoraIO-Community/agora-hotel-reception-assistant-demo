import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createClient } from '@libsql/client';
import { NextRequest } from 'next/server';
import { setupHotelDatabase } from '../lib/hotel/database';
import { guest, cookieName, ticket, agentGuest } from '../lib/hotel/access';
import { hotelAction, type HotelInput } from '../lib/hotel/service';
import { getDemoDates } from '../lib/prompt-context';

async function main() {
  const directory = mkdtempSync(path.join(tmpdir(), 'hotel-reception-'));
  const url = pathToFileURL(path.join(directory, 'desk.sqlite')).href;
  const first = createClient({ url });
  const second = createClient({ url });
  try {
    await setupHotelDatabase(first);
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
      'sold_out',
    );
    assert.equal(
      (await call('A', { ...search, party: '2+3,1+0' })).status,
      'sold_out',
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
    assert(!middle.desk?.offers.some((o) => o.room.id === 'standard-king'));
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
