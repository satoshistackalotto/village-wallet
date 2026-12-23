# 🐘 Village Wallet v2.5.1

**Open-source NFC crypto cards for Ethereum and beyond**

> Tap-to-pay crypto wallet with NFC card support • 6 networks • 5 tokens • ENS names • Open source

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![Version](https://img.shields.io/badge/version-2.5.1-blue.svg)](https://github.com/satoshistackalotto/village-wallet)
[![Downloads](https://img.shields.io/github/downloads/satoshistackalotto/village-wallet/total)](https://github.com/satoshistackalotto/village-wallet/releases)
[![Security](https://img.shields.io/badge/security-read%20the%20limits-orange.svg)](#-security-model)
[![React Native](https://img.shields.io/badge/React%20Native-0.82-61dafb.svg)](https://reactnative.dev/)

---

## What is Village Wallet?

Village Wallet turns an NFC card into a crypto wallet. Tap your card to pay with crypto just like contactless payment — with ETH, WBTC, USDT, USDC, DAI, and native tokens across 6 networks.

No seed phrases. No accounts. Just a card, a PIN, and your crypto.

> ⚠️ **Treat a Village Wallet card like cash.** Only keep amounts on it you'd be OK losing. Read [Security model](#-security-model) to see what the PIN does and doesn't protect.

---

## ✨ What's New in v2.5.1

### 🔒 Security fixes
- **Release APK signed with the project's own key** (earlier APKs were signed with a development key). One-time step: uninstall the old app, then install v2.5.1. Your funds are on your card, not in the app.
- **App ignores certificates the user installs on the phone**, so one can't be used to intercept the app's traffic (fake balances, gas prices or ENS answers). It trusts the phone's built-in certificates plus 9 public root certificates bundled with the app, so it also works on older phones (tested on Android 7.0).
- **Payment refused if a card's key doesn't match the card's address** (damaged or tampered card).
- **Card text read correctly**: ENS names with £, accents or emoji (e.g. 🇬🇧🇬🇧.eth) used to be garbled.
- **Card generator makes v2 cards only**, and works fully offline: libraries are stored next to the page with integrity checks, no CDN.
- **Recovery page reads v1 and v2 cards** (it couldn't read v2 before).
- Payment confirmation screen now shows all its labels; missing translations fall back to English.
- Card Generator link moved to GitHub Pages; transaction history uses the project's Cloudflare proxy.

### 🐛 Fixes
- **Arbitrum, Base and Optimism payments** could fail with "max fee per gas less than block base fee" when the fee rose slightly before the payment went through. The app now allows headroom (you're only charged the actual fee) and uses a tiny tip instead of the library default.
- **Merchant ENS name**: the address box no longer auto-capitalises or autocorrects, and spaces are removed before looking the name up.
- 43 dependency warnings reduced: all critical ones fixed (minor and patch updates only).

### ✅ Check your download
The APK is signed with this certificate. Android shows it under the app's details, or check on a computer with `apksigner verify --print-certs app-release.apk`:
```
SHA-256: 6f:71:8e:a9:3e:9d:2b:31:d8:df:b4:15:a6:13:44:a4:4a:e0:2a:19:43:03:15:57:67:e5:06:8b:e3:3a:c6:15
```

### From v2.5.0
PBKDF2 card encryption (v2 format), API key removed from source, nonce check against double-spend, EIP-55 checksum check, RPC chain ID check, production logging stripped. See [`SECURITY-AUDIT-v2.5.0.md`](docs/SECURITY-AUDIT-v2.5.0.md) and the corrections below.

> **Correction to earlier claims.** The v2.5.0 notes said a 6-digit PIN takes "25-50+ hours" to brute-force. That's wrong: card data can be copied by any NFC phone, and the card serial is on the card, so the PIN can be guessed on a computer in **seconds (4 digits) to minutes (6 digits)**. The in-app 5-attempt lockout doesn't stop this, because an attacker doesn't use the app. The `Uint8Array` key handler also does less than claimed: the key briefly exists in normal app memory too. A fix (card format v3, which uses the NFC chip's own password lock and attempt limit) is in progress.

### 🌐 New Features

- **ENS resolution fixed** — Now works on any selected network (always resolves via Ethereum mainnet)
- **ENS confirmation** — Shows resolved on-chain address for verification before saving
- **WBTC support** — Wrapped Bitcoin added across Ethereum, Polygon, Arbitrum, Optimism, and BNB Chain
- **Default network** — App opens on Ethereum mainnet
- **Standard address format** — All addresses displayed as `0x1234...56789` throughout the app
- **API privacy proxy** — Optional Cloudflare Worker proxy hides user IPs from Etherscan

### 📜 Carried Forward from v2.4.x

- Transaction history viewer with phishing/spam filtering
- Confetti animation on successful payments
- Layer 2 gas optimization (Arbitrum, Optimism, Base)
- Stablecoin USD display fix ($1:1 for USDT/USDC/DAI)
- Multi-language support (English included, add your own)
- Live price feeds from Coinbase

---

## 📱 Screenshots

<p align="center">
  <img src="screenshots/home.png" width="250" alt="Home Screen" />
  <img src="screenshots/payment.png" width="250" alt="Payment Screen" />
  <img src="screenshots/balance.jpg" width="250" alt="Balance Screen" />
</p>

---

## 📱 Download

- **[Android APK](https://github.com/satoshistackalotto/village-wallet/releases/latest)** — Download and install directly
- **[Card Generator](https://satoshistackalotto.github.io/village-wallet/website/generator.html)** — Create cards (v2 format). For offline use, download the `website` folder and open `generator.html`
- **iOS** — Coming soon

---

## 🌍 Supported Networks & Tokens

| Network | Symbol | Type | Status |
|---------|--------|------|--------|
| Ethereum | ETH | Mainnet | ✅ |
| Polygon | MATIC | Sidechain | ✅ |
| Arbitrum | ETH | Layer 2 | ✅ |
| Base | ETH | Layer 2 | ✅ |
| Optimism | ETH | Layer 2 | ✅ |
| BNB Chain | BNB | Sidechain | ✅ |

| Token | Networks | Type |
|-------|----------|------|
| USDT | All 6 | Stablecoin |
| USDC | All 6 | Stablecoin |
| DAI | All 6 | Stablecoin |
| WBTC | ETH, Polygon, Arbitrum, Optimism, BNB | Wrapped Bitcoin |

Plus each network's native token (ETH, MATIC, BNB).

---

## 🔒 Security Model

```
Card Generation (offline)
  • Random 32-byte private key via crypto.getRandomValues()
  • PBKDF2-SHA256 (150,000 iterations) + AES-256-CBC encryption
  • Output: NFC JSON with encrypted key + public address

NFC Card
  • Stores: address, encrypted key, serial, optional ENS name
  • Encrypted key requires PIN + serial to decrypt
  • v2 format: "v2:" + base64(salt) + ":" + base64(iv) + ":" + base64(ciphertext)

Payment Flow
  1. Merchant sets amount and network
  2. Customer taps card → NFC read
  3. Customer enters PIN (5 attempts max, then 5-min lockout)
  4. App decrypts key → estimates gas → shows preview
  5. On confirm: re-decrypt → verify nonce → sign → broadcast → clear key
  6. 2-minute auto-expiry if not confirmed
```

**What the design does:**
- ✅ Key is encrypted on the card (PBKDF2-SHA256, 150,000 iterations + AES-256)
- ✅ The app doesn't store the PIN or key after a payment
- ✅ No tracking or analytics. Transaction history goes through the project's Cloudflare proxy so Etherscan doesn't see your IP; balances and payments use public blockchain nodes directly
- ✅ 100% open source — check the code yourself

**Known limits (please read):**
- ⚠️ **Card data can be copied** by any NFC phone held close to the card. With a copy, a 4–6 digit PIN can be guessed on a computer in seconds to minutes. **Keep only small amounts on a card.** (Fix in progress: card format v3.)
- ⚠️ **The merchant's phone sees your PIN and key during a payment.** An honest Village Wallet app forgets them; a modified app could keep them. Only tap your card at merchants you trust.
- ⚠️ Keep your private key backup safe — it's the only way to recover funds if a card is lost or damaged.
- ❌ We don't control network gas fees.

---

## 🚀 Quick Start

### For Users

1. **Download the app** from [Releases](https://github.com/satoshistackalotto/village-wallet/releases/latest)
2. **Generate a card** with the [Card Generator](https://satoshistackalotto.github.io/village-wallet/website/generator.html) (best: download the `website` folder and run it offline). **Save the private key backup.**
3. **Write to NFC card** using [NFC Tools](https://play.google.com/store/apps/details?id=com.wakdev.wdnfc) — paste the JSON output
4. **Use your card** — tap to check balance (no PIN), tap + PIN to pay

### For Developers

```bash
git clone https://github.com/satoshistackalotto/village-wallet.git
cd village-wallet
npm install

# Release builds need your own signing key — see SIGNING-SETUP.md
# Never put API keys in the app: they can be read from the APK.
# Etherscan calls go through the Cloudflare Worker in proxy/ (key stored as a Worker secret).

# Android
cd android && ./gradlew assembleRelease
```

### For Merchants

1. Open Settings → enter your wallet address or ENS name (e.g., `stems.eth`)
2. The app resolves the ENS name and shows the on-chain address for verification
3. Select network and token
4. Enter amount → customer taps card → enters PIN → payment sent

---

## 📂 Project Structure

```
village-wallet/
├── src/
│   └── (older versions, for reference)
├── App.tsx                  # Main application (v2.5.1)
├── index.js                 # Entry point (loads secure random source first)
├── android/                 # Android build config (signing, network security)
├── website/
│   ├── generator.html       # Card generator (v2 format, offline)
│   ├── decrypt.html         # Recovery page (reads v1 + v2 cards)
│   └── lib/                 # Pinned crypto libraries + card-format.js
├── proxy/
│   └── proxy-worker.js      # Cloudflare Worker API proxy
├── docs/
│   ├── SECURITY-AUDIT-v2.5.0.md
│   ├── NFC-FORMAT-SPEC.md
│   ├── FORK-GUIDE.md
│   └── FAQ.md
├── screenshots/
├── android/
├── ios/
├── .env.example             # API key template
└── README.md
```

---

## 🔐 API Privacy Proxy (Optional)

By default, the app calls Etherscan directly for transaction history and gas prices. For privacy-conscious deployments, a Cloudflare Worker proxy is included that strips user IPs:

```
Without proxy: Phone (user IP) → Etherscan (sees IP)
With proxy:    Phone (user IP) → Your proxy → Etherscan (sees proxy IP only)
```

Deploy instructions: See [`docs/PROXY-SETUP-GUIDE.md`](docs/PROXY-SETUP-GUIDE.md)

---

## 📖 NFC Card Format

Cards store JSON on NFC NDEF text records:

```json
{
  "v": "2.0",
  "net": "ethereum",
  "addr": "0xdh3821713jdns876Hb56C9dd99028173628364t37",
  "ekey": "v2:base64salt:base64iv:base64ciphertext",
  "serial": "VLG-001",
  "ens": "alice.village.eth"
}
```

| Field | Description |
|-------|-------------|
| `v` | Format version: `"1.0"` (legacy) or `"2.0"` (PBKDF2) |
| `net` | Default network |
| `addr` | Public Ethereum address |
| `ekey` | Encrypted private key |
| `serial` | Card serial number |
| `ens` | ENS name (optional) |

---

## 🗺️ Roadmap

### ✅ Complete
- 6 networks (Ethereum, Polygon, Arbitrum, Base, Optimism, BNB)
- 5 tokens (USDT, USDC, DAI, WBTC + native)
- NFC card integration with PIN
- ENS name resolution
- Transaction history with phishing filter
- PBKDF2 card encryption (v2) and v2.5.1 security fixes
- Card generator (offline, v2 format)
- API privacy proxy

### 🚧 In Progress
- **Card format v3**: PIN protected by the NFC chip itself (password + attempt limit), cards written from inside the app
- iOS app
- Google Play Store listing
- Video tutorials

### 🔮 Future
- Solana network support
- QR code fallback for non-NFC phones
- Biometric authentication
- Multi-sig support
- Token swap via DEX aggregator
- Card marketplace
- DAO governance

---

## 🤝 Contributing

We welcome contributions! See [CONTRIBUTING.md](CONTRIBUTING.md) for guidelines.

- 🐛 **Report bugs** in [Issues](https://github.com/satoshistackalotto/village-wallet/issues)
- 💡 **Suggest features** in [Discussions](https://github.com/satoshistackalotto/village-wallet/discussions)
- 🔧 **Submit PRs** — fork, branch, commit, pull request
- 🌍 **Add translations** — copy the `en` block in TRANSLATIONS and translate
- ⭐ **Star the repo** — helps with visibility

---

## 💰 Support the Project

Village Wallet is free and open source. Support development:

- ⭐ **Star this repo**
- 💬 **Spread the word**
- 💰 **Donate:** `stems.eth` (Ethereum, Polygon, Arbitrum — same address)
- 🎁 **[GitHub Sponsors](https://github.com/sponsors/satoshistackalotto)**

---

## 📞 Contact & Community

- 🌐 **Website:** [satoshistackalotto.github.io/village-wallet](https://satoshistackalotto.github.io/village-wallet/website/)
- 💬 **Discord:** [Join our Discord](https://discord.com/channels/1427941983544147980)
- 🐦 **Twitter:** [@stack_lotto](https://x.com/stack_lotto)
- 🔐 **Security issues:** please use [GitHub private vulnerability reporting](https://github.com/satoshistackalotto/village-wallet/security/advisories/new)
- 🐛 **Issues:** [GitHub Issues](https://github.com/satoshistackalotto/village-wallet/issues)
- 💭 **Discussions:** [GitHub Discussions](https://github.com/satoshistackalotto/village-wallet/discussions)

---

## ⚠️ Disclaimer

Village Wallet is experimental software. Use at your own risk.

- Not financial advice
- No guarantees or warranties
- You control your keys — we cannot recover lost funds
- Test with small amounts first
- Keep your PIN secret and cards physically secure

This software is provided "as is" under the MIT license.

---

## 📜 License

[MIT License](LICENSE) — Use commercially, modify, distribute, sublicense. Just include the original license and don't hold us liable.

---

**Made with ❤️ for the crypto community**

[Download](https://github.com/satoshistackalotto/village-wallet/releases/latest) • [Website](https://satoshistackalotto.github.io/village-wallet/website/) • [Discord](https://discord.gg/ew3y3N6hmm) • [Twitter](https://x.com/stack_lotto) • [Donate](https://github.com/sponsors/satoshistackalotto)

**⭐ Star us on GitHub — it helps!**
