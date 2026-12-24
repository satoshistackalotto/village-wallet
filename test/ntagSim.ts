/**
 * NTAG215/216 simulator, modelled on the NXP NTAG213/215/216 datasheet.
 * Used to test the card code before touching real (lockable) cards.
 * Real-card behaviour still has to be confirmed in the prototype (Phase 3).
 */
import { Transport } from '../src/v3/ntag';

type Kind = 'NTAG213' | 'NTAG215' | 'NTAG216';
const SPEC: Record<Kind, { pages: number; cfg0: number; dynLock: number; ver: number }> = {
  NTAG213: { pages: 0x2d, cfg0: 0x29, dynLock: 0x28, ver: 0x0f },
  NTAG215: { pages: 0x87, cfg0: 0x83, dynLock: 0x82, ver: 0x11 },
  NTAG216: { pages: 0xe7, cfg0: 0xe3, dynLock: 0xe2, ver: 0x13 },
};
const NAK = (code: number) => Object.assign(new Error(`NAK ${code}`), { nak: code });

export class NtagSim implements Transport {
  mem: Uint8Array;
  spec: (typeof SPEC)[Kind];
  authenticated = false;
  idle = false; // after a NAK the chip drops back to IDLE until reselected
  failCount = 0; // non-volatile negative attempt counter
  permLocked = false; // set by the wrong PIN AFTER the counter reached AUTHLIM (real-chip behaviour, seen 24 Dec)
  cfgLocked = false; // CFGLCK takes effect after power cycle (reselect)
  log: string[] = [];

  constructor(public kind: Kind = 'NTAG215', uid?: number[]) {
    this.spec = SPEC[kind];
    this.mem = new Uint8Array(this.spec.pages * 4);
    const u = uid || [0x04, 0x11, 0x22, 0x33, 0x44, 0x55, 0x66];
    this.mem.set([u[0], u[1], u[2], 0x88 ^ u[0] ^ u[1] ^ u[2], u[3], u[4], u[5], u[6]], 0);
    this.mem[8] = u[3] ^ u[4] ^ u[5] ^ u[6];
    this.mem.set([0xe1, 0x10, kind === 'NTAG213' ? 0x12 : kind === 'NTAG215' ? 0x3e : 0x6d, 0x00], 12); // CC
    this.mem.set([0x03, 0x00, 0xfe, 0x00], 16); // empty NDEF
    const c = this.spec.cfg0 * 4;
    this.mem.set([0x04, 0x00, 0x00, 0xff], c); // MIRROR, RFUI, MIRROR_PAGE, AUTH0=FF
    this.mem.set([0x00, 0x00, 0x00, 0x00], c + 4); // ACCESS
    this.mem.set([0xff, 0xff, 0xff, 0xff], c + 8); // PWD
    this.mem.set([0x00, 0x00, 0x00, 0x00], c + 12); // PACK
    if (kind !== 'NTAG213') this.mem.set([0, 0, 0, 0xbd], this.spec.dynLock * 4);
  }

  private get auth0() { return this.mem[this.spec.cfg0 * 4 + 3]; }
  private get access() { return this.mem[(this.spec.cfg0 + 1) * 4]; }
  private get authlim() { return this.access & 0x07; }
  private get prot() { return (this.access & 0x80) !== 0; }
  private locked() { return this.permLocked; }
  private fail(code: number): never { this.idle = true; this.authenticated = false; throw NAK(code); }

  /** Static + dynamic lock bits: is this page write-locked? */
  private pageWriteLocked(p: number): boolean {
    const b2 = this.mem[10], b3 = this.mem[11];
    if (p === 3) return (b2 & 0x08) !== 0;
    if (p >= 4 && p <= 7) return (b2 & (1 << (p - 4 + 4))) !== 0;
    if (p >= 8 && p <= 15) return (b3 & (1 << (p - 8))) !== 0;
    if (this.kind !== 'NTAG213' && p >= 16 && p < this.spec.dynLock) {
      const d0 = this.mem[this.spec.dynLock * 4], d1 = this.mem[this.spec.dynLock * 4 + 1];
      const bit = Math.floor((p - 16) / 16);
      return bit < 8 ? (d0 & (1 << bit)) !== 0 : (d1 & (1 << (bit - 8))) !== 0;
    }
    return false;
  }
  private protectedPage(p: number, isWrite: boolean) {
    return !this.authenticated && p >= this.auth0 && (isWrite || this.prot);
  }

  async reselect() { this.idle = false; this.authenticated = false; if ((this.access & 0x40) !== 0) this.cfgLocked = true; }

  async transceive(b: number[]): Promise<number[]> {
    if (this.idle) throw new Error('Tag was lost (IDLE after NAK) - reselect');
    this.log.push(b[0].toString(16).padStart(2, '0'));
    const [op, a] = b;
    const last = this.spec.pages - 1;
    switch (op) {
      case 0x60: return [0x00, 0x04, 0x04, 0x02, 0x01, 0x00, this.spec.ver, 0x03];
      case 0x3c: return Array.from({ length: 32 }, (_, i) => (i * 7 + this.mem[0]) & 255);
      case 0x3a: { // FAST_READ start..end (no roll-over; NAK if out of range or protected)
        const end = b[2];
        if (a > end || end > last) this.fail(0);
        const out: number[] = [];
        for (let p = a; p <= end; p++) {
          if (this.protectedPage(p, false)) this.fail(0);
          const pwdPage = this.spec.cfg0 + 2, packPage = this.spec.cfg0 + 3;
          if (p === pwdPage) out.push(0, 0, 0, 0);
          else if (p === packPage) out.push(0, 0, this.mem[p * 4 + 2], this.mem[p * 4 + 3]);
          else out.push(...this.mem.subarray(p * 4, p * 4 + 4));
        }
        return out;
      }
      case 0x30: { // READ 4 pages
        if (a > last) this.fail(0);
        const out: number[] = [];
        for (let i = 0; i < 4; i++) {
          const p = (a + i) % this.spec.pages;
          if (this.protectedPage(p, false)) this.fail(0);
          const pwdPage = this.spec.cfg0 + 2, packPage = this.spec.cfg0 + 3;
          if (p === pwdPage) out.push(0, 0, 0, 0);
          else if (p === packPage) out.push(0, 0, this.mem[p * 4 + 2], this.mem[p * 4 + 3]);
          else out.push(...this.mem.subarray(p * 4, p * 4 + 4));
        }
        return out;
      }
      case 0xa2: { // WRITE
        const d = b.slice(2, 6);
        if (a < 2 || a > last) this.fail(0);
        if (this.protectedPage(a, true)) this.fail(0);
        if (a === 2) { this.mem[10] |= d[2]; this.mem[11] |= d[3]; return [0x0a]; } // lock bytes are OR-ed
        if (this.pageWriteLocked(a)) this.fail(0);
        if (a === 3) { for (let i = 0; i < 4; i++) this.mem[12 + i] |= d[i]; return [0x0a]; } // CC is OTP
        if (a === this.spec.dynLock) { for (let i = 0; i < 3; i++) this.mem[a * 4 + i] |= d[i]; return [0x0a]; }
        if (this.cfgLocked && (a === this.spec.cfg0 || a === this.spec.cfg0 + 1)) this.fail(0);
        this.mem.set(d, a * 4);
        return [0x0a];
      }
      case 0x1b: { // PWD_AUTH
        if (this.locked()) this.fail(4);
        const pwd = this.mem.subarray((this.spec.cfg0 + 2) * 4, (this.spec.cfg0 + 2) * 4 + 4);
        if (b.slice(1, 5).every((x, i) => x === pwd[i])) {
          this.failCount = 0; this.authenticated = true;
          const pk = (this.spec.cfg0 + 3) * 4;
          return [this.mem[pk], this.mem[pk + 1]];
        }
        // Real NTAG21x (NXP datasheet + Galaxy S6 test 24 Dec): with AUTHLIM = n, n wrong PINs are
        // counted; the right PIN still works after them; the NEXT wrong PIN locks for good.
        if (this.authlim > 0) {
          if (this.failCount >= this.authlim) this.permLocked = true;
          else this.failCount++;
        }
        this.fail(this.locked() ? 4 : 0);
      }
      default: this.fail(0);
    }
  }

  /** What a skimmer gets without a password: every readable page. */
  dumpReadable(): Uint8Array {
    const out = new Uint8Array(this.mem.length);
    for (let p = 0; p < this.spec.pages; p++) if (!(p >= this.auth0 && this.prot)) out.set(this.mem.subarray(p * 4, p * 4 + 4), p * 4);
    return out;
  }
}
