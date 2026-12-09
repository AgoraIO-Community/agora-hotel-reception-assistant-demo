import { NextRequest, NextResponse } from 'next/server';
import {
  HotelStoreError,
  cancelReservation,
  findRooms,
  getReservation,
  quoteRoom,
  reserveRoom,
  type ElevatorPreference,
} from '@/lib/hotel-store';
import { verifyDemoSession } from '@/lib/session-auth';

function isTemplatePlaceholder(value: unknown): boolean {
  return typeof value === 'string' && /^\{\{.*\}\}$/.test(value.trim());
}

function parseOptionalString(value: unknown): string | undefined {
  if (typeof value !== 'string' || isTemplatePlaceholder(value)) return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function parseRequiredString(value: unknown, fieldName: string): string {
  const parsed = parseOptionalString(value);
  if (!parsed) {
    throw new HotelStoreError(
      400,
      'invalid_request',
      `${fieldName} is required.`,
    );
  }
  return parsed;
}

function parseRequiredInt(value: unknown, fieldName: string): number {
  if (typeof value === 'number' && Number.isInteger(value)) {
    return value;
  }
  if (
    typeof value === 'string' &&
    !isTemplatePlaceholder(value) &&
    value.trim().length > 0
  ) {
    const num = Number(value.trim());
    if (Number.isInteger(num)) {
      return num;
    }
  }
  throw new HotelStoreError(
    400,
    'invalid_request',
    `${fieldName} must be an integer.`,
  );
}

function parseOptionalBoolean(value: unknown): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string' && !isTemplatePlaceholder(value)) {
    if (value.trim().toLowerCase() === 'true') return true;
    if (value.trim().toLowerCase() === 'false') return false;
    throw new HotelStoreError(400, 'invalid_request', 'includeBreakfast must be a boolean.');
  }
  return false;
}

function parseElevatorPreference(value: unknown): ElevatorPreference {
  const parsed = parseOptionalString(value)?.toLowerCase();
  if (parsed === 'near' || parsed === 'away') return parsed;
  return 'any';
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ tool: string }> },
) {
  const claims = verifyDemoSession(request.headers.get('x-demo-session'));
  if (!claims) {
    return NextResponse.json(
      { ok: false, status: 'unauthorized', error: 'Invalid or missing X-Demo-Session.' },
      { status: 401 },
    );
  }

  const { tool } = await context.params;

  let body: Record<string, unknown>;
  try {
    const parsed = await request.json();
    body =
      parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
  } catch {
    return NextResponse.json(
      { ok: false, status: 'invalid_json', error: 'Request body must be valid JSON.' },
      { status: 400 },
    );
  }

  const toolCallId = parseOptionalString(body.toolCallId);
  try {
    const participantId = claims.participantId;

    switch (tool) {
      case 'find_rooms': {
        const result = findRooms({
          checkIn: parseRequiredString(body.checkIn, 'checkIn'),
          checkOut: parseRequiredString(body.checkOut, 'checkOut'),
          guests: parseRequiredInt(body.guests, 'guests'),
          elevatorPreference: parseElevatorPreference(body.elevatorPreference),
        });
        return NextResponse.json({ ...result, toolCallId });
      }

      case 'quote_room': {
        const result = quoteRoom({
          participantId,
          roomTypeId: parseRequiredString(body.roomTypeId, 'roomTypeId'),
          checkIn: parseRequiredString(body.checkIn, 'checkIn'),
          checkOut: parseRequiredString(body.checkOut, 'checkOut'),
          guests: parseRequiredInt(body.guests, 'guests'),
          includeBreakfast: parseOptionalBoolean(body.includeBreakfast),
        });
        return NextResponse.json({ ...result, toolCallId });
      }

      case 'reserve_room': {
        const result = reserveRoom({
          participantId,
          quoteId: parseRequiredString(body.quoteId, 'quoteId'),
          guestName: parseRequiredString(body.guestName, 'guestName'),
          confirmationId: parseRequiredString(
            body.confirmationId,
            'confirmationId',
          ),
          idempotencyKey: parseRequiredString(
            body.idempotencyKey,
            'idempotencyKey',
          ),
        });
        return NextResponse.json({ ...result, toolCallId });
      }

      case 'get_reservation': {
        const result = getReservation({
          participantId,
          reservationId: parseRequiredString(
            body.reservationId,
            'reservationId',
          ),
        });
        return NextResponse.json({ ...result, toolCallId });
      }

      case 'cancel_reservation': {
        const result = cancelReservation({
          participantId,
          reservationId: parseRequiredString(
            body.reservationId,
            'reservationId',
          ),
          confirmationId: parseRequiredString(
            body.confirmationId,
            'confirmationId',
          ),
        });
        return NextResponse.json({ ...result, toolCallId });
      }

      default:
        return NextResponse.json(
          { ok: false, status: 'unknown_tool', error: `Unknown tool: ${tool}` },
          { status: 404 },
        );
    }
  } catch (error) {
    if (error instanceof HotelStoreError) {
      return NextResponse.json(
        { ok: false, status: error.code, error: error.message, toolCallId },
        { status: error.statusCode },
      );
    }
    console.error('Hotel tool execution error:', error);
    return NextResponse.json(
      { ok: false, status: 'internal_error', error: 'Failed to run sandbox tool.' },
      { status: 500 },
    );
  }
}
