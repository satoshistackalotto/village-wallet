/**
 * CARD LAB: developer test screen for card format v3 (Phase 3 prototype)
 * ======================================================================
 * Only reachable in DEBUG builds (__DEV__), or in the separate test app with CARD_LAB_IN_RELEASE. Runs each NTAG215 feature check on a real card
 * and shows the results, so we can confirm the chip behaves as the design expects.
 *
 * USE SPARE CARDS. Tests 7 and 8 permanently change the card.
 * The test key made here is for testing only: never send money to it.
 *
 * Tap pattern (like the app): a quick first tap reads the card ID, the card is lifted
 * while ALL keys are worked out (slow in debug builds), then short taps run the test.
 * Nothing slow ever happens while the card has to be held.
 *
 * ONE refusal per tap: on the Galaxy S6 a chip that refused a command (NAK) goes to sleep
 * and the phone's quick reconnect does NOT wake it (seen 24 Dec), so every later command
 * in that tap fails too and NFC can get stuck. So each step that may be refused gets its
 * own tap ("lift the phone, put it back"), and each tap first proves the card is there.
 * New test cards use LAB_ROUNDS (fast, lab only) and store it as "i" on the card;
 * test cards from the first lab version have no "i" and use PBKDF2_ITERATIONS.
 */
import React, { useRef, useState } from 'react';
import { View, Text, TouchableOpacity, ScrollView, StyleSheet, Alert, Share } from 'react-native';
import NfcManager, { NfcTech } from 'react-native-nfc-manager';
import { ethers } from 'ethers';
import { randomBytes } from '@noble/hashes/utils';
import {
  FORMAT_VERSION, AUTHLIM, SECRET_PAGE, SECRET_PAGES, PBKDF2_ITERATIONS, deriveCardKeysAsync, deriveKeysForCardLabOnly,
  toHex, fromHex, CardKeys, PublicData, decodeTextPayload, findTextRecord,
} from './v3/cardV3';
import {
  identify, readPages, readSig, writeCard, openCard, lockForever, pwdAuth, writePage, readPublic, Transport, NakError,
  fastRead,
} from './v3/ntag';
import { withCard } from './v3/rnTransport';

const TEST_PIN = '482917';
const TEST_SERIAL = 'VLG-TEST';
const WRONG_PINS = ['111222', '333444', '555666', '777888', '999000', '246813', '135791', '864209'];
/** Rounds for NEW lab test cards only (throwaway cards, keeps debug builds fast). */
const LAB_ROUNDS = 500;

const confirm = (title: string, msg: string) =>
  new Promise<boolean>((res) =>
    Alert.alert(title, msg, [
      { text: 'Cancel', style: 'cancel', onPress: () => res(false) },
      { text: 'Yes, continue', style: 'destructive', onPress: () => res(true) },
    ]),
  );

export default function CardLab({ onBack }: { onBack: () => void }) {
  const [lines, setLines] = useState<string[]>(['Card lab ready. Use SPARE NTAG215 cards.']);
  const [busy, setBusy] = useState<string | null>(null);
  const log = (l: string) => setLines((prev) => [...prev, l]);
  const pass = (l: string) => log(`✅ PASS  ${l}`);
  const fail = (l: string) => log(`❌ FAIL  ${l}`);
  const info = (l: string) => log(`ℹ️  ${l}`);

  async function run(name: string, fn: () => Promise<void>) {
    if (busy) return;
    setBusy(name);
    log(`\n━━ ${name} ━━`);
    try {
      await fn();
    } catch (e: any) {
      fail(`${e?.constructor?.name === 'NakError' ? 'card refused: ' : ''}${e?.message || e}`);
    } finally {
      setBusy(null);
      NfcManager.cancelTechnologyRequest().catch(() => {});
    }
  }

  /** Keys are cached per PIN + card + rounds, so repeat runs don't redo slow work. */
  const keyCache = useRef(new Map<string, CardKeys>());
  async function keysOf(pin: string, uidHex: string, rounds: number): Promise<CardKeys> {
    const id = `${pin}|${uidHex}|${rounds}`;
    const hit = keyCache.current.get(id);
    if (hit) return hit;
    const t0 = Date.now();
    const k = await deriveKeysForCardLabOnly(pin, fromHex(uidHex), TEST_SERIAL, rounds);
    info(`  key for ${pin === TEST_PIN ? 'test PIN' : 'a wrong PIN'} ready (${rounds} rounds, ${Date.now() - t0} ms)`);
    keyCache.current.set(id, k);
    return k;
  }

  interface Peek { uidHex: string; chip: string; protectedCard: boolean; rounds: number; addr?: string }
  /** Tap 1: a quick read of the card's ID (and public part, if it has one). Never causes a refusal. */
  async function peek(what: string): Promise<Peek> {
    info(`TAP 1: put ${what} under the phone (about 1 second)…`);
    return withCard(async (t) => {
      const id = await identify(t);
      const uidHex = toHex(id.uid);
      let protectedCard = false;
      let rounds = LAB_ROUNDS;
      let addr: string | undefined;
      try {
        // public part first: readable on protected cards too, so no refusal
        const p = await readPublic(t);
        addr = p.data.addr;
        rounds = typeof (p.data as any).i === 'number' ? (p.data as any).i : PBKDF2_ITERATIONS;
        protectedCard = true; // a v3 test card (the config pages are read-protected)
      } catch {
        // no v3 public part: blank or half-written card, so the config is readable
        const cfg = await readPages(t, id.chip.cfg0);
        protectedCard = cfg[3] !== 0xff;
      }
      info(`card ${uidHex} (${id.chip.name}), ${protectedCard ? 'protected v3 test card' : 'not protected'}${addr ? ` ${addr.slice(0, 8)}…, ${rounds} rounds` : ''}`);
      info('Lift the phone off the card now.');
      return { uidHex, chip: id.chip.name, protectedCard, rounds, addr };
    }, log);
  }

  /** One more tap on the SAME card. The card is proven present (GET_VERSION + READ) before fn runs. */
  async function onSameCard<T>(p: Peek, fn: (t: Transport & { reselectMethod: string }) => Promise<T>, label = 'next step'): Promise<T> {
    info(`TAP (${label}): lift the phone, then put it back on the SAME card…`);
    return withCard(async (t) => {
      const id = await identify(t);
      if (toHex(id.uid) !== p.uidHex) throw new Error('That is a different card from tap 1. Run the test again.');
      return fn(t);
    }, log);
  }

  /** A tap whose ONLY risky command is `cmd`; resolves true if the card refused it (card proven present first). */
  async function refusedOnTap(p: Peek, label: string, cmd: (t: Transport) => Promise<unknown>): Promise<boolean> {
    return onSameCard(p, async (t) => {
      try {
        await cmd(t);
        return false;
      } catch {
        return true;
      }
    }, label);
  }

  // ---------- 1. identify (safe) ----------
  const t1 = () => run('1. Identify card (safe, read-only)', () =>
    withCard(async (t) => {
      info('Tap a card…');
      const v = await t.transceive([0x60]);
      info(`GET_VERSION: ${toHex(v)}`);
      v[1] === 0x04 ? pass('vendor byte = NXP (04)') : fail(`vendor byte ${v[1]} is not NXP: may be a clone chip`);
      const { chip, uid, cc } = await identify(t);
      pass(`chip = ${chip.name}, UID = ${toHex(uid)}`);
      info(`CC (page 3) = ${toHex(cc)} ${cc[3] === 0x0f ? '(read-only!)' : ''}`);
      const p0 = await readPages(t, 0x00);
      info(`static lock bytes (page 2, bytes 2-3) = ${toHex(p0.slice(10, 12))}`);
      // FAST_READ: every v3 read now uses it (many pages per command), so check it on this phone
      const t0 = Date.now();
      const fr = await fastRead(t, 0x00, 0x1f); // 32 pages = 128 bytes in one command
      const frMs = Date.now() - t0;
      const same = toHex(fr.slice(0, 16)) === toHex(p0);
      (fr.length === 128 && same ? pass : fail)(`FAST_READ: 32 pages in one command (${fr.length} bytes, ${frMs} ms), matches READ: ${same}`);
      try {
        const cfg = await readPages(t, chip.cfg0);
        info(`AUTH0 = ${cfg[3].toString(16)}  ACCESS = ${cfg[4].toString(16)} ${cfg[3] === 0xff ? '(not protected = blank)' : '(PROTECTED)'}`);
        info(`PWD reads back as ${toHex(cfg.slice(8, 12))} (should be 00000000)`);
      } catch {
        pass('config pages refuse reads without the password: the card is protected (fresh connection)');
        info('Stopping here: after a refusal the S6 needs a new tap. Lift the phone before the next test.');
        return;
      }
      const sig = await readSig(t);
      sig.length === 32 ? pass('READ_SIG returned 32 bytes') : fail(`READ_SIG returned ${sig.length} bytes`);
      typeof (globalThis as any).crypto?.getRandomValues === 'function'
        ? pass('secure random source present (index.js shim)')
        : fail('crypto.getRandomValues missing: check index.js imports');
    }, log));

  // ---------- 2. speed ----------
  const t2 = () => run('2. PIN key speed test (no card)', async () => {
    const t0 = Date.now();
    await deriveCardKeysAsync('135792', new Uint8Array(7), 'VLG-SPEED', PBKDF2_ITERATIONS);
    const ms = Date.now() - t0;
    const perRound = ms / PBKDF2_ITERATIONS;
    (ms < 4000 ? pass : fail)(`PIN key derivation, ${PBKDF2_ITERATIONS} rounds: ${ms} ms ${__DEV__ ? '(debug build: release is faster)' : ''}`);
    info(`≈ ${(perRound * 1000).toFixed(1)} µs per round. 3 s on this phone ≈ ${Math.round(3000 / perRound)} rounds. Build: ${__DEV__ ? 'DEBUG (slow, not representative)' : 'RELEASE (real speed)'}. Send this line to Claude.`);
  });

  // ---------- 3. write test card ----------
  const t3 = () => run('3. Write a TEST v3 card (spare card)', async () => {
    if (!(await confirm('Write test card', `This writes a v3 TEST card and protects it with PIN ${TEST_PIN}. It can be undone with test 6. Use a spare card. Continue?`))) return;
    const p = await peek('a BLANK spare card');
    if (p.protectedCard) { fail('this card is already protected: run test 6 (reset) on it first, or use another card'); return; }
    const keys = await keysOf(TEST_PIN, p.uidHex, LAB_ROUNDS);
    await onSameCard(p, async (t) => {
      const priv = randomBytes(32);
      const addr = new ethers.Wallet(ethers.utils.hexlify(priv)).address;
      const pub = { v: FORMAT_VERSION, addr, ens: 'test.🇬🇧🇬🇧.eth', serial: TEST_SERIAL, net: 'ethereum', i: LAB_ROUNDS } as PublicData;
      const t0 = Date.now();
      const r = await writeCard(t, priv, keys, fromHex(p.uidHex), pub);
      priv.fill(0);
      pass(`written and verified on ${r.chip} in ${Date.now() - t0} ms: address ${addr.slice(0, 8)}…${addr.slice(-6)} (TEST ONLY, never fund it)`);
      info(`reconnect method used: ${t.reselectMethod}`);
    }, 'write');
    // fresh tap = fresh connection, not unlocked: the secret must be refused
    const refused = await refusedOnTap(p, 'check secret is protected', (t) => readPages(t, SECRET_PAGE));
    refused ? pass('secret area refuses reads without the password (fresh tap)') : fail('secret area readable WITHOUT password on a fresh tap');
  });

  // ---------- 4. normal phone read ----------
  const t4 = () => run('4. Public part via normal NFC read', async () => {
    info('Tap the test card…');
    await NfcManager.requestTechnology(NfcTech.Ndef);
    const tag = await NfcManager.getTag();
    const recs: any[] = (tag?.ndefMessage as any[]) || [];
    const rec = findTextRecord(recs);
    if (!rec?.payload) { fail('phone could not read the card text (NDEF)'); return; }
    const data = decodeTextPayload(rec.payload);
    const uri = recs.find((r) => r.tnf === 1 && String.fromCharCode(...(r.type as number[])) === 'U');
    if (uri) info(`website link record found first: ${uri === recs[0] ? 'yes' : 'NO (not first)'}`);
    pass(`phone read the public part: v=${data.v}, ens=${data.ens}, addr=${data.addr.slice(0, 8)}…`);
    (data as any).ekey ? fail('public part contains a key!') : pass('no key in the public part');
    info(`record type: ${String.fromCharCode(...(rec.type as number[]))}`);
  });

  // ---------- 5. counter test ----------
  const t5 = () => run('5. Wrong-PIN counter (right, 4 wrong, then right)', async () => {
    if (!(await confirm('Counter test', 'Right PIN first (resets the counter), then 4 wrong PINs, then the right PIN. One PIN per tap: lift the phone and put it back each time (6 taps after tap 1). Continue?'))) return;
    const p = await peek('the test card');
    if (!p.protectedCard || !p.addr) { fail('not a protected test card: run test 3 first'); return; }
    info('Working out keys (phone can stay off the card)…');
    const right = await keysOf(TEST_PIN, p.uidHex, p.rounds);
    const wrong: CardKeys[] = [];
    for (let i = 0; i < 4; i++) wrong.push(await keysOf(WRONG_PINS[i], p.uidHex, p.rounds));
    await onSameCard(p, async (t) => { await pwdAuth(t, right.pwd); }, 'right PIN');
    pass('right PIN accepted first: counter reset to 0');
    for (let i = 0; i < 4; i++) {
      const refused = await refusedOnTap(p, `wrong PIN ${i + 1}/4`, (t) => pwdAuth(t, wrong[i].pwd));
      if (!refused) { fail(`wrong PIN ${i + 1} was ACCEPTED`); return; }
      pass(`wrong PIN ${i + 1}/4 refused (card was present on this tap)`);
    }
    await onSameCard(p, async (t) => {
      const r = await openCard(t, right);
      pass(`right PIN after 4 wrong: unlocked, address ${r.publicData.addr.slice(0, 8)}…`);
      r.privateKey.fill(0);
    }, 'right PIN again');
    info('Counter should be back at 0. Run this test again: it should pass again.');
  });

  // ---------- 6. reset ----------
  const t6 = () => run('6. Reset test card to blank (undo test 3)', async () => {
    const p = await peek('the test card');
    if (!p.protectedCard) { info('card is not protected: nothing to reset'); return; }
    const keys = await keysOf(TEST_PIN, p.uidHex, p.rounds);
    await onSameCard(p, async (t) => {
      const id = await identify(t);
      const pack = await pwdAuth(t, keys.pwd);
      if (toHex(pack) !== toHex(keys.pack)) { fail('PACK mismatch'); return; }
      info('right PIN accepted (wrong-PIN counter is back at 0)');
      for (let i = 0; i < SECRET_PAGES; i++) await writePage(t, SECRET_PAGE + i, [0, 0, 0, 0]);
      await writePage(t, 4, [0x03, 0x00, 0xfe, 0x00]);
      await writePage(t, id.chip.cfg0 + 1, [0, 0, 0, 0]); // ACCESS: no PROT, no limit
      const cfg = await readPages(t, id.chip.cfg0);
      await writePage(t, id.chip.cfg0, [cfg[0], cfg[1], cfg[2], 0xff]); // AUTH0 off
      await writePage(t, id.chip.cfg0 + 2, [0xff, 0xff, 0xff, 0xff]);
      pass('card is blank and unprotected again (unless test 8 locked it)');
    });
  });

  // ---------- 7. lock limit (destructive) ----------
  const t7 = () => run('7. ⚠️ Lock-limit test (locks the card)', async () => {
    if (!(await confirm('PERMANENT', 'Reads the card\'s wrong-PIN limit, then enters one wrong PIN more than that, one per tap. The card should then lock its secret area FOREVER: even the right PIN will fail. Only use a sacrificial test card. Continue?'))) return;
    const p = await peek('the SACRIFICIAL test card');
    if (!p.protectedCard || !p.addr) { fail('not a protected test card: run test 3 on it first'); return; }
    info('Working out the right-PIN key (phone can stay off the card)…');
    const right = await keysOf(TEST_PIN, p.uidHex, p.rounds);
    // right PIN first: resets the counter, and lets us read the card's own limit
    const limit = await onSameCard(p, async (t) => {
      const id = await identify(t);
      await pwdAuth(t, right.pwd);
      const cfg = await readPages(t, id.chip.cfg0);
      return cfg[4] & 0x07;
    }, 'right PIN + read limit');
    if (!limit) { fail('this card has no wrong-PIN limit set'); return; }
    const tries = limit + 1;
    info(`right PIN accepted: counter at 0. Card's AUTHLIM = ${limit}, so wrong PIN ${tries} should lock it.`);
    info('Working out wrong-PIN keys…');
    const wrong: CardKeys[] = [];
    for (let i = 0; i < tries; i++) wrong.push(await keysOf(WRONG_PINS[i % WRONG_PINS.length] + '', p.uidHex, p.rounds));
    for (let i = 0; i < tries; i++) {
      const refused = await refusedOnTap(p, `wrong PIN ${i + 1}/${tries}`, (t) => pwdAuth(t, wrong[i].pwd));
      if (!refused) { fail(`wrong PIN ${i + 1} accepted`); return; }
      info(`wrong PIN ${i + 1}/${tries} refused (card was present on this tap)`);
    }
    const stillRefused = await refusedOnTap(p, 'right PIN, should now FAIL', (t) => pwdAuth(t, right.pwd));
    if (!stillRefused) { fail(`right PIN still works after ${tries} wrong ones: the attempt limit is NOT working`); return; }
    pass(`after ${tries} wrong PINs even the right PIN is refused: the card has locked itself (AUTHLIM ${limit} → locks on wrong PIN ${tries})`);
    await onSameCard(p, async (t) => {
      const pub = await readPublic(t);
      pass(`public part still readable (addr ${pub.data.addr.slice(0, 8)}…), so funds could be moved with the backup key`);
    }, 'public part still readable');
  });

  // ---------- 8. permanent lock (destructive) ----------
  const t8 = () => run('8. ⚠️ Permanent lock bits test', async () => {
    if (!(await confirm('IRREVERSIBLE', 'Sets the permanent lock bits on a test card from test 3: the public part becomes read-only forever and the settings are frozen. This card can never be reset. 4 taps after tap 1. Continue?'))) return;
    const p = await peek('a test card written by test 3');
    if (!p.protectedCard || !p.addr) { fail('not a protected test card: run test 3 on it first'); return; }
    const keys = await keysOf(TEST_PIN, p.uidHex, p.rounds);
    await onSameCard(p, async (t) => { await lockForever(t, keys); pass('lock commands accepted'); }, 'lock');
    // read the lock bytes back (no refusals: reads only, after the right PIN)
    await onSameCard(p, async (t) => {
      const id = await identify(t);
      const p0 = await readPages(t, 0x00);
      info(`static lock bytes = ${toHex(p0.slice(10, 12))} (want ffff), CC = ${toHex(p0.slice(12, 16))} (byte 4 want 0f)`);
      (p0[10] === 0xff && p0[11] === 0xff && p0[15] === 0x0f) ? pass('static locks + read-only CC set') : fail('static locks / CC not as expected');
      await pwdAuth(t, keys.pwd);
      const dyn = await readPages(t, id.chip.dynLock);
      const cfg = await readPages(t, id.chip.cfg0);
      info(`dynamic lock bytes = ${toHex(dyn.slice(0, 3))} (want 3f0007), ACCESS = ${cfg[4].toString(16)} (want ${(0xc0 | (cfg[4] & 7)).toString(16)}: PROT + CFGLCK + AUTHLIM ${cfg[4] & 7})`);
      (dyn[0] === 0x3f && dyn[2] === 0x07) ? pass('dynamic locks set for pages 10h-6Fh') : fail('dynamic locks not as expected');
      ((cfg[4] & 0x40) !== 0) ? pass('settings frozen (CFGLCK set)') : fail('CFGLCK not set');
    }, 'read lock bytes');
    const refused = await refusedOnTap(p, 'try to change the public part (should be refused)', (t) => writePage(t, 6, [0x41, 0x41, 0x41, 0x41]));
    refused ? pass('public part is read-only') : fail('public part still writable');
    await onSameCard(p, async (t) => {
      const r = await openCard(t, keys);
      pass(`card still opens with the right PIN: ${r.publicData.addr.slice(0, 8)}…`);
      r.privateKey.fill(0);
    }, 'card still works');
  });

  const tests: [string, () => void, boolean][] = [
    ['1. Identify card (safe)', t1, false],
    ['2. PIN key speed (no card)', t2, false],
    ['3. Write TEST v3 card', t3, false],
    ['4. Read public part like any phone', t4, false],
    ['5. Wrong-PIN counter test (right, 4 wrong, right)', t5, false],
    ['6. Reset test card to blank', t6, false],
    ['7. ⚠️ Lock-limit test (destroys card)', t7, true],
    ['8. ⚠️ Permanent lock bits (irreversible)', t8, true],
  ];

  return (
    <View style={s.app}>
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>
        <Text style={s.title}>🧪 Card lab (v3 prototype)</Text>
        <Text style={s.warn}>Debug builds only. Spare NTAG215 cards only. Test PIN {TEST_PIN}. Never send money to a test card.</Text>
        {tests.map(([label, fn, danger]) => (
          <TouchableOpacity key={label} style={[s.btn, danger && s.danger, busy !== null && s.dim]} onPress={fn} disabled={busy !== null}>
            <Text style={s.btnText}>{label}</Text>
          </TouchableOpacity>
        ))}
        <View style={s.row}>
          <TouchableOpacity style={[s.small]} onPress={() => Share.share({ message: lines.join('\n') })}><Text style={s.btnText}>Share results</Text></TouchableOpacity>
          <TouchableOpacity style={[s.small]} onPress={() => setLines([])}><Text style={s.btnText}>Clear</Text></TouchableOpacity>
          <TouchableOpacity style={[s.small]} onPress={onBack}><Text style={s.btnText}>← Back</Text></TouchableOpacity>
        </View>
        {busy && <Text style={s.busy}>Running: {busy}</Text>}
        <View style={s.logBox}>
          {lines.map((l, i) => <Text key={i} style={s.log}>{l}</Text>)}
        </View>
      </ScrollView>
    </View>
  );
}

const s = StyleSheet.create({
  app: { flex: 1, backgroundColor: '#1a1a2e' },
  title: { color: '#fff', fontSize: 22, fontWeight: 'bold', marginVertical: 12 },
  warn: { color: '#fbbf24', marginBottom: 12 },
  btn: { backgroundColor: '#4a5568', padding: 14, borderRadius: 10, marginBottom: 8 },
  danger: { backgroundColor: '#7f1d1d' },
  dim: { opacity: 0.5 },
  btnText: { color: '#fff', fontSize: 15, fontWeight: '600' },
  row: { flexDirection: 'row', gap: 8, marginVertical: 8 },
  small: { backgroundColor: '#0f766e', padding: 10, borderRadius: 8 },
  busy: { color: '#a78bfa', marginVertical: 6 },
  logBox: { backgroundColor: '#0b0b17', borderRadius: 8, padding: 10, marginTop: 6 },
  log: { color: '#d1d5db', fontFamily: 'monospace', fontSize: 11 },
});
