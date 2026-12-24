import { test } from 'node:test';
import assert from 'node:assert/strict';
import { secp256k1 } from '@noble/curves/secp256k1';
import { keccak_256 } from '@noble/hashes/sha3';
import { randomBytes } from '@noble/hashes/utils';
import { NtagSim } from './ntagSim';
import {
  deriveCardKeys, checkPin, toHex, FORMAT_VERSION, SECRET_PAGE, parsePublicTlv, openSecret, PublicData,
} from '../src/v3/cardV3';
import { identify, writeCard, lockForever, openCard, readPublic, readPages, writePage, pwdAuth, NakError } from '../src/v3/ntag';

// Ethereum address from a private key (EIP-55 checksum) without ethers
function addressOf(priv: Uint8Array): string {
  const pub = secp256k1.getPublicKey(priv, false).slice(1);
  const a = toHex(keccak_256(pub).slice(-20));
  const h = toHex(keccak_256(new TextEncoder().encode(a)));
  return '0x' + [...a].map((c, i) => (parseInt(h[i], 16) >= 8 ? c.toUpperCase() : c)).join('');
}

const PIN = '482917';
async function makeCard(kind: 'NTAG215' | 'NTAG216' = 'NTAG215', ens: string | null = 'ben02.🇬🇧🇬🇧.eth', lock = true) {
  const sim = new NtagSim(kind, [0x04, ...Array.from(randomBytes(6))]);
  const { uid } = await identify(sim);
  const priv = randomBytes(32);
  const addr = addressOf(priv);
  const pub: PublicData = { v: FORMAT_VERSION, addr, ens, serial: 'VLG-0042', net: 'ethereum' };
  const keys = deriveCardKeys(PIN, uid, pub.serial);
  await writeCard(sim, priv, keys, uid, pub);
  if (lock) { await sim.reselect(); await lockForever(sim, keys); await sim.reselect(); }
  return { sim, uid, priv, addr, pub, keys };
}

test('PIN rules: exactly 6 digits, no obvious PINs', () => {
  assert.equal(checkPin('482917'), null);
  for (const bad of ['1234', '12345', '1234567', 'abcdef', '123456', '000000', '777777', '654321']) assert.notEqual(checkPin(bad), null);
});

for (const kind of ['NTAG215', 'NTAG216'] as const) {
  test(`${kind}: write, verify, lock, then pay with the right PIN`, async () => {
    const c = await makeCard(kind);
    const keys = deriveCardKeys(PIN, c.uid, c.pub.serial);
    const r = await openCard(c.sim, keys);
    assert.equal(toHex(r.privateKey), toHex(c.priv));
    assert.equal(r.publicData.addr, c.addr);
    assert.equal(addressOf(r.privateKey), c.addr);
  });
}

test('NTAG213 and blank-but-used cards are refused', async () => {
  const small = new NtagSim('NTAG213');
  await assert.rejects(identify(small), /NTAG213 is too small/);
  const c = await makeCard();
  const keys = deriveCardKeys(PIN, c.uid, c.pub.serial);
  await assert.rejects(writeCard(c.sim, randomBytes(32), keys, c.uid, c.pub), /already protected|refused/);
});

test('anyone can read the public part (address, ENS with emoji) without a PIN', async () => {
  const c = await makeCard();
  const r = await readPublic(c.sim);
  assert.equal(r.data.addr, c.addr);
  assert.equal(r.data.ens, 'ben02.🇬🇧🇬🇧.eth');
  assert.equal(r.data.v, '3.0');
  assert.equal((r.data as any).ekey, undefined);
});

test('skimmer copy contains no secret: protected pages unreadable, PWD/PACK read as zero', async () => {
  const c = await makeCard();
  await assert.rejects(readPages(c.sim, SECRET_PAGE), NakError);
  await c.sim.reselect();
  const dump = c.sim.dumpReadable();
  const blob = dump.slice(SECRET_PAGE * 4, (SECRET_PAGE + 16) * 4);
  assert.ok(blob.every((x) => x === 0), 'secret area must not be readable');
  assert.ok(!toHex(dump).includes(toHex(c.priv)), 'private key must not appear in a skimmed copy');
});

test('4 wrong PINs, then the right PIN works and resets the counter', async () => {
  const c = await makeCard();
  for (const wrong of ['111222', '333444', '555666', '777888']) {
    await assert.rejects(openCard(c.sim, deriveCardKeys(wrong, c.uid, c.pub.serial)), NakError);
    await c.sim.reselect();
  }
  assert.equal(c.sim.failCount, 4);
  const r = await openCard(c.sim, deriveCardKeys(PIN, c.uid, c.pub.serial));
  assert.equal(toHex(r.privateKey), toHex(c.priv));
  assert.equal(c.sim.failCount, 0, 'counter resets after a correct PIN');
});

test('5 wrong PINs lock the card forever, even the right PIN fails (backup key needed)', async () => {
  const c = await makeCard();
  for (let i = 0; i < 5; i++) {
    await assert.rejects(openCard(c.sim, deriveCardKeys(String(100000 + i * 11111), c.uid, c.pub.serial)), NakError);
    await c.sim.reselect();
  }
  await assert.rejects(openCard(c.sim, deriveCardKeys(PIN, c.uid, c.pub.serial)), (e: any) => e instanceof NakError);
  await c.sim.reselect();
  const r = await readPublic(c.sim); // public part still readable so funds can be found and moved with the backup key
  assert.equal(r.data.addr, c.addr);
});

test('public part cannot be overwritten after locking (no swapping in an attacker address)', async () => {
  const c = await makeCard();
  for (const page of [4, 8, 0x10, 0x30, 0x6f]) {
    await assert.rejects(writePage(c.sim, page, [0x41, 0x41, 0x41, 0x41]), NakError);
    await c.sim.reselect();
  }
  // even after authenticating with the right password
  await pwdAuth(c.sim, c.keys.pwd);
  await assert.rejects(writePage(c.sim, 4, [0, 0, 0, 0]), NakError);
  await c.sim.reselect();
  assert.equal((await readPublic(c.sim)).data.addr, c.addr);
});

test('protection settings cannot be switched off without the password, and are frozen after locking', async () => {
  const c = await makeCard();
  const cfg0 = c.sim.spec.cfg0;
  await assert.rejects(writePage(c.sim, cfg0, [4, 0, 0, 0xff]), NakError); // try to disable AUTH0
  await c.sim.reselect();
  await pwdAuth(c.sim, c.keys.pwd);
  await assert.rejects(writePage(c.sim, cfg0, [4, 0, 0, 0xff]), NakError); // CFGLCK: frozen even with password
});

test('secret copied onto another chip does not decrypt (bound to chip UID)', async () => {
  const c = await makeCard();
  await pwdAuth(c.sim, c.keys.pwd);
  const blob = new Uint8Array(64);
  for (let i = 0; i < 16; i += 4) blob.set((await readPages(c.sim, SECRET_PAGE + i)), i * 4);
  const otherUid = Uint8Array.from([0x04, 1, 2, 3, 4, 5, 6]);
  assert.throws(() => openSecret(blob, deriveCardKeys(PIN, otherUid, c.pub.serial), otherUid, c.addr, c.pub.serial), /does not match/);
  // and a changed address in the public data is detected too
  const fakeAddr = '0x000000000000000000000000000000000000dEaD';
  assert.throws(() => openSecret(blob, c.keys, c.uid, fakeAddr, c.pub.serial), /does not match/);
});

test('same PIN on two cards gives different passwords', async () => {
  const a = await makeCard(), b = await makeCard();
  assert.notEqual(toHex(a.keys.pwd), toHex(b.keys.pwd));
});

test('long ENS name still fits the public area', async () => {
  const c = await makeCard('NTAG215', 'a-really-long-shop-name-for-testing.🇬🇧🇬🇧.eth');
  assert.equal((await readPublic(c.sim)).data.ens, 'a-really-long-shop-name-for-testing.🇬🇧🇬🇧.eth');
});

test('skimming attack estimate: 4 guesses per encounter with a limit of 5', () => {
  const perEncounter = 4 / 1_000_000;
  const after100 = 1 - Math.pow(1 - perEncounter, 100);
  assert.ok(perEncounter < 1 / 200_000 && after100 < 1 / 2000);
  console.log(`  one skim: 1 in ${Math.round(1 / perEncounter).toLocaleString()} | 100 skims: 1 in ${Math.round(1 / after100).toLocaleString()}`);
});
