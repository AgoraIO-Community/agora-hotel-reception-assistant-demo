import type { LlmTool } from 'agora-agents';
import { editableFields, preferences } from './hotel/model';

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
      'resolve_stay_date',
      'Required before suggesting a date for a bare weekday, including a weekday with a length of stay. Copy the original date phrase. Ask the returned clarification verbatim and wait for a selection. If the result says the date is outside the rolling booking window, ask for a different date inside that window and do not repeat the same date. For a first/second choice, use the corresponding ISO date from choices.',
      { expression: text('Copy the date phrase the guest actually said, including both weekday and date if supplied. Examples: Saturday, next Monday, Monday December 11, 2026-12-14.') },
    ),
    tool(
      'find_rooms',
      'Search every occupied Sandbox night. Use the requested room name as the preference when given. Use revise_stay for changes to an open quote. Returns up to two eligible offers. Only sold_out establishes a sellout. If the result says a date is outside the rolling booking window, explain that reason and ask for a different date. Do not repeat the same date confirmation. On an error or missing result, say you could not check availability.',
      {
        checkIn: text('Guest’s check-in date phrase. Preserve their weekday and any explicit date together.'),
        checkOut: text('Exclusive checkout: copy the stated date, weekday, or length such as "2 nights". Use a date from context if the guest confirmed the week. Otherwise ask which occurrence the guest means. Never calculate checkout yourself.'),
        party: {
          type: 'string',
          pattern: '^\\s*[1-9]\\d?(?:\\+\\d{1,2})?(?:\\s*,\\s*[1-9]\\d?(?:\\+\\d{1,2})?){0,3}\\s*$',
          description: 'One entry per room. For adults only, use "2" or "2+0" for two adults. For children, use adults+children, e.g. "2+1". Count infants.',
        },
        preference: { type: 'string', enum: [...preferences] },
      },
    ),
    tool(
      'revise_stay',
      'Start a requested change to the current unsaved stay immediately, including ambiguous dates. On clarification ask the returned question, then call again with the returned revision and the guest’s answer. If they choose the first or second date, use the corresponding ISO date from desk.pendingChange.choices. Read the replacement quote and ask for fresh consent.',
      {
        revision: text('Exact current desk.revision'),
        field: {type: 'string', enum: [...editableFields], description: 'Use date when the guest requests a date change but the affected date is unclear.'},
        previousChange: { type:'string', enum:['keep','replace'], description:'Use keep for an additional change or clarification. Use replace when the guest corrects or withdraws the previous request, for example “I meant arrival instead of checkout”.' },
        value: text('New date phrase, night count such as "2 nights", room allocation, or listed preference for this field.'),
      },
    ),
    tool(
      'quote_room',
      'Request a quote for a returned offer. On quoted, speak only the exact summary through its final question.',
      { offerId: text('Exact desk.offers[].id') },
    ),
    tool('confirm_spoken_booking', 'When the guest accepts a reviewed quote or speaks its booking command, request verification of the real guest reply. Only saved means booked. For clarification, speak the returned instruction and wait.', {}),
    tool('view_stay', 'Required after a complaint or unclear reply. Recover the current stay after corrections, conflicts or reconnects. If quoted, ask the exact summary as the only question. If saved, read back the receipt.', {}),
    tool('discard_stay', 'Abandon the current unsaved draft at the guest’s request. A saved reservation remains retrievable.',
      {revision:text('Exact current desk.revision')}),
    tool(
      'get_reservation',
      'Read back the saved Sandbox reservation for this guest after uncertain confirmation.',
      { reference: text('The guest’s SB- reference or the exact confirmationId from the current quote') },
    ),
  ];
}
