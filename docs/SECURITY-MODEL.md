# Village Wallet security model

*How the cards protect your money, how they can be attacked, and how they compare with
bank cards and "secure element" crypto cards. Written openly on purpose: you should be able
to judge the risks yourself.*

**Summary:** a Village Wallet v3 card is a **pocket-money card**. It is good at stopping someone
who steals or copies your card. It is weaker than a bank card or a secure-element card against
someone who secretly records your payments. Keep small amounts on it, like cash in a wallet.

---

## 1. What's on a v3 card

| Part | What it holds | Who can read it |
|---|---|---|
| Public part | address, name (ENS), serial number | any phone, so people can send you money |
| Secret part | your private key, encrypted with your PIN | only a phone that proves it knows the PIN |
| Wrong-PIN counter | kept by the chip itself | nobody can reset it except with the right PIN |

The chip is an NXP NTAG215/216: a memory chip with a password, not a computer. That one fact
explains most of what follows.

## 2. Attacks, and what stops them

### a) Someone steals or finds your card
They get **5 guesses**. The **5th wrong PIN in a row locks the card for good**, so even the right
PIN won't work after that. With 1,000,000 possible PINs that's a 1 in 200,000 chance.
**Protected.** (If your card locks, use your backup key to move the money.)

### b) Someone copies your card with an NFC phone
They only get the public part: your address, which isn't secret. The secret part can't be read
without the PIN. *(Older v1/v2 cards could be copied and the PIN then guessed on a computer in
seconds to minutes. That is the main reason v3 exists.)* **Protected.**

### c) A dishonest merchant, or a fake app on the merchant's phone
To pay, the merchant's phone decrypts your key for a moment and signs the payment. A tampered
app could keep the key. **Not protected by the card.** Only pay at phones you trust, running the
official app from our GitHub releases.

### d) Someone secretly records a payment (eavesdropping, hidden "beacons")
This is the weak point, and the one to understand.

During a payment:
1. **The phone sends the card a password** worked out from your PIN. Phones transmit strongly:
   published research has picked up reader signals from **several metres** away with the right
   equipment.
2. **The card sends back your encrypted key.** Cards answer weakly: typically picked up only
   within **tens of centimetres to about a metre**.

With a recording of step 1, an attacker can try all 1,000,000 PINs on a computer, where the chip
can't count their guesses. That reveals your PIN in about a second. With step 2 as well, they can
decrypt your key without ever touching your card.

So a hidden sniffer near a till could **collect PINs**; taking the money usually also needs
**your card** (pickpocketing) or a sniffer **very close** to it. If cards like these became
common, this would become a real, organised attack. **Partly protected** (it takes equipment,
closeness and timing), which is why we say: pocket money only.

*Ranges vary a lot with equipment and setting; treat them as indications, not guarantees.*

### e) Someone fakes a card
A fake card could pretend to be yours to learn the password the phone sends. The app checks a
card is the same one (ID, address, serial) before sending anything, and that the card gives the
right answer back. A future check of NXP's built-in signature will also spot non-NXP chips.

## 3. Why "rounds" (key stretching), and why only 3,000

Before talking to the card, the phone runs your PIN through a deliberately slow calculation,
**PBKDF2-HMAC-SHA256**, repeated thousands of times ("rounds"). It only matters in attack (d):
every guess made from a recording costs the attacker that same work.

| Rounds | Customer waits (2015 phone, measured) | Attacker tries all PINs (one gaming graphics card, rough estimate) |
|---|---|---|
| **3,000** (v3 cards) | about 3 s | about 1 s |
| 20,000 | about 20 s | a few seconds |
| 150,000 | about 2.5 min | under a minute |

A 6-digit PIN has only a million values and a graphics card is thousands of times faster than a
phone, so **no round count can stop a recording attack**: more rounds only make honest customers
wait. The count is stored on each card, so future cards can use more as phones get faster.
What *does* help: a **longer secret** (see section 6).

## 4. How this compares with a bank card

A bank card's chip is a **tiny computer (a "secure element")**. Its secret key **never leaves the
chip**: the chip signs each payment itself and sends back a one-time code. Much of the traffic
isn't even encrypted (your card number can be read by nearby readers), but a recording is
**useless** because it holds no reusable secret. Banks add fraud monitoring, limits and refunds.

## 5. Comparison: bank cards, secure-element crypto cards, Village Wallet

| | Bank card | Secure-element crypto card (e.g. Tangem, Keycard) | Village Wallet v3 (NTAG215) |
|---|---|---|---|
| Who signs the payment | the card's chip | the card's chip | the merchant's phone |
| Does the key leave the card? | never | never | yes, encrypted, during a payment |
| Wrong-PIN limit | yes | yes | yes: the 5th wrong PIN locks it |
| A stolen or copied card | protected | protected | protected |
| A recorded payment | useless | useless | PIN can be found; key too if close |
| Merchant's phone sees the key | no | no | yes, briefly |
| Refunds or insurance | yes | no | no |
| Cost per card | n/a | about £5–£50 | under £1 |
| Open source | no | Keycard's app on the card: yes; Tangem: no | fully: app, card format, website |

### Trusting the vendor
Secure-element cards are much stronger, but you have to **trust whoever made them**: that the
chip really generated a random key, that there's no hidden way to read it, that the firmware has
no bug. You usually can't check any of that yourself. Even open-source card software (like
Keycard's) runs on a closed chip operating system from the chip maker.

Village Wallet makes the opposite trade: the chip is simple and does little, and **everything
that matters happens in open-source code** anyone can read: the encryption, the card format, the
app. The price is the weaker protection against recording described above. Neither approach is
"right"; they suit different amounts of money and different levels of trust.

## 6. What we're doing about it

- **Honest labels:** v3 cards are pocket-money cards. Keep only what you could afford to lose.
- **Longer secret (planned):** an optional 10-digit PIN or a short passphrase of random words.
  10 digits make a recorded payment 10,000× harder to crack; a few random words make it
  practically impossible.
- **Secure-element card support (planned):** open-source Keycard cards alongside NTAG cards in
  the same app, for larger amounts. The key never leaves the card.
- **NTAG 424 DNA (considered):** AES encryption and proof that a card is genuine on every tap.
- **Public testing:** we plan to hand out loaded v3 cards at developer events and invite people
  to break them. Report findings privately via
  [GitHub security advisories](https://github.com/satoshistackalotto/village-wallet/security/advisories/new).
- **Audited signing code:** from v3.1, payments are signed with @noble/curves (section 7).
- **New signature methods:** we'll follow Ethereum's move away from today's curve when it comes.
- **No professional audit of the app yet.** We'd welcome one.

## 7. The signing code, and the December 2026 elliptic-curve news

These are two separate things that are easy to mix up.

### The signing library (fixed in v3.1)
Every Ethereum payment is signed with **ECDSA** on the curve **secp256k1**. Ethereum requires
this, so every Ethereum wallet uses it, and so does Village Wallet. What can differ is the
*code* that does the signing.

- Up to v3.0.1 the app signed through ethers v5, which uses the `elliptic` library. `elliptic`
  has an unfixed flaw ([GHSA-848j-6mx2-7j84 / CVE-2025-14505](https://github.com/advisories/GHSA-848j-6mx2-7j84),
  January 2026): now and then it computes a wrong signature, and a wrong and a right signature
  for the same payment can together reveal the private key.
- Village Wallet was already protected in practice: every signature is checked before it
  leaves the phone, so a wrong one would only have made a payment fail, never been sent.
- **From v3.1 the app signs with [@noble/curves](https://github.com/paulmillr/noble-curves)**,
  an audited library (Trail of Bits 2023, Cure53 2024), the same family the app already used
  for card encryption. ethers no longer touches the private key. Each signature is checked twice
  before sending: by @noble with the public key, and by recovering the sender from the finished
  payment. In tests, 2,000 random payments on all six networks gave identical, valid signatures
  with both libraries.

### The curve news (not something any app can fix)
*Written 26 December 2026; this is still developing.*

- In early December the US government said AI companies had found weaknesses affecting "some
  cryptography currently in use". [Anthropic and OpenAI](https://www.anthropic.com/news/joint-statement-cryptography)
  said the weaknesses are in the underlying mathematics, have always existed, and aren't an
  immediate threat to the public. The curves and key sizes affected weren't named.
- Ethereum Foundation researchers say they have found a stronger, unpublished attack that
  could reach secp256k1, and advised institutions whose public keys are exposed to move funds;
  smaller holders, they said, need not act immediately.
- As of late December no practical attack on secp256k1 has been shown in public. A paper
  published on 16 December made one kind of attack cheaper, but still far from practical.

What it means for Village Wallet:
- **It's about the curve, not the code.** Every Ethereum and Bitcoin wallet uses secp256k1. No
  library avoids it; the fix is for Ethereum itself to move to new signature methods. We'll
  follow when it does.
- **An attack would need a wallet's public key.** An address that has never sent a payment only
  shows a hash of its public key. After a card's first payment, its public key is on the chain.
- **Pocket money is a poor target.** Even the worrying estimates put cracking one key at very
  large amounts of computing, far more than a card is meant to hold.
- **If the news gets worse:** move money from cards that have made payments to a fresh address
  (for example a new card: Make a card), and follow the Ethereum Foundation's guidance. We'll
  update this page.

## 8. Your checklist
- Small amounts only; keep the backup key at home, never with the card.
- A PIN that isn't a birthday or a pattern; cover the screen when you type it.
- Pay only at phones you trust, with the official app.
- Lost card: move your money with the backup key straight away.
