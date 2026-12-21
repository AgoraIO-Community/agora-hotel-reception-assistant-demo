import { money, type Desk, type HotelResult, type Stay } from './model';

const spokenDate = new Intl.DateTimeFormat('en-US', {month:'long',day:'numeric',year:'numeric',timeZone:'UTC'});
export function bookingQuestion(stay: Stay, roomName: string, totalCents: number) {
  const date = (iso: string) => spokenDate.format(new Date(iso + 'T00:00:00Z'));
  const count = stay.guests.length;
  return `Shall I book ${count} ${roomName.toLowerCase()}${count > 1 ? 's' : ''} from ${date(stay.checkIn)} to ${date(stay.checkOut)} for ${money(totalCents)}?`;
}

type VoiceTurn = { id: string; at: number };
export type BookingConsent =
  | { method: 'button' }
  | { method: 'voice'; session: string; quoteId: string; review: VoiceTurn; answer: VoiceTurn & {text:string} };

function expresslyBooks(answer: string) {
  return /^(?:yes )?(?:please )?book (?:this|the) (?:stay|room|reservation)(?: please)?$/.test(answer);
}

function expresslyConfirms(answer: string) {
  return /^(?:yes )?i confirm(?: (?:this|the) (?:booking|reservation|stay))?(?: please)?$/.test(answer);
}

function isTurn(value: unknown): value is VoiceTurn {
  if (!value || typeof value !== 'object') return false;
  const turn = value as Partial<VoiceTurn>;
  return typeof turn.id === 'string' && turn.id.length > 0 && turn.id.length <= 120 &&
    typeof turn.at === 'number' && Number.isFinite(turn.at);
}

export function validConsent(value: unknown): value is BookingConsent {
  if (!value || typeof value !== 'object') return false;
  const proof = value as Partial<Extract<BookingConsent, {method: 'voice'}>> | {method: 'button'};
  if (proof.method === 'button') return true;
  if (proof.method !== 'voice' || typeof proof.session !== 'string' || !proof.session || proof.session.length > 120 ||
      typeof proof.quoteId !== 'string' || !isTurn(proof.review) || !isTurn(proof.answer) || typeof proof.answer.text !== 'string') return false;
  return proof.review.id !== proof.answer.id && proof.review.at <= proof.answer.at &&
    (expresslyBooks(proof.answer.text) || expresslyConfirms(proof.answer.text) || /^(yes|yes please|book \d{4})$/.test(proof.answer.text));
}

export type HistoryMessage = {
  role?: string; content?: string; speech_start_ms?: number; speech_end_ms?: number;
};

function completedSpeech(message: HistoryMessage | undefined, earliest: number): message is Required<HistoryMessage> {
  return !!message?.role && !!message.content && !!message.speech_start_ms && !!message.speech_end_ms &&
    message.speech_start_ms >= earliest && message.speech_end_ms >= message.speech_start_ms;
}

function normaliseSpeech(text: string) {
  return text.toLowerCase().replace(/[.,?!\s]+/g, ' ').trim();
}

function naturalNumberWords(value: number): string {
  const ones = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
  const underTwenty = [...ones, 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
  const tens = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
  if (!Number.isInteger(value) || value < 0 || value >= 10_000) return '';
  if (value < 20) return underTwenty[value];
  if (value < 100) return tens[Math.floor(value / 10)] + (value % 10 ? ' ' + ones[value % 10] : '');
  if (value < 1000) return ones[Math.floor(value / 100)] + ' hundred' + (value % 100 ? ' ' + naturalNumberWords(value % 100) : '');
  return naturalNumberWords(Math.floor(value / 1000)) + ' thousand' + (value % 1000 ? ' ' + naturalNumberWords(value % 1000) : '');
}

function naturalNumberForm(text: string) {
  return normaliseSpeech(text).replace(/\band\b/g, ' ').replace(/\s+/g, ' ').trim();
}

function spokenWords(text: string) {
  const digits = ['zero','one','two','three','four','five','six','seven','eight','nine'];
  return normaliseSpeech(text)
    .replace(/\b(zero|one|two|three|four|five|six|seven|eight|nine)\b/g,
      word => String(digits.indexOf(word)))
    .replace(/(\d)\s+(?=\d)/g,'$1');
}

function matchesSpokenCode(text: string, code: string) {
  return spokenWords(text) === code || naturalNumberForm(text) === naturalNumberForm(naturalNumberWords(Number(code)));
}

function bookingCommand(text: string, code: string) {
  const match = /^(?:(?:ok|okay|so|yes|please) )*book (.+?)(?: please)?$/.exec(normaliseSpeech(text));
  return match && matchesSpokenCode(match[1], code) ? 'book ' + code : undefined;
}

function isCurrentBookingQuestion(text: string, code: string) {
  const question = normaliseSpeech(text).replace(/^would you like to /, '');
  const match = /^confirm booking (.+)$/.exec(question);
  return !!match && matchesSpokenCode(match[1], code);
}

function mentionsCode(content: string, code: string) {
  if (spokenWords(content).split(/[^a-z0-9]+/).includes(code)) return true;
  const target = naturalNumberForm(naturalNumberWords(Number(code)));
  return !!target && (' ' + naturalNumberForm(content) + ' ').includes(' ' + target + ' ');
}

function isQuoteClarification(message: HistoryMessage | undefined, quoteId: string) {
  if (message?.role !== 'tool' || !message.content) return false;
  try {
    const result: HotelResult = JSON.parse(message.content);
    return result?.status === 'clarification' && result.desk?.quote?.id === quoteId;
  } catch {
    return false;
  }
}

// Only the latest completed guest reply in the bound call can authorize a booking.
export function consentFromHistory(history: HistoryMessage[], session: string, desk: Desk): BookingConsent | undefined {
  const quote = desk.quote;
  if (!quote?.reviewQuestion || !quote.voiceCode || desk.reference) return;
  const index = history.findLastIndex(m => m.role === 'user');
  if (index < 1) return;
  const user = history[index];
  const agent = history[index - 1];
  if (agent.role !== 'assistant' || !completedSpeech(agent, desk.updatedAt) ||
      !completedSpeech(user, agent.speech_start_ms)) return;

  const reply = spokenWords(user.content);
  // ASR may merge acknowledgments with the command. Match the entire reply so
  // a negation, extra digits or a correction cannot authorize a booking.
  const command = bookingCommand(user.content, quote.voiceCode);
  const interrupted = user.speech_start_ms < agent.speech_end_ms;
  let reviewAt = agent.speech_start_ms;
  if (/^yes( please)?$/.test(reply) || expresslyConfirms(reply)) {
    const last = agent.content.split(/[.!?]/).findLast(part => part.trim());
    if (interrupted || !last) return;
    if (!isCurrentBookingQuestion(last, quote.voiceCode)) return;
  } else {
    const matchesCode = command === 'book ' + quote.voiceCode;
    if (!matchesCode && !expresslyBooks(reply)) return;
    if (!mentionsCode(agent.content, quote.voiceCode)) {
      // Playback history stops where the guest interrupted the retry. Require
      // the same quote's clarification and the preceding spoken code as proof.
      if (!matchesCode || !interrupted || !isQuoteClarification(history[index - 2], quote.id)) return;
      const prior = history.slice(0, index - 2).findLast(m => m.role === 'assistant' && m.content);
      if (!completedSpeech(prior, desk.updatedAt) || prior.speech_end_ms > agent.speech_start_ms ||
          !mentionsCode(prior.content, quote.voiceCode)) return;
      reviewAt = prior.speech_start_ms;
    }
  }
  return {
    method: 'voice', session, quoteId: quote.id,
    review: { id: 'assistant-' + reviewAt, at: reviewAt },
    answer: { id: 'user-' + user.speech_start_ms, at: user.speech_end_ms, text: command ?? reply },
  };
}
