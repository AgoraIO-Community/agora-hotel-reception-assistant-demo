import { getDemoDates } from '../prompt-context';
import { SCENARIO_KNOWLEDGE as hotel } from '../scenario-knowledge';

export const rooms = hotel.roomTypes;
export const preferences = [
  'Any room',
  rooms[0].name, rooms[1].name, rooms[2].name,
  'King bed',
  'Separate beds',
  'Away from elevator',
  'High floor',
  'Verified accessible room',
] as const;
export type Preference = (typeof preferences)[number];
export type Stay = {
  checkIn: string;
  checkOut: string;
  guests: { adults: number; children: number }[];
  preference: Preference;
};
export type Offer = {
  id: string;
  room: (typeof rooms)[number];
  available: number;
};
export type Quote = {
  id: string;
  confirmationId: string;
  room: (typeof rooms)[number];
  expiresAt: number;
  subtotalCents: number;
  taxCents: number;
  totalCents: number;
  reviewQuestion?: string;
  voiceCode?: string;
};
export const editableFields = ['date', 'checkIn', 'checkOut', 'party', 'preference'] as const;
export type StayField = typeof editableFields[number];
export type Desk = {
  revision: string;
  updatedAt: number;
  stay: Stay;
  offers: Offer[];
  quote?: Quote;
  pendingChange?: {
    field: StayField; question: string; choices?: string[]; roomId?: string;
    edits?: Partial<Record<StayField, string>>;
  };
  reference?: string;
};
export type HotelResult = {
  status:
    | 'date_resolved'
    | 'clarification'
    | 'ready'
    | 'available'
    | 'sold_out'
    | 'no_match'
    | 'quoted'
    | 'expired'
    | 'saved'
    | 'changed'
    | 'invalid'
    | 'unavailable'
    | 'pending'
    | 'not_found'
    | 'unauthorized';
  summary: string;
  date?: string;
  choices?: string[];
  desk?: Desk;
  source: 'Sandbox';
};
export function result(
  status: HotelResult['status'],
  summary: string,
  desk?: Desk,
): HotelResult {
  return { status, summary, ...(desk ? { desk } : {}), source: 'Sandbox' };
}
export const terms = hotel.demoPricing.cancellation;
export function money(cents: number) {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
  }).format(cents / 100);
}
export function stayNights(stay: Stay, now = new Date()): string[] {
  const dates = getDemoDates(hotel.timeZone, now);
  const first = dates.indexOf(stay.checkIn);
  const end = dates.indexOf(stay.checkOut);
  if (first < 0 || end <= first || end - first > 14) return [];
  return dates.slice(first, end);
}
export function matches(room: (typeof rooms)[number], stay: Stay) {
  if (
    !stay.guests.every(
      (party) => party.adults + party.children <= room.maxGuests,
    )
  )
    return false;
  switch (stay.preference) {
    case 'Any room':
      return true;
    case 'King bed':
      return room.id !== 'standard-twin';
    case 'Separate beds':
      return room.id !== 'standard-king';
    case 'Away from elevator':
      return room.elevatorPosition === 'Away from the elevator';
    case 'High floor':
      return room.floor >= 7;
    case 'Verified accessible room':
      return false;
    default:
      return room.name === stay.preference;
  }
}
