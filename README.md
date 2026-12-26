# 🐘 Village Wallet v3.1

**Open-source tap-to-pay crypto cards for Ethereum and beyond**

> Make a card in the app, tap it to pay • 6 networks • USDT, USDC, DAI, WBTC • ENS names • Open source

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![Version](https://img.shields.io/badge/version-3.1.0-blue.svg)](https://github.com/satoshistackalotto/village-wallet/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/satoshistackalotto/village-wallet/total)](https://github.com/satoshistackalotto/village-wallet/releases)
[![Security](https://img.shields.io/badge/security-read%20the%20limits-orange.svg)](#-how-your-pin-protects-a-v3-card)
[![React Native](https://img.shields.io/badge/React%20Native-0.82-61dafb.svg)](https://reactnative.dev/)

---

## What is Village Wallet?

Village Wallet turns a cheap NFC card into a crypto wallet you pay with by tapping, like a
contactless card: ETH, USDT, USDC, DAI, WBTC and each network's own coin, on 6 networks.

No seed phrases. No accounts. No servers holding your money. Just a card, a PIN, and the app.

> 💳 **Village Wallet cards are pocket-money cards.** Keep amounts on them that you'd carry as
> cash. Read [how your PIN protects a card](#-how-your-pin-protects-a-v3-card) to see what the
> card does and doesn't protect against.

---

## ✨ What's New in v3.1

### ✍️ Safer signing
Payments are now signed with **@noble/curves**, an audited library, instead of the `elliptic`
library inside ethers v5, which has an unfixed flaw that can produce a wrong signature
([CVE-2025-14505](https://github.com/advisories/GHSA-848j-6mx2-7j84)). Each signature is checked
twice before it's sent. Payments still use ECDSA, as every Ethereum wallet must.
This is **not** a fix for December's elliptic-curve news, which is about the curve itself:
[what that news means for your card](docs/SECURITY-MODEL.md#7-the-signing-code-and-the-december-2026-elliptic-curve-news).

### 💸 Fees you can trust
- Every network except BNB Chain now uses EIP-1559 pricing with room for the fee to rise, while
  only the real fee is charged. Ethereum's old fixed price, which could leave a payment stuck
  (and block the card), is gone.
- **Limits on every network** for the price, the gas and the total fee: a broken or dishonest
  node can't make a customer pay an absurd fee. Above a limit the app refuses before signing and
  explains why.
- Polygon's minimum tip is respected; Base and Optimism's extra data and operator fees are counted.
- The confirm screen shows the likely fee and **the most it can be**, "price unknown" instead
  of a made-up $0.00, and a **red warning** when the fee is 10% or more of the payment.
- Coin payments check that the card holds the amount plus the fee before signing.

### 🛟 Backups when a service fails
- Fee numbers come straight from the network. If one node doesn't answer, the app asks the
  next (4 to 7 independent nodes per network). Etherscan is no longer needed for fees.
- Prices come from Coinbase, with CoinGecko as backup. Prices are only shown, never used to set
  amounts.

### 🎲 Random-number self-test
Before every new card, the app checks the phone's secure random source and refuses to make a key
if it looks broken: the lesson of 2026's Coldcard theft, which came from keys made with too little
randomness.

### Fixed
- WBTC was shown as worth $1 when its price couldn't be fetched.

---

## ✨ v3.0: make cards in the app

### 💳 Make cards in the app: no generator, no NFC Tools, no browser
Everything now happens inside Village Wallet. **The web Card Generator is retired**, and you
don't need NFC Tools or any other app to write a card.

**Home → Make a card:**
1. Choose a 6-digit PIN (typed twice; easy PINs like 123456 are refused).
2. Write down the backup key on paper. It's shown once, as text, and the app checks you copied it.
3. Tap a blank NTAG215 or NTAG216 card, then tap it again. The app writes the card, reads it
   back with your PIN to check it, and locks it so it can't be changed.

It works offline: turn on aeroplane mode (with NFC on) while you make a card.
Lost a card? **Make a card → Replace a card** puts the same wallet on a new card from its backup key.

### 🔒 Stronger cards (card format v3)
- **The chip guards the PIN.** The card's own chip checks the PIN and **locks itself for good
  after 5 wrong PINs in a row**. The count is kept on the chip, not in the app, so it can't be
  reset or bypassed with another app.
- **A copied card is useless.** The private key is encrypted and kept in a protected part of the
  chip that can only be read after the right PIN. The encryption is tied to that one chip.
- **The key is used once.** On payment the app signs straight away and wipes the key from memory.
- **No QR code of your key.** The backup key is text only, so it isn't photographed into a cloud backup.
- v3 cards are **pocket-money cards**: for small amounts. Read [how the cards are protected, and
  their limits](#-how-your-pin-protects-a-v3-card).

### 🌐 Cards explain themselves
New cards carry a link: a phone **without** the app that taps the card opens a page explaining
what it is, how to get the app, and why never to type the PIN into a website. It shows no PIN or
key. (You can switch the link off when making a card.)

### 🧭 Easier to use
- **Network menu:** tap the network name to see every network and whether it's connected.
- **Payment address on the Receive screen:** set, check (ENS) and change it where you use it.
- **Faster cards:** writing a card takes about 2 seconds, and reading one a blink, even on a 2015 phone.
- **"Hold the card" box** with a Cancel button for every tap; fixes the "only one request at a
  time" error after leaving a card read half-way.
- **Back button works** on every screen (it used to close the app).
- **Six languages complete:** English, 日本語, Français, Deutsch, Español, Ελληνικά.

### 💳 Older cards (v1, v2)
They still work for payments. The app shows a notice on them: their PIN can be guessed by anyone
who copies the card with an NFC phone, so **move their money to a new v3 card**.

### ⬆️ Upgrading from v2.5.1
Install over the top: v3.0 is signed with the same key as v2.5.1 (check the certificate below).
Your money is on your cards, not in the app.

### ✅ Check your download
The APK is signed with this certificate. Android shows it under the app's details, or check on a
computer with `apksigner verify --print-certs village-wallet-v3.1.0.apk`:
```
SHA-256: 6f:71:8e:a9:3e:9d:2b:31:d8:df:b4:15:a6:13:44:a4:4a:e0:2a:19:43:03:15:57:67:e5:06:8b:e3:3a:c6:15
```
Only install Village Wallet from this page. Never from a link someone sends you.

### Earlier versions
- **v3.0.1:** v3.0 republished so it updates over v2.5.1 and the release source matches the app.
- **v2.5.1:** release key signing, Android 7 certificates, L2 fee fix, honest security notes.
- **v2.5.0:** PBKDF2 card encryption (v2), API key removed from the app, double-spend nonce
  check, EIP-55 checksum check, RPC chain-ID check. See [`docs/SECURITY-AUDIT-v2.5.0.md`](docs/SECURITY-AUDIT-v2.5.0.md)
  and its corrections.
- **v2.4.x:** transaction history with spam filtering, L2 gas optimisation, live prices, confetti.

---

## 📱 Screenshots

<p align="center">
  <img src="screenshots/home.png" width="250" alt="Home Screen" />
  <img src="screenshots/payment.png" width="250" alt="Payment Screen" />
  <img src="screenshots/balance.jpg" width="250" alt="Balance Screen" />
</p>

---

## 📱 Download

- **[Android APK](https://github.com/satoshistackalotto/village-wallet/releases/latest)**: make cards, check balances and take payments, all in the app
- **[Recovery page](https://satoshistackalotto.github.io/village-wallet/website/decrypt.html)**: only for **older v1/v2 cards**, to recover their key with the PIN. v3 cards are recovered with their backup key, which any Ethereum wallet can import.
- **iOS**: not yet


*Download count: the badge only counts releases that are still on GitHub. About 160 more downloads were on earlier releases that we removed during the December 2026 security clean-up.*
---

## 🌍 Supported Networks & Tokens

| Network | Coin | Type |
|---------|------|------|
| Ethereum | ETH | Mainnet |
| Polygon | POL (formerly MATIC) | Sidechain |
| Arbitrum | ETH | Layer 2 |
| Base | ETH | Layer 2 |
| Optimism | ETH | Layer 2 |
| BNB Chain | BNB | Sidechain |

| Token | Networks |
|-------|----------|
| USDT | All 6 |
| USDC | All 6 |
| DAI | All 6 |
| WBTC | Ethereum, Polygon, Arbitrum, Optimism, BNB Chain |

A card has the same address on every network, with a separate balance on each. **Check Balance**
shows them all at once.

---

## 🔐 How your PIN protects a v3 card

> **Village Wallet v3 cards are pocket-money cards.** Great against theft and copying, weaker than
> a bank card against someone secretly recording your payments. Keep small amounts on them.

### 1. The chip itself guards the PIN
The card's secret key is stored in a protected area of the NFC chip (NXP NTAG215/216). The chip
will only release it to a phone that proves it knows the PIN, and it **counts wrong PINs itself**:
the **5th wrong PIN in a row locks the card for good**. After that, even the right PIN is refused,
and the money can only be moved with the backup key you wrote down when the card was made.
A correct PIN before then resets the count.

So a thief who finds or steals a card gets **5 guesses out of 1,000,000 possible PINs**:
a 1 in 200,000 chance.

### 2. A copied card is useless
Anyone can read the *public* part of a card with a phone: its address and name, so people can
send money to it. The *secret* part can't be read or copied without the PIN. With older v1/v2
cards a thief could copy the card and try every PIN on a computer; with v3 there's nothing to copy.

### 3. Key stretching: making each guess expensive
When you pay, the merchant's phone doesn't send your PIN to the card directly. It first runs
the PIN through a deliberately slow calculation called **key stretching** (PBKDF2-HMAC-SHA256),
repeating it thousands of times ("rounds"). Out come the card's password and the key that
decrypts your secret. The card's own ID and serial number are mixed in, so the result is
different for every card.

**Why do this?** It only matters in one situation: someone with special radio equipment,
within about a metre, **recording a payment while it happens**. With that recording they could
try PINs on their own computer, where the chip can't count their guesses. Key stretching makes
every one of those guesses cost real computing time.

**Why only 3,000 rounds?** Because the customer waits for the same calculation at every payment.
We measured it on an older phone (Galaxy S6, 2015) at about 1 millisecond per round:

| Rounds | Customer waits (2015 phone) | Attacker with a recording tries *all* 1,000,000 PINs (one high-end gaming graphics card, rough estimate) |
|---|---|---|
| **3,000** (v3 cards) | **about 3 seconds** | about a second |
| 20,000 | about 20 seconds | a few seconds |
| 150,000 | about 2.5 minutes | under a minute |

A graphics card is thousands of times faster than a phone, and a 6-digit PIN has only a million
possibilities, so **no number of rounds can stop someone who has a recording**: more rounds would
only make every honest customer wait longer. The round count is stored on each card, so future
cards can use more as phones get faster, without breaking existing cards.

**So the real protection against recording is distance and timing:** the chip only sends
anything during a payment, at very short range, so the attacker has to be right next to you, with
special equipment, at that moment.

### 4. How these cards can be attacked, honestly
| Attack | v3 card |
|---|---|
| Card stolen or found | ✅ protected: 5 guesses, then locked for good |
| Card copied with an NFC phone | ✅ protected: only the public address can be copied |
| Dishonest merchant app | ⚠️ not protected: the merchant's phone handles your key for a moment |
| Payment secretly recorded (hidden sniffer near a till) | ⚠️ partly: a recording can reveal your PIN in seconds; taking the money usually also needs your card, or a sniffer very close to it |

**How this compares with a bank card:** a bank card's chip is a tiny computer (a "secure
element") that signs each payment itself, so its key never leaves the chip and a recording is
useless. Our NFC chip is a memory chip with a password: the phone has to receive the encrypted
key to sign. Secure-element crypto cards (such as Tangem or Keycard) work like bank cards and are
stronger, but you have to **trust the company that made the chip**, which you can't check
yourself. Village Wallet takes the opposite trade: a simple chip, and everything that matters
happens in open-source code anyone can read.

**Full details, distances, numbers and our plans:** [docs/SECURITY-MODEL.md](docs/SECURITY-MODEL.md)

### 5. What you can do
- Choose a PIN that isn't a birthday, a pattern or 123456 (the app refuses the most common ones).
- Cover the screen while you type your PIN, like at a cash machine.
- Only pay at phones you trust, running the official app: the merchant's phone does handle your
  key for the moment it signs the payment.
- Keep only spending money on a card, and keep the backup key at home, away from the card.

### Planned improvements
- **Longer PIN or passphrase** (optional): a 10-digit PIN makes a recorded payment 10,000× harder
  to crack; a few random words make it practically impossible. This is the change that really
  helps against the recording attack.
- **Secure-element cards** (open-source Keycard) alongside NTAG cards in the same app, for larger
  amounts: the key never leaves the card.
- **Public "break this card" challenges** at developer events, with small amounts on real cards.
- **NTAG 424 DNA cards** (a premium card option): AES-128 encryption, proof on every tap that the
  card is genuine (so fake or cloned cards are spotted), and encrypted data transfer. See the
  roadmap for details.

### Older v1/v2 cards
Cards made with the old web generator store their encrypted key where any NFC phone can copy it,
so their PIN can be guessed on a computer in seconds to minutes. The app still accepts them and
shows a notice: **move their money to a new v3 card**.

---

## 🚀 Quick Start

### For card holders
1. **Install the app** from [Releases](https://github.com/satoshistackalotto/village-wallet/releases/latest)
   and check its certificate (below). Only install it from there.
2. **Get blank NTAG215 or NTAG216 cards** (NFC stickers or cards; NTAG213 is too small).
3. **Home → Make a card.** Choose a PIN, write the backup key on paper, tap the card twice.
4. **Put a small amount on it:** send coins to the card's address, then **Check Balance** by tapping the card.
5. Keep the backup key away from the card. It's the only way back if the card is lost or locked.

### For merchants
1. **Receive Payment →** enter where payments should go (your address or ENS name) in the
   **Payments go to** box. The app shows the address the name points to before saving.
2. Choose the network (tap its name) and the coin, type the amount, tap **Ready for Payment**.
3. The customer taps their card, types their PIN on your phone, and taps the card again.
4. Check the preview (amount and network fee), then confirm.

### For developers

```bash
git clone https://github.com/satoshistackalotto/village-wallet.git
cd village-wallet
npm install

# Card code tests: 49 tests on a simulated NTAG215 chip (password, wrong-PIN lock, lock bits)
npx tsx --test test/*.test.ts

# Release builds need your own signing key (see SIGNING-SETUP.md)
# Never put API keys in the app: they can be read from the APK.
# Etherscan calls go through the Cloudflare Worker in proxy/ (key stored as a Worker secret).
cd android && ./gradlew assembleRelease
```

---

## 📂 Project Structure

```
village-wallet/
├── App.tsx                  # Main app (screens, payments, balances, history)
├── index.js                 # Entry point (loads the secure random source first)
├── src/
│   ├── v3/
│   │   ├── cardV3.ts        # v3 card format: key stretching, encryption, card layout
│   │   ├── ntag.ts          # NTAG215/216 commands (password, fast read, locks)
│   │   ├── cardFlows.ts     # make a card, unlock for a payment, sign and wipe
│   │   ├── CreateCardScreen.tsx
│   │   ├── strings.ts       # v3 text in 6 languages
│   │   ├── ui.tsx           # PIN box, "hold the card" box
│   │   └── rnTransport.ts   # NFC connection (React Native)
│   └── CardLab.tsx          # hardware test screen (development builds only)
├── test/                    # tests + NTAG215 simulator
├── android/                 # Android build config (signing, network security)
├── card/                    # page a phone without the app opens when it taps a card
├── website/
│   ├── index.html, FAQ.html
│   ├── decrypt.html         # recovery page for older v1/v2 cards
│   └── lib/                 # pinned crypto libraries for the recovery page
├── proxy/
│   └── proxy-worker.js      # Cloudflare Worker API proxy
├── docs/
│   ├── SECURITY-MODEL.md    # threat model, attacks, comparisons
│   ├── NFC-FORMAT-SPEC.md   # card formats v1, v2, v3
│   └── ...
└── README.md
```

---

## 🔐 API Privacy Proxy

Transaction history and gas prices come from Etherscan through a small Cloudflare Worker, so
Etherscan doesn't see users' IP addresses. The Worker never receives PINs or keys; it does see
which addresses are looked up. Balances and payments go to public blockchain nodes directly.

```
Phone (user IP) → project proxy → Etherscan (sees the proxy's IP only)
```

Deploy your own: see [`docs/PROXY-SETUP-GUIDE.md`](docs/PROXY-SETUP-GUIDE.md)

---

## 📖 NFC Card Format (v3)

| Card memory (NTAG215) | What | Who can read it |
|---|---|---|
| Public part | Website link, then a text record: `{"v":"3.0","addr","ens","serial","net","i"}` | Anyone (read-only once made) |
| Secret part | Private key, AES-256-GCM encrypted, bound to this chip | Only after the card password |
| Settings | Password from the PIN; 5th wrong PIN locks for good | Frozen once made |

The PIN becomes the card password and the encryption key through PBKDF2-HMAC-SHA256
(`i` rounds, 3,000 on new cards) mixed with the chip's ID and the card serial.
Full layout, including the older v1/v2 formats: [`docs/NFC-FORMAT-SPEC.md`](docs/NFC-FORMAT-SPEC.md)

---

## 🗺️ Roadmap

### ✅ Complete
- 6 networks, 4 tokens plus each network's coin, ENS names
- **v3 cards made in the app**, PIN guarded by the chip (5-try lock), tested on real NTAG215 cards
- Balances on every network at once
- Transaction history with spam filter
- **Audited signing** (@noble/curves), fee limits on every network, backup nodes and prices
- 6 languages
- API privacy proxy

### 🔜 Next
- Clear handling of stuck payments; remember the merchant's address and network
- **Move all money off a card** (to your own wallet or a new card, without showing the key)
- **Optional longer PIN or passphrase** for larger amounts
- **Secure-element cards** (open-source Keycard) alongside NTAG cards
- **"Break this card" challenge** at developer events
- Native-speaker review of the translations

### 🔮 Later
- New signature methods when Ethereum adopts them (see the curve news in the security model)
- NTAG 424 DNA "premium" cards (genuine-card check on every tap)
- **Village mode**: community payment terminals, spending limits and a village ledger
- iOS app, Google Play listing
- Address QR codes for receiving payments (never for spending)

---

## 🤝 Contributing

- 🐛 **Report bugs** in [Issues](https://github.com/satoshistackalotto/village-wallet/issues)
- 💡 **Suggest features** in [Discussions](https://github.com/satoshistackalotto/village-wallet/discussions)
- 🔧 **Submit PRs**: fork, branch, commit, pull request (please run the tests)
- 🌍 **Improve translations**: `TRANSLATIONS` in App.tsx and `src/v3/strings.ts`. Native speakers
  of Japanese and Greek especially welcome to check the safety messages.
- 🔐 **Found a security problem?** Report it privately (see below), not in a public issue
- ⭐ **Star the repo**: it helps others find it

---

## 💰 Support the Project

Village Wallet is free and open source. Support development:

- ⭐ **Star this repo**
- 💬 **Spread the word**
- 💰 **Donate:** `stems.eth` (Ethereum, Polygon, Arbitrum: same address)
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

Village Wallet is experimental software. Use at your own risk. It has not had a professional
security audit.

- Not financial advice
- No guarantees or warranties
- You control your keys: nobody can recover lost funds for you
- Test with small amounts first
- Keep your PIN secret, and your backup key away from the card

This software is provided "as is" under the MIT license.

---

## 📜 License

[MIT License](LICENSE): use commercially, modify, distribute, sublicense. Just include the
original license and don't hold us liable.

---

**Made with ❤️ for village economies everywhere**

[Download](https://github.com/satoshistackalotto/village-wallet/releases/latest) • [Website](https://satoshistackalotto.github.io/village-wallet/website/) • [Discord](https://discord.gg/ew3y3N6hmm) • [Twitter](https://x.com/stack_lotto) • [Donate](https://github.com/sponsors/satoshistackalotto)
