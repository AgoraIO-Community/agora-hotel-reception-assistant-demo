import type { LlmTool } from 'agora-agents';
import { preferences } from './hotel/model';

export function getScenarioTools(delivery?: {
  origin: string;
  ticket: string;
}): LlmTool[] {
  if (!delivery) return [];
  const { origin, ticket } = delivery;
  const text = (description: string) => ({ type: 'string', description });
  function tool(
    name: string,
    description: string,
    properties: Record<string, object>,
  ): LlmTool {
    const keys = Object.keys(properties);
    return {
      type: 'function',
      function: {
        name,
        description,
        parameters: {
          type: 'object',
          additionalProperties: false,
          properties,
          required: keys,
        },
      },
      server: {
        method: 'POST',
        url: origin + '/api/hotel',
        timeout_ms: 18_000,
        headers: {
          Authorization: 'Bearer ' + ticket,
          'Content-Type': 'application/json',
        },
        body: {
          action: name,
          ...Object.fromEntries(
            keys.map((key) => [key, '{{args.' + key + '}}']),
          ),
        },
      },
    };
  }
  return [
    tool(
      'find_rooms',
      'Search every occupied Sandbox night. Re-run after changes. Returns up to two eligible offers.',
      {
        checkIn: text('Boston local YYYY-MM-DD'),
        checkOut: text('Exclusive checkout YYYY-MM-DD'),
        party: text(
          'Adults+children per room, comma separated, e.g. 2+1,1+0. Include infants.',
        ),
        preference: { type: 'string', enum: [...preferences] },
      },
    ),
    tool(
      'quote_room',
      'Request the current itemized quote for a returned offer.',
      { offerId: text('Exact desk.offers[].id') },
    ),
    tool(
      'reserve_room',
      'Only after the guest explicitly confirms the complete current quote. Repeat with the same IDs on authorized retry.',
      {
        quoteId: text('Exact desk.quote.id'),
        confirmationId: text('Exact desk.quote.confirmationId'),
        confirmed: {
          type: 'boolean',
          description: 'True only after explicit consent to this quote.',
        },
      },
    ),
    tool(
      'get_reservation',
      'Read back the saved Sandbox reservation for this guest after uncertain confirmation.',
      { confirmationId: text('Exact confirmationId from the quote') },
    ),
  ];
}
