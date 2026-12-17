import { NextRequest, NextResponse } from 'next/server';
import { guest, agentGuest } from '@/lib/hotel/access';
import { money, result, type HotelResult } from '@/lib/hotel/model';
import { confirmSpokenBooking } from '@/lib/hotel/voice-confirmation';
import { hotelAction } from '@/lib/hotel/service';

function voiceReply(reply: HotelResult) {
  const desk = reply.desk;
  if (!desk?.quote) return reply;
  // Give the speaker ready-to-read prices, including on lookup and recovery.
  const { subtotalCents, taxCents, totalCents, ...quote } = desk.quote;
  let summary = reply.summary;
  if (reply.status === 'quoted' && quote.reviewQuestion && quote.voiceCode) {
    summary = `Confirm booking ${quote.voiceCode}?`;
    quote.reviewQuestion = summary;
  }
  return {
    ...reply,
    summary,
    desk: {
      ...desk,
      quote: {
        ...quote,
        subtotal: money(subtotalCents),
        tax: money(taxCents),
        total: money(totalCents),
      },
    },
  };
}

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
  if (input.action === 'confirm_spoken_booking') {
    if (!voice) return NextResponse.json(result('unauthorized','A verified voice session is required.'), {status:403,headers});
    const token = request.headers.get('authorization')!.replace(/^Bearer /, '');
    return NextResponse.json(voiceReply(await confirmSpokenBooking(owner, token)), { headers });
  }
  if (input.action === 'reserve_room' && (voice || input.consent?.method === 'voice')) {
    return NextResponse.json(result('unauthorized', 'Only the guest can confirm the current quote. Read back the quote and wait for their confirmation.'), {status:403, headers});
  }
  const reply = await hotelAction(owner, input);
  // A tool caller must receive the spoken outage/pending result even on a storage failure.
  return NextResponse.json(voice ? voiceReply(reply) : reply, { headers });
}
