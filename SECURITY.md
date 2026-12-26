# Security Policy

## Supported versions
Only the latest release on GitHub gets security fixes.

## Reporting a vulnerability
Please report privately via **GitHub → Security → Report a vulnerability**
(https://github.com/satoshistackalotto/village-wallet/security/advisories/new).
Please don't open a public issue for security problems.

## Known limits
Read [docs/SECURITY-MODEL.md](docs/SECURITY-MODEL.md) for the full threat model. In short:

- **v3 cards** (made in the app from v3.0): the chip guards the PIN and locks itself for good after
  5 wrong PINs; the secret can't be copied without the PIN. Not protected: a dishonest merchant
  app (the merchant's phone handles the key while signing), and someone recording a payment over
  the air at close range (a recording can reveal a 6-digit PIN quickly). Pocket-money amounts only.
- **Older v1/v2 cards**: any NFC phone can copy the encrypted key and the PIN can be guessed
  offline. Move their money to a v3 card.
- **Signing** uses @noble/curves from v3.1 (audited), replacing ethers v5's `elliptic`
  (CVE-2025-14505). The December 2026 elliptic-curve news concerns the curve itself, which every
  Ethereum wallet uses: see section 7 of the security model.
- No professional audit of the app yet.
