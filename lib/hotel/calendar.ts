import { getDemoDates } from '../prompt-context';
import { SCENARIO_KNOWLEDGE } from '../scenario-knowledge';

const weekdayFormat = new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone: 'UTC' });
const monthFormat = new Intl.DateTimeFormat('en-US', { month: 'long', timeZone: 'UTC' });
const spokenFormat = new Intl.DateTimeFormat('en-US', { dateStyle: 'full', timeZone: 'UTC' });

type Day = {
  iso: string;
  weekday: string;
  month: string;
  day: number;
  year: number;
  spoken: string;
};

const monthNumbers = new Map([
  ['january', 1], ['february', 2], ['march', 3], ['april', 4],
  ['may', 5], ['june', 6], ['july', 7], ['august', 8],
  ['september', 9], ['october', 10], ['november', 11], ['december', 12],
]);
const numberWords = new Map([
  ['zero', 0], ['one', 1], ['two', 2], ['three', 3], ['four', 4],
  ['five', 5], ['six', 6], ['seven', 7], ['eight', 8], ['nine', 9],
  ['ten', 10], ['eleven', 11], ['twelve', 12], ['thirteen', 13],
  ['fourteen', 14], ['fifteen', 15], ['sixteen', 16], ['seventeen', 17],
  ['eighteen', 18], ['nineteen', 19], ['twenty', 20], ['thirty', 30],
  ['forty', 40], ['fifty', 50], ['sixty', 60], ['seventy', 70],
  ['eighty', 80], ['ninety', 90],
]);
const ordinalWords = new Map([
  ['first', 1], ['second', 2], ['third', 3], ['fourth', 4], ['fifth', 5],
  ['sixth', 6], ['seventh', 7], ['eighth', 8], ['ninth', 9], ['tenth', 10],
  ['eleventh', 11], ['twelfth', 12], ['thirteenth', 13], ['fourteenth', 14],
  ['fifteenth', 15], ['sixteenth', 16], ['seventeenth', 17],
  ['eighteenth', 18], ['nineteenth', 19], ['twentieth', 20],
  ['thirtieth', 30],
]);
const weekdays = new Set([
  'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday',
]);

function dayFromIso(iso: string): Day {
  const date = new Date(iso + 'T00:00:00Z');
  return {
    iso,
    weekday: weekdayFormat.format(date).toLowerCase(),
    month: monthFormat.format(date).toLowerCase(),
    day: date.getUTCDate(),
    year: date.getUTCFullYear(),
    spoken: spokenFormat.format(date),
  };
}

export function hotelCalendar(now: Date) {
  // Each ISO date is already a Boston calendar day. Format it in UTC so DST cannot shift it.
  return getDemoDates(SCENARIO_KNOWLEDGE.timeZone, now).map(dayFromIso);
}
export type DateQuestion = { clarification: string; choices?: string[] };
type Resolution = { day: Day } | DateQuestion;

function normalizeDatePhrase(input: string) {
  return input.toLowerCase()
    .replace(/[.,]/g, ' ')
    .replace(/(\d)(st|nd|rd|th)\b/g, '$1')
    .replace(/[\-/]/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function parseNumberWords(tokens: string[]) {
  let total = 0;
  let current = 0;
  for (const token of tokens) {
    if (token === 'hundred') {
      current = Math.max(current, 1) * 100;
    } else if (token === 'thousand') {
      total += Math.max(current, 1) * 1000;
      current = 0;
    } else {
      const value = numberWords.get(token);
      if (value === undefined) return;
      current += value;
    }
  }
  return total + current;
}

function parseYear(tokens: string[]) {
  if (tokens.length === 1 && /^\d{4}$/.test(tokens[0])) return Number(tokens[0]);
  if (tokens[0] === 'twenty') {
    const suffix = parseNumberWords(tokens.slice(1));
    if (suffix !== undefined && suffix >= 0 && suffix <= 99) return 2000 + suffix;
  }
  const value = parseNumberWords(tokens);
  return value !== undefined && value >= 1000 && value <= 9999 ? value : undefined;
}

function parseDay(tokens: string[]) {
  if (!tokens.length) return;
  const ordinal = ordinalWords.get(tokens[0]);
  if (ordinal !== undefined) return { value: ordinal, consumed: 1 };
  if (/^\d{1,2}$/.test(tokens[0])) return { value: Number(tokens[0]), consumed: 1 };
  const first = numberWords.get(tokens[0]);
  if (first === undefined) return;
  if (first >= 20 && first < 40 && tokens[1]) {
    const second = ordinalWords.get(tokens[1]) ?? numberWords.get(tokens[1]);
    if (second !== undefined && second < 10) return { value: first + second, consumed: 2 };
  }
  if (first <= 31) return { value: first, consumed: 1 };
}

function validDay(year: number, month: number, day: number) {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day)
    return;
  return dayFromIso(date.toISOString().slice(0, 10));
}

function parseExplicitDate(phrase: string) {
  const tokens = phrase.split(' ');
  const weekday = tokens.find(token => weekdays.has(token));
  const numeric = /^(\d{4}) (\d{1,2}) (\d{1,2})$/.exec(phrase);
  if (numeric) {
    const day = validDay(Number(numeric[1]), Number(numeric[2]), Number(numeric[3]));
    return day ? { day, weekday } : undefined;
  }
  const monthIndex = tokens.findIndex(token => monthNumbers.has(token));
  if (monthIndex < 0) return;
  const beforeMonth = tokens.slice(0, monthIndex).filter(token => token !== 'the' && !weekdays.has(token));
  const afterMonth = tokens.slice(monthIndex + 1).filter(token => token !== 'the');
  const parsedDay = parseDay(afterMonth);
  if (!parsedDay) return;
  const year = parseYear([...beforeMonth, ...afterMonth.slice(parsedDay.consumed)]);
  if (year === undefined) return;
  const day = validDay(year, monthNumbers.get(tokens[monthIndex])!, parsedDay.value);
  return day ? { day, weekday } : undefined;
}

export function resolveHotelDate(input: unknown, calendar: Day[], after?: Day): Resolution {
  const unclear = { clarification: 'Please confirm the month and day of the intended date in Boston.' };
  if (typeof input !== 'string' || input.length > 100) return unclear;
  const phrase = normalizeDatePhrase(input);
  const offset = ['today', 'tomorrow', 'the day after tomorrow'].indexOf(phrase);
  if (offset >= 0) return { day: calendar[offset] };

  // Normalize "Saturday next week" and "this Saturday" to an explicit calendar week.
  const qualified = phrase.replace(/^(\w+) (this|next) week$/, '$2 week $1')
    .replace(/^this (\w+)$/, 'this week $1');
  const weekAndDay = /^(this|next) week(?:'s)? (\w+)$/.exec(qualified);
  if (weekAndDay) {
    const [, week, weekday] = weekAndDay;
    const today = new Date(calendar[0].iso + 'T00:00:00Z').getUTCDay();
    const start = (week === 'next' ? 7 : 0) - (today + 6) % 7;
    const match = calendar.find((day, i) =>
      i >= start && i < start + 7 && (weekday === day.weekday || weekday === day.weekday.slice(0, 3)));
    return match ? { day: match } : unclear;
  }

  const explicit = parseExplicitDate(phrase);
  if (explicit) {
    if (explicit.weekday && explicit.weekday !== explicit.day.weekday) {
      const statedWeekday = explicit.weekday[0].toUpperCase() + explicit.weekday.slice(1);
      return {
        clarification: 'That date is ' + explicit.day.spoken + ', not ' + statedWeekday +
          ', and it is outside the rolling 28-day booking window. The demo accepts dates from ' +
          calendar[0].spoken + ' through ' + calendar.at(-1)!.spoken + '. Choose a date within that window.',
      };
    }
    const match = calendar.find(day => day.iso === explicit.day.iso);
    if (!match) {
      return {
        clarification: 'That date is outside the rolling 28-day booking window. The demo accepts dates from ' +
          calendar[0].spoken + ' through ' + calendar.at(-1)!.spoken + '. Choose a date within that window.',
      };
    }
    return { day: match };
  }

  const parts = phrase.split(' ');
  const namesDay = (name: string, day: Day) =>
    name === day.weekday || name === day.weekday.slice(0, 3);
  const firstIsWeekday = calendar.some(day => namesDay(parts[0], day));
  const name = firstIsWeekday ? parts[0] : parts[parts.length - 1];
  const occurrence = calendar.find(day => namesDay(name, day));
  if (occurrence) {
    if (parts.length === 1 || phrase === 'next ' + name) {
      const start = after ? calendar.indexOf(after) + 1 : Number(phrase.startsWith('next '));
      const end = after ? start + 14 : calendar.length;
      const options = calendar.slice(start, end).filter(day => namesDay(name, day)).slice(0, 2);
      if (!options.length) return unclear;
      return { clarification: 'Do you mean ' + options.map(day => day.spoken).join(' or ') + '?', choices: options.map(day => day.iso) };
    }
    if (firstIsWeekday) parts.shift();
    else parts.pop();
  }
  const absolute = parts.join(' ');
  const day = calendar.find(candidate => {
    if (absolute === candidate.iso) return true;
    return [candidate.month, candidate.month.slice(0, 3)].some(month => {
      const monthDay = month + ' ' + candidate.day;
      return absolute === monthDay || absolute === monthDay + ' ' + candidate.year;
    });
  });
  if (!day) return unclear;
  if (occurrence && occurrence.weekday !== day.weekday) {
    return { clarification: 'The calendar shows ' + day.spoken + '. Ask whether the guest meant that date or ' + occurrence.spoken.split(',')[0] + '.' };
  }
  return { day };
}

const nightCounts = [
  'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven',
  'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen',
];

export function resolveCheckout(input: unknown, calendar: Day[], arrival: Day): Resolution {
  const duration = typeof input === 'string' && /^(\d+|[a-z]+)\s+nights?$/i.exec(input.trim());
  if (!duration) return resolveHotelDate(input, calendar, arrival);
  const amount = duration[1].toLowerCase();
  const nights = /^\d+$/.test(amount) ? Number(amount) : nightCounts.indexOf(amount);
  const day = calendar[calendar.indexOf(arrival) + nights];
  if (nights < 1 || nights > 14 || !day) {
    return { clarification: 'Choose 1–14 nights with checkout inside the booking window.' };
  }
  return { day };
}
