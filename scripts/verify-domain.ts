import { getScenarioTools } from '../lib/agent-tools';
import { getWorkspaceSnapshot } from '../lib/hotel-store';
import { workspaceSessionCookie } from '../lib/workspace-session';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { NextRequest } from 'next/server';
import {
  HotelStoreError,
  cancelReservation,
  findRooms,
  getReservation,
  listParticipantReservations,
  quoteRoom,
  reserveRoom,
} from '../lib/hotel-store';
import { closeSandboxDb, getSandboxDb } from '../lib/sandbox-db';
import { getDemoDates } from '../lib/prompt-context';
import { SCENARIO_KNOWLEDGE } from '../lib/scenario-knowledge';
import { signDemoSession } from '../lib/session-auth';

async function callToolRoute(
  tool: string,
  sessionToken: string | null,
  body: Record<string, unknown>,
) {
  const { POST } = await import('../app/api/tools/[tool]/route');
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (sessionToken !== null) {
    headers['X-Demo-Session'] = sessionToken;
  }
  const request = new NextRequest(`http://localhost/api/tools/${tool}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  const response = await POST(request, {
    params: Promise.resolve({ tool }),
  });
  const json = (await response.json()) as Record<string, unknown>;
  return { status: response.status, json };
}

async function main() {
  const tempDbPath = path.join(
    os.tmpdir(),
    `hotel-verify-${crypto.randomUUID()}.sqlite`,
  );
  const previousDbPath = process.env.SCENARIO_DB_PATH;
  const previousCert = process.env.NEXT_AGORA_APP_CERTIFICATE;

  process.env.SCENARIO_DB_PATH = tempDbPath;
  process.env.NEXT_AGORA_APP_CERTIFICATE = 'fedcba9876543210fedcba9876543210';

  try {
    const dates = getDemoDates(SCENARIO_KNOWLEDGE.timeZone);
    const checkIn = dates[1];
    const checkOut = dates[3]; // 2 nights

    // 1. Seed & Search validation
    const searchAll = findRooms({ checkIn, checkOut, guests: 2 });
    assert.equal(searchAll.source, 'sandbox');
    assert.equal(searchAll.sandboxLabel, 'Sandbox — simulated reservation');
    assert.equal(searchAll.nights, 2);
    assert.equal(searchAll.rooms.length, 3);
    assert.equal(searchAll.topOffers.length, 2);

    const searchThree = findRooms({ checkIn, checkOut, guests: 3 });
    assert.equal(searchThree.offers.length, 1);
    assert.equal(searchThree.offers[0].roomTypeId, 'family-suite');

    const searchAway = findRooms({
      checkIn,
      checkOut,
      guests: 2,
      elevatorPreference: 'away',
    });
    assert.equal(searchAway.topOffers[0].roomTypeId, 'standard-twin');

    assert.throws(
      () => findRooms({ checkIn, checkOut: checkIn, guests: 2 }),
      (err) => err instanceof HotelStoreError && err.statusCode === 400,
    );
    assert.throws(
      () => findRooms({ checkIn: dates[0], checkOut: dates[15], guests: 2 }),
      (err) => err instanceof HotelStoreError && err.statusCode === 400,
    );

    // 2. Consume family-suite down to 1 remaining room (initialDemoRoomsPerNight === 2)
    const seedQuote = quoteRoom({
      participantId: 'guest-seed',
      roomTypeId: 'family-suite',
      checkIn,
      checkOut,
      guests: 2,
      includeBreakfast: false,
    });
    assert.equal(seedQuote.ok, true);
    if (!seedQuote.ok) throw new Error('Expected seed quote');
    const seedRes = reserveRoom({
      participantId: 'guest-seed',
      quoteId: seedQuote.quote.quoteId,
      guestName: 'Seed Guest',
      confirmationId: 'conf-seed-1',
      idempotencyKey: 'idem-seed-1',
    });
    assert.equal(seedRes.ok, true);

    const afterSeed = findRooms({ checkIn, checkOut, guests: 2 });
    const familyAfterSeed = afterSeed.rooms.find(
      (r) => r.roomTypeId === 'family-suite',
    )!;
    assert.equal(familyAfterSeed.remainingRooms, 1);

    // Last-room concurrency race: quote in guest-a and guest-b, then confirm in both
    const quoteA = quoteRoom({
      participantId: 'guest-a',
      roomTypeId: 'family-suite',
      checkIn,
      checkOut,
      guests: 2,
      includeBreakfast: false,
    });
    const quoteB = quoteRoom({
      participantId: 'guest-b',
      roomTypeId: 'family-suite',
      checkIn,
      checkOut,
      guests: 2,
      includeBreakfast: false,
    });
    assert.equal(quoteA.ok, true);
    assert.equal(quoteB.ok, true);
    if (!quoteA.ok || !quoteB.ok) throw new Error('Expected both quotes');

    // Room quotes preserve the upstream pay-at-restaurant breakfast policy.
    assert.equal(quoteA.quote.roomSubtotalUsd, 498);
    assert.equal(quoteA.quote.breakfastSubtotalUsd, 0);
    assert.equal(quoteA.quote.taxUsd, 49.8);
    assert.equal(quoteA.quote.totalUsd, 547.8);

    const tokenA = signDemoSession({
      channelName: 'race-channel',
      participantId: 'guest-a',
    });
    const tokenB = signDemoSession({
      channelName: 'race-channel',
      participantId: 'guest-b',
    });

    const [raceA, raceB] = await Promise.all([
      callToolRoute('reserve_room', tokenA, {
        quoteId: quoteA.quote.quoteId,
        guestName: 'Guest A',
        confirmationId: 'conf-a-1',
        idempotencyKey: 'idem-a-1',
      }),
      callToolRoute('reserve_room', tokenB, {
        quoteId: quoteB.quote.quoteId,
        guestName: 'Guest B',
        confirmationId: 'conf-b-1',
        idempotencyKey: 'idem-b-1',
      }),
    ]);

    assert.equal(raceA.status, 200);
    assert.equal(raceB.status, 200);
    const outcomes = [raceA.json, raceB.json];
    const winners = outcomes.filter((o) => o.status === 'confirmed');
    const losers = outcomes.filter((o) => o.status === 'sold_out');
    assert.equal(winners.length, 1, 'Exactly one reservation must succeed');
    assert.equal(losers.length, 1, 'Second concurrent attempt must receive sold_out');

    const winnerReservation = winners[0].reservation as {
      reservationId: string;
      participantId: string;
      quoteId: string;
      confirmationId: string;
      idempotencyKey: string;
      guestName: string;
    };
    const loserAlternatives = losers[0].availableOptions as Array<{
      roomTypeId: string;
    }>;
    assert.ok(
      loserAlternatives.length >= 2,
      'Sold-out response must offer fresh alternative rooms',
    );

    const winnerId = winnerReservation.participantId;
    const loserId = winnerId === 'guest-a' ? 'guest-b' : 'guest-a';
    const winnerToken = winnerId === 'guest-a' ? tokenA : tokenB;
    const loserToken = loserId === 'guest-a' ? tokenA : tokenB;

    // 3. Reload / lookup & 403 / 401 authorization isolation
    const ownerLookup = getReservation({
      participantId: winnerId,
      reservationId: winnerReservation.reservationId,
    });
    assert.equal(ownerLookup.reservation.reservationId, winnerReservation.reservationId);
    assert.equal(ownerLookup.source, 'sandbox');

    const { GET: getWorkspace } = await import('../app/api/workspace/route');
    const wsOwnerRes = await getWorkspace(
      new NextRequest(
        `http://localhost/api/workspace?participantId=${winnerId}&reservationId=${winnerReservation.reservationId}`,
        { headers: { cookie: workspaceSessionCookie(winnerId) } },
      ),
    );
    assert.equal(wsOwnerRes.status, 200);

    const wsOtherRes = await getWorkspace(
      new NextRequest(
        `http://localhost/api/workspace?participantId=${winnerId}&reservationId=${winnerReservation.reservationId}`,
        { headers: { cookie: workspaceSessionCookie(loserId) } },
      ),
    );
    assert.equal(wsOtherRes.status, 403);

    const toolOtherLookup = await callToolRoute('get_reservation', loserToken, {
      reservationId: winnerReservation.reservationId,
    });
    assert.equal(toolOtherLookup.status, 403);

    const missingAuth = await callToolRoute('get_reservation', null, {
      reservationId: winnerReservation.reservationId,
    });
    assert.equal(missingAuth.status, 401);

    const tamperedAuth = await callToolRoute(
      'get_reservation',
      tokenA + 'tampered',
      { reservationId: winnerReservation.reservationId },
    );
    assert.equal(tamperedAuth.status, 401);

    assert.throws(
      () =>
        getReservation({
          participantId: loserId,
          reservationId: winnerReservation.reservationId,
        }),
      (err) => err instanceof HotelStoreError && err.statusCode === 403,
    );

    // 4. Expired quote must return quote_expired without decrementing inventory
    const kingBeforeExpiry = findRooms({ checkIn, checkOut, guests: 2 }).rooms.find(
      (r) => r.roomTypeId === 'standard-king',
    )!.remainingRooms;
    const expiredQuote = quoteRoom({
      participantId: 'guest-expiry',
      roomTypeId: 'standard-king',
      checkIn,
      checkOut,
      guests: 2,
      ttlMs: -1,
    });
    assert.equal(expiredQuote.ok, true);
    if (!expiredQuote.ok) throw new Error('Expected expired quote record');

    const expiredReserve = reserveRoom({
      participantId: 'guest-expiry',
      quoteId: expiredQuote.quote.quoteId,
      guestName: 'Expiry Tester',
      confirmationId: 'conf-exp-1',
      idempotencyKey: 'idem-exp-1',
    });
    assert.equal(expiredReserve.ok, false);
    assert.equal(expiredReserve.status, 'quote_expired');

    const kingAfterExpiry = findRooms({ checkIn, checkOut, guests: 2 }).rooms.find(
      (r) => r.roomTypeId === 'standard-king',
    )!.remainingRooms;
    assert.equal(
      kingAfterExpiry,
      kingBeforeExpiry,
      'Expired quote attempt must not decrement room inventory',
    );

    // 5. Idempotent replay & single-restore cancellation
    const replayIdem = reserveRoom({
      participantId: winnerId,
      quoteId: winnerReservation.quoteId,
      guestName: winnerReservation.guestName,
      confirmationId: winnerReservation.confirmationId,
      idempotencyKey: winnerReservation.idempotencyKey,
    });
    assert.equal(replayIdem.ok, true);
    if (replayIdem.ok) {
      assert.equal(replayIdem.idempotentReplay, true);
      assert.equal(
        replayIdem.reservation.reservationId,
        winnerReservation.reservationId,
      );
    }

    assert.throws(() => reserveRoom({
      participantId: winnerId,
      quoteId: winnerReservation.quoteId,
      guestName: 'Different Guest',
      confirmationId: winnerReservation.confirmationId,
      idempotencyKey: winnerReservation.idempotencyKey,
    }), { statusCode: 409, code: 'confirmation_conflict' });

    const replayConf = reserveRoom({
      participantId: winnerId,
      quoteId: winnerReservation.quoteId,
      guestName: winnerReservation.guestName,
      confirmationId: winnerReservation.confirmationId,
      idempotencyKey: 'different-idem',
    });
    assert.equal(replayConf.ok, true);
    if (replayConf.ok) {
      assert.equal(replayConf.idempotentReplay, true);
      assert.equal(
        replayConf.reservation.reservationId,
        winnerReservation.reservationId,
      );
    }
    assert.equal(listParticipantReservations(winnerId).length, 1);

    const cancelFirst = await callToolRoute('cancel_reservation', winnerToken, {
      reservationId: winnerReservation.reservationId,
      confirmationId: 'cancel-conf-1',
    });
    assert.equal(cancelFirst.status, 200);
    assert.equal(cancelFirst.json.status, 'cancelled');
    assert.equal(cancelFirst.json.inventoryRestored, true);

    const afterCancel = findRooms({ checkIn, checkOut, guests: 2 }).rooms.find(
      (r) => r.roomTypeId === 'family-suite',
    )!;
    assert.equal(
      afterCancel.remainingRooms,
      1,
      'Cancellation must restore +1 remaining room across stay nights',
    );

    assert.equal(reserveRoom({
      participantId: winnerId,
      quoteId: winnerReservation.quoteId,
      guestName: winnerReservation.guestName,
      confirmationId: winnerReservation.confirmationId,
      idempotencyKey: winnerReservation.idempotencyKey,
    }).status, 'cancelled');

    // Replay cancellation must not double-restore
    const cancelReplay = cancelReservation({
      participantId: winnerId,
      reservationId: winnerReservation.reservationId,
      confirmationId: 'cancel-conf-2',
    });
    assert.equal(cancelReplay.idempotentReplay, true);
    assert.equal(cancelReplay.inventoryRestored, false);

    const afterReplayCancel = findRooms({ checkIn, checkOut, guests: 2 }).rooms.find(
      (r) => r.roomTypeId === 'family-suite',
    )!;
    assert.equal(
      afterReplayCancel.remainingRooms,
      1,
      'Repeated cancellation must not double-restore inventory',
    );

    // The model-facing registration and HTTP handlers execute one shared workflow.
    const registered = getScenarioTools({ baseUrl: 'https://hotel.example', channelName: 'tool-contract', requesterId: 'tool-contract' });
    assert.deepEqual(registered.map(tool => tool.function.name),
      ['find_rooms', 'quote_room', 'reserve_room', 'get_reservation', 'cancel_reservation']);
    assert.deepEqual(getScenarioTools({ baseUrl: 'http://localhost:3000', channelName: 'x', requesterId: 'x' }), []);
    const execute = async (name: string, args: Record<string, unknown>) => {
      const definition = registered.find(tool => tool.function.name === name)!;
      const body = Object.fromEntries(Object.entries(definition.server!.body as Record<string, string>).map(([key, template]) => {
        const field = template.match(/^\{\{args\.(.+)\}\}$/)?.[1];
        return [key, field ? (args[field] ?? template) : 'call-' + name];
      }));
      return callToolRoute(name, definition.server!.headers!['X-Demo-Session'] as string, body);
    };
    const contractSearch = await execute('find_rooms', { checkIn, checkOut, guests: 2 });
    assert.equal(contractSearch.json.toolCallId, 'call-find_rooms');
    assert.equal(contractSearch.json.ok, true);
    const contractQuote = await execute('quote_room', { roomTypeId: 'standard-king', checkIn, checkOut, guests: 2 });
    assert.equal(contractQuote.json.ok, true);
    const firstQuote = contractQuote.json.quote as { quoteId: string };
    assert.equal(getWorkspaceSnapshot({ participantId: 'tool-contract' }).latestQuote?.quoteId, firstQuote.quoteId);
    const revisedQuote = await execute('quote_room', { roomTypeId: 'standard-twin', checkIn, checkOut, guests: 2 });
    const currentQuote = revisedQuote.json.quote as { quoteId: string };
    const staleSubmission = await execute('reserve_room', { quoteId: firstQuote.quoteId, guestName: 'Demo guest', confirmationId: 'old', idempotencyKey: 'old' });
    assert.equal(staleSubmission.json.status, 'quote_expired');
    const contractReservation = await execute('reserve_room', { quoteId: currentQuote.quoteId, guestName: 'Demo guest', confirmationId: 'confirmed', idempotencyKey: 'confirmed' });
    assert.equal(contractReservation.json.status, 'confirmed');
    const contractReceipt = contractReservation.json.reservation as { reservationId: string };
    const contractView = getWorkspaceSnapshot({ participantId: 'tool-contract' });
    assert.equal(contractView.latestQuote, null, 'Do not resurrect a superseded quote after confirmation');
    assert.equal(contractView.reservations[0].reservationId, contractReceipt.reservationId);
    assert.equal((await execute('get_reservation', { reservationId: contractReceipt.reservationId })).json.status, 'confirmed');
    assert.equal((await execute('cancel_reservation', { reservationId: contractReceipt.reservationId, confirmationId: 'cancel' })).json.status, 'cancelled');
    assert.throws(() => quoteRoom({ participantId: 'breakfast', roomTypeId: 'family-suite', checkIn, checkOut, guests: 3, includeBreakfast: true }),
      { code: 'breakfast_paid_separately' });

    // A pending quote written by the older breakfast-inclusive implementation
    // must be refreshed; do not charge a family using the retired flat rate.
    const legacyQuote = quoteRoom({ participantId: 'legacy-policy', roomTypeId: 'standard-king', checkIn, checkOut, guests: 2 });
    assert.equal(legacyQuote.ok, true);
    if (!legacyQuote.ok) throw new Error('Expected legacy fixture quote');
    getSandboxDb().prepare('UPDATE quotes SET include_breakfast = 1 WHERE quote_id = ?').run(legacyQuote.quote.quoteId);
    const legacyBefore = findRooms({ checkIn, checkOut, guests: 2 }).rooms[0].remainingRooms;
    assert.equal(getWorkspaceSnapshot({ participantId: 'legacy-policy' }).latestQuote?.status, 'expired');
    assert.equal(reserveRoom({ participantId: 'legacy-policy', quoteId: legacyQuote.quote.quoteId, guestName: 'Demo', confirmationId: 'legacy', idempotencyKey: 'legacy' }).status, 'quote_expired');
    assert.equal(findRooms({ checkIn, checkOut, guests: 2 }).rooms[0].remainingRooms, legacyBefore);

    // 6. Workspace POST parity check
    const { POST: postWorkspace } = await import('../app/api/workspace/route');
    const localRequest = (origin: string) => new NextRequest('http://127.0.0.1:5202/api/workspace', {
      method: 'POST',
      headers: { host: '127.0.0.1:5202', origin, cookie: workspaceSessionCookie('guest-ui') },
      body: JSON.stringify({ action: 'find_rooms', checkIn, checkOut, guests: 2 }),
    });
    assert.equal((await postWorkspace(localRequest('http://127.0.0.1:5202'))).status, 200);
    assert.equal((await postWorkspace(localRequest('http://localhost:5202'))).status, 403);
    assert.equal((await postWorkspace(localRequest('http://127.0.0.1:9999'))).status, 403);
    assert.equal((await postWorkspace(localRequest('https://unrelated.example'))).status, 403);
    const wsQuoteRes = await postWorkspace(
      new NextRequest('http://localhost/api/workspace', {
        method: 'POST',
        headers: { cookie: workspaceSessionCookie('guest-ui') },
        body: JSON.stringify({
          action: 'quote_room',
          participantId: 'guest-ui',
          roomTypeId: 'standard-twin',
          checkIn,
          checkOut,
          guests: 2,
          includeBreakfast: false,
        }),
      }),
    );
    assert.equal(wsQuoteRes.status, 200);
    const wsQuoteJson = (await wsQuoteRes.json()) as {
      quote: { quoteId: string };
    };
    const wsReserveRes = await postWorkspace(
      new NextRequest('http://localhost/api/workspace', {
        method: 'POST',
        headers: { cookie: workspaceSessionCookie('guest-ui') },
        body: JSON.stringify({
          action: 'reserve_room',
          participantId: 'guest-ui',
          quoteId: wsQuoteJson.quote.quoteId,
          guestName: 'UI Guest',
          confirmationId: 'ui-conf-1',
          idempotencyKey: 'ui-idem-1',
          checkIn,
          checkOut,
          guests: 2,
        }),
      }),
    );
    assert.equal(wsReserveRes.status, 200);
    const wsReserveJson = (await wsReserveRes.json()) as {
      status: string;
      reservation: { reservationId: string };
      snapshot: { reservations: Array<{ reservationId: string }> };
    };
    assert.equal(wsReserveJson.status, 'confirmed');
    assert.equal(wsReserveJson.snapshot.reservations.length, 1);

    console.log(
      'Hotel domain concurrency, expiry, idempotency, auth, and cancellation checks passed.',
    );
  } finally {
    closeSandboxDb(tempDbPath);
    for (const suffix of ['', '-wal', '-shm']) {
      const target = `${tempDbPath}${suffix}`;
      if (fs.existsSync(target)) {
        fs.unlinkSync(target);
      }
    }
    if (previousDbPath === undefined) {
      delete process.env.SCENARIO_DB_PATH;
    } else {
      process.env.SCENARIO_DB_PATH = previousDbPath;
    }
    if (previousCert === undefined) {
      delete process.env.NEXT_AGORA_APP_CERTIFICATE;
    } else {
      process.env.NEXT_AGORA_APP_CERTIFICATE = previousCert;
    }
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
