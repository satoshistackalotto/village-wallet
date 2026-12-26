/**
 * Village Wallet card format v3: the steps the app runs, with no screens in them.
 * Screens call these; tests run them against the NTAG simulator (test/flows.test.ts).
 *
 * Creating a card takes two taps:
 *   tap 1  inspectBlankCard()  -> chip UID, refuses cards that already hold a wallet
 *   (card can be lifted)  prepareKeys()  -> PIN-derived keys (slow on purpose, 150k PBKDF2 rounds)
 *   tap 2  writeNewCard()      -> secret + public part + password + 5-try limit, verified, then locked
 *
 * Paying takes two taps too (the first is the normal "read card" tap that shows the balance):
 *   tap 1  (app's normal NDEF read) -> public data + chip UID
 *   (card can be lifted)  prepareKeys(pin, uid, serial)
 *   tap 2  unlockCard()        -> checks it's the same card BEFORE sending the password,
 *                                 then PWD_AUTH, reads and decrypts the key, checks the address
 *
 * Wrong PINs are counted by the chip itself. After 5 wrong PINs in a row the card locks
 * for good; the owner recovers with the backup key.
 */
import { ethers } from 'ethers';
import { randomBytes } from '@noble/hashes/utils';
import { addressFromPrivateKey, signTransaction } from './signer';
import {
  FORMAT_VERSION, SECRET_PAGE, SECRET_PAGES, CardKeys, PublicData,
  checkPin, deriveCardKeysAsync, openSecret, toHex, fromHex, decodeTextPayload, iterationsOf, parseNdefMessage, findTextRecord, NdefRec,
} from './cardV3';
import {
  Transport, NakError, identify, readPages, readRange, writeCard, lockForever, pwdAuth, readPublic,
} from './ntag';

// ---------- errors the screens turn into messages ----------
export type FlowErrorCode =
  | 'WRONG_CHIP'          // not an NTAG215/216
  | 'HAS_WALLET'          // card already holds a Village Wallet (any format): never overwrite
  | 'HAS_OTHER_DATA'      // card holds some other NFC data: ask before overwriting
  | 'NOT_BLANK'           // card is password-protected or locked already
  | 'DIFFERENT_CARD'      // second tap was a different card
  | 'WRONG_PIN_OR_LOCKED' // chip refused the password (wrong PIN, or the card has locked itself)
  | 'FAKE_CARD'           // chip accepted but answered wrongly: not the card that was written
  | 'TAMPERED'            // secret doesn't decrypt or doesn't match the address
  | 'BAD_PIN'             // PIN doesn't meet the rules (create only)
  | 'BAD_KEY'             // backup key isn't a valid private key
  | 'BAD_RANDOM'          // the phone's secure random source failed its self-test: no key made
  | 'CARD_LOST';          // card moved away / NFC error mid-way

export class CardFlowError extends Error {
  constructor(public code: FlowErrorCode, message: string, public detail?: string) {
    super(message);
  }
}

const SECP256K1_N = 'fffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141';

/** A valid secp256k1 private key is 32 bytes, not zero, and below the curve order. */
export function isValidPrivateKey(k: Uint8Array): boolean {
  if (k.length !== 32) return false;
  const h = toHex(k);
  return h !== '0'.repeat(64) && h < SECP256K1_N; // same-length lowercase hex compares like numbers
}

export interface NewWallet { privateKey: Uint8Array; address: string }

/** Fresh random wallet. Uses the phone's secure random source (react-native-get-random-values). */
/**
 * Self-test of the phone's secure random source, run before every new key.
 * The 2026 Coldcard theft came from keys made with a random source that was far less random than
 * it should have been. No test can prove randomness, but this catches a dead, stuck or
 * constant source: two draws must differ, and each must contain many different byte values
 * (32 truly random bytes almost always hold about 30; fewer than 12 practically never happens).
 */
export function checkRandomSource(): void {
  const a = randomBytes(32);
  const b = randomBytes(32);
  const variety = (x: Uint8Array) => new Set(Array.from(x)).size;
  if (a.every((v, i) => v === b[i]) || variety(a) < 12 || variety(b) < 12) {
    throw new CardFlowError('BAD_RANDOM',
      "This phone's secure random number source isn't working properly, so no key was made. Don't make cards on this phone.");
  }
}

export function newWallet(): NewWallet {
  checkRandomSource();
  for (;;) {
    const k = randomBytes(32);
    if (isValidPrivateKey(k)) return { privateKey: k, address: addressFromPrivateKey(k) };
  }
}

/** Wallet from a backup key typed or pasted by the owner ("0x" optional, spaces ignored). */
export function importPrivateKey(input: string): NewWallet {
  const s = input.replace(/\s+/g, '').toLowerCase();
  const h = s.startsWith('0x') ? s.slice(2) : s;
  if (!/^[0-9a-f]{64}$/.test(h)) {
    throw new CardFlowError('BAD_KEY', 'A backup key is 64 characters (0-9, a-f), optionally starting with 0x.');
  }
  const k = fromHex(h);
  if (!isValidPrivateKey(k)) throw new CardFlowError('BAD_KEY', 'This is not a valid private key.');
  return { privateKey: k, address: addressFromPrivateKey(k) };
}

/** Card serial: printed on the card and part of the key derivation. Random so it can't be guessed. */
export function newSerial(): string {
  return 'VW3-' + toHex(randomBytes(4)).toUpperCase();
}

/** The backup key as the owner writes it down / imports it into MetaMask. */
export const backupKeyText = (k: Uint8Array) => '0x' + toHex(k);

// ---------- what's on a card already ----------
export interface CardContents {
  empty: boolean;     // no NDEF message, or an empty one
  isWallet: boolean;  // looks like a Village Wallet card (v1/v2 JSON, old "key|ens" text, or v3)
  address?: string;   // wallet address if the card shows one
  v3?: boolean;       // the public part is a v3 card's
  text?: string;      // first text record, if any (not shown to the user if it's a wallet)
}

/** Read the NDEF area of an unprotected card and say what it holds. */
async function readContents(t: Transport): Promise<CardContents> {
  const bytes = await readRange(t, 4, 0x20); // first 128 bytes are enough to recognise it
  let i = 0;
  while (i < bytes.length && bytes[i] === 0x00) i++; // NULL TLVs
  if (bytes[i] !== 0x03) return { empty: true, isWallet: false };
  let len = bytes[i + 1];
  let p = i + 2;
  if (len === 0xff) { len = (bytes[i + 2] << 8) | bytes[i + 3]; p = i + 4; }
  if (len === 0) return { empty: true, isWallet: false };
  // Longer messages may run past what we read: read again with the real length.
  const all = p + len > bytes.length ? await readRange(t, 4, Math.min(0x6c, Math.ceil((p + len) / 4))) : bytes;
  let recs: NdefRec[];
  try { recs = parseNdefMessage(all.slice(p, p + len)); } catch { return { empty: false, isWallet: false }; }
  const textRec = findTextRecord(recs);
  if (!textRec) return { empty: false, isWallet: false };
  const payload = textRec.payload;
  let text = '';
  try {
    const status = payload[0];
    const raw = payload.slice(1 + (status & 0x3f));
    text = Array.from(raw, (c) => String.fromCharCode(c)).join(''); // only used for pattern checks
    const data: any = decodeTextPayload(payload); // JSON?
    const isWallet = !!(data && (data.ekey || data.encPrivKey || data.addr));
    const v3 = !!(data && data.v === '3.0' && !data.ekey && !data.encPrivKey);
    return { empty: false, isWallet, v3, address: data?.addr, text: isWallet ? undefined : text };
  } catch {
    // Not JSON. Old cards stored "encryptedKey|ensName"; CryptoJS v1 keys start "U2FsdGVk".
    const isWallet = /^U2FsdGVk/.test(text) || /^v2:/.test(text) || /^[A-Za-z0-9+/=:]{40,}\|/.test(text);
    return { empty: false, isWallet, text: isWallet ? undefined : text };
  }
}

export interface BlankCard { uid: Uint8Array; chip: string; contents: CardContents }

/**
 * Tap 1 when creating a card. Refuses anything that could already hold someone's money.
 * If the card holds other (non-wallet) data, throws HAS_OTHER_DATA: the screen asks the
 * owner, and calls again with allowOverwrite=true if they agree.
 */
export async function inspectBlankCard(t: Transport, allowOverwrite = false): Promise<BlankCard> {
  let id;
  try {
    id = await identify(t);
  } catch (e: any) {
    if (e instanceof NakError) throw new CardFlowError('CARD_LOST', 'Could not read the card. Hold it still and try again.');
    throw new CardFlowError('WRONG_CHIP', e?.message || 'This card type is not supported. Use an NTAG215 or NTAG216 card.');
  }
  // Configuration page: AUTH0 = FFh and PROT = 0 on a card that has never been protected.
  let cfg: Uint8Array;
  try {
    cfg = await readPages(t, id.chip.cfg0);
  } catch {
    throw new CardFlowError('NOT_BLANK', 'This card is password-protected already. Use a new, blank card.');
  }
  // AUTH0 = FFh: nothing protected (also after an earlier write that dropped out before its
  // last step, which can simply be redone). Frozen settings (CFGLCK) can never be changed.
  if (cfg[3] !== 0xff || (cfg[4] & 0x40) !== 0) {
    throw new CardFlowError('NOT_BLANK', 'This card is password-protected already. Use a new, blank card.');
  }
  // Locked pages (lock bits or read-only CC) mean someone has finished this card already.
  const p2 = await readPages(t, 0x02);
  if (p2[2] !== 0 || p2[3] !== 0 || (p2[7] & 0x0f) === 0x0f) {
    throw new CardFlowError('NOT_BLANK', 'This card has been made read-only. Use a new, blank card.');
  }
  const contents = await readContents(t);
  // A FINISHED v3 card is always protected, so an unprotected card with a v3 public part is one
  // whose making was interrupted. Its key was never usable from the card; the backup shown before
  // writing is the only copy. Allow erasing it, but only after a clear warning.
  if (contents.isWallet && contents.v3) {
    if (!allowOverwrite) {
      throw new CardFlowError(
        'HAS_OTHER_DATA',
        `This card was being made but wasn't finished (address ${contents.address}). ` +
          'If you never sent money to that address, erase it and start again. ' +
          'If you did, use the backup key you wrote down for it to move the money first.',
        contents.address,
      );
    }
    return { uid: id.uid, chip: id.chip.name, contents };
  }
  if (contents.isWallet) {
    throw new CardFlowError(
      'HAS_WALLET',
      'This card already holds a wallet' + (contents.address ? ` (${contents.address})` : '') +
        '. It will not be overwritten. Move its funds first, or use a new card.',
      contents.address,
    );
  }
  if (!contents.empty && !allowOverwrite) {
    throw new CardFlowError('HAS_OTHER_DATA', 'This card has other data on it. Overwrite it?', contents.text);
  }
  return { uid: id.uid, chip: id.chip.name, contents };
}

/**
 * Between the taps: turn the PIN into the card password and encryption key. Takes a few seconds.
 * For payments pass the card's public data as `card` so its stored round count ("i") is used.
 */
export async function prepareKeys(
  pin: string, uid: Uint8Array | string, serial: string, forCreate = false, card?: { i?: unknown } | null,
): Promise<CardKeys> {
  if (forCreate) {
    const problem = checkPin(pin);
    if (problem) throw new CardFlowError('BAD_PIN', problem);
  } else if (!/^\d{6}$/.test(pin)) {
    throw new CardFlowError('BAD_PIN', 'The PIN for this card is 6 digits.');
  }
  const u = typeof uid === 'string' ? fromHex(uid.replace(/[:\s]/g, '')) : uid;
  let rounds: number;
  try {
    rounds = iterationsOf(forCreate ? null : card);
  } catch (e: any) {
    throw new CardFlowError('TAMPERED', e?.message || 'This card\'s data is damaged.');
  }
  return deriveCardKeysAsync(pin, u, serial, rounds);
}

export interface NewCardInput {
  wallet: NewWallet;
  keys: CardKeys;
  uid: Uint8Array;
  serial: string;
  ens?: string | null;
  net?: string;
  /** Make the public part read-only and freeze the settings (irreversible). */
  lock: boolean;
  /** Website link written before the wallet data (CARD_INFO_URL), or null for none. Locked with the card. */
  url?: string | null;
}
export interface NewCardResult { chip: string; uid: string; address: string; serial: string; locked: boolean; lockError?: string }

/** Tap 2 when creating a card: write, verify by reading it back with the PIN, then lock. */
export async function writeNewCard(t: Transport, input: NewCardInput): Promise<NewCardResult> {
  const pub: PublicData = {
    v: FORMAT_VERSION,
    addr: ethers.utils.getAddress(input.wallet.address),
    ens: input.ens ? input.ens.trim() : null,
    serial: input.serial,
    net: input.net || 'ethereum',
    i: input.keys.iterations,
  };
  let res;
  try {
    res = await writeCard(t, input.wallet.privateKey, input.keys, input.uid, pub, input.url ?? null);
  } catch (e: any) {
    const m = String(e?.message || e);
    if (/different card/i.test(m)) throw new CardFlowError('DIFFERENT_CARD', 'That was a different card. Tap the same card you tapped first.');
    if (/already protected or used/i.test(m)) throw new CardFlowError('NOT_BLANK', 'This card is not blank any more. Use a new card.', m);
    if (e instanceof NakError) throw new CardFlowError('CARD_LOST', 'The card moved away while writing. Tap it again and hold it still.', m);
    throw new CardFlowError('TAMPERED', 'Writing the card failed its check. Do not use this card.', m);
  }
  const out: NewCardResult = { chip: res.chip, uid: res.uid, address: pub.addr, serial: pub.serial, locked: false };
  if (input.lock) {
    try {
      await t.reselect();
      await lockForever(t, input.keys);
      out.locked = true;
    } catch (e: any) {
      // The card works (it was verified above); only the "read-only" step is missing.
      out.lockError = String(e?.message || e);
    }
  }
  return out;
}

/** Retry just the lock step on a card that was written and verified. */
export async function lockExistingCard(t: Transport, keys: CardKeys, uid: Uint8Array | string): Promise<void> {
  const id = await identify(t);
  const want = typeof uid === 'string' ? uid.toLowerCase().replace(/[:\s]/g, '') : toHex(uid);
  if (toHex(id.uid) !== want) throw new CardFlowError('DIFFERENT_CARD', 'That was a different card.');
  await lockForever(t, keys);
}

export interface ExpectedCard { uid: Uint8Array | string; addr: string; serial: string }
export interface Unlocked { privateKey: Uint8Array; address: string }

const iterationsOfSafe = (d: unknown) => { try { return iterationsOf(d as any); } catch { return -1; } };

/**
 * Tap 2 when paying. Checks this is the card from tap 1 BEFORE sending the password,
 * so a different card never sees (or counts) this card's password.
 */
export async function unlockCard(t: Transport, keys: CardKeys, expect: ExpectedCard): Promise<Unlocked> {
  let pub;
  try {
    pub = await readPublic(t);
  } catch (e: any) {
    if (e instanceof NakError) throw new CardFlowError('CARD_LOST', 'Could not read the card. Hold it still and try again.');
    throw new CardFlowError('DIFFERENT_CARD', 'This is not the card you tapped first.', e?.message);
  }
  const wantUid = typeof expect.uid === 'string' ? expect.uid.toLowerCase().replace(/[:\s]/g, '') : toHex(expect.uid);
  if (toHex(pub.uid) !== wantUid ||
      pub.data.addr.toLowerCase() !== expect.addr.toLowerCase() ||
      pub.data.serial !== expect.serial ||
      iterationsOfSafe(pub.data) !== keys.iterations) {
    throw new CardFlowError('DIFFERENT_CARD', 'This is not the card you tapped first. Tap the same card.');
  }
  let pack: Uint8Array;
  try {
    pack = await pwdAuth(t, keys.pwd); // a wrong PIN is counted by the chip here
  } catch {
    throw new CardFlowError(
      'WRONG_PIN_OR_LOCKED',
      'Wrong PIN. The card locks itself for good after 5 wrong PINs in a row. ' +
        'If you are sure the PIN is right, the card may already be locked: recover the funds with the backup key.',
    );
  }
  if (toHex(pack) !== toHex(keys.pack)) {
    throw new CardFlowError('FAKE_CARD', 'The card gave the wrong answer. It may be a copy or a fake. Do not use it.');
  }
  let privateKey: Uint8Array;
  try {
    const blob = await readRange(t, SECRET_PAGE, SECRET_PAGES);
    privateKey = openSecret(blob, keys, pub.uid, pub.data.addr, pub.data.serial);
  } catch (e: any) {
    if (e instanceof NakError) throw new CardFlowError('CARD_LOST', 'The card moved away. Tap it again and hold it still.');
    throw new CardFlowError('TAMPERED', 'This card\'s secret does not match it. The card may be damaged or tampered with. Do not use it.');
  }
  const address = addressFromPrivateKey(privateKey);
  if (address.toLowerCase() !== pub.data.addr.toLowerCase()) {
    privateKey.fill(0);
    throw new CardFlowError('TAMPERED', 'This card\'s key does not match its address. Do not use it.');
  }
  return { privateKey, address };
}

// ---------- signing: the key is used once and cleared before the confirmation screen ----------
export interface SignInput {
  to: string;
  value?: ethers.BigNumberish;
  data?: string;
  nonce: number;
  chainId: number;
  gasLimit: ethers.BigNumberish;
  /** EIP-1559 networks */
  maxFeePerGas?: ethers.BigNumberish;
  maxPriorityFeePerGas?: ethers.BigNumberish;
  /** legacy networks */
  gasPrice?: ethers.BigNumberish;
}
export interface Signed { signedTx: string; hash: string; from: string }

/**
 * Sign a transaction and wipe the key bytes. The signed transaction is only sent
 * (provider.sendTransaction) when the customer confirms; cancelling just drops it.
 * Signing uses @noble/curves (src/v3/signer.ts); two independent checks follow: noble verifies
 * the signature, and ethers recovers the sender from the finished transaction.
 */
export async function signAndWipe(privateKey: Uint8Array, input: SignInput): Promise<Signed> {
  try {
    const fromAddress = addressFromPrivateKey(privateKey);
    const tx: ethers.utils.UnsignedTransaction = {
      to: input.to,
      value: input.value ?? 0,
      data: input.data ?? '0x',
      nonce: input.nonce,
      chainId: input.chainId,
      gasLimit: input.gasLimit,
    };
    if (input.maxFeePerGas != null) {
      tx.type = 2;
      tx.maxFeePerGas = input.maxFeePerGas;
      tx.maxPriorityFeePerGas = input.maxPriorityFeePerGas ?? input.maxFeePerGas;
    } else {
      if (input.gasPrice == null) throw new Error('No gas price: payment not signed');
      tx.type = 0;
      tx.gasPrice = input.gasPrice;
    }
    if (ethers.BigNumber.from(tx.gasLimit!).lte(0)) throw new Error('No gas limit: payment not signed');
    const signedTx = signTransaction(privateKey, tx);
    const parsed = ethers.utils.parseTransaction(signedTx);
    if (!parsed.from || parsed.from.toLowerCase() !== fromAddress.toLowerCase()) {
      throw new Error('Signing check failed');
    }
    return { signedTx, hash: parsed.hash!, from: parsed.from };
  } finally {
    privateKey.fill(0);
  }
}
