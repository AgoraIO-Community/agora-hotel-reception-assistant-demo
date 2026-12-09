import crypto from 'node:crypto';

const localSecret = crypto.randomBytes(32).toString('hex');

export interface DemoSessionClaims {
  channelName: string;
  participantId: string;
  issuedAt: number;
}

function resolveSessionSecret(secret?: string): string {
  const resolved =
    secret ||
    process.env.SCENARIO_SESSION_SECRET ||
    process.env.NEXT_AGORA_APP_CERTIFICATE ||
    localSecret;
  return resolved;
}

/**
 * Create an HMAC-SHA256 signed session token binding an agent HTTP tool call to a participant and channel.
 */
export function signDemoSession(params: {
  channelName: string;
  participantId: string;
  secret?: string;
  issuedAt?: number;
}): string {
  const issuedAt = params.issuedAt ?? Math.floor(Date.now() / 1000);
  const payload = JSON.stringify({
    c: params.channelName,
    p: params.participantId,
    iat: issuedAt,
  });
  const payloadB64 = Buffer.from(payload, 'utf8').toString('base64url');
  const signature = crypto
    .createHmac('sha256', resolveSessionSecret(params.secret))
    .update(payloadB64)
    .digest('base64url');
  return `${payloadB64}.${signature}`;
}

/**
 * Verify an HMAC-SHA256 signed X-Demo-Session header token and extract its claims.
 */
export function verifyDemoSession(
  token: string | null | undefined,
  secret?: string,
): DemoSessionClaims | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;

  const [payloadB64, providedSig] = parts;
  if (!payloadB64 || !providedSig) return null;

  const expectedSig = crypto
    .createHmac('sha256', resolveSessionSecret(secret))
    .update(payloadB64)
    .digest('base64url');

  const providedBuf = Buffer.from(providedSig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (
    providedBuf.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(providedBuf, expectedBuf)
  ) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(payloadB64, 'base64url').toString('utf8'),
    ) as { c?: unknown; p?: unknown; iat?: unknown };

    if (
      typeof parsed.c !== 'string' ||
      parsed.c.length === 0 ||
      typeof parsed.p !== 'string' ||
      parsed.p.length === 0 ||
      typeof parsed.iat !== 'number' ||
      !Number.isSafeInteger(parsed.iat) ||
      Math.abs(Math.floor(Date.now() / 1000) - parsed.iat) > 15 * 60
    ) {
      return null;
    }

    return {
      channelName: parsed.c,
      participantId: parsed.p,
      issuedAt: parsed.iat,
    };
  } catch {
    return null;
  }
}
