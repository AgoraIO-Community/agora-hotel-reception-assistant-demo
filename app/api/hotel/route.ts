import { NextRequest, NextResponse } from 'next/server';
import { guest, agentGuest } from '@/lib/hotel/access';
import { result } from '@/lib/hotel/model';
import { hotelAction } from '@/lib/hotel/service';

export async function POST(request: NextRequest) {
  const headers = { 'Cache-Control': 'private, no-store' };
  const voice = request.headers.has('authorization');
  const owner = voice ? agentGuest(request) : guest(request);
  const origin = request.headers.get('origin');
  const sameHost =
    !origin ||
    (URL.canParse(origin) &&
      new URL(origin).host === request.headers.get('host'));
  if (
    !owner ||
    (!voice &&
      (!sameHost || request.headers.get('sec-fetch-site') === 'cross-site'))
  )
    return NextResponse.json(
      result('unauthorized', 'Reopen the hotel page to restore your session.'),
      { status: 403, headers },
    );
  const input = await request.json().catch(() => null);
  if (!input || typeof input !== 'object' || Array.isArray(input))
    return NextResponse.json(result('invalid', 'Expected a hotel request.'), {
      status: 400,
      headers,
    });
  // HTTP tool templates can interpolate their boolean argument as a string.
  if (voice && input.confirmed === 'true') input.confirmed = true;
  const reply = await hotelAction(owner, input);
  // A tool caller must receive the spoken outage/pending result even on a storage failure.
  return NextResponse.json(reply, { headers });
}
