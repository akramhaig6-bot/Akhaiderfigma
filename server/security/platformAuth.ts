import crypto from 'crypto';

const PASSWORD_PREFIX = 'scrypt:v1';

export function hashPasswordScrypt(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${PASSWORD_PREFIX}:${salt}:${derived}`;
}

export function verifyPasswordScrypt(password: string, storedHash: string): boolean {
  if (!storedHash || !storedHash.startsWith(`${PASSWORD_PREFIX}:`)) return false;
  const parts = storedHash.split(':');
  if (parts.length !== 4) return false;
  const salt = parts[2];
  const expectedHex = parts[3];
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function generateOpaqueToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function hashOpaqueToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

// RFC 4648 Base32 encode/decode for standard TOTP (Google Authenticator / Authy)
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function generateTotpSecret(bytesLength = 20): string {
  const bytes = crypto.randomBytes(bytesLength);
  let bits = 0;
  let value = 0;
  let output = '';
  for (let i = 0; i < bytes.length; i++) {
    value = (value << 8) | bytes[i];
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

function decodeBase32(input: string): Buffer {
  const clean = input.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (let i = 0; i < clean.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(clean[i]);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function generateTotpCode(secretBase32: string, timestampMs = Date.now(), stepSec = 30): string {
  const key = decodeBase32(secretBase32);
  if (key.length === 0) throw new Error('Invalid TOTP secret');
  const counter = Math.floor(timestampMs / 1000 / stepSec);
  const msg = Buffer.alloc(8);
  msg.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  msg.writeUInt32BE(counter >>> 0, 4);
  const hmac = crypto.createHmac('sha1', key).update(msg).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(code % 1_000_000).padStart(6, '0');
}

export function verifyTotpCodeWithStep(
  secretBase32: string,
  code: string,
  timestampMs = Date.now(),
  windowSteps = 1
): number | null {
  const cleanCode = String(code || '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(cleanCode)) return null;
  for (let offset = -windowSteps; offset <= windowSteps; offset++) {
    const candidateMs = timestampMs + offset * 30_000;
    const expected = generateTotpCode(secretBase32, candidateMs);
    if (crypto.timingSafeEqual(Buffer.from(cleanCode), Buffer.from(expected))) {
      return Math.floor(candidateMs / 30_000);
    }
  }
  return null;
}

export function verifyTotpCode(secretBase32: string, code: string, timestampMs = Date.now(), windowSteps = 1): boolean {
  return verifyTotpCodeWithStep(secretBase32, code, timestampMs, windowSteps) !== null;
}

export function buildTotpOtpAuthUri(secretBase32: string, email: string, issuer = 'Ak-TeleHup'): string {
  const label = encodeURIComponent(`${issuer}:${email}`);
  return `otpauth://totp/${label}?secret=${secretBase32}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
}

export function computeLegacyAuditChainHash(
  prevHash: string,
  payload: {
    id: string;
    workspaceId: string;
    actorUserId: string;
    action: string;
    targetType: string;
    targetId: string;
    decision: string;
    detailsJson: string;
    createdAt: string;
  }
): string {
  const serialized = [
    prevHash || 'GENESIS',
    payload.id,
    payload.workspaceId,
    payload.actorUserId,
    payload.action,
    payload.targetType,
    payload.targetId,
    payload.decision,
    payload.detailsJson,
    payload.createdAt,
  ].join('|');
  return crypto.createHash('sha256').update(serialized).digest('hex');
}

export function computeAuditChainHash(
  prevHash: string,
  payload: {
    id: string;
    workspaceId: string;
    actorUserId: string;
    actorEmail?: string;
    actorRole?: string;
    action: string;
    targetType: string;
    targetId: string;
    decision: string;
    detailsJson: string;
    createdAt: string;
  },
  hmacSecret?: string
): string {
  const fields = [
    prevHash || 'GENESIS',
    payload.id,
    payload.workspaceId,
    payload.actorUserId,
    ...(payload.actorEmail !== undefined ? [payload.actorEmail] : []),
    ...(payload.actorRole !== undefined ? [payload.actorRole] : []),
    payload.action,
    payload.targetType,
    payload.targetId,
    payload.decision,
    payload.detailsJson,
    payload.createdAt,
  ];
  const serialized = JSON.stringify(fields);
  if (hmacSecret && hmacSecret.trim()) {
    return crypto.createHmac('sha256', hmacSecret).update(serialized).digest('hex');
  }
  return crypto.createHash('sha256').update(serialized).digest('hex');
}
