/**
 * Lazywait's tokens, sealed before they reach the database (ADR-0120 §3).
 *
 * AES-256-GCM under a key that lives only in the edge's environment (`LAZYWAIT_TOKEN_KEY`,
 * 32 bytes as base64), so a dump of the database, or a role that reached the credential table
 * past db:check, holds nothing it can use. Web Crypto, which Node and Deno both have: no
 * dependency.
 *
 * A seal is base64url of a fresh 12-byte nonce followed by the ciphertext and its tag. The
 * brand is bound in as additional data, so one brand's seal opened as another's fails.
 */

/** What is sealed: both tokens and when the access token runs out. */
export interface Tokens {
  readonly access_token: string;
  readonly refresh_token: string;
  /** With its offset. */
  readonly access_expires_at: string;
}

/** The sealing key, as crypto.subtle imports it (no DOM lib here, so named through it). */
export type SealKey = Awaited<ReturnType<typeof crypto.subtle.importKey>>;

export class SealBroken extends Error {
  constructor() {
    super('the stored Lazywait tokens could not be opened');
    this.name = 'SealBroken';
  }
}

const enc = new TextEncoder();
const dec = new TextDecoder();

function toBase64Url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text: string): Uint8Array {
  const b64 = text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4);
  const raw = atob(b64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/**
 * `LAZYWAIT_TOKEN_KEY` as a key, or an error that stops the function at start: 32 bytes of
 * standard base64, nothing else.
 */
export async function sealKey(raw: string | undefined): Promise<SealKey> {
  if (raw === undefined || !/^[A-Za-z0-9+/]{43}=$/.test(raw.trim())) {
    throw new Error('LAZYWAIT_TOKEN_KEY is not 32 bytes of base64');
  }
  const bytes = Uint8Array.from(atob(raw.trim()), (c) => c.charCodeAt(0));
  return crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

export async function seal(key: SealKey, brandId: string, tokens: Tokens): Promise<string> {
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const body = enc.encode(JSON.stringify({
    access_token: tokens.access_token, refresh_token: tokens.refresh_token, access_expires_at: tokens.access_expires_at,
  }));
  const sealed = new Uint8Array(await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: nonce, additionalData: enc.encode(brandId) }, key, body));
  const out = new Uint8Array(nonce.length + sealed.length);
  out.set(nonce, 0);
  out.set(sealed, nonce.length);
  return toBase64Url(out);
}

export async function open(key: SealKey, brandId: string, sealedText: string): Promise<Tokens> {
  try {
    const bytes = fromBase64Url(sealedText);
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: bytes.slice(0, 12), additionalData: enc.encode(brandId) }, key, bytes.slice(12));
    const t = JSON.parse(dec.decode(plain)) as Record<string, unknown>;
    if (typeof t['access_token'] !== 'string' || typeof t['refresh_token'] !== 'string'
        || typeof t['access_expires_at'] !== 'string') throw new SealBroken();
    return { access_token: t['access_token'], refresh_token: t['refresh_token'], access_expires_at: t['access_expires_at'] };
  } catch {
    throw new SealBroken();
  }
}
