/**
 * Village Wallet card format v3
 * =============================
 * The PIN is protected by the NTAG215/216 chip itself (password + attempt limit).
 * Design: claude/card-v3-design.md
 *
 * Card memory (NTAG215 / NTAG216):
 *   pages 04h..6Fh  public NDEF message, readable by anyone, write-locked after the card is made:
 *                   [optional URI record: CARD_INFO_URL, so phones without the app open the card page]
 *                   Text record: {"v":"3.0","addr","ens","serial","net","i"}
 *                   Readers must look for the Text record, not take record [0].
 *   pages 70h..7Fh  secret blob (64 bytes), readable only after PWD_AUTH
 *   AUTH0 = 70h, PROT = 1 (read+write protected), AUTHLIM = 4 (the 5th wrong PIN locks the card)
 *
 * Keys (all from the 6-digit PIN, bound to this chip's UID and the card serial):
 *   master = PBKDF2-SHA256(PIN, "VW3|<uid hex>|<serial>", i rounds, 32 bytes)
 *            i is stored on the card ("i"); new cards use PBKDF2_ITERATIONS
 *   PWD(4) || PACK(2) = HKDF-SHA256(master, info "VW3-pwd")
 *   encKey(32)        = HKDF-SHA256(master, info "VW3-enc")
 *   secret blob = 0x03 | nonce(12) | AES-256-GCM(encKey, nonce, privateKey 32 bytes, aad) (32 + 16 tag) | 00 00 00
 *   aad = "VW3|<uid hex>|<address lowercase>|<serial>"
 *
 * Pure TypeScript using audited @noble libraries. Runs the same in the app (Hermes) and Node tests.
 */
import { pbkdf2, pbkdf2Async } from '@noble/hashes/pbkdf2';
import { hkdf } from '@noble/hashes/hkdf';
import { sha256 } from '@noble/hashes/sha2';
import { gcm } from '@noble/ciphers/aes';
import { randomBytes } from '@noble/hashes/utils';

export const FORMAT_VERSION = '3.0';
/**
 * PBKDF2 rounds for NEW cards (stored on the card as "i", so it can change later without
 * breaking existing cards). A 6-digit PIN has only 1,000,000 values, so no round count can
 * stop an offline search; the chip's password + wrong-PIN lock is the real protection. Rounds
 * only slow down someone who recorded a payment over the air.
 * Measured 24 Dec 2026, Galaxy S6, release build: ~1.0 ms per round (20,000 rounds = 20 s).
 * 3,000 rounds = ~3 s on that phone, well under 1 s on newer ones.
 */
export const PBKDF2_ITERATIONS = 3000;
export const MIN_ITERATIONS = 1000;
export const MAX_ITERATIONS = 1000000;

/** Rounds to use for a card, from its public data. Refuses values outside the allowed range. */
export function iterationsOf(pub: { i?: unknown } | null | undefined): number {
  const i = pub?.i;
  if (i === undefined || i === null) return PBKDF2_ITERATIONS;
  if (typeof i !== 'number' || !Number.isInteger(i) || i < MIN_ITERATIONS || i > MAX_ITERATIONS) {
    throw new Error('This card\'s data is damaged (bad key-derivation setting).');
  }
  return i;
}
/** Wrong PINs in a row that lock the card for good (owner's decision, 18 Dec 2026). */
export const WRONG_PIN_LIMIT = 5;
/**
 * Value written to the chip. On a real NTAG215 (NXP datasheet; Galaxy S6 Card lab, 24 Dec 2026)
 * AUTHLIM = n counts n wrong PINs, the right PIN still works after them, and the NEXT wrong PIN
 * locks the card. So AUTHLIM = 4 means: the 5th wrong PIN in a row locks it.
 */
export const AUTHLIM = WRONG_PIN_LIMIT - 1;
export const SECRET_PAGE = 0x70; // AUTH0
export const SECRET_PAGES = 16; // 64 bytes
export const PUBLIC_LAST_PAGE = 0x6f;
export const BLOB_VERSION = 0x03;

// Own UTF-8 helpers: Hermes (React Native) may not provide TextDecoder.
const enc = {
  encode(str: string): Uint8Array {
    const out: number[] = [];
    for (const ch of str) {
      const c = ch.codePointAt(0)!;
      if (c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
      else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
      else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    }
    return Uint8Array.from(out);
  },
};
const dec = {
  decode(b: Uint8Array): string {
    let out = '';
    for (let i = 0; i < b.length; ) {
      const c = b[i++];
      let cp: number;
      if (c < 0x80) cp = c;
      else if (c >= 0xc2 && c < 0xe0 && i < b.length) cp = ((c & 0x1f) << 6) | (b[i++] & 63);
      else if (c >= 0xe0 && c < 0xf0 && i + 1 < b.length) cp = ((c & 15) << 12) | ((b[i++] & 63) << 6) | (b[i++] & 63);
      else if (c >= 0xf0 && c < 0xf5 && i + 2 < b.length) cp = ((c & 7) << 18) | ((b[i++] & 63) << 12) | ((b[i++] & 63) << 6) | (b[i++] & 63);
      else cp = 0xfffd;
      out += String.fromCodePoint(cp);
    }
    return out;
  },
};

export const toHex = (b: Uint8Array | number[]) =>
  Array.from(b, (x) => (x & 0xff).toString(16).padStart(2, '0')).join('');
export const fromHex = (h: string): Uint8Array => {
  const s = h.startsWith('0x') ? h.slice(2) : h;
  if (!/^([0-9a-fA-F]{2})*$/.test(s)) throw new Error('Invalid hex');
  return Uint8Array.from(s.match(/../g) || [], (x) => parseInt(x, 16));
};

// ---------- PIN rules ----------
const WEAK_PINS = new Set([
  '123456', '654321', '000000', '111111', '222222', '333333', '444444', '555555', '666666',
  '777777', '888888', '999999', '121212', '112233', '123123', '696969', '159753', '147258',
  '123321', '010203', '102030', '246810', '135790', '987654', '456789', '012345',
]);
export function checkPin(pin: string): string | null {
  if (!/^\d{6}$/.test(pin)) return 'PIN must be exactly 6 digits';
  if (WEAK_PINS.has(pin)) return 'This PIN is too easy to guess';
  if (/^(\d)\1{5}$/.test(pin)) return 'This PIN is too easy to guess';
  return null;
}

// ---------- key derivation ----------
export interface CardKeys {
  pwd: Uint8Array; // 4 bytes, sent to the card in PWD_AUTH
  pack: Uint8Array; // 2 bytes, the card's expected answer
  encKey: Uint8Array; // 32 bytes, never leaves the phone
  iterations: number; // PBKDF2 rounds these keys were made with
}
const kdfSalt = (uid: Uint8Array, serial: string) => enc.encode(`VW3|${toHex(uid)}|${serial}`);

function split(master: Uint8Array, iterations: number): CardKeys {
  const pp = hkdf(sha256, master, undefined, enc.encode('VW3-pwd'), 6);
  const encKey = hkdf(sha256, master, undefined, enc.encode('VW3-enc'), 32);
  master.fill(0);
  return { pwd: pp.slice(0, 4), pack: pp.slice(4, 6), encKey, iterations };
}
const checkRounds = (c: number) => {
  if (!Number.isInteger(c) || c < MIN_ITERATIONS || c > MAX_ITERATIONS) throw new Error('Bad PBKDF2 round count');
  return c;
};

/** Synchronous version (tests). In the app use deriveCardKeysAsync so the screen doesn't freeze. */
export function deriveCardKeys(pin: string, uid: Uint8Array, serial: string, iterations = PBKDF2_ITERATIONS): CardKeys {
  const c = checkRounds(iterations);
  return split(pbkdf2(sha256, enc.encode(pin), kdfSalt(uid, serial), { c, dkLen: 32 }), c);
}
/**
 * CARD LAB ONLY: same derivation without the round-count range check, so throwaway test
 * cards can use a few rounds and the lab stays fast in slow debug builds.
 * Never use for real cards (the app always goes through deriveCardKeysAsync).
 */
export async function deriveKeysForCardLabOnly(pin: string, uid: Uint8Array, serial: string, rounds: number): Promise<CardKeys> {
  if (!Number.isInteger(rounds) || rounds < 1) throw new Error('Bad round count');
  return split(await pbkdf2Async(sha256, enc.encode(pin), kdfSalt(uid, serial), { c: rounds, dkLen: 32 }), rounds);
}
export async function deriveCardKeysAsync(pin: string, uid: Uint8Array, serial: string, iterations = PBKDF2_ITERATIONS): Promise<CardKeys> {
  const c = checkRounds(iterations);
  return split(await pbkdf2Async(sha256, enc.encode(pin), kdfSalt(uid, serial), { c, dkLen: 32 }), c);
}

const aadFor = (uid: Uint8Array, address: string, serial: string) =>
  enc.encode(`VW3|${toHex(uid)}|${address.toLowerCase()}|${serial}`);

// ---------- secret blob ----------
export function sealSecret(privateKey: Uint8Array, keys: CardKeys, uid: Uint8Array, address: string, serial: string): Uint8Array {
  if (privateKey.length !== 32) throw new Error('Private key must be 32 bytes');
  const nonce = randomBytes(12);
  const ct = gcm(keys.encKey, nonce, aadFor(uid, address, serial)).encrypt(privateKey); // 48 bytes
  const blob = new Uint8Array(SECRET_PAGES * 4);
  blob[0] = BLOB_VERSION;
  blob.set(nonce, 1);
  blob.set(ct, 13);
  return blob;
}

/** Throws if the PIN, chip, address or serial don't match (GCM authentication fails). */
export function openSecret(blob: Uint8Array, keys: CardKeys, uid: Uint8Array, address: string, serial: string): Uint8Array {
  if (blob.length < 61 || blob[0] !== BLOB_VERSION) throw new Error('Unknown secret format');
  const nonce = blob.slice(1, 13);
  const ct = blob.slice(13, 61);
  try {
    return gcm(keys.encKey, nonce, aadFor(uid, address, serial)).decrypt(ct);
  } catch {
    throw new Error('Card secret does not match this card (damaged, copied or tampered)');
  }
}

// ---------- public part: NDEF message in a TLV ----------
export interface PublicData { v: string; addr: string; ens: string | null; serial: string; net: string; i?: number }

/**
 * The page a phone WITHOUT the app opens when it taps a card. Written into every card that has
 * the link switched on, and locked there for good: the page itself can be changed on GitHub
 * (e.g. to forward to a new site), the address on cards already made cannot.
 */
export const CARD_INFO_URL = 'https://satoshistackalotto.github.io/village-wallet/card/';

/** One NDEF record (well-known type, TNF 1). */
function ndefRecord(type: number, payload: Uint8Array, first: boolean, last: boolean): Uint8Array {
  const flags = (first ? 0x80 : 0) | (last ? 0x40 : 0) | 0x01;
  if (payload.length <= 255) {
    const r = new Uint8Array(4 + payload.length);
    r.set([flags | 0x10, 0x01, payload.length, type], 0); // SR
    r.set(payload, 4);
    return r;
  }
  const n = payload.length;
  const r = new Uint8Array(7 + n);
  r.set([flags, 0x01, (n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255, type], 0);
  r.set(payload, 7);
  return r;
}

/** URI record payload: 0x04 = "https://" prefix code, then the rest of the address. */
export function uriPayload(url: string): Uint8Array {
  if (!url.startsWith('https://')) throw new Error('Card link must start with https://');
  const rest = enc.encode(url.slice(8));
  const p = new Uint8Array(1 + rest.length);
  p[0] = 0x04;
  p.set(rest, 1);
  return p;
}

export function buildPublicTlv(data: PublicData, url: string | null = null): Uint8Array {
  const json = enc.encode(JSON.stringify(data));
  const payload = new Uint8Array(3 + json.length);
  payload.set([0x02, 0x65, 0x6e], 0); // UTF-8, language "en"
  payload.set(json, 3);
  const parts: Uint8Array[] = [];
  if (url) parts.push(ndefRecord(0x55, uriPayload(url), true, false)); // "U" first: phones open it
  parts.push(ndefRecord(0x54, payload, !url, true));                    // "T": the wallet data
  const record = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { record.set(p, o); o += p.length; }
  const lenBytes = record.length < 0xff ? [record.length] : [0xff, (record.length >> 8) & 255, record.length & 255];
  const tlv = new Uint8Array(1 + lenBytes.length + record.length + 1);
  tlv.set([0x03, ...lenBytes], 0);
  tlv.set(record, 1 + lenBytes.length);
  tlv[tlv.length - 1] = 0xfe; // terminator
  const maxBytes = (PUBLIC_LAST_PAGE - 4 + 1) * 4 - 16; // keep a 4-page gap before the secret
  if (tlv.length > maxBytes) throw new Error('Public card data too long');
  return tlv;
}

/** Parse the public part from raw bytes read from page 4 onwards. */
export function parsePublicTlv(bytes: Uint8Array): PublicData {
  let i = 0;
  while (i < bytes.length && bytes[i] !== 0x03) {
    if (bytes[i] === 0x00) { i++; continue; } // NULL TLV
    if (bytes[i] === 0xfe) break;
    const l = bytes[i + 1] === 0xff ? (bytes[i + 2] << 8) | bytes[i + 3] : bytes[i + 1];
    i += (bytes[i + 1] === 0xff ? 4 : 2) + l; // skip other TLVs
  }
  if (bytes[i] !== 0x03) throw new Error('No NDEF message on card');
  let len = bytes[i + 1];
  let p = i + 2;
  if (len === 0xff) { len = (bytes[i + 2] << 8) | bytes[i + 3]; p = i + 4; }
  const text = findTextRecord(parseNdefMessage(bytes.slice(p, p + len)));
  if (!text) throw new Error('Card record is not text');
  return decodeTextPayload(text.payload);
}

export interface NdefRec { tnf: number; type: number[]; payload: number[] }

/** Split an NDEF message into its records (short and long records, optional ID field). */
export function parseNdefMessage(msg: ArrayLike<number>): NdefRec[] {
  const m = Array.from(msg, (x) => x & 0xff);
  const out: NdefRec[] = [];
  let i = 0;
  while (i < m.length && out.length < 16) {
    const h = m[i];
    const sr = (h & 0x10) !== 0;
    const il = (h & 0x08) !== 0;
    const typeLen = m[i + 1];
    let j = i + 2;
    const payLen = sr ? m[j++] : ((m[j] << 24) | (m[j + 1] << 16) | (m[j + 2] << 8) | m[j + 3]) >>> 0;
    if (!sr) j += 4;
    const idLen = il ? m[j++] : 0;
    const type = m.slice(j, j + typeLen); j += typeLen + idLen;
    if (j + payLen > m.length) throw new Error('Card data is cut short');
    out.push({ tnf: h & 0x07, type, payload: m.slice(j, j + payLen) });
    i = j + payLen;
    if (h & 0x40) break; // ME: last record
  }
  return out;
}

/** The wallet data is the first well-known Text record ("T"), wherever it is in the message. */
export function findTextRecord<R extends { tnf?: number; type?: ArrayLike<number> | string }>(recs: R[] | null | undefined): R | undefined {
  return (recs || []).find((r) => {
    const t = typeof r.type === 'string' ? r.type : String.fromCharCode(...Array.from(r.type || [], (x) => x & 0xff));
    return r.tnf === 1 && t === 'T';
  });
}

/** Decode an NDEF Text record payload (status byte, language code, UTF-8 JSON). */
export function decodeTextPayload(payload: ArrayLike<number>): PublicData {
  const b = Uint8Array.from(Array.from(payload, (x) => x & 0xff));
  const status = b[0];
  if (status & 0x80) throw new Error('UTF-16 card text not supported in v3');
  return JSON.parse(dec.decode(b.slice(1 + (status & 0x3f))));
}

export const isV3 = (card: any) => card && card.v === FORMAT_VERSION && !card.ekey;
