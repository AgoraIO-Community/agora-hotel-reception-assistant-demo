import type { Desk, HotelResult, Stay } from './model';

export type HotelSuggestionInput = {
  stay?: Stay;
  desk?: Desk;
  replyStatus?: HotelResult['status'];
  latestAgentText?: string;
  lookupOpen?: boolean;
};

function weekday(iso: string) {
  return new Intl.DateTimeFormat('en-US', {
    weekday: 'long',
    timeZone: 'UTC',
  }).format(new Date(iso + 'T00:00:00Z'));
}

function numberWord(value: number) {
  return (
    [
      'zero',
      'one',
      'two',
      'three',
      'four',
      'five',
      'six',
      'seven',
      'eight',
      'nine',
      'ten',
      'eleven',
      'twelve',
      'thirteen',
      'fourteen',
    ][value] ?? String(value)
  );
}

function guestDescription(stay: Stay) {
  const descriptions = stay.guests.map(({ adults, children }) => {
    const parts = [numberWord(adults) + (adults === 1 ? ' adult' : ' adults')];
    if (children) {
      parts.push(numberWord(children) + (children === 1 ? ' child' : ' children'));
    }
    return parts.join(' and ');
  });
  return descriptions.length === 1
    ? descriptions[0]
    : descriptions.join(' in each room, ') + ' in each room';
}

function searchSuggestions(stay?: Stay) {
  if (!stay) return [];
  const nights = Math.round(
    (Date.parse(stay.checkOut) - Date.parse(stay.checkIn)) / 86_400_000,
  );
  if (!Number.isInteger(nights) || nights < 1) return [];
  const guests = guestDescription(stay);
  return [
    `${guests[0].toUpperCase()}${guests.slice(1)} for ${numberWord(nights)} nights starting ${weekday(stay.checkIn)}`,
    'I prefer two beds.',
  ];
}

function questionAsksForReservation(text: string) {
  return /\b(reservation|booking reference|confirmation|find my booking)\b/.test(text);
}

function questionAsksForPlanChange(text: string) {
  return /\b(change|edit|different date|keep the original|checkout|check-in|guest count|adults|children|preference)\b/.test(
    text,
  );
}

function questionAsksForRoomSelection(text: string) {
  return /\b(room|suite|bed|compare|choice|option|select|choose)\b/.test(text);
}

function questionAsksForQuote(text: string) {
  return /\b(book|booking|confirm|quote|total|price|cost)\b/.test(text);
}

function questionAsksForSearchCriteria(text: string) {
  return /\b(dates?|check-in|checkout|nights?|adults?|children?|guests?|stay|preference|beds?|when|how many|starting)\b/.test(
    text,
  );
}

function planChangeSuggestions(desk: Desk, question: string) {
  const pending = desk.pendingChange;
  if (pending?.choices?.length) {
    const field = pending.field === 'checkIn' ? 'check-in' : 'checkout';
    return [
      `Change ${field} to ${weekday(pending.choices[0])}`,
      ...(pending.field === 'checkIn' || pending.field === 'checkOut'
        ? ['Keep the original dates.']
        : []),
    ];
  }
  if (pending?.field === 'checkIn' || pending?.field === 'checkOut') {
    const field = pending.field === 'checkIn' ? 'check-in' : 'checkout';
    return [`Change ${field} to a different date`, 'Keep the original dates.'];
  }
  if (/\bcheckout\b/.test(question)) {
    return ['Change checkout to a different date', 'Keep the original dates.'];
  }
  return ['Change the guest count', 'Keep the original dates.'];
}

function roomSuggestions(desk: Desk) {
  const [first, second] = desk.offers;
  if (!first) return [];
  return [
    `Show me the ${first.room.name}`,
    ...(second ? ['Compare these two rooms.'] : []),
  ];
}

export function getHotelSuggestions(input: HotelSuggestionInput) {
  const question = input.latestAgentText?.trim().toLowerCase();
  if (!question) return [];
  if (input.desk?.reference) return [];

  if (questionAsksForReservation(question) || input.lookupOpen) {
    return ['Find my reservation.'];
  }

  const desk = input.desk;
  if (desk?.pendingChange || (desk && questionAsksForPlanChange(question))) {
    return planChangeSuggestions(desk, question);
  }
  if (desk?.quote && questionAsksForQuote(question)) {
    return ['Book this room.', 'Can you read back the total?'];
  }
  if (desk?.offers.length && questionAsksForRoomSelection(question)) {
    return roomSuggestions(desk);
  }
  if (!desk && questionAsksForSearchCriteria(question)) {
    return searchSuggestions(input.stay);
  }
  return [];
}
