'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from './ui/button';
import { observeRecipeDialog } from '@/lib/recipe-embed';
import { hotelRequest } from '@/lib/hotel/browser';
import { money, rooms, terms, type Desk, type HotelResult, type Stay } from '@/lib/hotel/model';
import { getDemoDates } from '@/lib/prompt-context';
import Image from 'next/image';
import {
  ArrowRight,
  BedDouble,
  Check,
  CircleCheck,
  Copy,
  Hotel,
  Search,
  Timer,
  Users,
} from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from './ui/dialog';
import { StayPicker, stayDates } from './StayPicker';
import { useHotelSuggestions } from './HotelSuggestionPrompt';

const zone = 'America/New_York';
const pendingKey = 'hotel.pending-confirmation.v1';
type Attempt = { quoteId: string; confirmationId: string };
function remember(attempt: Attempt | null) {
  try {
    if (attempt) localStorage.setItem(pendingKey, JSON.stringify(attempt));
    else localStorage.removeItem(pendingKey);
  } catch {
    /* Session and receipt lookup also work when browser storage is disabled. */
  }
}
function initialStay(): Stay {
  const dates = getDemoDates(zone);
  return {
    checkIn: dates[1],
    checkOut: dates[3],
    guests: [{ adults: 2, children: 0 }],
    preference: 'Any room',
  };
}
function guestLabel(stay: Stay) {
  return stay.guests
    .map(({ adults, children }, i) => {
      const party = [adults + (adults === 1 ? ' adult' : ' adults')];
      if (children) party.push(children + (children === 1 ? ' child' : ' children'));
      return 'Room ' + (i + 1) + ' · ' + party.join(', ');
    })
    .join(' / ');
}

type Room = (typeof rooms)[number];

function RoomPhoto({ room }: { room: Room }) {
  return (
    <Image
      src={`/hotel/${room.id}.webp`}
      alt={room.name}
      className="hotel-photo"
      width={826}
      height={460}
      unoptimized
    />
  );
}

function ReservationReference({ value }: { value: string }) {
  const [feedback, setFeedback] = useState('');
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setFeedback('Copied');
    } catch {
      setFeedback('Select the reference to copy it.');
    }
  }
  return (
    <div className="hotel-reference">
      <div>
        Reservation reference<code>{value}</code>
      </div>
      <Button variant="outline" size="icon" aria-label="Copy reference" onClick={copy}>
        {feedback === 'Copied' ? <Check /> : <Copy />}
      </Button>
      {feedback && <small role="status">{feedback}</small>}
    </div>
  );
}

function QuoteActions({
  quote,
  busy,
  onRefresh,
  onConfirm,
}: {
  quote: NonNullable<Desk['quote']>;
  busy: boolean;
  onRefresh: () => void;
  onConfirm: () => void;
}) {
  const [seconds, setSeconds] = useState(() => Math.ceil((quote.expiresAt - Date.now()) / 1000));
  const [reviewed, setReviewed] = useState(false);
  useEffect(() => {
    const tick = () => setSeconds(Math.ceil((quote.expiresAt - Date.now()) / 1000));
    const clock = window.setInterval(tick, 1000);
    // A second tap on Refresh must not also accept the newly returned price.
    const delay = window.setTimeout(() => setReviewed(true), 900);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearTimeout(delay);
      window.clearInterval(clock);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [quote.expiresAt]);
  const expired = seconds <= 0;
  return (
    <div className="hotel-confirm">
      <span role="timer">
        <Timer size={15} />
        {expired
          ? 'Quote expired'
          : `Expires in ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`}
      </span>
      {expired ? (
        <Button key="refresh" disabled={busy} variant="outline" onClick={onRefresh}>
          Refresh quote
        </Button>
      ) : (
        <Button
          key="confirm"
          disabled={busy || !reviewed}
          onClick={() => {
            if (Date.now() < quote.expiresAt) onConfirm();
            else setSeconds(0);
          }}
        >
          Confirm Sandbox reservation
        </Button>
      )}
    </div>
  );
}

export function HotelBooking({
  voiceActive,
  onLabelChange,
}: {
  voiceActive: boolean;
  onLabelChange: (label: string) => void;
}) {
  const { update: updateSuggestions } = useHotelSuggestions();
  const [form, setForm] = useState(initialStay);
  const [desk, setDesk] = useState<Desk>();
  const [reply, setReply] = useState<HotelResult>();
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const [reference, setReference] = useState('');
  const [historicalReceipt, setHistoricalReceipt] = useState(false);
  const [busy, setBusy] = useState(false);
  const [lookupOpen, setLookupOpen] = useState(false);
  const [lookupError, setLookupError] = useState('');
  const generation = useRef(0);
  const running = useRef(false);
  const panel = useRef<HTMLElement>(null);
  const quote = desk?.quote;
  const receipt = desk?.reference;
  const label = receipt ? 'Receipt' : quote ? 'Quote' : 'Rooms';
  useEffect(() => {
    updateSuggestions({
      stay: form,
      desk,
      replyStatus: reply?.status,
      lookupOpen,
    });
  }, [form, desk, reply?.status, lookupOpen, updateSuggestions]);
  useEffect(() => {
    onLabelChange(label);
  }, [label, onLabelChange]);

  const apply = useCallback((data: HotelResult) => {
    setReply(data);
    setHistoricalReceipt(false);
    if (data.desk) {
      setDesk(data.desk);
      setForm(data.desk.stay);
    } else if (data.status === 'ready') {
      setDesk(undefined);
    }
    if (data.status === 'saved') {
      remember(null);
      setAttempt(null);
    }
  }, []);
  useEffect(() => {
    let live = true;
    let polling = false;
    async function refresh() {
      if (historicalReceipt || lookupOpen || running.current || polling || document.hidden) return;
      polling = true;
      const version = generation.current;
      let previous: Attempt | null = null;
      try {
        previous = JSON.parse(localStorage.getItem(pendingKey) || 'null');
      } catch {
        /* Optional local hint. */
      }
      const data = await hotelRequest(
        previous
          ? {
              action: 'get_reservation',
              confirmationId: previous.confirmationId,
            }
          : { action: 'view_stay' },
      );
      polling = false;
      if (!live || generation.current !== version) return;
      if (previous && data.status !== 'saved') setAttempt(previous);
      apply(data);
    }
    void refresh();
    const timer = voiceActive ? window.setInterval(refresh, 4500) : undefined;
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, [voiceActive, apply, historicalReceipt, lookupOpen]);
  async function send(input: Record<string, unknown>, requestedRoom?: Room) {
    if (running.current) return;
    running.current = true;
    generation.current++;
    setBusy(true);
    try {
      let data = await hotelRequest(input);
      if (requestedRoom && data.status === 'available') {
        const offer = data.desk?.offers.find((item) => item.room.id === requestedRoom.id);
        if (offer) data = await hotelRequest({ action: 'quote_room', offerId: offer.id });
      }
      const lookingUp = input.action === 'get_reservation' && Boolean(input.reference);
      if (lookingUp) {
        if (data.status !== 'saved') {
          setLookupError(data.summary);
          return;
        }
        setLookupOpen(false);
      }
      if (
        (input.action === 'reserve_room' ||
          (input.action === 'discard_stay' && input.confirmationId)) &&
        !['pending', 'unavailable'].includes(data.status)
      ) {
        setAttempt(null);
        remember(null);
      }
      apply(data);
      if (lookingUp) setHistoricalReceipt(true);
      if (data.status === 'changed' && !data.desk) {
        const latest = await hotelRequest({ action: 'view_stay' });
        apply(latest);
        if (
          latest.status !== 'saved' &&
          latest.status !== 'unavailable' &&
          latest.status !== 'clarification'
        )
          setReply(data);
      }
      requestAnimationFrame(() => {
        const container = panel.current;
        if (!container) return;
        container.scrollTop = 0;
        if (container.getBoundingClientRect().top > 100)
          container.scrollIntoView({ block: 'start' });
      });
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  function confirm(current: Attempt) {
    remember(current);
    setAttempt(current);
    void send({
      action: 'reserve_room',
      ...current,
      consent: { method: 'button' },
      confirmed: true,
    });
  }
  function search(stay: Stay, room?: Room) {
    setForm(stay);
    void send(
      {
        action: 'find_rooms',
        ...stay,
        preference: room?.name ?? stay.preference,
        party: stay.guests.map((p) => p.adults + '+' + p.children).join(','),
      },
      room,
    );
  }
  const unavailable = reply?.status === 'unavailable';
  const title = receipt ? 'Reservation confirmed' : quote ? 'Review your stay' : 'Rooms & rates';
  return (
    <section className="hotel-booking" ref={panel} aria-labelledby="hotel-booking-title">
      <header>
        <h2 id="hotel-booking-title">
          {receipt && <CircleCheck />} {title}
        </h2>
        <div className="hotel-tools">
          {!attempt && !quote && !desk?.pendingChange && (
            <StayPicker stay={form} busy={busy} onSearch={search} />
          )}
          {!attempt && (
            <Dialog
              open={lookupOpen}
              onOpenChange={(open) => {
                setLookupOpen(open);
                if (open) setReference('');
                setLookupError('');
              }}
            >
              <DialogTrigger asChild>
                <Button variant="outline" disabled={busy}>
                  <Search />
                  Find a reservation
                </Button>
              </DialogTrigger>
              <DialogContent ref={observeRecipeDialog} className="hotel-dialog">
                <DialogTitle>Find a reservation</DialogTitle>
                <DialogDescription>
                  Use a Sandbox reference saved in this browser.
                </DialogDescription>
                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    const id = reference.trim();
                    if (!id) return setLookupError('Enter a reservation reference.');
                    void send({ action: 'get_reservation', reference: id });
                  }}
                >
                  <label>
                    Reservation reference
                    <input
                      value={reference}
                      required
                      maxLength={100}
                      placeholder="SB-…"
                      onChange={(event) => {
                        setLookupError('');
                        setReference(event.target.value);
                      }}
                    />
                  </label>
                  {lookupError && <p role="alert">{lookupError}</p>}
                  <Button type="submit" disabled={busy}>
                    Look up
                  </Button>
                </form>
              </DialogContent>
            </Dialog>
          )}
        </div>
      </header>
      {reply && !['ready', 'quoted', 'saved', 'available'].includes(reply.status) && (
        <p className="hotel-status" role="status">
          {reply.summary}
        </p>
      )}
      {busy && <p role="status">Checking your stay…</p>}
      {attempt ? (
        <div className="hotel-actions">
          <Button
            disabled={busy}
            onClick={() =>
              send({
                action: 'get_reservation',
                confirmationId: attempt.confirmationId,
              })
            }
          >
            Check confirmation
          </Button>
          {reply?.status === 'not_found' && (
            <>
              <Button variant="outline" disabled={busy} onClick={() => confirm(attempt)}>
                Retry same confirmation
              </Button>
              <Button
                variant="ghost"
                disabled={busy}
                onClick={() =>
                  send({ action: 'discard_stay', confirmationId: attempt.confirmationId })
                }
              >
                Discard stay
              </Button>
            </>
          )}
        </div>
      ) : desk?.pendingChange ? (
        <div className="hotel-actions">
          {desk.pendingChange.choices?.map((date) => (
            <Button
              key={date}
              variant="outline"
              disabled={busy}
              onClick={() =>
                send({
                  action: 'revise_stay',
                  revision: desk.revision,
                  field: desk.pendingChange!.field,
                  value: date,
                })
              }
            >
              {date}
            </Button>
          ))}
        </div>
      ) : quote && desk ? (
        <div className="hotel-quote">
          <RoomPhoto room={quote.room} />
          <h3>{quote.room.name}</h3>
          <p>
            {quote.room.bedding} · Floor {quote.room.floor} · {quote.room.elevatorPosition}
          </p>
          <p>
            {stayDates(desk.stay)} · Boston time
            <br />
            {guestLabel(desk.stay)}
          </p>
          <dl>
            <dt>Per room, per night</dt>
            <dd>{money(quote.room.nightlyRateUsd * 100)}</dd>
            <dt>Room subtotal</dt>
            <dd>{money(quote.subtotalCents)}</dd>
            <dt>Tax (10%)</dt>
            <dd>{money(quote.taxCents)}</dd>
            <dt>
              <strong>Total USD</strong>
            </dt>
            <dd>
              <strong>{money(quote.totalCents)}</strong>
            </dd>
          </dl>
          {receipt && <ReservationReference key={receipt} value={receipt} />}
          <p>Check-in from 3 PM · Checkout by noon. Breakfast is extra. {terms}</p>
          {!receipt && (
            <QuoteActions
              key={quote.id}
              quote={quote}
              busy={busy || unavailable || reply?.status === 'sold_out'}
              onRefresh={() =>
                send({
                  action: 'quote_room',
                  offerId: desk.offers.find((o) => o.room.id === quote.room.id)?.id,
                })
              }
              onConfirm={() => confirm({ quoteId: quote.id, confirmationId: quote.confirmationId })}
            />
          )}
        </div>
      ) : (
        <>
          {desk && (
            <p>
              {stayDates(desk.stay)} · {guestLabel(desk.stay)}
            </p>
          )}
          <div className="hotel-offers">
            {(desk ? desk.offers.map((offer) => offer.room) : rooms).map((room) => (
              <article key={room.id}>
                <RoomPhoto room={room} />
                <div className="hotel-room-body">
                  <h3>{room.name}</h3>
                  <p>
                    <BedDouble /> {room.bedding}{' '}
                    <span className="hotel-capacity">
                      <Users /> Up to {room.maxGuests}
                    </span>
                  </p>
                  <p>
                    <Hotel /> Floor {room.floor} · {room.elevatorPosition}
                  </p>
                  <div className="hotel-rate">
                    <span>
                      <strong>{money(room.nightlyRateUsd * 100).replace('.00', '')}</strong> / night
                    </span>
                    <Button
                      variant="ghost"
                      disabled={busy}
                      onClick={() => {
                        const offer = desk?.offers.find((item) => item.room.id === room.id);
                        if (offer) void send({ action: 'quote_room', offerId: offer.id });
                        else search(form, room);
                      }}
                    >
                      Review quote <ArrowRight />
                    </Button>
                  </div>
                </div>
              </article>
            ))}
          </div>
          <p className="hotel-disclosure">
            Sandbox rates in USD · Accessibility features unverified · No real room or payment
          </p>
        </>
      )}
      {!attempt && desk && (
        <div className="hotel-actions">
          <Button
            variant="outline"
            disabled={busy}
            onClick={() =>
              send(
                historicalReceipt
                  ? { action: 'view_stay' }
                  : { action: 'edit_stay', revision: desk.revision },
              )
            }
          >
            {historicalReceipt
              ? 'Return to current stay'
              : desk.reference
                ? 'Plan another stay'
                : 'Edit stay'}
          </Button>
          {!desk.reference && (
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() => send({ action: 'discard_stay', revision: desk.revision })}
            >
              Discard stay
            </Button>
          )}
          {unavailable && (
            <Button variant="outline" disabled={busy} onClick={() => send({ action: 'view_stay' })}>
              Retry lookup
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
