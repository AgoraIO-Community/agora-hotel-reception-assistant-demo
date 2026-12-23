import { result, type HotelResult } from './model';

let starting: Promise<void> | undefined;
export function ensureHotelGuest() {
  if (!starting)
    starting = fetch('/api/hotel/session', { headers: { 'X-Recipe-Frame': window.self !== window.top ? '1' : '0' }, cache: 'no-store', signal: AbortSignal.timeout(3500) })
      .then((response) => {
        if (!response.ok) throw new Error('Could not initialize guest session');
      })
      .catch((error) => {
        starting = undefined;
        throw error;
      });
  return starting;
}
export async function hotelRequest(
  input: Record<string, unknown>,
): Promise<HotelResult> {
  try {
    await ensureHotelGuest();
    const response = await fetch('/api/hotel', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
      signal: AbortSignal.timeout(16000),
      cache: 'no-store',
    });
    if (!response.ok) {
      if (response.status === 403) {
        starting = undefined;
        if (window.self !== window.top)
          return result('unavailable', 'Guest session unavailable. Open the demo in a new tab to allow browser storage.');
      }
      throw new Error('Hotel request failed');
    }
    return await response.json();
  } catch {
    if (input.action === 'reserve_room')
      return result(
        'pending',
        'Confirmation outcome unknown. Check this confirmation before trying again.',
      );
    return result(
      'unavailable',
      input.action === 'get_reservation' || input.action === 'view_stay'
        ? 'Reservation lookup is temporarily unavailable. Try again later.'
        : 'Availability is temporarily unavailable. You can still ask about hotel policies and reference rates.',
    );
  }
}
