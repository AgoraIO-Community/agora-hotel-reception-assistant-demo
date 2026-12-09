'use client';

import { ensureWorkspaceSession } from '@/lib/workspace-client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BedDouble,
  CalendarDays,
  CheckCircle2,
  Clock,
  RefreshCw,
  Search,
  ShieldAlert,
  Sparkles,
  Users,
  XCircle,
} from 'lucide-react';
import { Button } from './ui/button';
import { Alert, AlertDescription, AlertTitle } from './ui/alert';
import type {
  ElevatorPreference,
  HotelWorkspaceSnapshot,
  RoomAvailabilityOffer,
  SandboxQuote,
  SandboxReservation,
} from '@/types/hotel';

type StatusBanner =
  | {
      type: 'quote_expired';
      quoteId: string;
      roomTypeId: string;
      expiresAt: string;
      message: string;
    }
  | {
      type: 'sold_out';
      roomTypeId: string;
      message: string;
      availableOptions: RoomAvailabilityOffer[];
    };


function formatUsd(amount: number): string {
  return `$${amount.toFixed(2)}`;
}

function formatTimeStamp(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
  });
}

function createClientToken(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}-${Math.random().toString(36).slice(2, 10)}`;
}

export function HotelWorkspace({
  active,
  toolsEnabled,
}: {
  active: boolean;
  toolsEnabled?: boolean;
}) {

  const [snapshot, setSnapshot] = useState<HotelWorkspaceSnapshot | null>(null);
  const [checkIn, setCheckIn] = useState('');
  const [checkOut, setCheckOut] = useState('');
  const [guests, setGuests] = useState(2);
  const [elevatorPreference, setElevatorPreference] =
    useState<ElevatorPreference>('any');

  const [pendingQuote, setPendingQuote] = useState<SandboxQuote | null>(null);
  const [staleQuoteNotice, setStaleQuoteNotice] = useState(false);
  const [guestName, setGuestName] = useState('Alex');
  const [statusBanner, setStatusBanner] = useState<StatusBanner | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [lookupId, setLookupId] = useState('');
  const [lookupResult, setLookupResult] = useState<SandboxReservation | null>(
    null,
  );
  const [pendingCancelId, setPendingCancelId] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const queryInitializedRef = useRef(false);
  const latestQuoteIdRef = useRef<string | null>(null);
  const readSequenceRef = useRef(0);
  const activeConfirmTokenRef = useRef<{
    quoteId: string;
    confirmationId: string;
    idempotencyKey: string;
  } | null>(null);

  const loadWorkspace = useCallback(
    async (opts?: {
      overrideCheckIn?: string;
      overrideCheckOut?: string;
      overrideGuests?: number;
      overrideElevator?: ElevatorPreference;
      quiet?: boolean;
    }) => {
      const readSequence = ++readSequenceRef.current;
      const nextCheckIn = opts?.overrideCheckIn ?? checkIn;
      const nextCheckOut = opts?.overrideCheckOut ?? checkOut;
      if (
        queryInitializedRef.current &&
        (!/^\d{4}-\d{2}-\d{2}$/.test(nextCheckIn) ||
          !/^\d{4}-\d{2}-\d{2}$/.test(nextCheckOut))
      ) {
        return;
      }
      if (!opts?.quiet) {
        setBusyAction('load');
      }
      try {
        const params = new URLSearchParams();
        const nextGuests = opts?.overrideGuests ?? guests;
        const nextElevator = opts?.overrideElevator ?? elevatorPreference;

        if (nextCheckIn) params.set('checkIn', nextCheckIn);
        if (nextCheckOut) params.set('checkOut', nextCheckOut);
        if (nextGuests) params.set('guests', String(nextGuests));
        if (nextElevator) params.set('elevatorPreference', nextElevator);

        await ensureWorkspaceSession();
        const response = await fetch(`/api/workspace?${params.toString()}`, {
          cache: 'no-store',
        });
        const data = (await response.json()) as HotelWorkspaceSnapshot & {
          error?: string;
        };

        if (!response.ok) {
          throw new Error(data.error || 'Could not load sandbox hotel desk.');
        }

        if (readSequence !== readSequenceRef.current) return;
        setSnapshot(data);
        const serverQuote = data.latestQuote;
        const serverQuoteId = serverQuote?.quoteId ?? null;
        if (serverQuoteId !== latestQuoteIdRef.current) {
          latestQuoteIdRef.current = serverQuoteId;
          setPendingQuote(serverQuote);
          setStatusBanner(null);
          setStaleQuoteNotice(false);
          activeConfirmTokenRef.current = null;
          if (serverQuote) {
            setCheckIn(serverQuote.checkIn);
            setCheckOut(serverQuote.checkOut);
            setGuests(serverQuote.guests);
          }
        }
        else {
          // Refresh expiry/status for an already visible quote, but do not revive
          // the same draft after the guest has edited the search fields.
          setPendingQuote(current => current?.quoteId === serverQuoteId ? serverQuote : current);
        }
        if (!queryInitializedRef.current && !serverQuote) {
          setCheckIn(data.query.checkIn);
          setCheckOut(data.query.checkOut);
          setGuests(data.query.guests);
          setElevatorPreference(data.query.elevatorPreference);
        }
        queryInitializedRef.current = true;
        if (data.availabilityError) {
          setErrorMessage(data.availabilityError);
        } else if (!opts?.quiet) {
          setErrorMessage(null);
        }
      } catch (error) {
        if (!opts?.quiet) {
          setErrorMessage(
            error instanceof Error
              ? error.message
              : 'Failed to load sandbox hotel desk.',
          );
        }
      } finally {
        if (!opts?.quiet) {
          setBusyAction(null);
        }
      }
    },
    [checkIn, checkOut, guests, elevatorPreference],
  );

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  // Keep UI synchronized while a live voice conversation is invoking tools on the server.
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => {
      void loadWorkspace({ quiet: true });
    }, 3000);
    return () => window.clearInterval(timer);
  }, [active, loadWorkspace]);

  const clearPendingDraftForEdit = useCallback(() => {
    if (pendingQuote || statusBanner?.type === 'quote_expired') {
      setStaleQuoteNotice(true);
    }
    setPendingQuote(null);
    setStatusBanner(null);
    setErrorMessage(null);
    activeConfirmTokenRef.current = null;
  }, [pendingQuote, statusBanner]);

  const handleSearchSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    await loadWorkspace({
      overrideCheckIn: checkIn,
      overrideCheckOut: checkOut,
      overrideGuests: guests,
      overrideElevator: elevatorPreference,
    });
  };

  const handleRequestQuote = async (
    roomTypeId: string,
  ) => {
    setBusyAction(`quote:${roomTypeId}`);
    setErrorMessage(null);
    setStatusBanner(null);
    setStaleQuoteNotice(false);
    activeConfirmTokenRef.current = null;

    try {
      const response = await fetch('/api/workspace', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'quote_room',
          roomTypeId,
          checkIn,
          checkOut,
          guests,
        }),
      });
      const data = await response.json();

      if (data.snapshot) {
        setSnapshot(data.snapshot);
      }

      if (!response.ok) {
        throw new Error(data.error || 'Could not compute sandbox quote.');
      }

      if (data.status === 'sold_out') {
        setPendingQuote(null);
        setStatusBanner({
          type: 'sold_out',
          roomTypeId,
          message: data.message,
          availableOptions: data.availableOptions ?? [],
        });
        return;
      }

      if (data.quote) {
        latestQuoteIdRef.current = data.quote.quoteId;
        setPendingQuote(data.quote);
      }
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : 'Failed to create quote.',
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleConfirmReservation = async () => {
    if (!pendingQuote) return;
    const trimmedGuest = guestName.trim();
    if (!trimmedGuest) {
      setErrorMessage('Enter a guest name or demo label before confirming.');
      return;
    }

    if (
      !activeConfirmTokenRef.current ||
      activeConfirmTokenRef.current.quoteId !== pendingQuote.quoteId
    ) {
      activeConfirmTokenRef.current = {
        quoteId: pendingQuote.quoteId,
        confirmationId: createClientToken('conf'),
        idempotencyKey: createClientToken('idem'),
      };
    }

    setBusyAction('reserve');
    setErrorMessage(null);

    try {
      const response = await fetch('/api/workspace', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'reserve_room',
          quoteId: pendingQuote.quoteId,
          guestName: trimmedGuest,
          confirmationId: activeConfirmTokenRef.current.confirmationId,
          idempotencyKey: activeConfirmTokenRef.current.idempotencyKey,
          checkIn,
          checkOut,
          guests,
          elevatorPreference,
        }),
      });
      const data = await response.json();

      if (data.snapshot) {
        setSnapshot(data.snapshot);
      }

      if (!response.ok) {
        throw new Error(data.error || 'Could not confirm sandbox reservation.');
      }

      if (data.status === 'quote_expired') {
        setPendingQuote(null);
        setStatusBanner({
          type: 'quote_expired',
          quoteId: pendingQuote.quoteId,
          roomTypeId: pendingQuote.roomTypeId,
          expiresAt: data.expiresAt || pendingQuote.expiresAt,
          message: data.message,
        });
        return;
      }

      if (data.status === 'sold_out') {
        setPendingQuote(null);
        setStatusBanner({
          type: 'sold_out',
          roomTypeId: pendingQuote.roomTypeId,
          message: data.message,
          availableOptions: data.availableOptions ?? [],
        });
        return;
      }

      if (data.status === 'confirmed' && data.reservation) {
        setPendingQuote(null);
        setStatusBanner(null);
        setStaleQuoteNotice(false);
        setLookupResult(data.reservation);
        activeConfirmTokenRef.current = null;
      }
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'Failed to confirm sandbox reservation.',
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleLookupReservation = async (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = lookupId.trim();
    if (!trimmed) return;

    setBusyAction('lookup');
    setErrorMessage(null);
    try {
      const response = await fetch('/api/workspace', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'get_reservation',
          reservationId: trimmed,
          checkIn,
          checkOut,
          guests,
          elevatorPreference,
        }),
      });
      const data = await response.json();
      if (!response.ok) {
        setLookupResult(null);
        throw new Error(
          data.error || 'Reservation not found for this session.',
        );
      }
      if (data.reservation) {
        setLookupResult(data.reservation);
      }
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : 'Lookup failed.',
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleConfirmCancel = async (reservationId: string) => {
    setBusyAction(`cancel:${reservationId}`);
    setErrorMessage(null);

    try {
      const response = await fetch('/api/workspace', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'cancel_reservation',
          reservationId,
          confirmationId: createClientToken('cancel'),
          checkIn,
          checkOut,
          guests,
          elevatorPreference,
        }),
      });
      const data = await response.json();

      if (data.snapshot) {
        setSnapshot(data.snapshot);
      }
      if (!response.ok) {
        throw new Error(data.error || 'Could not cancel reservation.');
      }

      if (data.reservation && lookupResult?.reservationId === reservationId) {
        setLookupResult(data.reservation);
      }
      setPendingCancelId(null);
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'Failed to cancel sandbox reservation.',
      );
    } finally {
      setBusyAction(null);
    }
  };

  const displayedReservations = useMemo(() => {
    const items = snapshot?.reservations ?? [];
    if (
      lookupResult &&
      !items.some((item) => item.reservationId === lookupResult.reservationId)
    ) {
      return [lookupResult, ...items];
    }
    return items;
  }, [snapshot?.reservations, lookupResult]);

  const stayWindow = snapshot?.stayWindow;
  const rooms = snapshot?.availability?.rooms ?? [];

  return (
    <div className="hotel-desk">
      <div className="hotel-desk-header">
        <div>
          <div className="hotel-desk-badges">
            <span className="hotel-badge hotel-badge-sandbox">
              {snapshot?.sandboxLabel ?? 'Sandbox — simulated reservation'}
            </span>
          </div>
          <h2>{snapshot?.hotel.name ?? 'Agora Riverside Hotel'} — Sandbox Desk</h2>
          <p className="hotel-desk-subtitle">
            {snapshot?.hotel.address ??
              '120 Example Riverside Lane, Boston, MA 02110, United States (fictional demo address)'}
          </p>
        </div>
        <div className="hotel-desk-meta">
          <span>
            <Clock size={14} aria-hidden="true" />
            {snapshot?.hotel.checkIn ?? 'From 3:00 PM'} ·{' '}
            {snapshot?.hotel.checkOut ?? 'By 12:00 PM noon'}
          </span>
          <span>
            {snapshot?.updatedAt
              ? `Updated ${formatTimeStamp(snapshot.updatedAt)}`
              : 'Loading sandbox inventory…'}
          </span>
        </div>
      </div>

      {active && toolsEnabled !== undefined && (
        <p className="hotel-policy-box" role="status">
          {toolsEnabled
            ? 'Voice booking is enabled for this call. Ask the receptionist to search, quote, book, look up or cancel a simulated reservation. Results appear here.'
            : 'This call can answer hotel questions. Voice booking is not enabled in this setup; use the room desk below for simulated reservations.'}
        </p>
      )}
      <form
        className="hotel-search-bar"
        onSubmit={handleSearchSubmit}
        aria-label="Search sandbox stay availability"
      >
        <label className="hotel-field">
          <span>Check-in</span>
          <input
            type="date"
            value={checkIn}
            min={stayWindow?.checkInFrom}
            max={stayWindow?.checkOutThrough}
            onChange={(event) => {
              setCheckIn(event.target.value);
              clearPendingDraftForEdit();
            }}
            required
          />
        </label>
        <label className="hotel-field">
          <span>Check-out</span>
          <input
            type="date"
            value={checkOut}
            min={stayWindow?.checkInFrom}
            max={stayWindow?.checkOutThrough}
            onChange={(event) => {
              setCheckOut(event.target.value);
              clearPendingDraftForEdit();
            }}
            required
          />
        </label>
        <label className="hotel-field">
          <span>Guests</span>
          <select
            value={guests}
            onChange={(event) => {
              setGuests(Number(event.target.value));
              clearPendingDraftForEdit();
            }}
          >
            <option value={1}>1 guest</option>
            <option value={2}>2 guests</option>
            <option value={3}>3 guests</option>
            <option value={4}>4 guests (max/room)</option>
          </select>
        </label>
        <label className="hotel-field">
          <span>Elevator</span>
          <select
            value={elevatorPreference}
            onChange={(event) => {
              setElevatorPreference(event.target.value as ElevatorPreference);
              clearPendingDraftForEdit();
            }}
          >
            <option value="any">Any position</option>
            <option value="near">Near elevator</option>
            <option value="away">Away from elevator</option>
          </select>
        </label>
        <div className="hotel-search-action">
          <Button
            type="submit"
            variant="outline"
            disabled={busyAction !== null}
          >
            <RefreshCw size={15} data-icon="inline-start" />
            Check availability
          </Button>
        </div>
      </form>

      {stayWindow ? (
        <p className="hotel-window-note">
          Rolling sandbox window: {stayWindow.checkInFrom} through{' '}
          {stayWindow.checkOutThrough} ({stayWindow.minimumNights}–
          {stayWindow.maximumNights} nights). All rooms are non-smoking.
        </p>
      ) : null}

      {staleQuoteNotice ? (
        <Alert className="hotel-alert-warning">
          <AlertTriangle size={16} />
          <AlertTitle>Stay details changed</AlertTitle>
          <AlertDescription>
            Your previous pending quote was cleared. Select a room below to
            request a fresh quote with updated dates or occupancy.
          </AlertDescription>
        </Alert>
      ) : null}

      {statusBanner?.type === 'quote_expired' ? (
        <Alert className="hotel-alert-warning" role="alert">
          <Clock size={16} />
          <AlertTitle>Expired quote (refresh required)</AlertTitle>
          <AlertDescription className="hotel-alert-row">
            <span>
              Quote {statusBanner.quoteId} expired at{' '}
              {formatTimeStamp(statusBanner.expiresAt)}. No inventory was held
              or changed.
            </span>
            <Button
              type="button"
              size="sm"
              onClick={() => handleRequestQuote(statusBanner.roomTypeId)}
              disabled={busyAction !== null}
            >
              Get fresh quote
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}

      {statusBanner?.type === 'sold_out' ? (
        <Alert variant="destructive" className="hotel-alert-soldout" role="alert">
          <ShieldAlert size={16} />
          <AlertTitle>Sold out (alternatives offered)</AlertTitle>
          <AlertDescription className="hotel-soldout-body">
            <p>{statusBanner.message}</p>
            {statusBanner.availableOptions.length > 0 ? (
              <div className="hotel-alt-list">
                {statusBanner.availableOptions.slice(0, 2).map((alt) => (
                  <Button
                    key={alt.roomTypeId}
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => handleRequestQuote(alt.roomTypeId)}
                    disabled={busyAction !== null}
                  >
                    Quote {alt.name} (${alt.nightlyRateUsd}/night ·{' '}
                    {alt.remainingRooms} left)
                  </Button>
                ))}
              </div>
            ) : (
              <p>Try adjusting check-in/check-out dates or guest count above.</p>
            )}
          </AlertDescription>
        </Alert>
      ) : null}

      {errorMessage ? (
        <Alert variant="destructive" role="alert">
          <AlertTriangle size={16} />
          <AlertDescription>{errorMessage}</AlertDescription>
        </Alert>
      ) : null}

      <div className="hotel-room-grid" aria-label="Sandbox room inventory">
        {rooms.map((room) => {
          const disabled =
            room.soldOut || !room.eligibleForGuests || busyAction !== null;
          return (
            <article
              key={room.roomTypeId}
              className={`hotel-room-card ${room.soldOut ? 'hotel-room-soldout' : ''} ${room.recommended ? 'hotel-room-recommended' : ''}`}
            >
              <div className="hotel-room-top">
                <div>
                  <h3>{room.name}</h3>
                  <p className="hotel-room-rate">
                    <strong>${room.nightlyRateUsd}</strong> / night
                  </p>
                </div>
                <div className="hotel-room-badges">
                  {room.soldOut ? (
                    <span className="hotel-badge hotel-badge-danger">
                      Sold out
                    </span>
                  ) : room.recommended ? (
                    <span className="hotel-badge hotel-badge-primary">
                      <Sparkles size={12} aria-hidden="true" />
                      Top match
                    </span>
                  ) : null}
                  {!room.eligibleForGuests ? (
                    <span className="hotel-badge hotel-badge-muted">
                      Max {room.maxGuests} guests
                    </span>
                  ) : null}
                </div>
              </div>

              <dl className="hotel-room-specs">
                <div>
                  <dt>
                    <BedDouble size={14} aria-hidden="true" /> Bedding
                  </dt>
                  <dd>{room.bedding}</dd>
                </div>
                <div>
                  <dt>
                    <CalendarDays size={14} aria-hidden="true" /> Location
                  </dt>
                  <dd>
                    Floor {room.floor} · {room.elevatorPosition}
                  </dd>
                </div>
                <div>
                  <dt>
                    <Users size={14} aria-hidden="true" /> Capacity
                  </dt>
                  <dd>
                    Up to {room.maxGuests} guests · Non-smoking
                  </dd>
                </div>
              </dl>

              <div className="hotel-room-footer">
                <span className="hotel-stock-label">
                  {room.soldOut
                    ? '0 rooms left for selected dates'
                    : `${room.remainingRooms} of ${room.totalRooms} rooms left`}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant={room.recommended && !room.soldOut ? 'default' : 'outline'}
                  disabled={disabled}
                  onClick={() => handleRequestQuote(room.roomTypeId)}
                >
                  {busyAction === `quote:${room.roomTypeId}`
                    ? 'Quoting…'
                    : room.soldOut
                      ? 'Sold out'
                      : !room.eligibleForGuests
                        ? `Fits up to ${room.maxGuests}`
                        : 'Review quote'}
                </Button>
              </div>
            </article>
          );
        })}
      </div>

      {pendingQuote ? (
        <section
          className="hotel-quote-card"
          aria-label="Sandbox quote review and confirmation"
        >
          <div className="hotel-card-heading">
            <div>
              <span className="hotel-badge hotel-badge-sandbox">
                {pendingQuote.sandboxLabel}
              </span>
              <h3>
                Quote {pendingQuote.quoteId} · Version {pendingQuote.version}
              </h3>
            </div>
            <span
              className={`hotel-badge ${pendingQuote.status === 'expired' ? 'hotel-badge-danger' : 'hotel-badge-primary'}`}
            >
              {pendingQuote.status === 'expired'
                ? 'Expired'
                : `Expires ${formatTimeStamp(pendingQuote.expiresAt)}`}
            </span>
          </div>

          <p className="hotel-quote-summary">
            <strong>{pendingQuote.roomName}</strong> · Floor{' '}
            {pendingQuote.floor} ({pendingQuote.elevatorPosition}) ·{' '}
            {pendingQuote.bedding} · {pendingQuote.checkIn} to{' '}
            {pendingQuote.checkOut} ({pendingQuote.nights} night
            {pendingQuote.nights === 1 ? '' : 's'}, {pendingQuote.guests} guest
            {pendingQuote.guests === 1 ? '' : 's'})
          </p>

          <div className="hotel-quote-breakdown">
            <div>
              <span>
                Room subtotal ({pendingQuote.nights} × $
                {pendingQuote.nightlyRateUsd})
              </span>
              <span>{formatUsd(pendingQuote.roomSubtotalUsd)}</span>
            </div>
            <p className="hotel-policy-box">{pendingQuote.breakfastPolicy}</p>
            <div>
              <span>Demo tax ({pendingQuote.taxPercent}%)</span>
              <span>{formatUsd(pendingQuote.taxUsd)}</span>
            </div>
            <div className="hotel-quote-total">
              <strong>All-in Sandbox Total (USD)</strong>
              <strong>{formatUsd(pendingQuote.totalUsd)}</strong>
            </div>
          </div>

          <p className="hotel-policy-box">{pendingQuote.cancellationPolicy}</p>

          <div className="hotel-confirm-row">
            <label className="hotel-field hotel-guest-input">
              <span>Guest name or demo label (no email/payment info)</span>
              <input
                type="text"
                value={guestName}
                onChange={(event) => setGuestName(event.target.value)}
                placeholder="Alex"
                maxLength={60}
              />
            </label>
            <Button
              type="button"
              onClick={pendingQuote.status === 'expired'
                ? () => void handleRequestQuote(pendingQuote.roomTypeId)
                : handleConfirmReservation}
              disabled={busyAction !== null}
            >
              <CheckCircle2 size={16} data-icon="inline-start" />
              {busyAction === 'reserve'
                ? 'Confirming…'
                : pendingQuote.status === 'expired' ? 'Get fresh quote' : 'Confirm sandbox reservation'}
            </Button>
          </div>
          <p className="hotel-window-note">
            Explicit confirmation is required. No real hotel room is held and
            no payment is charged.
          </p>
        </section>
      ) : null}

      <section
        className="hotel-reservations-section"
        aria-label="Sandbox reservations"
      >
        <div className="hotel-reservations-header">
          <div>
            <h3>Sandbox Reservations</h3>
            <p className="hotel-window-note">
              Saved reservations are scoped to your session ID and survive
              reloads within the sandbox store.
            </p>
          </div>
          <form className="hotel-lookup-form" onSubmit={handleLookupReservation}>
            <input
              type="text"
              value={lookupId}
              onChange={(event) => setLookupId(event.target.value)}
              placeholder="Look up RES-..."
              aria-label="Reservation ID to look up"
            />
            <Button
              type="submit"
              variant="outline"
              size="sm"
              disabled={busyAction !== null || !lookupId.trim()}
            >
              <Search size={14} data-icon="inline-start" />
              Look up
            </Button>
          </form>
        </div>

        {displayedReservations.length === 0 ? (
          <p className="hotel-empty-state">
            No sandbox reservations recorded in this session yet. Request a
            quote above or ask the voice receptionist to check rooms.
          </p>
        ) : (
          <div className="hotel-receipt-list">
            {displayedReservations.map((reservation) => {
              const isConfirmed = reservation.status === 'confirmed';
              const isCancelling =
                pendingCancelId === reservation.reservationId;

              return (
                <article
                  key={reservation.reservationId}
                  className={`hotel-receipt-card ${isConfirmed ? 'hotel-receipt-confirmed' : 'hotel-receipt-cancelled'}`}
                >
                  <div className="hotel-card-heading">
                    <div>
                      <div className="hotel-desk-badges">
                        <span
                          className={`hotel-badge ${isConfirmed ? 'hotel-badge-success' : 'hotel-badge-muted'}`}
                        >
                          {isConfirmed ? (
                            <>
                              <CheckCircle2 size={12} aria-hidden="true" />
                              Confirmed Sandbox Reservation
                            </>
                          ) : (
                            <>
                              <XCircle size={12} aria-hidden="true" />
                              Cancelled Sandbox Reservation
                            </>
                          )}
                        </span>
                        <span className="hotel-badge hotel-badge-sandbox">
                          {reservation.sandboxLabel}
                        </span>
                      </div>
                      <h4>
                        {reservation.reservationId} · {reservation.roomName}
                      </h4>
                    </div>
                    <strong className="hotel-receipt-total">
                      {formatUsd(reservation.totalUsd)} USD
                    </strong>
                  </div>

                  <p className="hotel-quote-summary">
                    Guest: <strong>{reservation.guestName}</strong> ·{' '}
                    {reservation.checkIn} to {reservation.checkOut} (
                    {reservation.nights} night
                    {reservation.nights === 1 ? '' : 's'}, {reservation.guests}{' '}
                    guest{reservation.guests === 1 ? '' : 's'}) ·{' '}
                    {reservation.includeBreakfast
                      ? 'Breakfast included'
                      : 'Breakfast excluded'}
                  </p>
                  <p className="hotel-window-note">
                    Quote {reservation.quoteId} · Floor {reservation.floor} (
                    {reservation.elevatorPosition}) · Updated{' '}
                    {formatTimeStamp(reservation.updatedAt)}
                  </p>

                  {isConfirmed ? (
                    isCancelling ? (
                      <div className="hotel-cancel-review">
                        <p className="hotel-policy-box">
                          {reservation.cancellationPolicy}
                        </p>
                        <div className="hotel-cancel-actions">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => setPendingCancelId(null)}
                            disabled={busyAction !== null}
                          >
                            Keep reservation
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="destructive"
                            onClick={() =>
                              void handleConfirmCancel(
                                reservation.reservationId,
                              )
                            }
                            disabled={busyAction !== null}
                          >
                            {busyAction ===
                            `cancel:${reservation.reservationId}`
                              ? 'Cancelling…'
                              : 'Confirm sandbox cancellation'}
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <div className="hotel-receipt-actions">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            setPendingCancelId(reservation.reservationId)
                          }
                          disabled={busyAction !== null}
                        >
                          Cancel reservation
                        </Button>
                      </div>
                    )
                  ) : reservation.cancelledAt ? (
                    <p className="hotel-window-note">
                      Cancelled at {formatTimeStamp(reservation.cancelledAt)} —
                      nightly sandbox inventory restored.
                    </p>
                  ) : null}
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
