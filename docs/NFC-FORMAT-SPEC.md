# Village Wallet NFC Card Format

Current version: **3.0** (app v3.0.0+). v3 cards are made **in the app** (Home → Make a card),
because the app has to set the chip's own password and attempt limit. The website generator
that made v2 cards was retired in v3.0. The app reads v1, v2 and v3 cards.

| | v3 (current) | v2 | v1 (legacy) |
|---|---|---|---|
| Made by | the app | website generator (retired in v3.0) | old generator |
| Who checks the PIN | the NFC chip: locks for good on the 5th wrong PIN | the phone only | the phone only |
| Can a copied card be cracked offline? | No: the encrypted key can't be read without the card password | Yes, in seconds to minutes | Yes, in seconds |
| PIN | exactly 6 digits | 4–6 digits | 4–6 digits |
| Chip | NTAG215 or NTAG216 | any NFC tag | any NFC tag |
| Recovery | backup key (shown once when the card is made) | decrypt page + PIN | decrypt page + PIN |

---

# Format v3

## Card memory (NTAG215; NTAG216 is the same with its config at E3h–E6h)
| Pages | What | Who can read / write |
|---|---|---|
| 04h–6Fh | Public part: NDEF message (optional website link record, then the Text record with the JSON below) | Anyone can read. Write-locked for good after the card is made |
| 70h–7Fh | Secret: 64-byte blob (format below) | Only after the card password (PWD_AUTH) |
| 83h | AUTH0 = 70h (protection starts at page 70h) | Frozen (CFGLCK) |
| 84h | ACCESS = PROT (read+write protected) + AUTHLIM 4 | Frozen (CFGLCK) |
| 85h / 86h | PWD (4 bytes) / PACK (2 bytes) | Never readable (read back as zeros) |

The **5th wrong password in a row** locks the secret area forever: after that the chip refuses
every attempt, even the right one. A correct password before then resets the count.
(On the NTAG215, AUTHLIM = n counts n wrong passwords and the *next* wrong one locks, so
AUTHLIM 4 locks on the 5th. Confirmed on real tags with a Galaxy S6, 24 Dec 2026.)

Lock bits: static lock bytes on page 02h, dynamic lock bytes on
82h (E2h on NTAG216), CC byte 3 = 0Fh (read-only).

## Website link record (optional, on by default)
When the link is switched on, the NDEF message has two records:
1. **URI record** (TNF 1, type `U`, prefix code 04h = `https://`):
   `https://satoshistackalotto.github.io/village-wallet/card/`. It comes first, so a phone
   without the app opens the card page (phones act on the first record only).
2. **Text record** with the JSON below.

Readers must find the wallet data as the first well-known Text record (`T`), not take record [0].
The link is locked with the rest of the public part, so it can never be changed on a finished
card. The page it opens can be changed (for example to forward to a new site).

## Public JSON (v3)
| Field | Meaning |
|---|---|
| `v` | `"3.0"` |
| `addr` | The card's Ethereum address (EIP-55) |
| `ens` | ENS name or `null` (UTF-8, emoji OK) |
| `serial` | Random, e.g. `VW3-1A2B3C4D`. Part of the key derivation |
| `net` | Default network, e.g. `polygon` |
| `i` | PBKDF2 rounds used for this card (1,000–1,000,000; new cards: 3,000) |

There is no `ekey`: the encrypted key is in the protected pages, not in the text.

```json
{"v":"3.0","addr":"0xBd128aA1A10BF2F73335C0581Bf285e215Ce1ADA","ens":"ben02.example.eth","serial":"VW3-1A2B3C4D","net":"polygon","i":3000}
```

## Keys (from the 6-digit PIN)
```
uid     = the chip's 7-byte UID (hex, lowercase in the salt)
master  = PBKDF2-HMAC-SHA256(PIN, "VW3|" + uid + "|" + serial, i rounds, 32 bytes)
PWD||PACK = HKDF-SHA256(master, info "VW3-pwd", 6 bytes)   -> card password, and the answer the card must give
encKey  = HKDF-SHA256(master, info "VW3-enc", 32 bytes)     -> never leaves the phone
```
Why only 3,000 rounds: a 6-digit PIN has one million values, so no round count stops an
offline search; the chip's password and wrong-PIN lock are the real protection. Rounds only
slow down someone who recorded a payment over the air. They cost the customer time at every
payment: measured on a Galaxy S6 (release build) at about 1 ms per round, so 3,000 rounds
≈ 3 s, 20,000 ≈ 20 s. The count is stored on each card, so it can be raised later for
faster phones without breaking existing cards.

## Secret blob (pages 70h–7Fh, 64 bytes)
```
03 | nonce (12) | AES-256-GCM(encKey, nonce, privateKey 32 bytes, aad) = 32 + 16-byte tag | 00 00 00
aad = "VW3|" + uid + "|" + addr (lowercase) + "|" + serial
```
The AAD ties the secret to this chip, this address and this serial: copied to another chip,
or shown with a changed address, it fails to decrypt.

## Making a card (app)
1. Backup key shown once (as text, to write on paper; no QR, so it isn't photographed) and confirmed **before** anything is written.
2. Tap 1: the app checks the chip is NTAG215/216 and blank. It refuses any card that already
   holds a Village Wallet (any version) and asks before erasing other data.
3. PIN → keys (card can be lifted).
4. Tap 2: same chip (UID checked) → write secret, public part, PWD, PACK, ACCESS, then AUTH0 last
   → reconnect and read everything back with the PIN to check → lock the public part and freeze
   the configuration.

## Paying (app)
1. Tap 1 (normal read): public JSON + UID → amount and PIN screen.
2. PIN → keys (`i` rounds from the card).
3. Tap 2: the app checks UID, address, serial and `i` match tap 1 **before** sending the password,
   so a different card never receives (or counts) it. Then PWD_AUTH, check PACK, read and decrypt
   the secret, check the key's address matches.
4. The transaction is signed immediately and the key bytes are wiped. Only the signed transaction
   waits for the customer's "Confirm"; Cancel drops it.

## Limits of v3 (honest list)
- The merchant's phone decrypts the key to sign. A malicious merchant app could keep it. Only pay
  at phones you trust, running the official app.
- Anyone can tap a card 5 times with wrong PINs and lock it. That doesn't steal money, but the
  owner then needs the backup key.
- Someone who eavesdrops a payment over the air (centimetres to about a metre, special equipment)
  could capture the card password and search the PIN offline.
- JavaScript can't guarantee secrets are wiped from memory; the app wipes the byte arrays it controls.

---

# Format v2 (website generator, older)

## Where the data lives
One NDEF **Text** record (language code usually `en`, UTF-8) holding the JSON below.
Write it with NFC Tools: Write → Add a record → Text → paste the JSON.

## Fields
| Field | Required | Meaning |
|-------|----------|---------|
| `v` | yes | Format version: `"2.0"` (v1 cards say `"1.0"`) |
| `serial` | yes | Card serial, e.g. `VLG-001`. Part of the decryption passphrase |
| `addr` | yes | The card's Ethereum address. The app refuses to pay if the decrypted key doesn't match it |
| `ekey` | yes | Encrypted private key (see below) |
| `ens` | no | ENS name. UTF-8, so emoji names work in app v2.5.1+ |
| `net` | no | Default network, e.g. `ethereum` |
| `date` | no | Date the card was made (YYYY-MM-DD) |

## Encryption (v2)
```
passphrase = serial + "-PIN" + pin + "-SECURE"
salt, iv   = 16 random bytes each
key        = PBKDF2-HMAC-SHA256(passphrase, salt, 150000 iterations, 32 bytes)
ciphertext = AES-256-CBC(key, iv, PKCS7)( "0x" + 64 hex chars of the private key )
ekey       = "v2:" + base64(salt) + ":" + base64(iv) + ":" + base64(ciphertext)
```
The reference implementation is `website/lib/card-format.js`. It is the same code the
recovery page uses (and the retired generator used), and it matches `decryptPrivateKey()` in `App.tsx`.

## Encryption (v1, legacy, read-only)
`ekey` = `CryptoJS.AES.encrypt(privateKey, passphrase).toString()`, which uses OpenSSL
EVP_BytesToKey with one round of MD5. It's very weak, so no new v1 cards are made.

## Example (v2)
```json
{
  "v": "2.0",
  "net": "ethereum",
  "addr": "0xBd128aA1A10BF2F73335C0581Bf285e215Ce1ADA",
  "ens": "ben02.example.eth",
  "ekey": "v2:cLcLCv4pPaTc0Lvb4ozT6Q==:<iv base64>:<ciphertext base64>",
  "date": "2026-12-18",
  "serial": "VLG-123"
}
```

## Security limits of v1/v2 (please read)
NFC text records can be read by any phone held close to the card. Because the serial is
on the card, the only secret is the 4–6 digit PIN. Someone who copies the card data can
try every PIN on a computer quickly: seconds for 4 digits, and typically minutes or less
for 6 digits on a modern graphics card. Treat a card like cash and keep only small
amounts on it, and move to a v3 card (made in the app).
