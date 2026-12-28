'use client';

import { useState } from 'react';
import { Button } from './ui/button';
import { observeRecipeDialog } from '@/lib/recipe-embed';
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from './ui/dialog';
import { CalendarDays, Users, ChevronDown } from 'lucide-react';
import { preferences, stayNights, type Stay } from '@/lib/hotel/model';
import { getDemoDates } from '@/lib/prompt-context';

export function stayDates(stay: Stay) {
  const formatter = new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
  return [stay.checkIn, stay.checkOut].map((day) => formatter.format(new Date(day))).join(' – ');
}

export function StayPicker({
  stay,
  onSearch,
  busy,
}: {
  stay: Stay;
  onSearch: (stay: Stay) => void;
  busy: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(stay);
  const [error, setError] = useState('');
  const dates = getDemoDates('America/New_York');
  const count = stay.guests.reduce((sum, room) => sum + room.adults + room.children, 0);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) {
          setForm(stay);
          setError('');
        }
        setOpen(next);
      }}
    >
      <DialogTrigger asChild>
        <Button
          variant="outline"
          className="hotel-filters"
          disabled={busy}
          aria-label="Edit dates and guests"
        >
          <CalendarDays />
          {stayDates(stay)} <Users />
          {count} {count === 1 ? 'guest' : 'guests'} <ChevronDown />
        </Button>
      </DialogTrigger>
      <DialogContent ref={observeRecipeDialog} className="hotel-dialog">
        <DialogTitle>Edit your stay</DialogTitle>
        <DialogDescription>Choose 1–14 nights in Boston local time.</DialogDescription>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (!stayNights(form, new Date()).length) {
              setError('Choose a checkout date 1–14 nights after check-in.');
              return;
            }
            onSearch(form);
            setOpen(false);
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
                min={dates[1]}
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
                    {key === 'adults' ? 'Adults' : 'Children, including infants'}
                    <select
                      value={party[key]}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          guests: form.guests.map((p, j) =>
                            j === i ? { ...p, [key]: Number(e.target.value) } : p,
                          ),
                        })
                      }
                    >
                      {(key === 'adults' ? [1, 2, 3, 4] : [0, 1, 2, 3]).map((n) => (
                        <option key={n}>{n}</option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
            </fieldset>
          ))}
          {error && <p role="alert">{error}</p>}
          <Button type="submit" disabled={busy}>
            Find rooms
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
