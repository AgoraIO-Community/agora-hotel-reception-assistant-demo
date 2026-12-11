import { getDemoDates } from '../prompt-context';
import { SCENARIO_KNOWLEDGE } from '../scenario-knowledge';

const weekdayFormat = new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone: 'UTC' });
const monthFormat = new Intl.DateTimeFormat('en-US', { month: 'long', timeZone: 'UTC' });
const spokenFormat = new Intl.DateTimeFormat('en-US', { dateStyle: 'full', timeZone: 'UTC' });

export function hotelCalendar(now: Date) {
  // Each ISO date is already a Boston calendar day. Format it in UTC so DST cannot shift it.
  return getDemoDates(SCENARIO_KNOWLEDGE.timeZone, now).map(iso => {
    const day = new Date(iso + 'T00:00:00Z');
    return {
      iso,
      weekday: weekdayFormat.format(day).toLowerCase(),
      month: monthFormat.format(day).toLowerCase(),
      day: day.getUTCDate(),
      year: day.getUTCFullYear(),
      spoken: spokenFormat.format(day),
    };
  });
}
type Day = ReturnType<typeof hotelCalendar>[number];
export type DateQuestion = { clarification: string; choices?: string[] };
type Resolution = { day: Day } | DateQuestion;

export function resolveHotelDate(input: unknown, calendar: Day[], after?: Day): Resolution {
  const unclear = { clarification: 'Please confirm the month and day of the intended date in Boston.' };
  if (typeof input !== 'string' || input.length > 100) return unclear;
  const phrase = input.toLowerCase().replace(/[.,]/g, ' ').replace(/(\d)(st|nd|rd|th)\b/g, '$1')
    .trim().replace(/\s+/g, ' ');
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
