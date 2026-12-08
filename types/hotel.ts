export type ElevatorPreference = 'any' | 'near' | 'away';

export interface RoomAvailabilityOffer {
  roomTypeId: string;
  name: string;
  bedding: string;
  floor: number;
  elevatorPosition: string;
  smokingAllowed: boolean;
  maxGuests: number;
  nightlyRateUsd: number;
  totalRooms: number;
  remainingRooms: number;
  soldOut: boolean;
  eligibleForGuests: boolean;
  matchesElevatorPreference: boolean;
  recommended: boolean;
  bestFor: string;
  estimatedRoomSubtotalUsd: number;
  estimatedTaxUsd: number;
  estimatedTotalUsd: number;
}

export interface StayWindow {
  checkInFrom: string;
  checkOutThrough: string;
  minimumNights: number;
  maximumNights: number;
}

export interface FindRoomsResult {
  ok: true;
  source: 'sandbox';
  sandboxLabel: string;
  updatedAt: string;
  checkIn: string;
  checkOut: string;
  nights: number;
  guests: number;
  elevatorPreference: ElevatorPreference;
  stayWindow: StayWindow;
  occupancyLimitExceeded: boolean;
  message: string;
  topOffers: RoomAvailabilityOffer[];
  offers: RoomAvailabilityOffer[];
  soldOutRooms: RoomAvailabilityOffer[];
  rooms: RoomAvailabilityOffer[];
}

export interface SandboxQuote {
  quoteId: string;
  version: number;
  participantId: string;
  roomTypeId: string;
  roomName: string;
  bedding: string;
  floor: number;
  elevatorPosition: string;
  smokingAllowed: boolean;
  checkIn: string;
  checkOut: string;
  nights: number;
  guests: number;
  includeBreakfast: boolean;
  currency: 'USD';
  nightlyRateUsd: number;
  roomSubtotalUsd: number;
  breakfastSubtotalUsd: number;
  taxPercent: number;
  taxUsd: number;
  totalUsd: number;
  remainingRooms: number;
  cancellationPolicy: string;
  breakfastPolicy: string;
  status: 'active' | 'expired' | 'confirmed';
  expiresAt: string;
  createdAt: string;
  updatedAt: string;
  source: 'sandbox';
  sandboxLabel: string;
}

export interface SandboxReservation {
  reservationId: string;
  quoteId: string;
  participantId: string;
  guestName: string;
  roomTypeId: string;
  roomName: string;
  bedding: string;
  floor: number;
  elevatorPosition: string;
  smokingAllowed: boolean;
  checkIn: string;
  checkOut: string;
  nights: number;
  guests: number;
  includeBreakfast: boolean;
  currency: 'USD';
  nightlyRateUsd: number;
  roomSubtotalUsd: number;
  breakfastSubtotalUsd: number;
  taxPercent: number;
  taxUsd: number;
  totalUsd: number;
  cancellationPolicy: string;
  confirmationId: string;
  idempotencyKey: string;
  cancellationConfirmationId: string | null;
  status: 'confirmed' | 'cancelled';
  createdAt: string;
  cancelledAt: string | null;
  updatedAt: string;
  source: 'sandbox';
  sandboxLabel: string;
}

export interface HotelWorkspaceSnapshot {
  ok: true;
  source: 'sandbox';
  sandboxLabel: string;
  updatedAt: string;
  participantId: string;
  hotel: {
    name: string;
    location: string;
    address: string;
    timeZone: string;
    checkIn: string;
    checkOut: string;
    smokingPolicy: string;
    occupancyPolicy: string;
    extraBeds: string;
    cribPolicy: string;
    taxPercent: number;
    breakfast: {
      hours: string;
      location: string;
      rateInclusion: string;
      children: string;
      price: string;
    };
  };
  stayWindow: StayWindow;
  query: {
    checkIn: string;
    checkOut: string;
    guests: number;
    elevatorPreference: ElevatorPreference;
  };
  availability: FindRoomsResult | null;
  availabilityError: string | null;
  latestQuote: SandboxQuote | null;
  reservations: SandboxReservation[];
  lookedUpReservation: SandboxReservation | null;
}
