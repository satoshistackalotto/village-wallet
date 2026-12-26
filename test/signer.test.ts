/**
 * Signing with @noble/curves (src/v3/signer.ts), checked against ethers v5 / elliptic.
 * Run: npx tsx --test test/signer.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ethers } from 'ethers';
import { secp256k1 } from '@noble/curves/secp256k1';
import { addressFromPrivateKey, signTransaction, signDigest } from '../src/v3/signer';
import { signAndWipe } from '../src/v3/cardFlows';

const rand = (n: number) => ethers.utils.randomBytes(n);
const randKey = () => secp256k1.utils.randomPrivateKey();

test('addresses match ethers for 500 random keys', () => {
  for (let i = 0; i < 500; i++) {
    const k = randKey();
    assert.equal(addressFromPrivateKey(k), ethers.utils.computeAddress(k));
  }
});

test('known test vector: private key 1', () => {
  const k = new Uint8Array(32); k[31] = 1;
  assert.equal(addressFromPrivateKey(k), '0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf');
});

const txFor = (i: number): ethers.utils.UnsignedTransaction => i % 2
  ? { type: 2, chainId: [1, 137, 42161, 8453, 10][i % 5], nonce: i, to: ethers.utils.hexlify(rand(20)), value: ethers.BigNumber.from(rand(6)),
      data: i % 3 ? '0x' : ethers.utils.hexlify(rand(68)), gasLimit: 21000 + i, maxFeePerGas: 1_000_000_000 + i, maxPriorityFeePerGas: 1000 + i }
  : { type: 0, chainId: [56, 1][i % 2 ? 1 : 0], nonce: i, to: ethers.utils.hexlify(rand(20)), value: ethers.BigNumber.from(rand(6)),
      data: '0x', gasLimit: 21000, gasPrice: 50_000_000 + i };

test('2,000 random payments: every noble signature is valid, recovers to the right address, and matches ethers when ethers is right', async () => {
  let same = 0, ellipticWrong = 0;
  for (let i = 0; i < 2000; i++) {
    const k = randKey();
    const addr = ethers.utils.computeAddress(k);
    const tx = txFor(i);
    const ours = signTransaction(k, tx);
    const parsed = ethers.utils.parseTransaction(ours);
    assert.equal(parsed.from, addr, `noble signature ${i} recovers to the wrong address`);
    assert.equal(parsed.chainId, tx.chainId);
    assert.equal(parsed.nonce, tx.nonce);
    assert.equal(parsed.to!.toLowerCase(), String(tx.to).toLowerCase());
    assert.ok(parsed.value.eq(tx.value!));
    assert.equal(parsed.type ?? 0, tx.type);
    const theirs = await new ethers.Wallet(k).signTransaction(tx);
    if (theirs === ours) { same++; continue; }
    // Different: the advisory says elliptic sometimes computes a wrong signature. Ours must be the valid one.
    const p2 = ethers.utils.parseTransaction(theirs);
    if (p2.from !== addr) ellipticWrong++;
    else assert.fail(`both signatures valid but different at ${i} (signing should be deterministic)`);
  }
  assert.ok(same > 1900, `only ${same} matched`);
  console.log(`  noble = ethers on ${same}/2000; elliptic produced a WRONG signature ${ellipticWrong} times`);
});

test('signatures are low-S and deterministic (same payment, same signature)', () => {
  const k = randKey();
  const d = rand(32);
  const a = signDigest(k, d), b = signDigest(k, d);
  assert.deepEqual(a, b);
  const half = secp256k1.CURVE.n / 2n;
  assert.ok(BigInt(a.s) <= half);
});

test('refuses a hash of the wrong length', () => {
  assert.throws(() => signDigest(randKey(), rand(31)), /Signing check failed/);
});

test('signAndWipe still wipes the key and returns a transaction from the card', async () => {
  const k = randKey();
  const copy = new Uint8Array(k);
  const addr = ethers.utils.computeAddress(copy);
  const r = await signAndWipe(k, { to: ethers.utils.hexlify(rand(20)), value: 1, nonce: 0, chainId: 42161, gasLimit: 21000, maxFeePerGas: 20_000_000, maxPriorityFeePerGas: 0 });
  assert.equal(r.from, addr);
  assert.ok(k.every((b) => b === 0), 'key bytes wiped');
  assert.equal(ethers.utils.parseTransaction(r.signedTx).hash, r.hash);
});
