## Village Wallet v3.1.0: safer signing and fees you can trust

### ✍️ Safer signing
- Payments are now signed with **@noble/curves** (audited), instead of the `elliptic` library inside ethers v5, which has an unfixed flaw that can produce a wrong signature ([CVE-2025-14505](https://github.com/advisories/GHSA-848j-6mx2-7j84)).
- Every signature is checked twice before it's sent. In tests, 2,000 random payments on all six networks gave identical, valid signatures.
- Payments still use ECDSA on secp256k1, as every Ethereum wallet must. This release does **not** change December's elliptic-curve news, which is about the curve itself: [what that news means for your card](https://github.com/satoshistackalotto/village-wallet/blob/main/docs/SECURITY-MODEL.md#7-the-signing-code-and-the-december-2026-elliptic-curve-news).

### 💸 Fees you can trust
- EIP-1559 pricing with headroom on every network except BNB Chain; Ethereum's old fixed price, which could leave payments stuck, is gone.
- Limits on every network for gas price, gas limit and total fee: a broken or dishonest node can't make a customer pay an absurd fee. Above a limit, the app refuses before signing and explains why.
- Polygon's minimum tip respected; Base/Optimism data and operator fees counted.
- Confirm screen: likely fee, the most it can be, "price unknown" instead of $0.00, and a red warning when the fee is 10% or more of the payment. Coin payments check amount + fee before signing.

### 🛟 Backups
- Fee numbers come from the network itself, falling back to its other nodes (4–7 per network). Etherscan is no longer used for fees.
- Prices: Coinbase, with CoinGecko as backup (display only).

### 🎲 Random-number self-test
Before every new card, the app checks the phone's secure random source and refuses to make a key if it looks broken.

### Fixed
- WBTC shown as worth $1 when its price was missing.

### Install
Installs over v3.0.1 and v2.5.1 (same signing key). Only install from this page. Check the certificate:
```
SHA-256: 6f:71:8e:a9:3e:9d:2b:31:d8:df:b4:15:a6:13:44:a4:4a:e0:2a:19:43:03:15:57:67:e5:06:8b:e3:3a:c6:15
```
APK file SHA-256: `f1faca94a43294f8fb28f963c62cc559dac8134f52af70c30a344e023ff1645c'
