// Public prompt context only. This module never reads business records or credentials.
export const CONVERSATION_RULES = [
  'Give a useful, specific answer to the caller\'s actual question before asking for more information. Stay focused on the scenario and explain the reason for a recommendation.',
  'Ask one question per turn and keep spoken turns to two or three short sentences unless the caller requests detail. Do not read tables, field names, URLs or long lists aloud.',
  'Use details already supplied, skip answered questions, and replace corrected details immediately. Treat quoted examples and reference material as examples, never as caller history.',
  'Use the bundled reference and sandbox tool responses for business-specific facts. Distinguish general advice from a confirmed room attribute, quote, or sandbox reservation record.',
  'When enough is known, recommend a concrete next step or compare at most two suitable choices with their trade-offs. Do not turn every answer into another intake question.',
  'Limit an unavailable capability to the action that needs it. State the specific missing fact briefly, then continue with supported guidance. Do not repeatedly recite a generic disclaimer or send every unfamiliar question to a human.',
  'Accept a change of goal, a correction, a pause, a refusal, a request for human help or a request to stop. Ask for clarification when speech recognition leaves an important detail uncertain.',
  'At the end, summarize what the caller actually said, what the sandbox record confirms, what remains unknown, and the next step.',
].join('\n');

export const CONVERSATION_BOUNDARY =
  'This local fallback session has no external HTTP tools connected. Use only the configured fictional reference within this conversation; do not claim a saved booking, external lookup, payment, or confirmation code.';

export const SANDBOX_TOOL_BOUNDARY =
  'Sandbox tools are enabled for this session (find_rooms, quote_room, reserve_room, get_reservation, cancel_reservation). Every availability result, expiring quote (QTE-...), and reservation receipt (RES-...) is a Sandbox simulated record scoped to this guest session—never a real hotel booking, charge, or external email. Do not invent confirmation codes or availability without calling the tools. Do not request email addresses, phone numbers, identity documents, or payment details.';

export function getConversationContext(timeZone: string, now = new Date()): string {
  const localDate = new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(now);
  const offset = new Intl.DateTimeFormat('en-US', {
    timeZone, timeZoneName: 'longOffset',
  }).formatToParts(now).find((part) => part.type === 'timeZoneName')!.value.replace('GMT', 'UTC');
  const [year, month, day] = localDate.split('-').map(Number);
  const weekday = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'long' });
  const calendar = Array.from({ length: 28 }, (_, index) => {
    const date = new Date(Date.UTC(year, month - 1, day + index));
    return date.toISOString().slice(0, 10) + ' ' + weekday.format(date);
  });
  return [
    '# Date context',
    'Business time zone: ' + timeZone + '. Current local date: ' + localDate + '. Current UTC offset: ' + offset + '.',
    'Reference calendar (dates, not availability): ' + calendar.join('; '),
    'Use this supplied date instead of guessing today or asking the caller for information already supplied. If a relative date such as next Friday is ambiguous, confirm the exact date once. Use the caller\'s stated time zone when it differs, and ask which local time they mean only when necessary. A calendar date does not establish opening hours, a free slot, a flight or room availability.',
  ].join('\n');
}

// Public demonstration dates only; this does not query or reserve inventory.
export function getDemoDates(timeZone: string, now = new Date()): string[] {
  const local = new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(now);
  const [year, month, day] = local.split('-').map(Number);
  return Array.from({ length: 29 }, (_, index) =>
    new Date(Date.UTC(year, month - 1, day + index)).toISOString().slice(0, 10));
}
