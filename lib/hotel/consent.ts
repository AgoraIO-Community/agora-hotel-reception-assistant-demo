import { money, type Desk, type Stay } from './model';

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

function words(text: string) {
  return text.toLowerCase().replace(/[.,?!]/g, '').trim().replace(/\s+/g, ' ');
}

function expresslyBooks(answer: string) {
  return /^(?:yes )?(?:please )?book (?:this|the) (?:stay|room|reservation)(?: please)?$/.test(answer);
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
    (expresslyBooks(proof.answer.text) || /^(yes|yes please|book \d{4})$/.test(proof.answer.text));
}

export type HistoryMessage = {
  role?: string; content?: string; speech_start_ms?: number; speech_end_ms?: number;
};

function spokenWords(text: string) {
  const digits = ['zero','one','two','three','four','five','six','seven','eight','nine'];
  return words(text).replace(/\b(zero|one|two|three|four|five|six|seven|eight|nine)\b/g,
    word => String(digits.indexOf(word))).replace(/(\d)\s+(?=\d)/g,'$1');
}

// Use only consecutive, completed turns read from the running session by the server.
export function consentFromHistory(history: HistoryMessage[], session: string, desk: Desk): BookingConsent | undefined {
  const quote = desk.quote;
  if (!quote?.reviewQuestion || !quote.voiceCode || desk.reference) return;
  const index = history.findLastIndex(m => m.role === 'user');
  if (index < 1) return;
  const user = history[index], agent = history[index-1];
  if (agent.role !== 'assistant' || !agent.content || !user.content ||
      !agent.speech_start_ms || !agent.speech_end_ms || !user.speech_start_ms || !user.speech_end_ms ||
      agent.speech_start_ms < desk.updatedAt || user.speech_start_ms < agent.speech_start_ms ||
      user.speech_end_ms < user.speech_start_ms) return;
  const answer = spokenWords(user.content);
  const codeCommand = 'book ' + quote.voiceCode;
  const question = spokenWords(agent.content);
  const marker = 'confirm booking ' + quote.voiceCode;
  const finalQuestion = agent.content.trim().split(/[.!?]/).filter(part => part.trim()).at(-1) ?? '';
  const finishedQuestion = user.speech_start_ms >= agent.speech_end_ms && spokenWords(finalQuestion) === marker;
  const mentionsReference = question.split(/[^a-z0-9]+/).includes(quote.voiceCode);
  // A direct, quote-specific instruction may interrupt playback. A plain "yes" must follow the question.
  if (!(mentionsReference && (answer === codeCommand || expresslyBooks(answer))) &&
      !(finishedQuestion && /^(yes|yes please)$/.test(answer))) return;
  return {
    method:'voice', session, quoteId:quote.id,
    review:{id:'assistant-'+agent.speech_start_ms, at:agent.speech_start_ms},
    answer:{id:'user-'+user.speech_start_ms, at:user.speech_end_ms, text:answer},
  };
}
