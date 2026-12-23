# Security Policy

## Supported versions
Only the latest release on GitHub gets security fixes.

## Reporting a vulnerability
Please report privately via **GitHub → Security → Report a vulnerability**
(https://github.com/satoshistackalotto/village-wallet/security/advisories/new).
Please don't open a public issue for security problems.

## Known limits
See the "Security model" section of the README. In short: card data can be copied by any
NFC phone and the PIN guessed offline, and the merchant's phone sees the PIN and key during
a payment. Keep only small amounts on a card. Card format v3 (in progress) addresses the first.
