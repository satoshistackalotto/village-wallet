/**
 * NTAG215/216 command layer for Village Wallet card format v3.
 * Works with any "transport" that can send raw NFC-A bytes. In the app that is
 * react-native-nfc-manager:   { transceive: (b) => NfcManager.nfcAHandler.transceive(b),
 *                                reselect: async () => { cancel + requestTechnology(NfcTech.NfcA) } }
 * In tests it is the simulator in test/ntagSim.ts.
 *
 * Chip facts used (NXP NTAG213/215/216 datasheet):
 *   GET_VERSION 60h -> 8 bytes; byte 6 = 0Fh NTAG213, 11h NTAG215, 13h NTAG216
 *   READ 30h addr -> 16 bytes | WRITE A2h addr d0..d3 -> ACK | PWD_AUTH 1Bh pwd(4) -> PACK(2)
 *   FAST_READ 3Ah start end -> (end-start+1)*4 bytes, one command for many pages
 *   READ_SIG 3Ch 00h -> 32 bytes
 *   Any NAK sends the chip back to IDLE: authentication is lost and the tag must be reselected.
 */
import {
  AUTHLIM, SECRET_PAGE, SECRET_PAGES, PUBLIC_LAST_PAGE, CardKeys, PublicData,
  buildPublicTlv, parsePublicTlv, sealSecret, openSecret, toHex,
} from './cardV3';

export interface Transport {
  transceive(bytes: number[]): Promise<number[]>;
  /** Re-connect to the tag after a NAK (chip returned to IDLE). */
  reselect(): Promise<void>;
}

export class NakError extends Error {
  constructor(public code: number | null, msg?: string) { super(msg || `Card refused the command${code !== null ? ` (NAK ${code})` : ''}`); }
}

export const CHIPS: Record<number, { name: string; cfg0: number; dynLock: number; lastUser: number }> = {
  0x11: { name: 'NTAG215', cfg0: 0x83, dynLock: 0x82, lastUser: 0x81 },
  0x13: { name: 'NTAG216', cfg0: 0xe3, dynLock: 0xe2, lastUser: 0xe1 },
};

// ACCESS byte (page cfg0+1, byte 0): bit7 PROT, bit6 CFGLCK, bits2-0 AUTHLIM
export const ACCESS_PROTECTED = 0x80 | AUTHLIM;
export const ACCESS_LOCKED = 0x80 | 0x40 | AUTHLIM;

async function cmd(t: Transport, bytes: number[]): Promise<number[]> {
  let r: number[];
  try {
    r = await t.transceive(bytes);
  } catch (e: any) {
    // Android reports most NAKs as an exception ("Transceive failed")
    throw new NakError(null, e?.message ? `Card refused the command: ${e.message}` : undefined);
  }
  if (r.length === 1 && r[0] !== 0x0a) throw new NakError(r[0]); // 4-bit NAK delivered as a byte
  return r;
}

export const getVersion = (t: Transport) => cmd(t, [0x60]);
export const readPages = async (t: Transport, page: number) => Uint8Array.from(await cmd(t, [0x30, page]));
export async function writePage(t: Transport, page: number, data: ArrayLike<number>) {
  if (data.length !== 4) throw new Error('A page is 4 bytes');
  const r = await cmd(t, [0xa2, page, data[0], data[1], data[2], data[3]]);
  if (r.length && !(r.length === 1 && r[0] === 0x0a)) throw new NakError(r[0]);
}
export async function pwdAuth(t: Transport, pwd: Uint8Array): Promise<Uint8Array> {
  return Uint8Array.from(await cmd(t, [0x1b, ...pwd]));
}
export const readSig = async (t: Transport) => Uint8Array.from(await cmd(t, [0x3c, 0x00]));

/**
 * Pages per FAST_READ. 32 pages = 128 bytes per answer: well inside Android's NFC-A limit
 * (typically 253 bytes), so one or two commands replace up to 27 single READs.
 */
export const FAST_READ_PAGES = 32;

/** Many pages in one command (FAST_READ). The range must not cross into a protected area. */
export async function fastRead(t: Transport, first: number, last: number): Promise<Uint8Array> {
  const r = await cmd(t, [0x3a, first, last]);
  if (r.length !== (last - first + 1) * 4) throw new NakError(null, `FAST_READ returned ${r.length} bytes`);
  return Uint8Array.from(r);
}

export async function readRange(t: Transport, first: number, count: number): Promise<Uint8Array> {
  const out = new Uint8Array(count * 4);
  for (let p = 0; p < count; p += FAST_READ_PAGES) {
    const n = Math.min(FAST_READ_PAGES, count - p);
    out.set(await fastRead(t, first + p, first + p + n - 1), p * 4);
  }
  return out;
}

export async function identify(t: Transport) {
  const v = await getVersion(t);
  const chip = CHIPS[v[6]];
  if (!chip || v[1] !== 0x04 || v[2] !== 0x04) {
    throw new Error(v[6] === 0x0f ? 'NTAG213 is too small for Village Wallet v3. Use NTAG215 or NTAG216.' : 'This is not an NTAG215/216 card.');
  }
  const p0 = await readPages(t, 0x00); // pages 0-3
  const uid = Uint8Array.from([p0[0], p0[1], p0[2], p0[4], p0[5], p0[6], p0[7]]);
  return { chip, uid, cc: p0.slice(12, 16) };
}

/**
 * Read the public part (no PIN needed). Reads only the pages the NDEF message uses: the first
 * READ gives its length, then one FAST_READ fetches the rest (2-3 commands instead of 27).
 */
export async function readPublic(t: Transport) {
  const { chip, uid } = await identify(t);
  const head = await readPages(t, 4); // pages 4-7
  let i = 0;
  while (i < 16 && head[i] === 0x00) i++; // NULL TLVs
  let total = PUBLIC_LAST_PAGE - 4 + 1; // unknown layout: read the whole public area
  if (i < 13 && head[i] === 0x03) {
    const long = head[i + 1] === 0xff;
    const len = long ? (head[i + 2] << 8) | head[i + 3] : head[i + 1];
    const bytes = i + (long ? 4 : 2) + len + 1; // + terminator
    total = Math.min(PUBLIC_LAST_PAGE - 4 + 1, Math.ceil(bytes / 4));
  }
  const bytes = new Uint8Array(total * 4);
  bytes.set(head.slice(0, Math.min(16, total * 4)));
  if (total > 4) bytes.set(await readRange(t, 8, total - 4), 16);
  return { chip, uid, data: parsePublicTlv(bytes) };
}

/** Is this a blank, never-protected card? */
export async function isBlank(t: Transport, cfg0: number): Promise<boolean> {
  const cfg = await readPages(t, cfg0); // AUTH0 is cfg0 byte 3; readable only while unprotected
  // AUTH0 = FFh means nothing is protected yet, even if PWD/ACCESS were written by a write
  // that dropped out before its last step (seen on real phones): such a card can be written
  // again. A frozen configuration (CFGLCK, ACCESS bit 6) can't be changed, so it isn't blank.
  return cfg[3] === 0xff && (cfg[4] & 0x40) === 0;
}

export interface WriteResult { chip: string; uid: string; address: string }

/**
 * Write a v3 card. Steps 1-5 make the card protected; step 6 verifies; step 7 (lockForever)
 * sets the irreversible locks and is a separate call so the prototype can test it on spare cards.
 */
export async function writeCard(
  t: Transport, priv: Uint8Array, keys: CardKeys, uid: Uint8Array, pub: PublicData, url: string | null = null,
): Promise<WriteResult> {
  const { chip, uid: uidNow } = await identify(t);
  if (toHex(uidNow) !== toHex(uid)) throw new Error('A different card was tapped');
  if (!(await isBlank(t, chip.cfg0))) throw new Error('This card is already protected or used. Use a new card.');

  // 1. secret blob into the protected area
  const blob = sealSecret(priv, keys, uid, pub.addr, pub.serial);
  for (let i = 0; i < SECRET_PAGES; i++) await writePage(t, SECRET_PAGE + i, blob.subarray(i * 4, i * 4 + 4));
  // 2. public NDEF from page 4
  const tlv = buildPublicTlv(pub, url);
  const padded = new Uint8Array(Math.ceil(tlv.length / 4) * 4);
  padded.set(tlv);
  for (let i = 0; i < padded.length / 4; i++) await writePage(t, 4 + i, padded.subarray(i * 4, i * 4 + 4));
  // 3. password + expected answer
  await writePage(t, chip.cfg0 + 2, keys.pwd);
  await writePage(t, chip.cfg0 + 3, [keys.pack[0], keys.pack[1], 0, 0]);
  // 4. ACCESS: PROT=1 (read+write need password), AUTHLIM=4 (5th wrong PIN locks)
  await writePage(t, chip.cfg0 + 1, [ACCESS_PROTECTED, 0, 0, 0]);
  // 5. AUTH0 last: this switches protection on. Keep the mirror bytes as they were.
  const cfg = await readPages(t, chip.cfg0);
  await writePage(t, chip.cfg0, [cfg[0], cfg[1], cfg[2], SECRET_PAGE]);

  // 6. verify with a fresh connection, exactly as a payment would
  await t.reselect();
  const back = await openCard(t, keys);
  if (back.publicData.addr.toLowerCase() !== pub.addr.toLowerCase()) throw new Error('Verification failed: address mismatch');
  if (toHex(back.privateKey) !== toHex(priv)) throw new Error('Verification failed: key mismatch');
  back.privateKey.fill(0);
  return { chip: chip.name, uid: toHex(uid), address: pub.addr };
}

/**
 * IRREVERSIBLE. Makes the public part read-only forever and freezes the configuration.
 * Call only after writeCard() verified. Needs the PIN-derived password.
 */
export async function lockForever(t: Transport, keys: CardKeys) {
  // Safe to run again after an interrupted run (seen on the Galaxy S6, 24 Dec 2026): each step
  // is skipped if already done. Writing page 3 or 2 again would be refused once the static lock
  // bits are set, so a second run used to fail at the very first write.
  const { chip } = await identify(t);
  const pack = await pwdAuth(t, keys.pwd);
  if (toHex(pack) !== toHex(keys.pack)) throw new Error('Card gave the wrong answer: not the card we wrote');
  const p2 = await readPages(t, 0x02); // pages 2-5: p2[2..3] static lock bytes, p2[4..7] CC (page 3)
  // CC read-only marker (byte 3 = 0Fh)
  if (p2[7] !== 0x0f) await writePage(t, 0x03, [p2[4], p2[5], p2[6], 0x0f]);
  // static locks for pages 03h-0Fh
  if (p2[2] !== 0xff || p2[3] !== 0xff) await writePage(t, 0x02, [0, 0, 0xff, 0xff]);
  // dynamic locks for pages 10h-6Fh (16-page blocks: bits 0-5) + their block-lock bits
  const dyn = await readPages(t, chip.dynLock);
  if ((dyn[0] & 0x3f) !== 0x3f || (dyn[2] & 0x07) !== 0x07) await writePage(t, chip.dynLock, [0x3f, 0x00, 0x07, 0x00]);
  // freeze configuration (CFGLCK) keeping PROT + AUTHLIM: last, after everything else is locked
  const cfg = await readPages(t, chip.cfg0);
  if ((cfg[4] & 0x40) === 0) await writePage(t, chip.cfg0 + 1, [0x80 | 0x40 | (cfg[4] & 0x07), 0, 0, 0]);
}

/** Unlock with the PIN-derived password, read and decrypt. Throws NakError on a wrong PIN. */
export async function openCard(t: Transport, keys: CardKeys) {
  const { chip, uid, data } = await readPublic(t);
  const pack = await pwdAuth(t, keys.pwd); // wrong PIN -> NAK -> chip counts it
  if (toHex(pack) !== toHex(keys.pack)) throw new Error('Card gave the wrong answer: it may be a fake card');
  const blob = await readRange(t, SECRET_PAGE, SECRET_PAGES);
  const privateKey = openSecret(blob, keys, uid, data.addr, data.serial);
  return { chip: chip.name, uid, publicData: data, privateKey };
}
