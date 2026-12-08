import type { LlmTool } from 'agora-agents';
import { SCENARIO_KNOWLEDGE } from './scenario-knowledge';
import { signDemoSession } from './session-auth';

export interface ScenarioToolOptions {
  baseUrl?: string;
  channelName?: string;
  requesterId?: string;
  secret?: string;
}

const ROOM_TYPE_IDS = SCENARIO_KNOWLEDGE.roomTypes.map((room) => room.id);

function createPostTool(params: {
  baseUrl: string;
  sessionToken: string;
  name: string;
  description: string;
  properties: Record<string, unknown>;
  required: string[];
  bodyArgs: Record<string, string>;
}): LlmTool {
  return {
    type: 'function',
    execution: { mode: 'sync' },
    function: {
      name: params.name,
      description: params.description,
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: params.properties,
        required: params.required,
      },
    },
    server: {
      method: 'POST',
      url: `${params.baseUrl}/api/tools/${params.name}`,
      headers: {
        'Content-Type': 'application/json',
        'X-Demo-Session': params.sessionToken,
      },
      timeout_ms: 10000,
      body: {
        toolCallId: '{{tool_call_id}}',
        ...params.bodyArgs,
      },
    },
  };
}

/**
 * Return synchronous Agora HTTP tools for hotel room search, quoting, booking, lookup, and cancellation.
 * Returns [] when no HTTPS baseUrl or session identity is supplied (conversation-only fallback).
 */
export function getScenarioTools(options?: ScenarioToolOptions): LlmTool[] {
  const baseUrl = options?.baseUrl?.trim();
  const channelName = options?.channelName?.trim();
  const requesterId = options?.requesterId?.trim();

  if (
    !baseUrl ||
    !baseUrl.startsWith('https://') ||
    !channelName ||
    !requesterId
  ) {
    return [];
  }

  const cleanBaseUrl = baseUrl.replace(/\/+$/, '');
  const sessionToken = signDemoSession({
    channelName,
    participantId: requesterId,
    secret: options?.secret,
  });

  return [
    createPostTool({
      baseUrl: cleanBaseUrl,
      sessionToken,
      name: 'find_rooms',
      description:
        'Check sandbox nightly room availability and return eligible offers (highlighting the top 2 for concise comparison) plus sold-out rooms for the requested stay dates and guest count.',
      properties: {
        checkIn: {
          type: 'string',
          description: 'Check-in date in YYYY-MM-DD format.',
        },
        checkOut: {
          type: 'string',
          description: 'Check-out date in YYYY-MM-DD format (1 to 14 nights after check-in).',
        },
        guests: {
          type: 'integer',
          minimum: 1,
          maximum: 4,
          description: 'Total guests including adults, children, and infants.',
        },
        elevatorPreference: {
          type: 'string',
          enum: ['any', 'near', 'away'],
          description: 'Optional elevator proximity preference.',
        },
      },
      required: ['checkIn', 'checkOut', 'guests'],
      bodyArgs: {
        checkIn: '{{args.checkIn}}',
        checkOut: '{{args.checkOut}}',
        guests: '{{args.guests}}',
        elevatorPreference: '{{args.elevatorPreference}}',
      },
    }),
    createPostTool({
      baseUrl: cleanBaseUrl,
      sessionToken,
      name: 'quote_room',
      description:
        'Create a persisted, versioned sandbox quote with itemized USD breakdown (nights x rate, optional breakfast, 10% tax), cancellation terms, and a 5-minute expiry timestamp.',
      properties: {
        roomTypeId: {
          type: 'string',
          enum: ROOM_TYPE_IDS,
          description: 'Configured hotel room type identifier.',
        },
        checkIn: {
          type: 'string',
          description: 'Check-in date in YYYY-MM-DD format.',
        },
        checkOut: {
          type: 'string',
          description: 'Check-out date in YYYY-MM-DD format.',
        },
        guests: {
          type: 'integer',
          minimum: 1,
          maximum: 4,
          description: 'Total guests staying in the room.',
        },
        includeBreakfast: {
          type: 'boolean',
          description: 'Whether to include optional Riverside restaurant breakfast (USD 20 per guest per night).',
        },
      },
      required: ['roomTypeId', 'checkIn', 'checkOut', 'guests'],
      bodyArgs: {
        roomTypeId: '{{args.roomTypeId}}',
        checkIn: '{{args.checkIn}}',
        checkOut: '{{args.checkOut}}',
        guests: '{{args.guests}}',
        includeBreakfast: '{{args.includeBreakfast}}',
      },
    }),
    createPostTool({
      baseUrl: cleanBaseUrl,
      sessionToken,
      name: 'reserve_room',
      description:
        'Confirm a sandbox reservation from an active quote ONLY after reading back the complete itemized quote and cancellation policy and receiving explicit guest confirmation. Never invent a reservation without calling this tool.',
      properties: {
        quoteId: {
          type: 'string',
          description: 'Active quoteId returned by quote_room.',
        },
        guestName: {
          type: 'string',
          description: 'First name or demo guest label provided by the guest (never ask for email, phone, or payment info).',
        },
        confirmationId: {
          type: 'string',
          description: 'Unique confirmation identifier representing the guest’s explicit confirmation of the current quote.',
        },
        idempotencyKey: {
          type: 'string',
          description: 'Unique idempotency key for safe retry of this confirmation.',
        },
      },
      required: ['quoteId', 'guestName', 'confirmationId', 'idempotencyKey'],
      bodyArgs: {
        quoteId: '{{args.quoteId}}',
        guestName: '{{args.guestName}}',
        confirmationId: '{{args.confirmationId}}',
        idempotencyKey: '{{args.idempotencyKey}}',
      },
    }),
    createPostTool({
      baseUrl: cleanBaseUrl,
      sessionToken,
      name: 'get_reservation',
      description:
        'Look up an existing sandbox reservation receipt by reservationId for the current participant session.',
      properties: {
        reservationId: {
          type: 'string',
          description: 'Sandbox reservation ID (for example RES-...).',
        },
      },
      required: ['reservationId'],
      bodyArgs: {
        reservationId: '{{args.reservationId}}',
      },
    }),
    createPostTool({
      baseUrl: cleanBaseUrl,
      sessionToken,
      name: 'cancel_reservation',
      description:
        'Cancel a confirmed sandbox reservation ONLY after reviewing the sandbox cancellation policy and receiving explicit guest confirmation, restoring nightly room counts once.',
      properties: {
        reservationId: {
          type: 'string',
          description: 'Sandbox reservation ID to cancel.',
        },
        confirmationId: {
          type: 'string',
          description: 'Unique confirmation identifier representing the guest’s explicit cancellation confirmation.',
        },
      },
      required: ['reservationId', 'confirmationId'],
      bodyArgs: {
        reservationId: '{{args.reservationId}}',
        confirmationId: '{{args.confirmationId}}',
      },
    }),
  ];
}
