## Village Wallet v3.0.1: make cards in the app

> **3.0.1** is the same app as 3.0.0, republished:
> - it now **updates over v2.5.1** (the first 3.0.0 download installed as a separate test app called
>   Village Wallet with version "3.0.0-dev": if you have it, uninstall it and install this one), and
> - this release's source code matches the app exactly.


**Cards are now made inside the app.** No web generator, no NFC Tools, no browser:
Home → Make a card, choose a PIN, write down the backup key, tap a blank NTAG215/216 card twice.

### Stronger cards (format v3)
- The card's chip checks the PIN and **locks itself for good after 5 wrong PINs**. The count is kept on the chip, not in the app.
- The encrypted key can't be read or copied without the PIN; the encryption is tied to that one chip.
- The key is used once per payment and wiped. The backup key is shown once, as text only (no QR to photograph).
- Tested on real NTAG215 cards and a 2015 Android phone.
- v3 cards are **pocket-money cards**. How they're protected, and their limits: [security model](https://github.com/satoshistackalotto/village-wallet/blob/main/docs/SECURITY-MODEL.md).

### New
- **Check Balance shows every network at once**, with a total in dollars.
- New cards carry a link: a phone without the app opens a page explaining the card.
- Network menu with live status; payment address set on the Receive screen.
- "Hold the card" box with Cancel for every tap; the phone's Back button works on every screen.
- Six languages complete: English, 日本語, Français, Deutsch, Español, Ελληνικά.

### Fixed
- **USDT and USDC on BNB Chain** use 18 decimals, not 6: a payment there sent a tiny fraction of the amount while showing success, and balances were wrong. Decimals are now read from each token.
- The confirm screen labelled token payments with the network's coin ("5 ETH" for 5 USDT).
- "You can only issue one request at a time" after leaving a card read half-way.
- 40 messages that were English-only in the other languages.

### Older cards
v1/v2 cards from the retired web generator still work, but their PIN can be guessed by anyone who copies the card. The app shows a notice on them: move their money to a new card.

### Install
Installs over v2.5.1 (same signing key). Only install from this page. Check the certificate:
```
SHA-256: 6f:71:8e:a9:3e:9d:2b:31:d8:df:b4:15:a6:13:44:a4:4a:e0:2a:19:43:03:15:57:67:e5:06:8b:e3:3a:c6:15
```
APK file SHA-256: `05f702269eebbd145a118ca4ae9cf1bc3d83932a2706f98e174eb388e4cb0e7b`
