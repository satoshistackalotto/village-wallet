/**
 * Transaction signing with @noble/curves (audited), replacing ethers v5's signer, which uses the
 * `elliptic` library. elliptic has an unfixed flaw (GHSA-848j-6mx2-7j84 / CVE-2025-14505): some
 * signatures are computed wrongly, and a wrong signature together with a right one for the same
 * message can reveal the private key.
 *
 * ethers is still used to lay out (serialize) transactions and to hash them; it no longer
 * touches the private key. Every signature is verified with the public key before it's used,
 * and the caller also checks that the finished transaction recovers to the card's address.
 *
 * Signatures are deterministic (RFC 6979) with low S, exactly as Ethereum expects.
 */
import { secp256k1 } from '@noble/curves/secp256k1';
import { keccak_256 } from '@noble/hashes/sha3';
import { ethers } from 'ethers';

/** The Ethereum address (checksummed) of a private key. */
export function addressFromPrivateKey(privateKey: Uint8Array): string {
  const publicKey = secp256k1.getPublicKey(privateKey, false); // 65 bytes: 0x04 | x | y
  const hash = keccak_256(publicKey.subarray(1));
  return ethers.utils.getAddress(ethers.utils.hexlify(hash.subarray(12)));
}

const hex32 = (n: bigint) => '0x' + n.toString(16).padStart(64, '0');

/** Sign a 32-byte hash; the signature is verified before it's returned. */
export function signDigest(privateKey: Uint8Array, digest: Uint8Array): { r: string; s: string; recoveryParam: number } {
  if (digest.length !== 32) throw new Error('Signing check failed');
  const sig = secp256k1.sign(digest, privateKey, { lowS: true });
  const publicKey = secp256k1.getPublicKey(privateKey, true);
  if (!secp256k1.verify(sig.toBytes('compact'), digest, publicKey, { lowS: true })) throw new Error('Signing check failed');
  if (sig.recovery !== 0 && sig.recovery !== 1) throw new Error('Signing check failed');
  return { r: hex32(sig.r), s: hex32(sig.s), recoveryParam: sig.recovery };
}

/** Sign a transaction (legacy with chain ID, or EIP-1559) and return the raw signed transaction. */
export function signTransaction(privateKey: Uint8Array, tx: ethers.utils.UnsignedTransaction): string {
  const unsigned = ethers.utils.serializeTransaction(tx);
  const digest = ethers.utils.arrayify(ethers.utils.keccak256(unsigned));
  return ethers.utils.serializeTransaction(tx, signDigest(privateKey, digest));
}
