/**
 * Tests for the v3 app flows (src/v3/cardFlows.ts) on the simulated NTAG215.
 * Run: npx tsx --test test/flows.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ethers } from 'ethers';
import { NtagSim } from './ntagSim';
import { buildPublicTlv, toHex } from '../src/v3/cardV3';
import { writePage, readPages } from '../src/v3/ntag';
import {
  CardFlowError, newWallet, importPrivateKey, newSerial, isValidPrivateKey, backupKeyText,
  inspectBlankCard, prepareKeys, writeNewCard, unlockCard, signAndWipe, lockExistingCard,
} from '../src/v3/cardFlows';

const PIN = '402719';
const code = (e: unknown) => (e instanceof CardFlowError ? e.code : `not a CardFlowError: ${e}`);

async function expectCode(p: Promise<unknown>, want: string) {
  try {
    await p;
  } catch (e) {
    assert.equal(code(e), want);
    return e as CardFlowError;
  }
  assert.fail(`expected ${want}, but it succeeded`);
}

/** Write raw text (as an NDEF Text record) onto an unprotected simulated card. */
async function putText(sim: NtagSim, obj: any) {
  const tlv = buildPublicTlv(obj as any);
  const padded = new Uint8Array(Math.ceil(tlv.length / 4) * 4);
  padded.set(tlv);
  for (let i = 0; i < padded.length / 4; i++) await writePage(sim, 4 + i, padded.subarray(i * 4, i * 4 + 4));
}

/** Make a v3 card the way the Create card screen does. */
async function makeCard(sim = new NtagSim('NTAG215'), lock = true) {
  const wallet = newWallet();
  const keepKey = Uint8Array.from(wallet.privateKey);
  const serial = newSerial();
  const blank = await inspectBlankCard(sim);
  const keys = await prepareKeys(PIN, blank.uid, serial, true);
  await sim.reselect(); // card lifted and tapped again
  const res = await writeNewCard(sim, { wallet, keys, uid: blank.uid, serial, ens: 'ben02.🇬🇧🇬🇧.eth', net: 'polygon', lock });
  await sim.reselect();
  return { sim, wallet: { ...wallet, privateKey: keepKey }, serial, uid: blank.uid, res };
}

test('create a card, then pay with it: key comes back, signs, and is wiped', async () => {
  const { sim, wallet, serial, uid, res } = await makeCard();
  assert.equal(res.locked, true, res.lockError);
  assert.equal(res.address, ethers.utils.getAddress(wallet.address));

  // payment: tap 1 gave uid (Android gives it as UPPERCASE hex), addr, serial
  const keys = await prepareKeys(PIN, toHex(uid).toUpperCase(), serial);
  const u = await unlockCard(sim, keys, { uid: toHex(uid).toUpperCase(), addr: res.address, serial });
  assert.equal(u.address, res.address);
  assert.equal(toHex(u.privateKey), toHex(wallet.privateKey));

  const signed = await signAndWipe(u.privateKey, {
    to: '0x000000000000000000000000000000000000dEaD', value: ethers.utils.parseEther('0.001'),
    nonce: 7, chainId: 137, gasLimit: 21000,
    maxFeePerGas: ethers.utils.parseUnits('40', 'gwei'), maxPriorityFeePerGas: ethers.utils.parseUnits('30', 'gwei'),
  });
  const tx = ethers.utils.parseTransaction(signed.signedTx);
  assert.equal(tx.from, res.address);
  assert.equal(tx.chainId, 137);
  assert.equal(tx.nonce, 7);
  assert.equal(tx.type, 2);
  assert.ok(u.privateKey.every((b) => b === 0), 'key bytes must be wiped after signing');
});

test('legacy (gasPrice) transactions sign too', async () => {
  const w = newWallet();
  const addr = w.address;
  const s = await signAndWipe(w.privateKey, { to: addr, nonce: 0, chainId: 1, gasLimit: 21000, gasPrice: 1e9 });
  const tx = ethers.utils.parseTransaction(s.signedTx);
  assert.ok(tx.type == null || tx.type === 0, 'legacy transaction');
  assert.ok(tx.gasPrice!.eq(1e9));
  assert.equal(tx.from, addr);
});

test('the public part shows address, ENS (emoji) and serial, and cannot be overwritten after locking', async () => {
  const { sim, res, serial } = await makeCard();
  const pages = await readPages(sim, 4);
  assert.equal(pages[0], 0x03);
  await assert.rejects(writePage(sim, 6, [1, 2, 3, 4]));
  await sim.reselect();
  // a normal phone reading the NDEF still sees the card
  const again = await inspectBlankCard(sim).catch((e) => e);
  assert.equal(code(again), 'NOT_BLANK');
  assert.ok(res.address && serial.startsWith('VW3-'));
});

test('create refuses a card that already holds an old v2 wallet (never overwrites money)', async () => {
  const sim = new NtagSim('NTAG215');
  await putText(sim, { v: '2.0', addr: '0x1111111111111111111111111111111111111111', ekey: 'v2:abc:def:ghi', serial: 'VLG-001' });
  const e = await expectCode(inspectBlankCard(sim, true), 'HAS_WALLET');
  assert.equal(e.detail, '0x1111111111111111111111111111111111111111');
});

test('create refuses an old "key|ens" text card and a v1 CryptoJS card', async () => {
  for (const text of ['U2FsdGVkX19abcdefghijklmnopqrstuvwxyz0123456789|ben.eth', 'U2FsdGVkX1+zzzzzzzzzzzzzzzzzzzzzzzzzzzzz']) {
    const sim = new NtagSim('NTAG215');
    // write a plain (non-JSON) text record
    const json = JSON.stringify('x'); void json;
    const enc = new TextEncoder().encode(text);
    const payload = [0x02, 0x65, 0x6e, ...enc];
    const rec = [0xd1, 0x01, payload.length, 0x54, ...payload];
    const tlv = [0x03, rec.length, ...rec, 0xfe];
    while (tlv.length % 4) tlv.push(0);
    for (let i = 0; i < tlv.length / 4; i++) await writePage(sim, 4 + i, tlv.slice(i * 4, i * 4 + 4));
    await expectCode(inspectBlankCard(sim, true), 'HAS_WALLET');
  }
});

test('other data needs an explicit yes before it is overwritten', async () => {
  const sim = new NtagSim('NTAG215');
  // a URI record (type "U"), e.g. a card someone used for a link
  const uri = [0x04, ...new TextEncoder().encode('example.com')];
  const rec = [0xd1, 0x01, uri.length, 0x55, ...uri];
  const tlv = [0x03, rec.length, ...rec, 0xfe];
  while (tlv.length % 4) tlv.push(0);
  for (let i = 0; i < tlv.length / 4; i++) await writePage(sim, 4 + i, tlv.slice(i * 4, i * 4 + 4));
  await expectCode(inspectBlankCard(sim), 'HAS_OTHER_DATA');
  await sim.reselect();
  const ok = await inspectBlankCard(sim, true);
  assert.equal(ok.chip, 'NTAG215');
});

test('a card that is already a v3 card (protected) is refused', async () => {
  const { sim } = await makeCard(undefined, false);
  await expectCode(inspectBlankCard(sim), 'NOT_BLANK');
});

test('NTAG213 is refused with a clear message', async () => {
  await expectCode(inspectBlankCard(new NtagSim('NTAG213')), 'WRONG_CHIP');
});

test('create: a different card on the second tap is refused and nothing is written to it', async () => {
  const first = new NtagSim('NTAG215', [0x04, 1, 2, 3, 4, 5, 6]);
  const second = new NtagSim('NTAG215', [0x04, 9, 9, 9, 9, 9, 9]);
  const wallet = newWallet();
  const serial = newSerial();
  const blank = await inspectBlankCard(first);
  const keys = await prepareKeys(PIN, blank.uid, serial, true);
  await expectCode(writeNewCard(second, { wallet, keys, uid: blank.uid, serial, lock: true }), 'DIFFERENT_CARD');
  const p = await readPages(second, 4);
  assert.deepEqual(Array.from(p.slice(0, 4)), [0x03, 0x00, 0xfe, 0x00], 'second card untouched');
});

test('pay: a different card on the second tap never receives the password', async () => {
  const a = await makeCard(new NtagSim('NTAG215', [0x04, 1, 1, 1, 1, 1, 1]));
  const b = await makeCard(new NtagSim('NTAG215', [0x04, 2, 2, 2, 2, 2, 2]));
  const keysA = await prepareKeys(PIN, a.uid, a.serial);
  b.sim.log = [];
  await expectCode(unlockCard(b.sim, keysA, { uid: a.uid, addr: a.res.address, serial: a.serial }), 'DIFFERENT_CARD');
  assert.equal(b.sim.failCount, 0, 'card B must not count a failed attempt');
  assert.ok(!b.sim.log.some((l) => l.includes('1b')), 'no PWD_AUTH sent to card B');
});

test('5 wrong PINs lock the card for good; the right PIN no longer works', async () => {
  const { sim, uid, serial, res } = await makeCard();
  const expect = { uid, addr: res.address, serial };
  const wrong = await prepareKeys('111222', uid, serial);
  for (let i = 1; i <= 5; i++) {
    await expectCode(unlockCard(sim, wrong, expect), 'WRONG_PIN_OR_LOCKED');
    await sim.reselect();
  }
  const right = await prepareKeys(PIN, uid, serial);
  await expectCode(unlockCard(sim, right, expect), 'WRONG_PIN_OR_LOCKED');
});

test('4 wrong PINs then the right one works and resets the count', async () => {
  const { sim, uid, serial, res } = await makeCard();
  const expect = { uid, addr: res.address, serial };
  const wrong = await prepareKeys('111222', uid, serial);
  for (let i = 0; i < 4; i++) { await expectCode(unlockCard(sim, wrong, expect), 'WRONG_PIN_OR_LOCKED'); await sim.reselect(); }
  const right = await prepareKeys(PIN, uid, serial);
  const u = await unlockCard(sim, right, expect);
  assert.equal(u.address, res.address);
  assert.equal(sim.failCount, 0);
});

test('backup key: import gives the same address; bad keys are refused', async () => {
  const w = newWallet();
  const text = backupKeyText(w.privateKey);
  assert.equal(importPrivateKey(text).address, w.address);
  assert.equal(importPrivateKey(' ' + text.slice(2).toUpperCase().replace(/(.{8})/g, '$1 ') + ' ').address, w.address);
  assert.throws(() => importPrivateKey('0x1234'), (e: any) => e.code === 'BAD_KEY');
  assert.throws(() => importPrivateKey('0x' + '0'.repeat(64)), (e: any) => e.code === 'BAD_KEY');
  assert.throws(() => importPrivateKey('0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141'), (e: any) => e.code === 'BAD_KEY');
  assert.ok(isValidPrivateKey(Uint8Array.from(Buffer.from('fffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364140', 'hex'))));
});

test('an imported backup key makes a working replacement card', async () => {
  const original = newWallet();
  const backup = backupKeyText(original.privateKey);
  const sim = new NtagSim('NTAG215', [0x04, 7, 7, 7, 7, 7, 7]);
  const wallet = importPrivateKey(backup);
  const serial = newSerial();
  const blank = await inspectBlankCard(sim);
  const keys = await prepareKeys('839104', blank.uid, serial, true);
  const res = await writeNewCard(sim, { wallet, keys, uid: blank.uid, serial, lock: true });
  assert.equal(res.address, original.address);
  await sim.reselect();
  const u = await unlockCard(sim, await prepareKeys('839104', blank.uid, serial), { uid: blank.uid, addr: res.address, serial });
  assert.equal(u.address, original.address);
});

test('weak or short PINs are refused when creating; payments need exactly 6 digits', async () => {
  const uid = new Uint8Array(7);
  for (const p of ['123456', '000000', '12345', 'abcdef', '1234567']) {
    await expectCode(prepareKeys(p, uid, 'VW3-X', true), 'BAD_PIN');
  }
  await expectCode(prepareKeys('1234', uid, 'VW3-X'), 'BAD_PIN');
});

test('lock can be retried on its own if it failed the first time', async () => {
  const { sim, uid, serial } = await makeCard(undefined, false);
  const keys = await prepareKeys(PIN, uid, serial);
  await lockExistingCard(sim, keys, toHex(uid).toUpperCase());
  await sim.reselect();
  await assert.rejects(writePage(sim, 6, [1, 2, 3, 4]));
});

test('serials are random and well-formed', () => {
  const s = new Set(Array.from({ length: 50 }, newSerial));
  assert.equal(s.size, 50);
  for (const x of s) assert.match(x, /^VW3-[0-9A-F]{8}$/);
});

test('the PBKDF2 round count is stored on the card and used for payments', async () => {
  const { sim, uid, serial, res } = await makeCard();
  const { readPublic } = await import('../src/v3/ntag');
  const pub = await readPublic(sim);
  const { PBKDF2_ITERATIONS } = await import('../src/v3/cardV3');
  assert.equal(pub.data.i, PBKDF2_ITERATIONS);
  const keys = await prepareKeys(PIN, uid, serial, false, pub.data);
  assert.equal(keys.iterations, PBKDF2_ITERATIONS);
  const u = await unlockCard(sim, keys, { uid, addr: res.address, serial });
  assert.equal(u.address, res.address);
});

test('a bad round count on a card is refused before any password is sent', async () => {
  for (const i of [1, 999, 1000001, 1.5, '20000']) {
    await expectCode(prepareKeys(PIN, new Uint8Array(7), 'VW3-X', false, { i } as any), 'TAMPERED');
  }
});

test('keys made with a different round count than the card says are refused as a different card', async () => {
  const { sim, uid, serial, res } = await makeCard();
  const { deriveCardKeysAsync } = await import('../src/v3/cardV3');
  const keys = await deriveCardKeysAsync(PIN, uid, serial, 30000);
  sim.log = [];
  await expectCode(unlockCard(sim, keys, { uid, addr: res.address, serial }), 'DIFFERENT_CARD');
  assert.ok(!sim.log.includes('1b'), 'no password sent');
  assert.equal(sim.failCount, 0);
});

test('a payment with no fee information is refused, and the key is still wiped', async () => {
  const w = newWallet();
  await assert.rejects(signAndWipe(w.privateKey, { to: w.address, nonce: 0, chainId: 1, gasLimit: 21000 }), /No gas price/);
  assert.ok(w.privateKey.every((b) => b === 0));
  const w2 = newWallet();
  await assert.rejects(signAndWipe(w2.privateKey, { to: w2.address, nonce: 0, chainId: 1, gasLimit: 0, gasPrice: 1 }), /No gas limit/);
});

test('a write that drops out just before protection is switched on can simply be redone', async () => {
  const sim = new NtagSim('NTAG215');
  const wallet = newWallet();
  const serial = newSerial();
  const blank = await inspectBlankCard(sim);
  const keys = await prepareKeys(PIN, blank.uid, serial, true);
  // phone loses the card right at the AUTH0 write (after PWD, PACK and ACCESS were written)
  const flaky = {
    transceive: async (b: number[]) => {
      if (b[0] === 0xa2 && b[1] === 0x83) throw new Error('transceive fail');
      return sim.transceive(b);
    },
    reselect: () => sim.reselect(),
  };
  await expectCode(writeNewCard(flaky as any, { wallet, keys, uid: blank.uid, serial, lock: true }), 'CARD_LOST');
  await sim.reselect();
  // the app's retry (same screen, tap again) writes straight away
  const res = await writeNewCard(sim, { wallet, keys, uid: blank.uid, serial, lock: true });
  assert.equal(res.locked, true);
  await sim.reselect();
  const u = await unlockCard(sim, await prepareKeys(PIN, blank.uid, serial), { uid: blank.uid, addr: res.address, serial });
  assert.equal(u.address, res.address);
});

test('an unfinished card (app closed mid-write) needs an explicit erase, then works', async () => {
  const sim = new NtagSim('NTAG215');
  const first = newWallet();
  const serial = newSerial();
  const blank = await inspectBlankCard(sim);
  const keys = await prepareKeys(PIN, blank.uid, serial, true);
  const flaky = {
    transceive: async (b: number[]) => { if (b[0] === 0xa2 && b[1] === 0x83) throw new Error('transceive fail'); return sim.transceive(b); },
    reselect: () => sim.reselect(),
  };
  await expectCode(writeNewCard(flaky as any, { wallet: first, keys, uid: blank.uid, serial, lock: true }), 'CARD_LOST');
  await sim.reselect();
  // starting over later: warned (with the unfinished address), never silently overwritten
  const e = await expectCode(inspectBlankCard(sim), 'HAS_OTHER_DATA');
  assert.equal(e.detail, first.address);
  await sim.reselect();
  const ok = await inspectBlankCard(sim, true);
  const second = newWallet();
  const serial2 = newSerial();
  const keys2 = await prepareKeys(PIN, ok.uid, serial2, true);
  const res = await writeNewCard(sim, { wallet: second, keys: keys2, uid: ok.uid, serial: serial2, lock: true });
  assert.equal(res.address, second.address);
});

test('the permanent-lock step can be finished after it stopped halfway (as on the S6)', async () => {
  const { sim, uid, serial } = await makeCard(undefined, false);
  const keys = await prepareKeys(PIN, uid, serial);
  const { lockForever, writePage: wp } = await import('../src/v3/ntag');
  // the card is lost right after the CC + static locks were written (before the dynamic locks)
  const flaky = {
    transceive: async (b: number[]) => { if (b[0] === 0xa2 && b[1] === 0x82) throw new Error('transceive fail'); return sim.transceive(b); },
    reselect: () => sim.reselect(),
  };
  await assert.rejects(lockForever(flaky as any, keys));
  await sim.reselect();
  // running it again completes it (it used to be refused at the very first write, page 3)
  await lockExistingCard(sim, keys, uid);
  await sim.reselect();
  await assert.rejects(wp(sim, 0x20, [1, 2, 3, 4]), 'pages 10h-6Fh are read-only');
  await sim.reselect();
  await assert.rejects(wp(sim, 0x06, [1, 2, 3, 4]), 'pages 4-Fh are read-only');
  await sim.reselect();
  const u = await unlockCard(sim, keys, { uid, addr: (await (await import('../src/v3/ntag')).readPublic(sim)).data.addr, serial });
  assert.ok(u.address);
});

// ---------- website link record (phones without the app open the card page) ----------
import { CARD_INFO_URL, parseNdefMessage, parsePublicTlv } from '../src/v3/cardV3';
import { readPublic, readRange } from '../src/v3/ntag';

async function makeLinkedCard(ens: string | null = 'ben02.🇬🇧🇬🇧.eth', lock = true) {
  const sim = new NtagSim('NTAG215');
  const wallet = newWallet();
  const serial = newSerial();
  const blank = await inspectBlankCard(sim);
  const keys = await prepareKeys(PIN, blank.uid, serial, true);
  await sim.reselect();
  const res = await writeNewCard(sim, { wallet, keys, uid: blank.uid, serial, ens, net: 'arbitrum', lock, url: CARD_INFO_URL });
  await sim.reselect();
  return { sim, serial, uid: blank.uid, res, keys };
}

/** The NDEF message bytes as a phone's normal read would see them. */
async function ndefMessage(sim: NtagSim) {
  const b = await readRange(sim, 4, 0x6f - 4 + 1);
  let i = 0; while (b[i] === 0) i++;
  assert.equal(b[i], 0x03);
  const long = b[i + 1] === 0xff;
  const len = long ? (b[i + 2] << 8) | b[i + 3] : b[i + 1];
  const p = i + (long ? 4 : 2);
  return b.slice(p, p + len);
}

test('link: the website link is the FIRST record (phones open it) and the wallet data is the second', async () => {
  const { sim, res } = await makeLinkedCard();
  const recs = parseNdefMessage(await ndefMessage(sim));
  assert.equal(recs.length, 2);
  assert.equal(recs[0].tnf, 1);
  assert.equal(String.fromCharCode(...recs[0].type), 'U');
  assert.equal(recs[0].payload[0], 0x04); // "https://"
  assert.equal('https://' + Buffer.from(recs[0].payload.slice(1)).toString('utf8'), CARD_INFO_URL);
  assert.equal(String.fromCharCode(...recs[1].type), 'T');
  const pub = (await readPublic(sim)).data;
  assert.equal(pub.addr, res.address);
  assert.equal(pub.ens, 'ben02.🇬🇧🇬🇧.eth');
  assert.ok(!JSON.stringify(pub).includes('ekey'));
});

test('link: a card with the link pays normally (unlock, key, address check)', async () => {
  const { sim, serial, uid, res } = await makeLinkedCard();
  assert.equal(res.locked, true, res.lockError);
  const keys = await prepareKeys(PIN, toHex(uid), serial, false, { i: 3000 });
  const u = await unlockCard(sim, keys, { uid: toHex(uid), addr: res.address, serial });
  assert.equal(u.address, res.address);
});

test('link: switched off gives the old one-record card', async () => {
  const sim = new NtagSim('NTAG215');
  const wallet = newWallet(); const serial = newSerial();
  const blank = await inspectBlankCard(sim);
  const keys = await prepareKeys(PIN, blank.uid, serial, true);
  await sim.reselect();
  await writeNewCard(sim, { wallet, keys, uid: blank.uid, serial, ens: null, net: 'arbitrum', lock: true, url: null });
  await sim.reselect();
  const recs = parseNdefMessage(await ndefMessage(sim));
  assert.equal(recs.length, 1);
  assert.equal(String.fromCharCode(...recs[0].type), 'T');
});

test('link: the link and a long emoji ENS name still fit, with the gap before the secret', async () => {
  const long = 'a-really-long-shop-name-for-testing-' + '🇬🇧'.repeat(10) + '.🇬🇧🇬🇧.eth';
  const tlv = buildPublicTlv({ v: '3.0', addr: ethers.Wallet.createRandom().address, ens: long, serial: 'VW3-ABCDEFGH', net: 'arbitrum', i: 3000 }, CARD_INFO_URL);
  assert.ok(tlv.length <= (0x6f - 4 + 1) * 4 - 16, `${tlv.length} bytes`);
  assert.equal(parsePublicTlv(tlv).ens, long);
});

test('link: the app\'s reader picks the Text record from what Android hands over', async () => {
  const { findTextRecord } = await import('../src/v3/cardV3');
  const { sim } = await makeLinkedCard();
  const android = parseNdefMessage(await ndefMessage(sim)).map((r) => ({ tnf: r.tnf, type: r.type, payload: r.payload }));
  const rec = findTextRecord(android)!;
  assert.equal(String.fromCharCode(...rec.type), 'T');
  assert.equal(findTextRecord([{ tnf: 1, type: 'T', payload: [] }])?.type, 'T'); // string type form too
});

test('link: a card holding only a website link counts as other data (not a wallet), and can be erased', async () => {
  const sim = new NtagSim('NTAG215');
  const msg = new Uint8Array([0xd1, 0x01, 0x0c, 0x55, 0x04, ...Buffer.from('example.com/')]);
  const tlv = new Uint8Array([0x03, msg.length, ...msg, 0xfe]);
  const padded = new Uint8Array(Math.ceil(tlv.length / 4) * 4); padded.set(tlv);
  for (let i = 0; i < padded.length / 4; i++) await writePage(sim, 4 + i, padded.subarray(i * 4, i * 4 + 4));
  await expectCode(inspectBlankCard(sim), 'HAS_OTHER_DATA');
  await sim.reselect();
  assert.equal((await inspectBlankCard(sim, true)).contents.isWallet, false); // "Erase and use it"
});

test('link: a card left half-written (with a link) is never silently overwritten, then can be redone', async () => {
  const sim = new NtagSim('NTAG215');
  const wallet = newWallet();
  const serial = newSerial();
  const b = await inspectBlankCard(sim);
  const keys = await prepareKeys(PIN, b.uid, serial, true);
  const flaky = {
    transceive: async (x: number[]) => { if (x[0] === 0xa2 && x[1] === 0x83) throw new Error('transceive fail'); return sim.transceive(x); },
    reselect: () => sim.reselect(),
  };
  await expectCode(writeNewCard(flaky as any, { wallet, keys, uid: b.uid, serial, lock: true, url: CARD_INFO_URL }), 'CARD_LOST');
  await sim.reselect();
  const e = await expectCode(inspectBlankCard(sim), 'HAS_OTHER_DATA');
  assert.equal(e.detail, wallet.address); // the link doesn't hide the unfinished wallet from the warning
  await sim.reselect();
  const ok = await inspectBlankCard(sim, true);
  const w2 = newWallet(); const s2 = newSerial();
  const k2 = await prepareKeys(PIN, ok.uid, s2, true);
  const res = await writeNewCard(sim, { wallet: w2, keys: k2, uid: ok.uid, serial: s2, lock: true, url: CARD_INFO_URL });
  assert.equal(res.address, w2.address);
});

// ---------- random source self-test (the Coldcard lesson) ----------
import { checkRandomSource } from '../src/v3/cardFlows';

test('random source self-test: passes on a real source, refuses a stuck or broken one', () => {
  assert.doesNotThrow(() => checkRandomSource());
  const c: any = (globalThis as any).crypto;
  const real = c.getRandomValues;
  const broken = [
    (buf: Uint8Array) => buf.fill(0),                                          // dead: all zeros
    (buf: Uint8Array) => { for (let i = 0; i < buf.length; i++) buf[i] = i % 8; return buf; }, // little variety
    (() => { const fixed = Uint8Array.from({ length: 32 }, (_, i) => (i * 37 + 11) & 255); return (buf: Uint8Array) => { buf.set(fixed.subarray(0, buf.length)); return buf; }; })(), // same every time
  ];
  try {
    for (const fake of broken) {
      Object.defineProperty(c, 'getRandomValues', { value: fake, configurable: true, writable: true });
      assert.throws(() => checkRandomSource(), (e: any) => e.code === 'BAD_RANDOM');
      assert.throws(() => newWallet(), (e: any) => e.code === 'BAD_RANDOM');
    }
  } finally {
    Object.defineProperty(c, 'getRandomValues', { value: real, configurable: true, writable: true });
  }
  assert.doesNotThrow(() => newWallet());
});
