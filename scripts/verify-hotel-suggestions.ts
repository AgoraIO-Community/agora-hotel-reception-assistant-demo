import assert from 'node:assert/strict';
import { getHotelSuggestions } from '../lib/hotel/suggestions';
import { rooms, type Desk, type Stay } from '../lib/hotel/model';

const stay: Stay = {
  checkIn: '2026-12-11',
  checkOut: '2026-12-13',
  guests: [{ adults: 2, children: 0 }],
  preference: 'Any room',
};

const baseDesk: Desk = {
  revision: 'revision-1',
  updatedAt: Date.now(),
  stay,
  offers: [
    { id: 'offer-king', room: rooms[0], available: 2 },
    { id: 'offer-twin', room: rooms[1], available: 2 },
  ],
};

const quoteDesk: Desk = {
  ...baseDesk,
  quote: {
    id: 'quote-1',
    confirmationId: 'confirmation-1',
    room: rooms[0],
    expiresAt: Date.now() + 600_000,
    subtotalCents: 31800,
    taxCents: 3180,
    totalCents: 34980,
  },
};

const pendingDesk: Desk = {
  ...baseDesk,
  pendingChange: {
    field: 'checkOut',
    question: 'Checkout: choose a date.',
    choices: ['2026-12-13', '2026-12-14'],
  },
};

assert.deepEqual(
  getHotelSuggestions({
    stay,
    latestAgentText: 'What dates and guests should I search for?',
  }),
  ['Two adults for two nights starting Friday', 'I prefer two beds.'],
);
assert.deepEqual(
  getHotelSuggestions({
    desk: baseDesk,
    latestAgentText: 'Which room would you like to compare?',
  }),
  ['Show me the Standard king room', 'Compare these two rooms.'],
);
assert.deepEqual(
  getHotelSuggestions({
    desk: quoteDesk,
    latestAgentText: 'Would you like to confirm this booking?',
  }),
  ['Book this room.', 'Can you read back the total?'],
);
assert.deepEqual(
  getHotelSuggestions({
    desk: pendingDesk,
    latestAgentText: 'Which checkout date should I use?',
  }),
  ['Change checkout to Sunday', 'Keep the original dates.'],
);
assert.deepEqual(
  getHotelSuggestions({
    lookupOpen: true,
    latestAgentText: 'What reservation reference do you have?',
  }),
  ['Find my reservation.'],
);
assert.deepEqual(
  getHotelSuggestions({
    desk: { ...quoteDesk, reference: 'SB-example' },
    latestAgentText: 'Would you like to confirm this booking?',
  }),
  [],
);
assert.deepEqual(
  getHotelSuggestions({
    desk: baseDesk,
    latestAgentText: 'Breakfast is extra. Would you like more information?',
  }),
  [],
);

console.log('Hotel suggestion stage coverage passed for search, rooms, quote, plan changes, lookup and receipt hiding.');
