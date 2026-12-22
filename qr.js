import { createHmac, timingSafeEqual } from 'node:crypto';

// Token = recordId.issuedAt.signature. No personal data: the public verify page
// learns only whether the record is genuine and its date.
export function signRecordToken(recordId, issuedAt, secret) {
  if (!secret) throw new Error('QR secret is not configured');
  const payload = `${recordId}.${issuedAt}`;
  return `${payload}.${mac(payload, secret)}`;
}

export function verifyRecordToken(token, secret) {
  if (!secret) throw new Error('QR secret is not configured');
  const parts = String(token).split('.');
  if (parts.length !== 3) return null;
  const [recordId, issuedAt, signature] = parts;

  const expected = Buffer.from(mac(`${recordId}.${issuedAt}`, secret));
  const given = Buffer.from(signature);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;

  return { recordId, issuedAt: Number(issuedAt) };
}

function mac(payload, secret) {
  return createHmac('sha256', secret).update(payload).digest('base64url');
}
