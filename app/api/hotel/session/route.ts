import { NextRequest, NextResponse } from 'next/server';
import { cookieName, guest, ticket } from '@/lib/hotel/access';

export function GET(request: NextRequest) {
  const response = NextResponse.json(
    { source: 'Sandbox' },
    { headers: { 'Cache-Control': 'private, no-store' } },
  );
  const framed = request.nextUrl.protocol === 'https:' && request.headers.get('x-recipe-frame') === '1';
  if (!guest(request))
    response.cookies.set(cookieName, ticket('guest'), {
      httpOnly: true,
      sameSite: framed ? 'none' : 'strict',
      partitioned: framed,
      secure: request.nextUrl.protocol === 'https:',
      path: '/',
      maxAge: 30 * 86400,
    });
  return response;
}
