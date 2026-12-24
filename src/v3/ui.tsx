/**
 * Small UI pieces shared by the v3 screens and App.tsx.
 *  - usePinPrompt(): a PIN box that works on Android (Alert.prompt is iOS-only)
 *  - useCardTap():   "hold the card on the phone" overlay with Cancel and a timeout
 */
import React, { useRef, useState } from 'react';
import { Modal, View, Text, TextInput, TouchableOpacity, StyleSheet, ActivityIndicator } from 'react-native';
import NfcManager, { NfcTech, TagEvent } from 'react-native-nfc-manager';
import { withCardTimeout, withTechTimeout, TapCancelled } from './rnTransport';
import { S } from './strings';
import { Transport } from './ntag';

export const C = {
  bg: '#1a1a2e', panel: '#2d2d44', border: '#4a5568', purple: '#8b5cf6', lilac: '#a78bfa',
  text: '#fff', muted: '#a0aec0', green: '#10b981', amber: '#fbbf24', red: '#f87171',
};

// ---------- PIN prompt ----------
interface PinAsk { title: string; message?: string; digits: number; resolve: (pin: string | null) => void }

export function usePinPrompt() {
  const [ask, setAsk] = useState<PinAsk | null>(null);
  const [value, setValue] = useState('');

  const askPin = (title: string, message?: string, digits = 6) =>
    new Promise<string | null>((resolve) => {
      setValue('');
      setAsk({ title, message, digits, resolve });
    });

  const finish = (pin: string | null) => {
    const a = ask;
    setAsk(null);
    setValue('');
    a?.resolve(pin);
  };

  const element = (
    <Modal visible={ask !== null} transparent animationType="fade" onRequestClose={() => finish(null)}>
      <View style={s.overlay}>
        <View style={s.box}>
          <Text style={s.title}>{ask?.title}</Text>
          {ask?.message ? <Text style={s.msg}>{ask.message}</Text> : null}
          <TextInput
            style={s.pin}
            value={value}
            onChangeText={(v) => setValue(v.replace(/\D/g, ''))}
            secureTextEntry
            keyboardType="number-pad"
            maxLength={ask?.digits || 6}
            autoFocus
            placeholder={'•'.repeat(ask?.digits || 6)}
            placeholderTextColor="#666"
          />
          <View style={s.row}>
            <TouchableOpacity style={[s.btn, s.btnGhost]} onPress={() => finish(null)}>
              <Text style={s.btnText}>{S().cancel}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[s.btn, s.btnMain, value.length < 4 && { opacity: 0.5 }]}
              disabled={value.length < 4}
              onPress={() => finish(value)}
            >
              <Text style={s.btnText}>{S().ok}</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
  return { askPin, element };
}

// ---------- tap-the-card overlay ----------
export function useCardTap() {
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const cancelled = useRef(false);

  /** Shows the overlay, waits for a card, runs fn with the card connected, then closes. */
  async function tap<T>(msg: string, fn: (t: Transport) => Promise<T>, timeoutMs = 30000): Promise<T> {
    cancelled.current = false;
    setBusy(false);
    setMessage(msg);
    try {
      return await withCardTimeout(async (t) => {
        setBusy(true); // card found: tell them to hold still
        return fn(t);
      }, timeoutMs);
    } catch (e) {
      if (cancelled.current) throw new TapCancelled();
      throw e;
    } finally {
      setMessage(null);
      setBusy(false);
    }
  }

  /** Same overlay for a plain NDEF read (wallet cards of every version): returns the tag. */
  async function readTag(msg: string, timeoutMs = 30000): Promise<TagEvent> {
    cancelled.current = false;
    setBusy(false);
    setMessage(msg);
    try {
      return await withTechTimeout(NfcTech.Ndef, async () => {
        setBusy(true);
        const tag = await NfcManager.getTag();
        if (!tag) throw new Error('No data found on card');
        return tag;
      }, timeoutMs);
    } catch (e) {
      if (cancelled.current) throw new TapCancelled();
      throw e;
    } finally {
      setMessage(null);
      setBusy(false);
    }
  }

  const cancel = () => {
    cancelled.current = true;
    NfcManager.cancelTechnologyRequest().catch(() => {});
  };

  const element = (
    <Modal visible={message !== null} transparent animationType="fade" onRequestClose={cancel}>
      <View style={s.overlay}>
        <View style={s.box}>
          <Text style={s.cardIcon}>💳</Text>
          <Text style={s.title}>{busy ? S().holdStill : S().holdCard}</Text>
          <Text style={s.msg}>{busy ? S().keepInPlace : message}</Text>
          {busy ? <ActivityIndicator color={C.lilac} style={{ marginVertical: 12 }} /> : null}
          {!busy ? (
            <TouchableOpacity style={[s.btn, s.btnGhost, { marginTop: 16 }]} onPress={cancel}>
              <Text style={s.btnText}>{S().cancel}</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      </View>
    </Modal>
  );
  return { tap, readTag, element };
}

export const s = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.85)', justifyContent: 'center', alignItems: 'center', padding: 20 },
  box: { backgroundColor: C.bg, borderRadius: 16, padding: 24, width: '100%', maxWidth: 420, borderWidth: 2, borderColor: C.purple, alignItems: 'center' },
  cardIcon: { fontSize: 56, marginBottom: 8 },
  title: { fontSize: 20, fontWeight: 'bold', color: C.text, textAlign: 'center', marginBottom: 8 },
  msg: { fontSize: 15, color: C.muted, textAlign: 'center', marginBottom: 12 },
  pin: { backgroundColor: C.panel, color: C.text, padding: 16, borderRadius: 10, fontSize: 26, textAlign: 'center', letterSpacing: 10, borderWidth: 2, borderColor: C.purple, width: '100%', marginVertical: 12 },
  row: { flexDirection: 'row', gap: 12, width: '100%' },
  btn: { flex: 1, padding: 16, borderRadius: 10, alignItems: 'center' },
  btnMain: { backgroundColor: C.purple },
  btnGhost: { borderWidth: 2, borderColor: '#666', alignSelf: 'stretch' },
  btnText: { color: C.text, fontSize: 16, fontWeight: 'bold' },
});
