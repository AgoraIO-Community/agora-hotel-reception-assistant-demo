'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from './ui/button';
import { hotelRequest } from '@/lib/hotel/browser';
import {
  money,
  preferences,
  terms,
  type Desk,
  type HotelResult,
  type Stay,
} from '@/lib/hotel/model';
import { getDemoDates } from '@/lib/prompt-context';
import '@/styles/hotel.css';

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
      if (children)
        party.push(children + (children === 1 ? ' child' : ' children'));
      return 'Room ' + (i + 1) + ' · ' + party.join(', ');
    })
    .join(' / ');
}

export function HotelBooking({ voiceActive }: { voiceActive: boolean }) {
  const [form, setForm] = useState(initialStay);
  const [desk, setDesk] = useState<Desk>();
  const [reply, setReply] = useState<HotelResult>();
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const [reference, setReference] = useState('');
  const [historicalReceipt, setHistoricalReceipt] = useState(false);
  const [busy, setBusy] = useState(false);
  const [expired, setExpired] = useState(false);
  const generation = useRef(0);
  const running = useRef(false);
  const panel = useRef<HTMLDetailsElement>(null);
  const revision = desk?.revision;
  const receipt = desk?.reference;
  const pendingConfirmation = attempt?.confirmationId;
  useEffect(() => {
    if (panel.current && ((voiceActive && revision) || receipt || pendingConfirmation)) {
      panel.current.open = true;
    }
  }, [voiceActive, revision, receipt, pendingConfirmation]);

  const apply = useCallback((data: HotelResult) => {
    setReply(data);
    setHistoricalReceipt(false);
    if (data.desk) {
      setExpired(
        Boolean(data.desk.quote && data.desk.quote.expiresAt <= Date.now()),
      );
      setDesk(data.desk);
      setForm(data.desk.stay);
      if (data.desk.reference) setReference(data.desk.reference);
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
      if (running.current || polling || document.hidden) return;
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
  }, [voiceActive, apply]);
  const quote = desk?.quote;
  useEffect(() => {
    const end = quote?.expiresAt;
    if (!end) return;
    const timer = window.setTimeout(
      () => setExpired(true),
      Math.max(0, end - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [quote?.expiresAt]);
  async function send(input: Record<string, unknown>) {
    if (running.current) return;
    running.current = true;
    generation.current++;
    setBusy(true);
    try {
      const data = await hotelRequest(input);
      if (
        (input.action === 'reserve_room' || (input.action === 'discard_stay' && input.confirmationId)) &&
        !['pending', 'unavailable'].includes(data.status)
      ) {
        setAttempt(null);
        remember(null);
      }
      apply(data);
      if (
        input.action === 'get_reservation' &&
        input.reference &&
        data.status === 'saved'
      )
        setHistoricalReceipt(true);
      if (data.status === 'changed' && !data.desk) {
        const latest = await hotelRequest({ action: 'view_stay' });
        apply(latest);
        if (latest.status !== 'saved' && latest.status !== 'unavailable' && latest.status !== 'clarification') setReply(data);
      }
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  function confirm(current: Attempt) {
    remember(current);
    setAttempt(current);
    void send({ action: 'reserve_room', ...current, consent: {method:'button'}, confirmed: true });
  }
  const dates = getDemoDates(zone);
  const isExpired =
    !desk?.reference && (expired || reply?.status === 'expired');
  const unavailable = reply?.status === 'unavailable';
  return (
    <details ref={panel} className="hotel-booking-panel">
      <summary>Reservation options</summary>
      <section className="hotel-booking" aria-labelledby="hotel-booking-title">
      <header>
        <h2 id="hotel-booking-title">Book a stay</h2>
        <span>Sandbox</span>
      </header>
      {reply && reply.status !== 'ready' && (
        <p className="hotel-status" role="status">
          {reply.status === 'saved'
            ? 'Your Sandbox reservation is saved.'
            : reply.status === 'quoted'
              ? 'Review your stay before confirming.'
              : reply.summary}
        </p>
      )}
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
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => confirm(attempt)}
            >
              Retry same confirmation
            </Button>
            <Button variant="ghost" disabled={busy}
              onClick={() => send({action:'discard_stay',confirmationId:attempt.confirmationId})}>Discard stay</Button>
            </>
          )}
        </div>
      ) : desk ? (
        <>
          {desk.pendingChange?.choices && (
            <div className="hotel-actions">
              {desk.pendingChange.choices.map(date => (
                <Button key={date} variant="outline" disabled={busy} onClick={() =>
                  send({ action: 'revise_stay', revision: desk.revision, field: desk.pendingChange!.field, value: date })
                }>{date}</Button>
              ))}
            </div>
          )}
          {!desk.pendingChange && <p>
            {desk.stay.checkIn} to {desk.stay.checkOut} · Boston local time
            <br />
            {guestLabel(desk.stay)}
          </p>}
          {quote ? (
            <div className="hotel-quote">
              <h3>{quote.room.name}</h3>
              <p>
                {quote.room.bedding} · Floor {quote.room.floor} ·{' '}
                {quote.room.elevatorPosition}
              </p>
              <dl>
                <dt>Per room, per night</dt>
                <dd>{money(quote.room.nightlyRateUsd * 100)}</dd>
                <dt>Room subtotal</dt>
                <dd>{money(quote.subtotalCents)}</dd>
                <dt>Tax (10%)</dt>
                <dd>{money(quote.taxCents)}</dd>
                <dt>
                  <strong>Total</strong>
                </dt>
                <dd>
                  <strong>{money(quote.totalCents)}</strong>
                </dd>
              </dl>
              <p>
                Breakfast excluded. Check-in from 3 PM, checkout by noon.{' '}
                {terms}
              </p>
              {desk.reference ? (
                <p>
                  <strong>Reservation reference</strong>
                  <br />
                  {desk.reference}
                </p>
              ) : (
                <>
                  <p>
                    {isExpired ? 'Quote expired' : 'Quote expires'} ·{' '}
                    {new Date(quote.expiresAt).toLocaleTimeString('en-US', {
                      timeZone: zone,
                      timeZoneName: 'short',
                    })}
                  </p>
                  {isExpired ? (
                    <Button
                      disabled={busy}
                      onClick={() =>
                        send({
                          action: 'quote_room',
                          offerId: desk.offers.find(
                            (o) => o.room.id === quote.room.id,
                          )?.id,
                        })
                      }
                    >
                      Refresh quote
                    </Button>
                  ) : (
                    <Button
                      disabled={
                        busy || unavailable || reply?.status === 'sold_out'
                      }
                      onClick={() =>
                        confirm({
                          quoteId: quote.id,
                          confirmationId: quote.confirmationId,
                        })
                      }
                    >
                      Confirm Sandbox reservation
                    </Button>
                  )}
                </>
              )}
            </div>
          ) : (
            <div className="hotel-offers">
              {desk.offers.map((offer) => (
                <article key={offer.id}>
                  <h3>{offer.room.name}</h3>
                  <p>
                    {offer.room.bedding} · Up to {offer.room.maxGuests} guests
                    <br />
                    Floor {offer.room.floor} · {offer.room.elevatorPosition}
                    <br />
                    Accessibility features unverified
                  </p>
                  <strong>
                    {money(offer.room.nightlyRateUsd * 100)} / night
                  </strong>
                  <Button
                    variant="outline"
                    disabled={busy || unavailable}
                    onClick={() =>
                      send({ action: 'quote_room', offerId: offer.id })
                    }
                  >
                    Review quote
                  </Button>
                </article>
              ))}
            </div>
          )}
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
            {!desk.reference && <Button variant="ghost" disabled={busy}
              onClick={() => send({action:'discard_stay',revision:desk.revision})}>Discard stay</Button>}
            {unavailable && (
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => send({ action: 'view_stay' })}
              >
                Retry lookup
              </Button>
            )}
          </div>
        </>
      ) : (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void send({
              action: 'find_rooms',
              ...form,
              party: form.guests
                .map((p) => p.adults + '+' + p.children)
                .join(','),
            });
          }}
        >
          <div className="hotel-fields">
            <label>
              Check-in
              <input
                type="date"
                required
                min={dates[0]}
                max={dates[27]}
                value={form.checkIn}
                onChange={(e) => setForm({ ...form, checkIn: e.target.value })}
              />
            </label>
            <label>
              Checkout
              <input
                type="date"
                required
                min={form.checkIn}
                max={dates[28]}
                value={form.checkOut}
                onChange={(e) => setForm({ ...form, checkOut: e.target.value })}
              />
            </label>
            <label>
              Rooms
              <select
                value={form.guests.length}
                onChange={(e) =>
                  setForm({
                    ...form,
                    guests: Array.from(
                      { length: Number(e.target.value) },
                      (_, i) => form.guests[i] || { adults: 1, children: 0 },
                    ),
                  })
                }
              >
                {[1, 2, 3, 4].map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </select>
            </label>
            <label>
              Room preference
              <select
                value={form.preference}
                onChange={(e) =>
                  setForm({
                    ...form,
                    preference: e.target.value as Stay['preference'],
                  })
                }
              >
                {preferences.map((p) => (
                  <option key={p}>{p}</option>
                ))}
              </select>
            </label>
          </div>
          {form.guests.map((party, i) => (
            <fieldset key={i}>
              <legend>Room {i + 1}</legend>
              <div className="hotel-fields">
                {(['adults', 'children'] as const).map((key) => (
                  <label key={key}>
                    {key === 'adults'
                      ? 'Adults'
                      : 'Children, including infants'}
                    <select
                      value={party[key]}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          guests: form.guests.map((p, j) =>
                            j === i
                              ? { ...p, [key]: Number(e.target.value) }
                              : p,
                          ),
                        })
                      }
                    >
                      {(key === 'adults' ? [1, 2, 3, 4] : [0, 1, 2, 3]).map(
                        (n) => (
                          <option key={n}>{n}</option>
                        ),
                      )}
                    </select>
                  </label>
                ))}
              </div>
            </fieldset>
          ))}
          <Button type="submit" disabled={busy}>
            Find rooms
          </Button>
        </form>
      )}
      {!attempt && (
        <details className="hotel-lookup">
          <summary>Look up a reservation</summary>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void send({
                action: 'get_reservation',
                reference: reference.trim(),
              });
            }}
          >
            <label>
              Sandbox reference
              <input
                value={reference}
                required
                maxLength={100}
                onChange={(e) => setReference(e.target.value)}
                placeholder="SB-…"
              />
            </label>
            <Button variant="outline" type="submit" disabled={busy}>
              Look up
            </Button>
          </form>
        </details>
      )}
      </section>
    </details>
  );
}
