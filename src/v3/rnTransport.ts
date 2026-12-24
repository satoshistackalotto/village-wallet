/**
 * Connects the v3 card code (ntag.ts) to the phone's NFC chip via react-native-nfc-manager.
 * Android only. The card must stay on the phone while a session runs.
 */
import NfcManager, { NfcTech } from 'react-native-nfc-manager';
import { Transport } from './ntag';

export type LogFn = (line: string) => void;

const hex = (b: number[]) => b.map((x) => (x & 0xff).toString(16).padStart(2, '0')).join(' ');

/** Never log passwords or secret-area data. */
function describe(b: number[]): string {
  const op = b[0];
  if (op === 0x1b) return 'PWD_AUTH ********';
  if (op === 0xa2 && b[1] >= 0x70 && b[1] <= 0x7f) return `WRITE ${b[1].toString(16)} (secret area, hidden)`;
  if (op === 0xa2 && (b[1] === 0x85 || b[1] === 0xe5 || b[1] === 0x86 || b[1] === 0xe6)) return `WRITE ${b[1].toString(16)} (password/PACK, hidden)`;
  const name: Record<number, string> = { 0x60: 'GET_VERSION', 0x30: 'READ', 0x3a: 'FAST_READ', 0xa2: 'WRITE', 0x3c: 'READ_SIG' };
  return `${name[op] || 'CMD'} ${hex(b.slice(1))}`;
}

export function rnTransport(log?: LogFn): Transport & { reselectMethod: string } {
  const t = {
    reselectMethod: 'none yet',
    async transceive(bytes: number[]): Promise<number[]> {
      try {
        const r = await NfcManager.nfcAHandler.transceive(bytes);
        // Never log the answer to PWD_AUTH or anything read from the secret area (70h-7Fh)
        const touchesSecret = (first: number, last: number) => first <= 0x7f && last >= 0x70;
        const quiet = bytes[0] === 0x1b ||
          (bytes[0] === 0x30 && touchesSecret(bytes[1], bytes[1] + 3)) ||
          (bytes[0] === 0x3a && touchesSecret(bytes[1], bytes[2]));
        log?.(`> ${describe(bytes)}  < ${quiet ? `(${r.length} bytes, hidden)` : r.length > 8 ? `${r.length} bytes` : hex(r)}`);
        return r;
      } catch (e: any) {
        log?.(`> ${describe(bytes)}  < ERROR "${e?.message || e}"`);
        throw e;
      }
    },
    /** After a NAK the chip goes back to IDLE: reconnect to the same tag without lifting it. */
    async reselect(): Promise<void> {
      try {
        await NfcManager.close();
        await NfcManager.connect([NfcTech.NfcA]);
        t.reselectMethod = 'close + connect (card stays on phone)';
      } catch {
        // fallback: ask for a new tap
        await NfcManager.cancelTechnologyRequest().catch(() => {});
        log?.('… reconnect failed, please lift the card and tap it again');
        await NfcManager.requestTechnology(NfcTech.NfcA);
        t.reselectMethod = 'lift and tap again';
      }
      log?.(`… reselected (${t.reselectMethod})`);
    },
  };
  return t;
}

/** Run fn with an NfcA session open; always closes it afterwards. */
export async function withCard<T>(fn: (t: Transport & { reselectMethod: string }) => Promise<T>, log?: LogFn): Promise<T> {
  await NfcManager.requestTechnology(NfcTech.NfcA);
  try {
    await NfcManager.setTimeout(1500).catch(() => {});
    return await fn(rnTransport(log));
  } finally {
    await NfcManager.cancelTechnologyRequest().catch(() => {});
  }
}

/** Thrown when the person presses Cancel while the app waits for a card. */
export class TapCancelled extends Error {
  constructor() { super('Cancelled'); this.name = 'TapCancelled'; }
}

/**
 * Like withCard, but gives up if no card is tapped within timeoutMs.
 * The NFC session is always closed afterwards, even after an error.
 */
export async function withCardTimeout<T>(
  fn: (t: Transport & { reselectMethod: string }) => Promise<T>,
  timeoutMs = 30000,
  log?: LogFn,
): Promise<T> {
  return withTechTimeout(NfcTech.NfcA, async () => {
    await NfcManager.setTimeout(1500).catch(() => {});
    return fn(rnTransport(log));
  }, timeoutMs);
}

/**
 * Wait (up to timeoutMs) for a card with the given NFC technology, run fn while it is
 * connected, and ALWAYS close the session afterwards. Android allows only one NFC request at
 * a time, so any request left open elsewhere is closed first: otherwise the next read fails
 * with "You can only issue one request at a time".
 */
export async function withTechTimeout<T>(tech: NfcTech, fn: () => Promise<T>, timeoutMs = 30000): Promise<T> {
  await NfcManager.cancelTechnologyRequest().catch(() => {}); // no-op if nothing is open
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    NfcManager.cancelTechnologyRequest().catch(() => {});
  }, timeoutMs);
  try {
    try {
      await NfcManager.requestTechnology(tech);
    } catch (e) {
      if (timedOut) throw new Error('No card was tapped. Try again.');
      throw new TapCancelled();
    }
    clearTimeout(timer); // card found: the operation itself is not cut short
    return await fn();
  } finally {
    clearTimeout(timer);
    await NfcManager.cancelTechnologyRequest().catch(() => {});
  }
}
