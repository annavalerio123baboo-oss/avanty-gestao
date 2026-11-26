import { CredentialDigest } from '../types/domain';

const PBKDF2_ITERATIONS = 100_000;
const SALT_BYTES = 16;
const DERIVED_BITS = 256;
const RECOVERY_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

function assertWebCrypto(): Crypto {
  const cryptoObj = globalThis.crypto;
  if (!cryptoObj || !cryptoObj.subtle || typeof cryptoObj.getRandomValues !== 'function') {
    throw new Error(
      'Web Crypto API indisponível neste ambiente. Autenticação segura exige crypto.subtle e getRandomValues.'
    );
  }
  return cryptoObj;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(hex: string): Uint8Array {
  if (!hex || hex.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(hex)) {
    return new Uint8Array(0);
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length === 0 || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

async function derivePbkdf2Sha256(
  secret: string,
  salt: Uint8Array,
  iterations: number
): Promise<Uint8Array> {
  const cryptoObj = assertWebCrypto();
  const encoder = new TextEncoder();
  const keyMaterial = await cryptoObj.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );

  const saltBuffer = new ArrayBuffer(salt.byteLength);
  new Uint8Array(saltBuffer).set(salt);

  const bits = await cryptoObj.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBuffer,
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    DERIVED_BITS
  );

  return new Uint8Array(bits);
}

export async function hashCredentialSecret(secret: string): Promise<CredentialDigest> {
  const cryptoObj = assertWebCrypto();
  const salt = new Uint8Array(SALT_BYTES);
  cryptoObj.getRandomValues(salt);
  const derived = await derivePbkdf2Sha256(secret, salt, PBKDF2_ITERATIONS);
  return {
    algorithm: 'PBKDF2-SHA256',
    iterations: PBKDF2_ITERATIONS,
    salt: bytesToHex(salt),
    hash: bytesToHex(derived),
  };
}

export async function verifyCredentialSecret(
  secret: string,
  digest: CredentialDigest | undefined
): Promise<boolean> {
  if (!digest || digest.algorithm !== 'PBKDF2-SHA256') {
    return false;
  }
  const saltBytes = hexToBytes(digest.salt);
  const expectedHashBytes = hexToBytes(digest.hash);
  if (
    saltBytes.length < 8 ||
    expectedHashBytes.length !== DERIVED_BITS / 8 ||
    !Number.isFinite(digest.iterations) ||
    digest.iterations < 10_000
  ) {
    return false;
  }
  const actualHashBytes = await derivePbkdf2Sha256(secret, saltBytes, digest.iterations);
  return constantTimeEqual(actualHashBytes, expectedHashBytes);
}

export function generateCryptographicId(prefix: string): string {
  const cryptoObj = assertWebCrypto();
  const bytes = new Uint8Array(12);
  cryptoObj.getRandomValues(bytes);
  return `${prefix}_${bytesToHex(bytes)}`;
}

export function generateRecoveryKey(): string {
  const cryptoObj = assertWebCrypto();
  // 20 caracteres aleatórios do alfabeto sem ambiguidade (~100 bits de entropia)
  const chars: string[] = [];
  const randomBytes = new Uint8Array(20);
  cryptoObj.getRandomValues(randomBytes);
  for (let i = 0; i < randomBytes.length; i += 1) {
    chars.push(RECOVERY_ALPHABET[randomBytes[i] % RECOVERY_ALPHABET.length]);
  }
  const raw = chars.join('');
  return `AVTY-${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}-${raw.slice(12, 16)}-${raw.slice(16, 20)}`;
}

export function normalizeRecoveryKeyInput(input: string): string {
  return input.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function generateInvitationToken(): string {
  const cryptoObj = assertWebCrypto();
  const bytes = new Uint8Array(24);
  cryptoObj.getRandomValues(bytes);
  return `avty_inv_${bytesToHex(bytes)}`;
}

export async function hashTokenSha256(token: string): Promise<string> {
  const cryptoObj = assertWebCrypto();
  const encoder = new TextEncoder();
  const digest = await cryptoObj.subtle.digest('SHA-256', encoder.encode(token.trim()));
  return bytesToHex(new Uint8Array(digest));
}

export function validateEmailFormat(email: string): { ok: boolean; normalized: string; error?: string } {
  const normalized = email.trim().toLowerCase();
  if (!normalized || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) {
    return { ok: false, normalized, error: 'Informe um endereço de e-mail válido.' };
  }
  return { ok: true, normalized };
}

export function validatePasswordStrength(password: string): { ok: boolean; error?: string } {
  if (typeof password !== 'string' || password.length < 8) {
    return { ok: false, error: 'A senha deve ter no mínimo 8 caracteres.' };
  }
  if (!/[A-Za-zÀ-ÿ]/.test(password) || !/\d/.test(password)) {
    return {
      ok: false,
      error: 'A senha deve combinar letras e números para maior segurança.',
    };
  }
  return { ok: true };
}

export function validatePinFormat(pin: string): { ok: boolean; normalized: string; error?: string } {
  const normalized = (pin || '').trim();
  if (!/^\d{4,6}$/.test(normalized)) {
    return {
      ok: false,
      normalized,
      error: 'O PIN individual deve conter entre 4 e 6 dígitos numéricos.',
    };
  }
  if (/^(\d)\1+$/.test(normalized)) {
    return {
      ok: false,
      normalized,
      error: 'Escolha um PIN que não seja uma sequência repetida (ex.: 0000 ou 1111).',
    };
  }
  const sequential = '01234567890987654321';
  if (sequential.includes(normalized)) {
    return {
      ok: false,
      normalized,
      error: 'Escolha um PIN que não seja uma sequência óbvia (ex.: 1234 ou 4321).',
    };
  }
  return { ok: true, normalized };
}

export const MAX_FAILED_ATTEMPTS_BEFORE_LOCK = 5;

export function computeProgressiveLockoutMs(failedAttempts: number): number {
  if (failedAttempts < MAX_FAILED_ATTEMPTS_BEFORE_LOCK) {
    return 0;
  }
  const extraSteps = failedAttempts - MAX_FAILED_ATTEMPTS_BEFORE_LOCK;
  // 1 min -> 5 min -> 15 min -> 30 min (teto)
  const scheduleMs = [60_000, 5 * 60_000, 15 * 60_000, 30 * 60_000];
  return scheduleMs[Math.min(extraSteps, scheduleMs.length - 1)];
}

export function isAccountLocked(
  lockedUntil: string | undefined,
  nowMs: number = Date.now()
): { locked: boolean; remainingSeconds: number } {
  if (!lockedUntil) {
    return { locked: false, remainingSeconds: 0 };
  }
  const lockEndMs = Date.parse(lockedUntil);
  if (!Number.isFinite(lockEndMs) || lockEndMs <= nowMs) {
    return { locked: false, remainingSeconds: 0 };
  }
  return {
    locked: true,
    remainingSeconds: Math.max(1, Math.ceil((lockEndMs - nowMs) / 1000)),
  };
}
