# Publishing Village Wallet v3.0.0

## 1. Name the APK and get its fingerprint (Mac terminal)
```
cp /Users/slaveowner/Documents/VillageWallet/android/app/build/outputs/apk/release/app-release.apk ~/Desktop/village-wallet-v3.0.0.apk
shasum -a 256 ~/Desktop/village-wallet-v3.0.0.apk
```
Copy the long number it prints; it goes in the release notes (step 4).

## 2. Files to put in the GitHub repo

**From this zip** (same paths in the repo):
| File | Where in the repo |
|---|---|
| README.md, SECURITY.md | top level (replace) |
| docs/SECURITY-MODEL.md, docs/NFC-FORMAT-SPEC.md | docs/ (SECURITY-MODEL is new) |
| card/index.html | **new folder** `card/` at the top level (the page cards link to) |
| website/index.html, website/FAQ.html | website/ (replace) |
| test/ (4 files) | **new folder** `test/` |

**From your VillageWallet folder on the Mac:**
| File | Where in the repo |
|---|---|
| App.tsx | top level (replace) |
| src/CardLab.tsx | src/ |
| src/v3/ (7 files) | **new folder** `src/v3/` |
| package.json, package-lock.json | top level (replace: now has the @noble libraries, no qrcode library) |
| android/app/build.gradle | android/app/ (version 3.0.0) |

**Delete from the repo:** `website/generator.html` (keep `website/decrypt.html` and `website/lib/`: the recovery page for old cards uses them).

**Never upload:** `~/.gradle/gradle.properties`, any `.keystore` file, `node_modules/`, `android/app/build/`.

Commit message: `Village Wallet v3.0.0: make cards in the app`

## 3. Check the website (a minute after committing)
- https://satoshistackalotto.github.io/village-wallet/card/ opens the card page
- https://satoshistackalotto.github.io/village-wallet/website/ shows "Make a Card" in How It Works, no generator button
- https://satoshistackalotto.github.io/village-wallet/website/generator.html now gives "404"
- Tap a v3 card made with the link on a phone without the app: the card page opens

## 4. GitHub release
Releases → Draft a new release:
- Tag: `v3.0.0` (create on publish), target `main`
- Title: `Village Wallet v3.0.0: make cards in the app`
- Description: paste RELEASE-NOTES-v3.0.0.md, and put the `shasum` result from step 1 in place of `PASTE-THE-SHASUM-RESULT-HERE`
- Attach `village-wallet-v3.0.0.apk` from your Desktop
- Tick "Set as the latest release", then Publish

## 5. After publishing
- Download the APK from the release page on the phone and check it installs (over the current app)
- Later: Product Hunt maker comment, GitHub topics/website field, Etsy wording ("pocket-money card", made in the app)
