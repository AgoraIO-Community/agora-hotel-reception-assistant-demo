import type { DatabaseSync } from 'node:sqlite';
import {
  createSandboxId,
  getSandboxDb,
  withImmediateTransaction,
} from './sandbox-db';
import { getDemoDates } from './prompt-context';
import { SCENARIO_KNOWLEDGE, getScenarioKnowledge } from './scenario-knowledge';

import type {
  ElevatorPreference,
  FindRoomsResult,
  RoomAvailabilityOffer,
  SandboxQuote,
  SandboxReservation,
} from '../types/hotel';

export type {
  ElevatorPreference,
  FindRoomsResult,
  RoomAvailabilityOffer,
  SandboxQuote,
  SandboxReservation,
} from '../types/hotel';

export const SANDBOX_SOURCE = 'sandbox' as const;
export const SANDBOX_LABEL = 'Sandbox — simulated reservation' as const;
export const DEFAULT_QUOTE_TTL_MS = 5 * 60 * 1000;

export type QuoteRoomResult =
  | {
      ok: true;
      status: 'quoted';
      quote: SandboxQuote;
      source: typeof SANDBOX_SOURCE;
      sandboxLabel: typeof SANDBOX_LABEL;
      updatedAt: string;
    }
  | {
      ok: false;
      status: 'sold_out';
      message: string;
      roomTypeId: string;
      roomName: string;
      checkIn: string;
      checkOut: string;
      guests: number;
      availableOptions: RoomAvailabilityOffer[];
      source: typeof SANDBOX_SOURCE;
      sandboxLabel: typeof SANDBOX_LABEL;
      updatedAt: string;
    };

export type ReserveRoomResult =
  | {
      ok: true;
      status: 'confirmed' | 'cancelled';
      idempotentReplay: boolean;
      reservation: SandboxReservation;
      source: typeof SANDBOX_SOURCE;
      sandboxLabel: typeof SANDBOX_LABEL;
      updatedAt: string;
    }
  | {
      ok: false;
      status: 'quote_expired';
      message: string;
      quoteId: string;
      expiresAt: string;
      source: typeof SANDBOX_SOURCE;
      sandboxLabel: typeof SANDBOX_LABEL;
      updatedAt: string;
    }
  | {
      ok: false;
      status: 'sold_out';
      message: string;
      quoteId: string;
      roomTypeId: string;
      availableOptions: RoomAvailabilityOffer[];
      source: typeof SANDBOX_SOURCE;
      sandboxLabel: typeof SANDBOX_LABEL;
      updatedAt: string;
    };

export interface GetReservationResult {
  ok: true;
  status: 'confirmed' | 'cancelled';
  reservation: SandboxReservation;
  source: typeof SANDBOX_SOURCE;
  sandboxLabel: typeof SANDBOX_LABEL;
  updatedAt: string;
}

export interface CancelReservationResult {
  ok: true;
  status: 'cancelled';
  idempotentReplay: boolean;
  inventoryRestored: boolean;
  message: string;
  reservation: SandboxReservation;
  source: typeof SANDBOX_SOURCE;
  sandboxLabel: typeof SANDBOX_LABEL;
  updatedAt: string;
}

export class HotelStoreError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.name = 'HotelStoreError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

const initializedDbs = new WeakSet<DatabaseSync>();
const lastSeededDateByDb = new WeakMap<DatabaseSync, string>();

const ROOM_BY_ID = new Map<
  string,
  (typeof SCENARIO_KNOWLEDGE.roomTypes)[number]
>(SCENARIO_KNOWLEDGE.roomTypes.map((room) => [room.id, room]));

const MAX_ROOM_GUESTS = Math.max(
  ...SCENARIO_KNOWLEDGE.roomTypes.map((room) => room.maxGuests),
);

interface QuoteRow {
  quote_id: string;
  version: number;
  participant_id: string;
  room_type_id: string;
  check_in: string;
  check_out: string;
  nights: number;
  guests: number;
  include_breakfast: number;
  nightly_rate_usd: number;
  room_subtotal_usd: number;
  breakfast_subtotal_usd: number;
  tax_percent: number;
  tax_usd: number;
  total_usd: number;
  cancellation_policy: string;
  status: 'active' | 'expired' | 'confirmed';
  expires_at: string;
  created_at: string;
  updated_at: string;
}

interface ReservationRow {
  reservation_id: string;
  quote_id: string;
  participant_id: string;
  guest_name: string;
  room_type_id: string;
  room_name: string;
  check_in: string;
  check_out: string;
  nights: number;
  guests: number;
  include_breakfast: number;
  nightly_rate_usd: number;
  room_subtotal_usd: number;
  breakfast_subtotal_usd: number;
  tax_percent: number;
  tax_usd: number;
  total_usd: number;
  cancellation_policy: string;
  confirmation_id: string;
  idempotency_key: string;
  cancellation_confirmation_id: string | null;
  status: 'confirmed' | 'cancelled';
  created_at: string;
  cancelled_at: string | null;
  updated_at: string;
}

function centsToUsd(cents: number): number {
  return Number((cents / 100).toFixed(2));
}

function computePricing(params: {
  nightlyRateUsd: number;
  nights: number;
}) {
  const roomSubtotalCents = params.nightlyRateUsd * 100 * params.nights;
  const breakfastSubtotalCents = 0;
  const taxPercent = SCENARIO_KNOWLEDGE.demoPricing.taxPercent;
  const taxCents = Math.round(
    (roomSubtotalCents + breakfastSubtotalCents) * (taxPercent / 100),
  );
  const totalCents = roomSubtotalCents + breakfastSubtotalCents + taxCents;

  return {
    roomSubtotalUsd: centsToUsd(roomSubtotalCents),
    breakfastSubtotalUsd: centsToUsd(breakfastSubtotalCents),
    taxPercent,
    taxUsd: centsToUsd(taxCents),
    totalUsd: centsToUsd(totalCents),
  };
}

function buildCancellationPolicy(): string {
  return `Sandbox cancellation policy: Free simulated cancellation; cancelling releases the sandbox room count once. No real payment, refund, or booking occurs.`;
}

function buildBreakfastPolicy(includeBreakfast: boolean): string {
  if (includeBreakfast) {
    return `Optional breakfast at ${SCENARIO_KNOWLEDGE.breakfast.location} (${SCENARIO_KNOWLEDGE.breakfast.hours}) is included in this sandbox quote at USD 20 per guest per night.`;
  }
  return `Optional breakfast at ${SCENARIO_KNOWLEDGE.breakfast.location} (${SCENARIO_KNOWLEDGE.breakfast.hours}) is excluded (${SCENARIO_KNOWLEDGE.breakfast.price}).`;
}

function parseIsoDateStrict(dateStr: string): number | null {
  if (typeof dateStr !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return null;
  }
  const [year, month, day] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  return dt.getTime();
}

function validateStayRange(
  checkIn: string,
  checkOut: string,
  now: Date,
): {
  nights: number;
  nightDates: string[];
  stayWindow: {
    checkInFrom: string;
    checkOutThrough: string;
    minimumNights: number;
    maximumNights: number;
  };
} {
  const stayWindow = getScenarioKnowledge(now).demoStayWindow;
  const checkInMs = parseIsoDateStrict(checkIn);
  const checkOutMs = parseIsoDateStrict(checkOut);

  if (checkInMs === null || checkOutMs === null) {
    throw new HotelStoreError(
      400,
      'invalid_dates',
      'Check-in and check-out dates must be valid YYYY-MM-DD calendar dates.',
    );
  }

  const nights = Math.round((checkOutMs - checkInMs) / 86_400_000);
  if (nights < stayWindow.minimumNights) {
    throw new HotelStoreError(
      400,
      'invalid_stay_length',
      'Check-out date must be at least 1 night after check-in.',
    );
  }
  if (nights > stayWindow.maximumNights) {
    throw new HotelStoreError(
      400,
      'invalid_stay_length',
      `Sandbox stays are limited to ${stayWindow.maximumNights} nights maximum.`,
    );
  }
  if (
    checkIn < stayWindow.checkInFrom ||
    checkOut > stayWindow.checkOutThrough
  ) {
    throw new HotelStoreError(
      400,
      'outside_stay_window',
      `Dates must stay inside the sandbox window (${stayWindow.checkInFrom} through ${stayWindow.checkOutThrough}).`,
    );
  }

  const nightDates: string[] = [];
  for (let offset = 0; offset < nights; offset += 1) {
    nightDates.push(
      new Date(checkInMs + offset * 86_400_000).toISOString().slice(0, 10),
    );
  }

  return { nights, nightDates, stayWindow };
}

function requireNonEmptyString(value: unknown, fieldName: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new HotelStoreError(
      400,
      'invalid_request',
      `${fieldName} is required.`,
    );
  }
  return value.trim();
}

function ensureHotelStoreReady(now = new Date()): DatabaseSync {
  const db = getSandboxDb();

  if (!initializedDbs.has(db)) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS room_inventory (
        room_type_id TEXT NOT NULL,
        night_date TEXT NOT NULL,
        remaining_rooms INTEGER NOT NULL,
        total_rooms INTEGER NOT NULL,
        PRIMARY KEY (room_type_id, night_date)
      );

      CREATE TABLE IF NOT EXISTS quotes (
        quote_id TEXT PRIMARY KEY,
        version INTEGER NOT NULL,
        participant_id TEXT NOT NULL,
        room_type_id TEXT NOT NULL,
        check_in TEXT NOT NULL,
        check_out TEXT NOT NULL,
        nights INTEGER NOT NULL,
        guests INTEGER NOT NULL,
        include_breakfast INTEGER NOT NULL DEFAULT 0,
        nightly_rate_usd INTEGER NOT NULL,
        room_subtotal_usd REAL NOT NULL,
        breakfast_subtotal_usd REAL NOT NULL,
        tax_percent INTEGER NOT NULL,
        tax_usd REAL NOT NULL,
        total_usd REAL NOT NULL,
        cancellation_policy TEXT NOT NULL,
        status TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS reservations (
        reservation_id TEXT PRIMARY KEY,
        quote_id TEXT NOT NULL,
        participant_id TEXT NOT NULL,
        guest_name TEXT NOT NULL,
        room_type_id TEXT NOT NULL,
        room_name TEXT NOT NULL,
        check_in TEXT NOT NULL,
        check_out TEXT NOT NULL,
        nights INTEGER NOT NULL,
        guests INTEGER NOT NULL,
        include_breakfast INTEGER NOT NULL DEFAULT 0,
        nightly_rate_usd INTEGER NOT NULL,
        room_subtotal_usd REAL NOT NULL,
        breakfast_subtotal_usd REAL NOT NULL,
        tax_percent INTEGER NOT NULL,
        tax_usd REAL NOT NULL,
        total_usd REAL NOT NULL,
        cancellation_policy TEXT NOT NULL,
        confirmation_id TEXT NOT NULL,
        idempotency_key TEXT NOT NULL,
        cancellation_confirmation_id TEXT,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL,
        cancelled_at TEXT,
        updated_at TEXT NOT NULL,
        UNIQUE (participant_id, idempotency_key),
        UNIQUE (quote_id, confirmation_id)
      );
    `);
    initializedDbs.add(db);
  }

  const dates = getDemoDates(SCENARIO_KNOWLEDGE.timeZone, now);
  const seedKey = `${dates[0]}:${dates[dates.length - 1]}`;
  if (lastSeededDateByDb.get(db) !== seedKey) {
    withImmediateTransaction(db, () => {
      const insertStmt = db.prepare(`
        INSERT OR IGNORE INTO room_inventory (
          room_type_id, night_date, remaining_rooms, total_rooms
        ) VALUES (?, ?, ?, ?)
      `);
      for (const room of SCENARIO_KNOWLEDGE.roomTypes) {
        for (const nightDate of dates) {
          insertStmt.run(
            room.id,
            nightDate,
            room.initialDemoRoomsPerNight,
            room.initialDemoRoomsPerNight,
          );
        }
      }
    });
    lastSeededDateByDb.set(db, seedKey);
  }

  return db;
}

function queryMinRemainingForRoom(
  db: DatabaseSync,
  roomTypeId: string,
  nightDates: string[],
): number {
  const placeholders = nightDates.map(() => '?').join(', ');
  const stmt = db.prepare(`
    SELECT MIN(remaining_rooms) AS min_remaining, COUNT(*) AS night_count
    FROM room_inventory
    WHERE room_type_id = ? AND night_date IN (${placeholders})
  `);
  const row = stmt.get(roomTypeId, ...nightDates) as
    | { min_remaining: number | null; night_count: number }
    | undefined;
  if (!row || row.night_count !== nightDates.length || row.min_remaining === null) {
    return 0;
  }
  return Math.max(0, row.min_remaining);
}

function matchesElevator(
  elevatorPosition: string,
  preference: ElevatorPreference,
): boolean {
  if (preference === 'any') return true;
  const normalized = elevatorPosition.toLowerCase();
  return preference === 'near'
    ? normalized.includes('near')
    : normalized.includes('away');
}

function buildRoomOffers(
  db: DatabaseSync,
  nightDates: string[],
  guests: number,
  elevatorPreference: ElevatorPreference,
): {
  rooms: RoomAvailabilityOffer[];
  offers: RoomAvailabilityOffer[];
  topOffers: RoomAvailabilityOffer[];
  soldOutRooms: RoomAvailabilityOffer[];
} {
  const nights = nightDates.length;
  const baseRooms: RoomAvailabilityOffer[] = SCENARIO_KNOWLEDGE.roomTypes.map(
    (room) => {
      const remainingRooms = queryMinRemainingForRoom(db, room.id, nightDates);
      const pricing = computePricing({
        nightlyRateUsd: room.nightlyRateUsd,
        nights,
      });

      return {
        roomTypeId: room.id,
        name: room.name,
        bedding: room.bedding,
        floor: room.floor,
        elevatorPosition: room.elevatorPosition,
        smokingAllowed: room.smokingAllowed,
        maxGuests: room.maxGuests,
        nightlyRateUsd: room.nightlyRateUsd,
        totalRooms: room.initialDemoRoomsPerNight,
        remainingRooms,
        soldOut: remainingRooms < 1,
        eligibleForGuests: guests <= room.maxGuests,
        matchesElevatorPreference: matchesElevator(
          room.elevatorPosition,
          elevatorPreference,
        ),
        recommended: false,
        bestFor: room.bestFor,
        estimatedRoomSubtotalUsd: pricing.roomSubtotalUsd,
        estimatedTaxUsd: pricing.taxUsd,
        estimatedTotalUsd: pricing.totalUsd,
      };
    },
  );

  const eligibleAvailable = baseRooms
    .filter((offer) => offer.eligibleForGuests && !offer.soldOut)
    .sort((a, b) => {
      if (a.matchesElevatorPreference !== b.matchesElevatorPreference) {
        return a.matchesElevatorPreference ? -1 : 1;
      }
      return a.nightlyRateUsd - b.nightlyRateUsd;
    });

  const topTwoIds = new Set(eligibleAvailable.slice(0, 2).map((o) => o.roomTypeId));
  const rooms = baseRooms.map((offer) => ({
    ...offer,
    recommended: topTwoIds.has(offer.roomTypeId),
  }));
  const offers = eligibleAvailable.map((offer) => ({
    ...offer,
    recommended: topTwoIds.has(offer.roomTypeId),
  }));
  const topOffers = offers.slice(0, 2);
  const soldOutRooms = rooms.filter((offer) => offer.soldOut);

  return { rooms, offers, topOffers, soldOutRooms };
}

function mapQuoteRow(
  row: QuoteRow,
  now: Date,
  remainingRooms = 0,
): SandboxQuote {
  const room = ROOM_BY_ID.get(row.room_type_id);
  const expired =
    row.status === 'active' && (Date.parse(row.expires_at) <= now.getTime() || row.include_breakfast === 1);
  return {
    quoteId: row.quote_id,
    version: row.version,
    participantId: row.participant_id,
    roomTypeId: row.room_type_id,
    roomName: room?.name ?? row.room_type_id,
    bedding: room?.bedding ?? '',
    floor: room?.floor ?? 0,
    elevatorPosition: room?.elevatorPosition ?? '',
    smokingAllowed: room?.smokingAllowed ?? false,
    checkIn: row.check_in,
    checkOut: row.check_out,
    nights: row.nights,
    guests: row.guests,
    includeBreakfast: row.include_breakfast === 1,
    currency: 'USD',
    nightlyRateUsd: row.nightly_rate_usd,
    roomSubtotalUsd: row.room_subtotal_usd,
    breakfastSubtotalUsd: row.breakfast_subtotal_usd,
    taxPercent: row.tax_percent,
    taxUsd: row.tax_usd,
    totalUsd: row.total_usd,
    remainingRooms,
    cancellationPolicy: row.cancellation_policy,
    breakfastPolicy: buildBreakfastPolicy(row.include_breakfast === 1),
    status: expired ? 'expired' : row.status,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    source: SANDBOX_SOURCE,
    sandboxLabel: SANDBOX_LABEL,
  };
}

function mapReservationRow(row: ReservationRow): SandboxReservation {
  const room = ROOM_BY_ID.get(row.room_type_id);
  return {
    reservationId: row.reservation_id,
    quoteId: row.quote_id,
    participantId: row.participant_id,
    guestName: row.guest_name,
    roomTypeId: row.room_type_id,
    roomName: row.room_name,
    bedding: room?.bedding ?? '',
    floor: room?.floor ?? 0,
    elevatorPosition: room?.elevatorPosition ?? '',
    smokingAllowed: room?.smokingAllowed ?? false,
    checkIn: row.check_in,
    checkOut: row.check_out,
    nights: row.nights,
    guests: row.guests,
    includeBreakfast: row.include_breakfast === 1,
    currency: 'USD',
    nightlyRateUsd: row.nightly_rate_usd,
    roomSubtotalUsd: row.room_subtotal_usd,
    breakfastSubtotalUsd: row.breakfast_subtotal_usd,
    taxPercent: row.tax_percent,
    taxUsd: row.tax_usd,
    totalUsd: row.total_usd,
    cancellationPolicy: row.cancellation_policy,
    confirmationId: row.confirmation_id,
    idempotencyKey: row.idempotency_key,
    cancellationConfirmationId: row.cancellation_confirmation_id,
    status: row.status,
    createdAt: row.created_at,
    cancelledAt: row.cancelled_at,
    updatedAt: row.updated_at,
    source: SANDBOX_SOURCE,
    sandboxLabel: SANDBOX_LABEL,
  };
}

/**
 * Search sandbox nightly room inventory across [checkIn, checkOut) for the given occupancy and preference.
 */
export function findRooms(params: {
  checkIn: string;
  checkOut: string;
  guests: number;
  elevatorPreference?: ElevatorPreference;
  now?: Date;
}): FindRoomsResult {
  const now = params.now ?? new Date();
  if (!Number.isInteger(params.guests) || params.guests < 1) {
    throw new HotelStoreError(
      400,
      'invalid_guests',
      'Guest count must be a whole number of at least 1.',
    );
  }
  const elevatorPreference: ElevatorPreference =
    params.elevatorPreference === 'near' || params.elevatorPreference === 'away'
      ? params.elevatorPreference
      : 'any';

  const { nights, nightDates, stayWindow } = validateStayRange(
    params.checkIn,
    params.checkOut,
    now,
  );
  const db = ensureHotelStoreReady(now);
  const { rooms, offers, topOffers, soldOutRooms } = buildRoomOffers(
    db,
    nightDates,
    params.guests,
    elevatorPreference,
  );

  const occupancyLimitExceeded = params.guests > MAX_ROOM_GUESTS;
  let message: string;
  if (occupancyLimitExceeded) {
    message = `No single configured room permits more than ${MAX_ROOM_GUESTS} guests.`;
  } else if (offers.length === 0) {
    message = `All rooms fitting ${params.guests} guest${params.guests === 1 ? '' : 's'} are sold out for ${params.checkIn} to ${params.checkOut}.`;
  } else {
    message = `Found ${offers.length} available sandbox option${offers.length === 1 ? '' : 's'} for ${nights} night${nights === 1 ? '' : 's'}.`;
  }

  return {
    ok: true,
    source: SANDBOX_SOURCE,
    sandboxLabel: SANDBOX_LABEL,
    updatedAt: now.toISOString(),
    checkIn: params.checkIn,
    checkOut: params.checkOut,
    nights,
    guests: params.guests,
    elevatorPreference,
    stayWindow,
    occupancyLimitExceeded,
    message,
    topOffers,
    offers,
    soldOutRooms,
    rooms,
  };
}

/**
 * Compute and persist a versioned, expiring sandbox quote for a specific room and stay.
 */
export function quoteRoom(params: {
  participantId: string;
  roomTypeId: string;
  checkIn: string;
  checkOut: string;
  guests: number;
  includeBreakfast?: boolean;
  ttlMs?: number;
  now?: Date;
}): QuoteRoomResult {
  const now = params.now ?? new Date();
  const participantId = requireNonEmptyString(
    params.participantId,
    'participantId',
  );
  const roomTypeId = requireNonEmptyString(params.roomTypeId, 'roomTypeId');
  const room = ROOM_BY_ID.get(roomTypeId);
  if (!room) {
    throw new HotelStoreError(
      404,
      'unknown_room_type',
      `Unknown room type: ${roomTypeId}.`,
    );
  }
  if (!Number.isInteger(params.guests) || params.guests < 1) {
    throw new HotelStoreError(
      400,
      'invalid_guests',
      'Guest count must be a whole number of at least 1.',
    );
  }
  if (params.guests > room.maxGuests) {
    throw new HotelStoreError(
      400,
      'occupancy_exceeded',
      `${room.name} accommodates at most ${room.maxGuests} guests.`,
    );
  }

  const { nights, nightDates } = validateStayRange(
    params.checkIn,
    params.checkOut,
    now,
  );
  if (params.includeBreakfast) {
    throw new HotelStoreError(400, 'breakfast_paid_separately',
      'Breakfast is paid at the restaurant and is not included in room quotes. ' + SCENARIO_KNOWLEDGE.breakfast.price);
  }
  const includeBreakfast = false;
  const ttlMs =
    typeof params.ttlMs === 'number' && Number.isFinite(params.ttlMs)
      ? params.ttlMs
      : DEFAULT_QUOTE_TTL_MS;

  const db = ensureHotelStoreReady(now);

  return withImmediateTransaction(db, () => {
    const remainingRooms = queryMinRemainingForRoom(db, room.id, nightDates);
    const updatedAt = now.toISOString();

    if (remainingRooms < 1) {
      const { offers } = buildRoomOffers(db, nightDates, params.guests, 'any');
      return {
        ok: false,
        status: 'sold_out',
        message: `${room.name} is sold out for ${params.checkIn} to ${params.checkOut}.`,
        roomTypeId: room.id,
        roomName: room.name,
        checkIn: params.checkIn,
        checkOut: params.checkOut,
        guests: params.guests,
        availableOptions: offers,
        source: SANDBOX_SOURCE,
        sandboxLabel: SANDBOX_LABEL,
        updatedAt,
      };
    }

    // A corrected selection supersedes the guest's earlier quote. It must not
    // remain bookable or reappear in the UI after the new quote is confirmed.
    db.prepare("UPDATE quotes SET status = 'expired', updated_at = ? WHERE participant_id = ? AND status = 'active'")
      .run(updatedAt, participantId);

    const versionRow = db
      .prepare(
        'SELECT COALESCE(MAX(version), 0) + 1 AS next_version FROM quotes WHERE participant_id = ?',
      )
      .get(participantId) as { next_version: number };

    const pricing = computePricing({
      nightlyRateUsd: room.nightlyRateUsd,
      nights,
    });
    const quoteId = createSandboxId('QTE');
    const expiresAt = new Date(now.getTime() + ttlMs).toISOString();
    const cancellationPolicy = buildCancellationPolicy();

    db.prepare(`
      INSERT INTO quotes (
        quote_id, version, participant_id, room_type_id, check_in, check_out,
        nights, guests, include_breakfast, nightly_rate_usd, room_subtotal_usd,
        breakfast_subtotal_usd, tax_percent, tax_usd, total_usd,
        cancellation_policy, status, expires_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)
    `).run(
      quoteId,
      versionRow.next_version,
      participantId,
      room.id,
      params.checkIn,
      params.checkOut,
      nights,
      params.guests,
      includeBreakfast ? 1 : 0,
      room.nightlyRateUsd,
      pricing.roomSubtotalUsd,
      pricing.breakfastSubtotalUsd,
      pricing.taxPercent,
      pricing.taxUsd,
      pricing.totalUsd,
      cancellationPolicy,
      expiresAt,
      updatedAt,
      updatedAt,
    );

    const quote: SandboxQuote = {
      quoteId,
      version: versionRow.next_version,
      participantId,
      roomTypeId: room.id,
      roomName: room.name,
      bedding: room.bedding,
      floor: room.floor,
      elevatorPosition: room.elevatorPosition,
      smokingAllowed: room.smokingAllowed,
      checkIn: params.checkIn,
      checkOut: params.checkOut,
      nights,
      guests: params.guests,
      includeBreakfast,
      currency: 'USD',
      nightlyRateUsd: room.nightlyRateUsd,
      roomSubtotalUsd: pricing.roomSubtotalUsd,
      breakfastSubtotalUsd: pricing.breakfastSubtotalUsd,
      taxPercent: pricing.taxPercent,
      taxUsd: pricing.taxUsd,
      totalUsd: pricing.totalUsd,
      remainingRooms,
      cancellationPolicy,
      breakfastPolicy: buildBreakfastPolicy(includeBreakfast),
      status: Date.parse(expiresAt) <= now.getTime() ? 'expired' : 'active',
      expiresAt,
      createdAt: updatedAt,
      updatedAt,
      source: SANDBOX_SOURCE,
      sandboxLabel: SANDBOX_LABEL,
    };

    return {
      ok: true,
      status: 'quoted',
      quote,
      source: SANDBOX_SOURCE,
      sandboxLabel: SANDBOX_LABEL,
      updatedAt,
    };
  });
}

/**
 * Atomically validate quote ownership, expiry, and live nightly inventory before booking a sandbox reservation.
 */
export function reserveRoom(params: {
  participantId: string;
  quoteId: string;
  guestName: string;
  confirmationId: string;
  idempotencyKey: string;
  now?: Date;
}): ReserveRoomResult {
  const now = params.now ?? new Date();
  const participantId = requireNonEmptyString(
    params.participantId,
    'participantId',
  );
  const quoteId = requireNonEmptyString(params.quoteId, 'quoteId');
  const guestName = requireNonEmptyString(params.guestName, 'guestName');
  const confirmationId = requireNonEmptyString(
    params.confirmationId,
    'confirmationId',
  );
  const idempotencyKey = requireNonEmptyString(
    params.idempotencyKey,
    'idempotencyKey',
  );

  const db = ensureHotelStoreReady(now);

  return withImmediateTransaction(db, () => {
    const updatedAt = now.toISOString();

    // Check idempotent replay first so repeated confirmations return the same durable receipt.
    const existingByIdem = db
      .prepare(
        'SELECT * FROM reservations WHERE participant_id = ? AND idempotency_key = ?',
      )
      .get(participantId, idempotencyKey) as ReservationRow | undefined;
    if (existingByIdem) {
      if (existingByIdem.quote_id !== quoteId || existingByIdem.guest_name !== guestName ||
          existingByIdem.confirmation_id !== confirmationId) {
        throw new HotelStoreError(409, 'confirmation_conflict', 'This confirmation belongs to a different reservation request.');
      }
      return {
        ok: true,
        status: existingByIdem.status,
        idempotentReplay: true,
        reservation: mapReservationRow(existingByIdem),
        source: SANDBOX_SOURCE,
        sandboxLabel: SANDBOX_LABEL,
        updatedAt,
      };
    }

    const existingByConfirmation = db
      .prepare(
        'SELECT * FROM reservations WHERE quote_id = ? AND confirmation_id = ?',
      )
      .get(quoteId, confirmationId) as ReservationRow | undefined;
    if (existingByConfirmation) {
      if (existingByConfirmation.participant_id !== participantId) {
        throw new HotelStoreError(
          403,
          'forbidden',
          'You are not authorized to access this reservation.',
        );
      }
      if (existingByConfirmation.guest_name !== guestName) {
        throw new HotelStoreError(409, 'confirmation_conflict', 'This confirmation belongs to a different reservation request.');
      }
      return {
        ok: true,
        status: existingByConfirmation.status,
        idempotentReplay: true,
        reservation: mapReservationRow(existingByConfirmation),
        source: SANDBOX_SOURCE,
        sandboxLabel: SANDBOX_LABEL,
        updatedAt,
      };
    }

    const quoteRow = db
      .prepare('SELECT * FROM quotes WHERE quote_id = ?')
      .get(quoteId) as QuoteRow | undefined;
    if (!quoteRow) {
      throw new HotelStoreError(
        404,
        'quote_not_found',
        'Quote not found. Please request a fresh quote.',
      );
    }
    if (quoteRow.participant_id !== participantId) {
      throw new HotelStoreError(
        403,
        'forbidden',
        'You are not authorized to confirm another participant’s quote.',
      );
    }
    if (quoteRow.status === 'confirmed') {
      throw new HotelStoreError(
        409,
        'quote_already_confirmed',
        'This quote has already been confirmed. Request a fresh quote for a new booking.',
      );
    }

    if (
      quoteRow.status === 'expired' || quoteRow.include_breakfast === 1 ||
      Date.parse(quoteRow.expires_at) <= now.getTime()
    ) {
      db.prepare(
        "UPDATE quotes SET status = 'expired', updated_at = ? WHERE quote_id = ?",
      ).run(updatedAt, quoteId);

      return {
        ok: false,
        status: 'quote_expired',
        message:
          'This quote has expired. Please request a fresh quote to review current availability and pricing.',
        quoteId,
        expiresAt: quoteRow.expires_at,
        source: SANDBOX_SOURCE,
        sandboxLabel: SANDBOX_LABEL,
        updatedAt,
      };
    }

    const room = ROOM_BY_ID.get(quoteRow.room_type_id);
    if (!room) {
      throw new HotelStoreError(
        404,
        'unknown_room_type',
        `Unknown room type on quote: ${quoteRow.room_type_id}.`,
      );
    }

    const { nightDates } = validateStayRange(
      quoteRow.check_in,
      quoteRow.check_out,
      now,
    );
    const remainingRooms = queryMinRemainingForRoom(
      db,
      quoteRow.room_type_id,
      nightDates,
    );

    if (remainingRooms < 1) {
      const { offers } = buildRoomOffers(
        db,
        nightDates,
        quoteRow.guests,
        'any',
      );
      return {
        ok: false,
        status: 'sold_out',
        message: `${room.name} is sold out for ${quoteRow.check_in} to ${quoteRow.check_out}.`,
        quoteId,
        roomTypeId: room.id,
        availableOptions: offers,
        source: SANDBOX_SOURCE,
        sandboxLabel: SANDBOX_LABEL,
        updatedAt,
      };
    }

    const decrementStmt = db.prepare(`
      UPDATE room_inventory
      SET remaining_rooms = remaining_rooms - 1
      WHERE room_type_id = ? AND night_date = ? AND remaining_rooms >= 1
    `);

    for (const nightDate of nightDates) {
      const updateResult = decrementStmt.run(room.id, nightDate);
      if (updateResult.changes !== 1) {
        throw new HotelStoreError(
          409,
          'inventory_conflict',
          'Room availability changed during confirmation. Please refresh availability.',
        );
      }
    }

    db.prepare(
      "UPDATE quotes SET status = 'confirmed', updated_at = ? WHERE quote_id = ?",
    ).run(updatedAt, quoteId);

    const reservationId = createSandboxId('RES');
    db.prepare(`
      INSERT INTO reservations (
        reservation_id, quote_id, participant_id, guest_name, room_type_id,
        room_name, check_in, check_out, nights, guests, include_breakfast,
        nightly_rate_usd, room_subtotal_usd, breakfast_subtotal_usd, tax_percent,
        tax_usd, total_usd, cancellation_policy, confirmation_id, idempotency_key,
        cancellation_confirmation_id, status, created_at, cancelled_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 'confirmed', ?, NULL, ?)
    `).run(
      reservationId,
      quoteId,
      participantId,
      guestName,
      room.id,
      room.name,
      quoteRow.check_in,
      quoteRow.check_out,
      quoteRow.nights,
      quoteRow.guests,
      quoteRow.include_breakfast,
      quoteRow.nightly_rate_usd,
      quoteRow.room_subtotal_usd,
      quoteRow.breakfast_subtotal_usd,
      quoteRow.tax_percent,
      quoteRow.tax_usd,
      quoteRow.total_usd,
      quoteRow.cancellation_policy,
      confirmationId,
      idempotencyKey,
      updatedAt,
      updatedAt,
    );

    const inserted = db
      .prepare('SELECT * FROM reservations WHERE reservation_id = ?')
      .get(reservationId) as unknown as ReservationRow;

    return {
      ok: true,
      status: 'confirmed',
      idempotentReplay: false,
      reservation: mapReservationRow(inserted),
      source: SANDBOX_SOURCE,
      sandboxLabel: SANDBOX_LABEL,
      updatedAt,
    };
  });
}

/**
 * Retrieve a sandbox reservation strictly scoped to its owning participantId.
 */
export function getReservation(params: {
  participantId: string;
  reservationId: string;
  now?: Date;
}): GetReservationResult {
  const now = params.now ?? new Date();
  const participantId = requireNonEmptyString(
    params.participantId,
    'participantId',
  );
  const reservationId = requireNonEmptyString(
    params.reservationId,
    'reservationId',
  );

  const db = ensureHotelStoreReady(now);
  const row = db
    .prepare('SELECT * FROM reservations WHERE reservation_id = ?')
    .get(reservationId) as ReservationRow | undefined;

  if (!row) {
    throw new HotelStoreError(
      404,
      'reservation_not_found',
      `Reservation ${reservationId} was not found.`,
    );
  }
  if (row.participant_id !== participantId) {
    throw new HotelStoreError(
      403,
      'forbidden',
      'You are not authorized to access this reservation.',
    );
  }

  return {
    ok: true,
    status: row.status,
    reservation: mapReservationRow(row),
    source: SANDBOX_SOURCE,
    sandboxLabel: SANDBOX_LABEL,
    updatedAt: now.toISOString(),
  };
}

/**
 * Cancel a confirmed sandbox reservation once and restore nightly inventory atomically.
 */
export function cancelReservation(params: {
  participantId: string;
  reservationId: string;
  confirmationId: string;
  now?: Date;
}): CancelReservationResult {
  const now = params.now ?? new Date();
  const participantId = requireNonEmptyString(
    params.participantId,
    'participantId',
  );
  const reservationId = requireNonEmptyString(
    params.reservationId,
    'reservationId',
  );
  const confirmationId = requireNonEmptyString(
    params.confirmationId,
    'confirmationId',
  );

  const db = ensureHotelStoreReady(now);

  return withImmediateTransaction(db, () => {
    const updatedAt = now.toISOString();
    const row = db
      .prepare('SELECT * FROM reservations WHERE reservation_id = ?')
      .get(reservationId) as ReservationRow | undefined;

    if (!row) {
      throw new HotelStoreError(
        404,
        'reservation_not_found',
        `Reservation ${reservationId} was not found.`,
      );
    }
    if (row.participant_id !== participantId) {
      throw new HotelStoreError(
        403,
        'forbidden',
        'You are not authorized to cancel this reservation.',
      );
    }

    if (row.status === 'cancelled') {
      return {
        ok: true,
        status: 'cancelled',
        idempotentReplay: true,
        inventoryRestored: false,
        message: `Sandbox reservation ${reservationId} was already cancelled; room counts were not restored twice.`,
        reservation: mapReservationRow(row),
        source: SANDBOX_SOURCE,
        sandboxLabel: SANDBOX_LABEL,
        updatedAt,
      };
    }

    const { nightDates } = validateStayRange(row.check_in, row.check_out, now);
    const restoreStmt = db.prepare(`
      UPDATE room_inventory
      SET remaining_rooms = MIN(total_rooms, remaining_rooms + 1)
      WHERE room_type_id = ? AND night_date = ?
    `);
    for (const nightDate of nightDates) {
      restoreStmt.run(row.room_type_id, nightDate);
    }

    db.prepare(`
      UPDATE reservations
      SET status = 'cancelled',
          cancelled_at = ?,
          cancellation_confirmation_id = ?,
          updated_at = ?
      WHERE reservation_id = ?
    `).run(updatedAt, confirmationId, updatedAt, reservationId);

    const updated = db
      .prepare('SELECT * FROM reservations WHERE reservation_id = ?')
      .get(reservationId) as unknown as ReservationRow;

    return {
      ok: true,
      status: 'cancelled',
      idempotentReplay: false,
      inventoryRestored: true,
      message: `Sandbox reservation ${reservationId} cancelled and simulated room inventory restored.`,
      reservation: mapReservationRow(updated),
      source: SANDBOX_SOURCE,
      sandboxLabel: SANDBOX_LABEL,
      updatedAt,
    };
  });
}

/**
 * List reservations owned by the given participant, newest first.
 */
export function listParticipantReservations(
  participantId: string,
  now = new Date(),
): SandboxReservation[] {
  const normalized = requireNonEmptyString(participantId, 'participantId');
  const db = ensureHotelStoreReady(now);
  const rows = db
    .prepare(
      'SELECT * FROM reservations WHERE participant_id = ? ORDER BY created_at DESC',
    )
    .all(normalized) as unknown as ReservationRow[];
  return rows.map(mapReservationRow);
}

/**
 * Return the full hotel workspace snapshot scoped to participantId for UI hydration.
 */
export function getWorkspaceSnapshot(params: {
  participantId: string;
  checkIn?: string;
  checkOut?: string;
  guests?: number;
  elevatorPreference?: ElevatorPreference;
  reservationId?: string;
  now?: Date;
}) {
  const now = params.now ?? new Date();
  const participantId = requireNonEmptyString(
    params.participantId,
    'participantId',
  );
  const db = ensureHotelStoreReady(now);
  const knowledge = getScenarioKnowledge(now);
  const dates = getDemoDates(SCENARIO_KNOWLEDGE.timeZone, now);

  const checkIn = params.checkIn?.trim() || dates[0];
  const checkOut = params.checkOut?.trim() || dates[2];
  const guests =
    typeof params.guests === 'number' && Number.isInteger(params.guests)
      ? params.guests
      : 2;
  const elevatorPreference: ElevatorPreference =
    params.elevatorPreference === 'near' || params.elevatorPreference === 'away'
      ? params.elevatorPreference
      : 'any';

  let availability: FindRoomsResult | null = null;
  let availabilityError: string | null = null;
  try {
    availability = findRooms({
      checkIn,
      checkOut,
      guests,
      elevatorPreference,
      now,
    });
  } catch (error) {
    availabilityError =
      error instanceof Error ? error.message : 'Invalid stay query.';
  }

  let lookedUpReservation: SandboxReservation | null = null;
  if (params.reservationId?.trim()) {
    lookedUpReservation = getReservation({
      participantId,
      reservationId: params.reservationId.trim(),
      now,
    }).reservation;
  }

  // Also include the latest active (non-expired, unconfirmed) quote for this participant if any.
  const activeQuoteRow = db
    .prepare(
      `SELECT * FROM quotes
       WHERE participant_id = ? AND status = 'active'
       ORDER BY version DESC LIMIT 1`,
    )
    .get(participantId) as QuoteRow | undefined;
  let latestQuote: SandboxQuote | null = null;
  if (activeQuoteRow) {
    let remainingForQuote = 0;
    try {
      const { nightDates } = validateStayRange(
        activeQuoteRow.check_in,
        activeQuoteRow.check_out,
        now,
      );
      remainingForQuote = queryMinRemainingForRoom(
        db,
        activeQuoteRow.room_type_id,
        nightDates,
      );
    } catch {
      remainingForQuote = 0;
    }
    latestQuote = mapQuoteRow(activeQuoteRow, now, remainingForQuote);
  }

  return {
    ok: true,
    source: SANDBOX_SOURCE,
    sandboxLabel: SANDBOX_LABEL,
    updatedAt: now.toISOString(),
    participantId,
    hotel: {
      name: knowledge.hotel,
      location: knowledge.location,
      address: knowledge.address,
      timeZone: knowledge.timeZone,
      checkIn: knowledge.checkIn,
      checkOut: knowledge.checkOut,
      breakfast: knowledge.breakfast,
      smokingPolicy: knowledge.smokingPolicy,
      occupancyPolicy: knowledge.occupancyPolicy,
      extraBeds: knowledge.extraBeds,
      cribPolicy: knowledge.cribPolicy,
      taxPercent: knowledge.demoPricing.taxPercent,
    },
    stayWindow: knowledge.demoStayWindow,
    query: { checkIn, checkOut, guests, elevatorPreference },
    availability,
    availabilityError,
    latestQuote,
    reservations: listParticipantReservations(participantId, now),
    lookedUpReservation,
  };
}
