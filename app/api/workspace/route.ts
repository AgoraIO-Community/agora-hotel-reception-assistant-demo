import { NextRequest, NextResponse } from 'next/server';
import { getWorkspaceSession, readWorkspaceParticipant } from '@/lib/workspace-session';
import {
  HotelStoreError,
  cancelReservation,
  findRooms,
  getReservation,
  getWorkspaceSnapshot,
  quoteRoom,
  reserveRoom,
  type ElevatorPreference,
} from '@/lib/hotel-store';

function parseOptionalElevator(value: unknown): ElevatorPreference {
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (normalized === 'near' || normalized === 'away') return normalized;
  }
  return 'any';
}

function parseOptionalInt(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isInteger(value)) return value;
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value.trim());
    if (Number.isInteger(parsed)) return parsed;
  }
  return undefined;
}

export function HEAD(request: NextRequest) {
  return getWorkspaceSession(request).respond(new NextResponse(null, { status: 204 }));
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const session = getWorkspaceSession(request);
    const { participantId } = session;

    const guests = parseOptionalInt(searchParams.get('guests'));
    const snapshot = getWorkspaceSnapshot({
      participantId,
      checkIn: searchParams.get('checkIn') ?? undefined,
      checkOut: searchParams.get('checkOut') ?? undefined,
      guests,
      elevatorPreference: parseOptionalElevator(
        searchParams.get('elevatorPreference'),
      ),
      reservationId: searchParams.get('reservationId') ?? undefined,
    });

    return session.respond(NextResponse.json(snapshot));
  } catch (error) {
    if (error instanceof HotelStoreError) {
      return NextResponse.json(
        { ok: false, code: error.code, error: error.message },
        { status: error.statusCode },
      );
    }
    console.error('GET /api/workspace error:', error);
    return NextResponse.json(
      { ok: false, error: 'Failed to load workspace state' },
      { status: 500 },
    );
  }
}

export async function POST(request: NextRequest) {
  const origin = request.headers.get('origin');
  // Next normalizes loopback IPs to localhost; preserve the browser's exact Host and port.
  const host = request.headers.get('host');
  const port = request.nextUrl.port ? ':' + request.nextUrl.port : '';
  const normalizedLoopback = request.nextUrl.hostname === 'localhost' &&
    (host === '127.0.0.1' + port || host === '[::1]' + port);
  const expectedOrigin = normalizedLoopback ? request.nextUrl.protocol + '//' + host : request.nextUrl.origin;
  if (origin && origin !== expectedOrigin) {
    return NextResponse.json({ ok: false, error: 'Invalid workspace origin.' }, { status: 403 });
  }
  const participantId = readWorkspaceParticipant(request);
  if (!participantId) {
    return NextResponse.json(
      { ok: false, error: 'Load the sandbox workspace before submitting.' },
      { status: 401 },
    );
  }

  let body: Record<string, unknown>;
  try {
    const parsed = await request.json();
    body =
      parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Request body must be valid JSON.' },
      { status: 400 },
    );
  }

  try {

    const action = typeof body.action === 'string' ? body.action.trim() : '';
    let result: unknown;

    switch (action) {
      case 'find_rooms': {
        result = findRooms({
          checkIn: String(body.checkIn ?? ''),
          checkOut: String(body.checkOut ?? ''),
          guests: parseOptionalInt(body.guests) ?? 0,
          elevatorPreference: parseOptionalElevator(body.elevatorPreference),
        });
        break;
      }
      case 'quote_room': {
        result = quoteRoom({
          participantId,
          roomTypeId: String(body.roomTypeId ?? ''),
          checkIn: String(body.checkIn ?? ''),
          checkOut: String(body.checkOut ?? ''),
          guests: parseOptionalInt(body.guests) ?? 0,
          includeBreakfast: Boolean(body.includeBreakfast),
          ttlMs:
            typeof body.ttlMs === 'number' && Number.isFinite(body.ttlMs)
              ? body.ttlMs
              : undefined,
        });
        break;
      }
      case 'reserve_room': {
        result = reserveRoom({
          participantId,
          quoteId: String(body.quoteId ?? ''),
          guestName: String(body.guestName ?? ''),
          confirmationId: String(body.confirmationId ?? ''),
          idempotencyKey: String(body.idempotencyKey ?? ''),
        });
        break;
      }
      case 'get_reservation': {
        result = getReservation({
          participantId,
          reservationId: String(body.reservationId ?? ''),
        });
        break;
      }
      case 'cancel_reservation': {
        result = cancelReservation({
          participantId,
          reservationId: String(body.reservationId ?? ''),
          confirmationId: String(body.confirmationId ?? ''),
        });
        break;
      }
      default:
        throw new HotelStoreError(
          400,
          'invalid_action',
          'Unsupported workspace action.',
        );
    }

    const snapshot = getWorkspaceSnapshot({
      participantId,
      checkIn: typeof body.checkIn === 'string' ? body.checkIn : undefined,
      checkOut: typeof body.checkOut === 'string' ? body.checkOut : undefined,
      guests: parseOptionalInt(body.guests),
      elevatorPreference: parseOptionalElevator(body.elevatorPreference),
    });

    return NextResponse.json({
      ...(result as Record<string, unknown>),
      snapshot,
    });
  } catch (error) {
    if (error instanceof HotelStoreError) {
      return NextResponse.json(
        { ok: false, code: error.code, error: error.message },
        { status: error.statusCode },
      );
    }
    console.error('POST /api/workspace error:', error);
    return NextResponse.json(
      { ok: false, error: 'Failed to execute workspace action' },
      { status: 500 },
    );
  }
}
