/*
 * Village Wallet card format: v2 (PBKDF2-SHA256 + AES-256-CBC)
 * ------------------------------------------------------------
 * ONE implementation shared by the card generator and the recovery page.
 * It must stay byte-for-byte compatible with decryptPrivateKey() in the app (App.tsx).
 *
 *   passphrase = "<serial>-PIN<pin>-SECURE"
 *   key        = PBKDF2-SHA256(passphrase, salt, 150000 iterations, 32 bytes)
 *   ekey (v2)  = "v2:" + base64(salt16) + ":" + base64(iv16) + ":" + base64(AES-256-CBC(privateKeyHex))
 *   ekey (v1)  = CryptoJS OpenSSL-format string (legacy, read-only, never created any more)
 *
 * Needs: CryptoJS (crypto-js 4.2.0) and ethers (5.7.2) loaded first.
 * Runs fully offline. Nothing here sends data anywhere or writes to the console.
 */
(function (root) {
  'use strict';

  var FORMAT_VERSION = '2.0';
  var PBKDF2_ITERATIONS = 150000;
  var KEY_WORDS = 256 / 32; // 256-bit key

  function deps() {
    var CryptoJS = root.CryptoJS;
    var ethers = root.ethers;
    if (!CryptoJS || !ethers) throw new Error('Crypto libraries did not load');
    return { CryptoJS: CryptoJS, ethers: ethers };
  }

  function passphraseFor(serial, pin) {
    return serial + '-PIN' + pin + '-SECURE';
  }

  function encryptV2(privateKeyHex, pin, serial) {
    var C = deps().CryptoJS;
    var salt = C.lib.WordArray.random(16); // uses the browser's crypto.getRandomValues
    var iv = C.lib.WordArray.random(16);
    var key = C.PBKDF2(passphraseFor(serial, pin), salt, {
      keySize: KEY_WORDS,
      iterations: PBKDF2_ITERATIONS,
      hasher: C.algo.SHA256,
    });
    var encrypted = C.AES.encrypt(privateKeyHex, key, {
      iv: iv,
      mode: C.mode.CBC,
      padding: C.pad.Pkcs7,
    });
    return 'v2:' + salt.toString(C.enc.Base64) + ':' + iv.toString(C.enc.Base64) + ':' +
      encrypted.ciphertext.toString(C.enc.Base64);
  }

  function decryptV2(ekey, pin, serial) {
    var C = deps().CryptoJS;
    var parts = ekey.split(':');
    if (parts.length !== 4 || parts[0] !== 'v2') throw new Error('Invalid v2 encrypted key format');
    var key = C.PBKDF2(passphraseFor(serial, pin), C.enc.Base64.parse(parts[1]), {
      keySize: KEY_WORDS,
      iterations: PBKDF2_ITERATIONS,
      hasher: C.algo.SHA256,
    });
    var decrypted = C.AES.decrypt(
      { ciphertext: C.enc.Base64.parse(parts[3]) },
      key,
      { iv: C.enc.Base64.parse(parts[2]), mode: C.mode.CBC, padding: C.pad.Pkcs7 }
    );
    return decrypted.toString(C.enc.Utf8);
  }

  function decryptV1(ekey, pin, serial) {
    var C = deps().CryptoJS;
    return C.AES.decrypt(ekey, passphraseFor(serial, pin)).toString(C.enc.Utf8);
  }

  // Same rules as the app: detect version, decrypt, check it is a real 32-byte key.
  function decrypt(ekey, pin, serial) {
    var pk;
    try {
      pk = ekey.indexOf('v2:') === 0 ? decryptV2(ekey, pin, serial) : decryptV1(ekey, pin, serial);
    } catch (e) {
      pk = '';
    }
    if (pk && pk.indexOf('0x') !== 0) pk = '0x' + pk;
    if (!/^0x[0-9a-fA-F]{64}$/.test(pk || '')) {
      throw new Error('Could not decrypt: wrong PIN or serial, or damaged card data');
    }
    return pk;
  }

  function formatOf(ekey) {
    return ekey.indexOf('v2:') === 0 ? 'v2' : 'v1 (old, weak encryption)';
  }

  // Create a complete new card. The result is checked by decrypting it again
  // exactly as the app will, before anything is shown to the user.
  function makeCard(opts) {
    var ethers = deps().ethers;
    var serial = opts.serial;
    var pin = opts.pin;
    if (!/^[A-Za-z0-9-]{1,32}$/.test(serial)) throw new Error('Serial may only use letters, numbers and "-"');
    if (!/^\d{4,6}$/.test(pin)) throw new Error('PIN must be 4 to 6 digits');

    var bytes = new Uint8Array(32);
    root.crypto.getRandomValues(bytes);
    var privateKey = ethers.utils.hexlify(bytes);
    var address = new ethers.Wallet(privateKey).address;
    var ekey = encryptV2(privateKey, pin, serial);

    // Self-test: decrypt again and confirm we get the same address back.
    var check = new ethers.Wallet(decrypt(ekey, pin, serial)).address;
    if (check !== address) throw new Error('Self-test failed: card data does not decrypt correctly. Do not use.');

    var nfc = {
      v: FORMAT_VERSION,
      net: 'ethereum',
      addr: address,
      ens: opts.ens ? opts.ens : null,
      ekey: ekey,
      date: new Date().toISOString().split('T')[0],
      serial: serial,
    };
    return { serial: serial, address: address, privateKey: privateKey, ekey: ekey, nfc: nfc };
  }

  var api = {
    FORMAT_VERSION: FORMAT_VERSION,
    PBKDF2_ITERATIONS: PBKDF2_ITERATIONS,
    makeCard: makeCard,
    encryptV2: encryptV2,
    decrypt: decrypt,
    formatOf: formatOf,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.VWCard = api;
})(typeof window !== 'undefined' ? window : globalThis);
