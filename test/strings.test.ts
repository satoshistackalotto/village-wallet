/**
 * Translations of the v3 text (src/v3/strings.ts).
 * Run: npx tsx --test test/strings.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { V3_LANGUAGES, setV3Language, cardErrorText, S } from '../src/v3/strings';
import { CardFlowError } from '../src/v3/cardFlows';
import { checkPin } from '../src/v3/cardV3';

const en = V3_LANGUAGES.en;
const englishErrors = new Set(Object.values(en.errors));

/** Every single-line message literal thrown by the card code. */
function thrownMessages(): string[] {
  const out: string[] = [];
  for (const f of ['src/v3/cardFlows.ts', 'src/v3/ntag.ts', 'src/v3/rnTransport.ts', 'src/v3/ui.tsx']) {
    const src = readFileSync(f, 'utf8');
    for (const m of src.matchAll(/new CardFlowError\('[A-Z_]+', '((?:[^'\\]|\\.)*)'/g)) out.push(m[1].replace(/\\'/g, "'"));
    for (const m of src.matchAll(/throw new Error\(\s*(?:[^'()]*\?\s*)?'((?:[^'\\]|\\.)*)'/g)) out.push(m[1].replace(/\\'/g, "'"));
  }
  return out;
}

test('every card error the user can see has a translation', () => {
  // Errors that only happen in programming mistakes (never shown to a card holder) are allowed in English.
  const internal = new Set([
    'A page is 4 bytes', 'A different card was tapped', 'Verification failed: address mismatch',
    'Verification failed: key mismatch', 'Card gave the wrong answer: not the card we wrote',
    'Card gave the wrong answer: it may be a fake card', 'This card is already protected or used. Use a new card.',
  ]);
  const missing = thrownMessages().filter((m) => !englishErrors.has(m) && !internal.has(m));
  assert.deepEqual(missing, []);
  for (const pin of ['12345', '123456']) {
    const p = checkPin(pin)!;
    assert.ok(englishErrors.has(p), `checkPin message "${p}" needs a translation`);
  }
});

test('every language has every message, with no empty text', () => {
  for (const [lang, s] of Object.entries(V3_LANGUAGES)) {
    for (const [k, v] of Object.entries(s)) {
      if (k === 'errors') {
        assert.deepEqual(Object.keys(v).sort(), Object.keys(en.errors).sort(), `${lang} errors`);
        for (const [ek, ev] of Object.entries(v as Record<string, string>)) assert.ok(ev.trim(), `${lang}.errors.${ek}`);
      } else if (typeof v === 'function') {
        const out = (v as any)('0x1234567890abcdef1234567890abcdef12345678', 3);
        assert.ok(typeof out === 'string' && out.length > 5, `${lang}.${k}`);
      } else {
        assert.ok(String(v).trim(), `${lang}.${k} is empty`);
      }
    }
  }
});

test('translated text keeps the numbers that matter (5 wrong PINs, 6 digits, 64 characters)', () => {
  for (const [lang, s] of Object.entries(V3_LANGUAGES)) {
    assert.match(s.errors.wrongPin, /5/, `${lang} wrongPin`);
    assert.match(s.ccIntro, /6/, `${lang} ccIntro 6 digits`);
    assert.match(s.ccIntro, /5/, `${lang} ccIntro 5 tries`);
    assert.match(s.v3PinHint, /5/, `${lang} v3PinHint`);
    assert.match(s.ccKeyFormat, /64/, `${lang} ccKeyFormat`);
    assert.match(s.lockedFor(3, 10), /10/, `${lang} lockedFor`);
    assert.ok(s.unfinishedCard('0xABC').includes('0xABC'), `${lang} unfinishedCard keeps the address`);
    assert.ok(s.hasWallet('0xABC').includes('0xABC'), `${lang} hasWallet keeps the address`);
  }
});

test('card errors are shown in the chosen language; unknown ones pass through', () => {
  setV3Language('jp');
  const wrong = new CardFlowError('WRONG_PIN_OR_LOCKED' as any, en.errors.wrongPin);
  assert.equal(cardErrorText(wrong), V3_LANGUAGES.jp.errors.wrongPin);
  assert.equal(cardErrorText(new CardFlowError('HAS_WALLET' as any, 'x', '0xABC')), V3_LANGUAGES.jp.hasWallet('0xABC'));
  assert.equal(cardErrorText(new CardFlowError('HAS_OTHER_DATA' as any, 'x', '0xDEF')), V3_LANGUAGES.jp.unfinishedCard('0xDEF'));
  assert.equal(cardErrorText(new Error('something else')), 'something else');
  setV3Language('xx'); // unknown language falls back to English
  assert.equal(S().cancel, 'Cancel');
  setV3Language('en');
});
