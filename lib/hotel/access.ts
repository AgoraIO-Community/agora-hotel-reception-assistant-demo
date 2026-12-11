import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import type { NextRequest } from 'next/server';

export const cookieName = 'hotel_guest';
type Audience = 'guest' | 'agent';
function signature(payload: string) {
  const key =
    process.env.HOTEL_SESSION_SECRET || process.env.NEXT_AGORA_APP_CERTIFICATE;
  if (!key) throw new Error('Missing hotel session signing key');
  return createHmac('sha256', key)
    .update('hotel-reception-v1:' + payload)
    .digest('base64url');
}
export function ticket(audience: Audience, owner = randomUUID() as string) {
  const lifetime = audience === 'guest' ? 30 * 86400 : 15 * 60;
  const payload = [
    audience,
    owner,
    Math.floor(Date.now() / 1000) + lifetime,
    ...(audience === 'agent' ? [randomUUID()] : []),
  ].join('.');
  return payload + '.' + signature(payload);
}
function verify(raw: string | undefined, audience: Audience) {
  if (!raw || raw.length > 160) return null;
  const parts = raw.split('.');
  const [scope, owner, expires] = parts;
  const mac = parts.at(-1)!;
  if (
    (parts.length !== 4 && !(audience === 'agent' && parts.length === 5)) ||
    scope !== audience ||
    !/^[a-f0-9-]{36}$/.test(owner) ||
    !/^\d+$/.test(expires) ||
    Number(expires) <= Date.now() / 1000
  )
    return null;
  const expected = Buffer.from(signature(parts.slice(0, -1).join('.')));
  const supplied = Buffer.from(mac);
  return expected.length === supplied.length &&
    timingSafeEqual(expected, supplied)
    ? owner
    : null;
}
export function guest(request: NextRequest) {
  return verify(request.cookies.get(cookieName)?.value, 'guest');
}
export function agentGuest(request: NextRequest) {
  return verify(
    request.headers.get('authorization')?.replace(/^Bearer /, ''),
    'agent',
  );
}
export function toolOrigin() {
  const configured =
    process.env.HOTEL_TOOL_ORIGIN ||
    (process.env.VERCEL_URL && 'https://' + process.env.VERCEL_URL);
  try {
    const url = new URL(configured || '');
    if (url.protocol === 'https:' && !url.username && !url.password)
      return url.origin;
  } catch {
    /* Local voice can answer hotel questions without an HTTPS callback. */
  }
}
