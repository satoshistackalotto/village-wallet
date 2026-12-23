# Village Wallet NFC Card Format

Current version: **2.0**. The card generator only makes v2 cards. The app and the
recovery page read both v2 cards and old v1 cards.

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
generator and the recovery page use, and it matches `decryptPrivateKey()` in `App.tsx`.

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

## Security limits (please read)
NFC text records can be read by any phone held close to the card. Because the serial is
on the card, the only secret is the 4–6 digit PIN. Someone who copies the card data can
try every PIN on a computer quickly: seconds for 4 digits, and typically minutes or less
for 6 digits on a modern graphics card. Treat a card like cash and keep only small
amounts on it. A stronger card format is planned (see the security plan).
