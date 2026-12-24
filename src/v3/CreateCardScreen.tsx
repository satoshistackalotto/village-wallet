/**
 * Create a v3 card (new wallet), or a replacement card from a backup key.
 *
 * Order matters for safety:
 *   1. new wallet: the backup key is shown and confirmed BEFORE anything is written,
 *      so a card never exists without a backup
 *   2. tap 1 checks the card is blank and never overwrites a card that holds a wallet
 *   3. the PIN is turned into the card password while the card is off the phone
 *   4. tap 2 writes, reads it back with the PIN to check, then makes the public part read-only
 * Key material is wiped when the screen closes.
 */
import React, { useEffect, useRef, useState } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, ScrollView, StyleSheet, ActivityIndicator, Alert,
  KeyboardAvoidingView, Platform, Switch, BackHandler,
} from 'react-native';
import { CardKeys, checkPin, CARD_INFO_URL } from './cardV3';
import {
  CardFlowError, NewWallet, newWallet, importPrivateKey, newSerial, backupKeyText,
  inspectBlankCard, prepareKeys, writeNewCard, lockExistingCard, NewCardResult,
} from './cardFlows';
import { useCardTap, C } from './ui';
import { S, cardErrorText } from './strings';
import { TapCancelled } from './rnTransport';

/**
 * Make the public part read-only after writing (irreversible).
 * Keep true only once Card lab test 8 ("permanent locks") has passed on your cards.
 */
export const LOCK_AFTER_WRITE = true;

type Step = 'start' | 'import' | 'pin' | 'backup' | 'confirm' | 'tap1' | 'derive' | 'tap2' | 'done';

interface Props {
  network: string;        // app network key, e.g. 'polygon'
  networkName: string;    // shown to the user
  onDone: () => void;
}

export default function CreateCardScreen({ network, networkName, onDone }: Props) {
  const [step, setStep] = useState<Step>('start');
  const [mode, setMode] = useState<'new' | 'replace'>('new');
  const [backupInput, setBackupInput] = useState('');
  const [pin1, setPin1] = useState('');
  const [pin2, setPin2] = useState('');
  const [ens, setEns] = useState('');
  const [confirm4, setConfirm4] = useState('');
  const [address, setAddress] = useState('');
  const [backupText, setBackupText] = useState('');
  const [result, setResult] = useState<NewCardResult | null>(null);
  const [addLink, setAddLink] = useState(true);
  const { tap, element: tapOverlay } = useCardTap();
  const s = S();

  // Secrets live in refs, not state, and are wiped on exit.
  const wallet = useRef<NewWallet | null>(null);
  const keys = useRef<CardKeys | null>(null);
  const uid = useRef<Uint8Array | null>(null);
  const serial = useRef<string>(newSerial());

  const wipe = () => {
    wallet.current?.privateKey.fill(0);
    keys.current?.encKey.fill(0);
    keys.current?.pwd.fill(0);
    wallet.current = null;
    keys.current = null;
    setBackupText('');
    setBackupInput('');
    setPin1('');
    setPin2('');
  };
  useEffect(() => wipe, []);

  const leave = () => { wipe(); onDone(); };

  /** Asks before throwing away a key that was made but not yet written to a card. */
  const askLeave = () => Alert.alert(
    s.ccStopTitle,
    s.ccStopMsg,
    [{ text: s.ccKeepGoing, style: 'cancel' }, { text: s.ccStop, style: 'destructive', onPress: leave }],
  );

  const fail = (e: unknown) => {
    if (e instanceof TapCancelled) return;
    Alert.alert(s.ccNotMade, cardErrorText(e));
  };

  // Phone Back button / back gesture: the same as the screen's own Back or Cancel.
  useEffect(() => {
    const onBack = () => {
      switch (step) {
        case 'start':
        case 'done':
          leave(); break;
        case 'import':
          setBackupInput(''); setStep('start'); break;
        case 'pin':
          setPin1(''); setPin2(''); setStep('start'); break;
        case 'confirm':
          setStep('backup'); break;
        case 'backup':
        case 'tap1':
          askLeave(); break;
        default:
          break; // 'derive' and 'tap2': working with the key or the card, so ignore Back
      }
      return true;
    };
    const sub = BackHandler.addEventListener('hardwareBackPress', onBack);
    return () => sub.remove();
  }, [step]);

  // ---- step actions ----
  const startNew = () => { setMode('new'); setStep('pin'); };
  const startReplace = () => { setMode('replace'); setStep('import'); };

  const useBackup = () => {
    try {
      wallet.current = importPrivateKey(backupInput);
      setAddress(wallet.current.address);
      setBackupInput('');
      setStep('pin');
    } catch (e) { fail(e); }
  };

  const pinsDone = () => {
    const problem = checkPin(pin1);
    if (problem) return Alert.alert(s.ccChooseAnotherPin, cardErrorText(new Error(problem)));
    if (pin1 !== pin2) return Alert.alert(s.ccPinsDiffer, s.ccPinsDifferMsg);
    if (mode === 'new') {
      wallet.current = newWallet();
      setAddress(wallet.current.address);
      setBackupText(backupKeyText(wallet.current.privateKey));
      setStep('backup');
    } else {
      setStep('tap1');
    }
  };

  const backupConfirmed = () => {
    if (confirm4.trim().toLowerCase() !== backupText.slice(-4).toLowerCase()) {
      return Alert.alert(s.ccCheckBackupTitle, s.ccWrong4);
    }
    setBackupText(''); // never shown again
    setStep('tap1');
  };

  const firstTap = async (allowOverwrite = false) => {
    try {
      const card = await tap(s.ccUseBlank, (t) => inspectBlankCard(t, allowOverwrite));
      uid.current = card.uid;
      setStep('derive');
      keys.current = await prepareKeys(pin1, card.uid, serial.current, true);
      setStep('tap2');
    } catch (e) {
      if (e instanceof CardFlowError && e.code === 'HAS_OTHER_DATA') {
        Alert.alert(s.ccOverwriteTitle, e.detail?.startsWith('0x') ? cardErrorText(e) : s.ccOtherData, [
          { text: s.cancel, style: 'cancel' },
          { text: s.ccEraseAndUse, style: 'destructive', onPress: () => firstTap(true) },
        ]);
        return;
      }
      setStep('tap1');
      fail(e);
    }
  };

  const secondTap = async () => {
    if (!wallet.current || !keys.current || !uid.current) return;
    try {
      const res = await tap(s.ccTapSameToWrite, (t) =>
        writeNewCard(t, {
          wallet: wallet.current!, keys: keys.current!, uid: uid.current!, serial: serial.current,
          ens: ens.trim() || null, net: network, lock: LOCK_AFTER_WRITE,
          url: addLink ? CARD_INFO_URL : null,
        }), 45000);
      setResult(res);
      wallet.current.privateKey.fill(0);
      wallet.current = null;
      setPin1(''); setPin2('');
      setStep('done');
    } catch (e) { fail(e); }
  };

  const retryLock = async () => {
    if (!keys.current || !uid.current) return;
    try {
      await tap(s.ccTapToLock, (t) => lockExistingCard(t, keys.current!, uid.current!));
      setResult((r) => (r ? { ...r, locked: true, lockError: undefined } : r));
    } catch (e) { fail(e); }
  };

  // ---- screens ----
  const Title = ({ children }: { children: string }) => <Text style={st.title}>{children}</Text>;
  const Btn = ({ label, onPress, kind = 'main', disabled }: { label: string; onPress: () => void; kind?: 'main' | 'ghost' | 'danger'; disabled?: boolean }) => (
    <TouchableOpacity
      style={[st.btn, kind === 'main' ? st.btnMain : kind === 'danger' ? st.btnDanger : st.btnGhost, disabled && { opacity: 0.5 }]}
      onPress={onPress}
      disabled={disabled}
    >
      <Text style={st.btnText}>{label}</Text>
    </TouchableOpacity>
  );

  let body: React.ReactNode = null;
  switch (step) {
    case 'start':
      body = (
        <>
          <Title>{s.ccTitle}</Title>
          <Text style={st.p}>{s.ccIntro}</Text>
          <View style={st.note}><Text style={st.noteText}>{s.ccAirplaneTip}</Text></View>
          <Btn label={s.ccNewWallet} onPress={startNew} />
          <Btn label={s.ccReplace} onPress={startReplace} kind="ghost" />
          <Btn label={s.back} onPress={leave} kind="ghost" />
        </>
      );
      break;

    case 'import':
      body = (
        <>
          <Title>{s.ccBackupKeyTitle}</Title>
          <Text style={st.p}>{s.ccBackupKeyIntro}</Text>
          <TextInput
            style={[st.input, { minHeight: 90, fontFamily: 'monospace' }]}
            value={backupInput}
            onChangeText={setBackupInput}
            placeholder="0x…"
            placeholderTextColor="#666"
            autoCapitalize="none"
            autoCorrect={false}
            multiline
          />
          <Btn label={s.continue} onPress={useBackup} disabled={backupInput.replace(/\s/g, '').length < 64} />
          <Btn label={s.back} onPress={() => { setBackupInput(''); setStep('start'); }} kind="ghost" />
        </>
      );
      break;

    case 'pin':
      body = (
        <>
          <Title>{s.ccPinTitle}</Title>
          {mode === 'replace' ? <Text style={st.addr}>{s.ccWallet}: {address}</Text> : null}
          <Text style={st.p}>{s.ccPinAdvice}</Text>
          <TextInput style={st.pin} value={pin1} onChangeText={(v) => setPin1(v.replace(/\D/g, ''))}
            secureTextEntry keyboardType="number-pad" maxLength={6} placeholder={s.ccPinPlaceholder} placeholderTextColor="#666" />
          <TextInput style={st.pin} value={pin2} onChangeText={(v) => setPin2(v.replace(/\D/g, ''))}
            secureTextEntry keyboardType="number-pad" maxLength={6} placeholder={s.ccPinAgain} placeholderTextColor="#666" />
          <Text style={st.label}>{s.ccEnsLabel}</Text>
          <TextInput style={st.input} value={ens} onChangeText={setEns} placeholder={s.ccEnsPlaceholder}
            placeholderTextColor="#666" autoCapitalize="none" autoCorrect={false} />
          <Btn label={s.continue} onPress={pinsDone} disabled={pin1.length !== 6 || pin2.length !== 6} />
          <Btn label={s.back} onPress={() => { setPin1(''); setPin2(''); setStep('start'); }} kind="ghost" />
        </>
      );
      break;

    case 'backup':
      body = (
        <>
          <Title>{s.ccWriteDownTitle}</Title>
          <View style={st.warn}><Text style={st.warnText}>{s.ccWriteDownWarn}</Text></View>
          <Text selectable style={st.key}>0x {backupText.slice(2).replace(/(.{8})/g, '$1 ').trim()}</Text>
          <Text style={st.small}>{s.ccKeyFormat}</Text>
          <Text style={st.addr}>{s.ccWalletAddress}: {address}</Text>
          <Btn label={s.ccWrittenDown} onPress={() => setStep('confirm')} />
          <Btn label={s.cancel} onPress={askLeave} kind="ghost" />
        </>
      );
      break;

    case 'confirm':
      body = (
        <>
          <Title>{s.ccCheckBackupTitle}</Title>
          <Text style={st.p}>{s.ccCheckBackupIntro}</Text>
          <TextInput style={st.pin} value={confirm4} onChangeText={setConfirm4} maxLength={4}
            autoCapitalize="none" autoCorrect={false} placeholder="····" placeholderTextColor="#666" />
          <Btn label={s.continue} onPress={backupConfirmed} disabled={confirm4.length !== 4} />
          <Btn label={s.ccShowAgain} onPress={() => setStep('backup')} kind="ghost" />
        </>
      );
      break;

    case 'tap1':
      body = (
        <>
          <Title>{s.ccTapBlankTitle}</Title>
          <Text style={st.p}>{s.ccTapBlankIntro}</Text>
          <View style={st.linkRow}>
            <View style={{ flex: 1 }}>
              <Text style={st.linkTitle}>{s.ccLinkTitle}</Text>
              <Text style={st.linkText}>{s.ccLinkText}</Text>
            </View>
            <Switch value={addLink} onValueChange={setAddLink} />
          </View>
          <Btn label={s.ccTapCard} onPress={() => firstTap(false)} />
          <Btn label={s.cancel} onPress={askLeave} kind="ghost" />
        </>
      );
      break;

    case 'derive':
      body = (
        <>
          <Title>{s.ccSecuring}</Title>
          <ActivityIndicator size="large" color={C.lilac} style={{ marginVertical: 24 }} />
          <Text style={st.p}>{s.ccSecuringText}</Text>
        </>
      );
      break;

    case 'tap2':
      body = (
        <>
          <Title>{s.ccTapAgainTitle}</Title>
          <Text style={st.p}>{s.ccTapAgainText}</Text>
          <Btn label={s.ccWriteCard} onPress={secondTap} />
          <Btn label={s.cancel} onPress={askLeave} kind="ghost" />
        </>
      );
      break;

    case 'done':
      body = (
        <>
          <Title>{s.ccReadyTitle}</Title>
          <Text style={st.addr}>{s.ccAddress}: {result?.address}</Text>
          <Text style={st.small}>{s.ccNetwork}: {networkName} · {s.ccChip}: {result?.chip} · {s.ccSerial}: {result?.serial}</Text>
          {result && !result.locked ? (
            <View style={st.warn}><Text style={st.warnText}>{s.ccNotLocked}</Text></View>
          ) : null}
          {result && !result.locked ? <Btn label={s.ccMakeReadOnly} onPress={retryLock} /> : null}
          <View style={st.note}><Text style={st.noteText}>{s.ccNext}</Text></View>
          <Btn label={s.done} onPress={leave} kind={result && !result.locked ? 'ghost' : 'main'} />
        </>
      );
      break;
  }

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={st.app}>
      <ScrollView contentContainerStyle={st.wrap} keyboardShouldPersistTaps="handled">
        {body}
      </ScrollView>
      {tapOverlay}
    </KeyboardAvoidingView>
  );
}

const st = StyleSheet.create({
  app: { flex: 1, backgroundColor: C.bg },
  wrap: { padding: 20, paddingTop: 40, paddingBottom: 60 },
  title: { fontSize: 26, fontWeight: 'bold', color: C.text, marginBottom: 16, textAlign: 'center' },
  p: { fontSize: 16, color: C.muted, marginBottom: 16, lineHeight: 22 },
  small: { fontSize: 13, color: C.muted, marginBottom: 12, textAlign: 'center' },
  label: { fontSize: 15, color: C.muted, marginTop: 8, marginBottom: 8, fontWeight: '600' },
  input: { backgroundColor: C.panel, color: C.text, padding: 14, borderRadius: 10, fontSize: 16, borderWidth: 2, borderColor: C.border, marginBottom: 16 },
  pin: { backgroundColor: C.panel, color: C.text, padding: 16, borderRadius: 10, fontSize: 24, textAlign: 'center', letterSpacing: 10, borderWidth: 2, borderColor: C.purple, marginBottom: 12 },
  btn: { padding: 18, borderRadius: 12, alignItems: 'center', marginBottom: 12 },
  btnMain: { backgroundColor: C.purple },
  btnGhost: { backgroundColor: '#4a5568' },
  btnDanger: { backgroundColor: '#b91c1c' },
  btnText: { color: C.text, fontSize: 17, fontWeight: '600' },
  note: { backgroundColor: C.panel, padding: 14, borderRadius: 10, marginBottom: 16, borderLeftWidth: 4, borderLeftColor: C.lilac },
  noteText: { color: C.text, fontSize: 14, lineHeight: 20 },
  warn: { backgroundColor: C.panel, padding: 14, borderRadius: 10, marginBottom: 16, borderLeftWidth: 4, borderLeftColor: '#f59e0b' },
  warnText: { color: C.amber, fontSize: 15, lineHeight: 21 },
  linkRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 16, gap: 12 },
  linkTitle: { fontSize: 16, color: C.text, fontWeight: '600' },
  linkText: { fontSize: 13, color: C.muted, lineHeight: 18, marginTop: 2 },
  key: { color: C.text, fontFamily: 'monospace', fontSize: 18, textAlign: 'center', lineHeight: 28, marginVertical: 8 },
  addr: { color: C.lilac, fontFamily: 'monospace', fontSize: 13, textAlign: 'center', marginBottom: 16 },
});
