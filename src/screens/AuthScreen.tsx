import { useState } from 'react';
import { ActivityIndicator, Image, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { AccountSession, loginWithPhone } from '../api/account';
import { MenuBackdrop } from './MenuBackdrop';
import { theme } from './ui';

const ICON = require('../../assets/icon.png');

export function AuthScreen({
  defaultCallsign,
  onSuccess,
}: {
  defaultCallsign: string;
  onSuccess: (session: AccountSession) => void;
}) {
  const [phone, setPhone] = useState('');
  const [callsign, setCallsign] = useState(defaultCallsign);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const session = await loginWithPhone(phone, callsign);
      onSuccess(session);
    } catch (e) {
      setError(String((e as Error)?.message ?? e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.screen}>
      <MenuBackdrop />
      <View style={styles.card}>
        <View style={styles.brandRow}>
          <Image source={ICON} style={styles.logo} />
          <View>
            <Text style={styles.title}>AEROFIGHTER</Text>
            <Text style={styles.subtitle}>PILOT REGISTRATION & CLOUD HANGAR</Text>
          </View>
        </View>

        <Text style={styles.desc}>
          Sign in or create your pilot account with your mobile number to enter the airbase and sync scores, medals, and unlocked aircraft.
        </Text>

        {error ? <Text style={styles.errText}>{error}</Text> : null}

        <Text style={styles.label}>MOBILE NUMBER (WITH COUNTRY CODE)</Text>
        <TextInput
          value={phone}
          onChangeText={setPhone}
          keyboardType="phone-pad"
          placeholder="e.g. 919876543210"
          placeholderTextColor="#64748b"
          style={styles.input}
          editable={!busy}
        />

        <Text style={styles.label}>PILOT CALLSIGN</Text>
        <TextInput
          value={callsign}
          onChangeText={setCallsign}
          maxLength={24}
          placeholder="Callsign"
          placeholderTextColor="#64748b"
          style={styles.input}
          editable={!busy}
        />

        <Pressable
          disabled={busy}
          onPress={submit}
          style={({ pressed }) => [styles.primaryBtn, pressed && { opacity: 0.85 }, busy && { opacity: 0.55 }]}
        >
          {busy ? <ActivityIndicator color="#04111d" /> : <Text style={styles.primaryText}>SIGN IN / CREATE ACCOUNT  ›</Text>}
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: theme.bg,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  card: {
    width: '100%',
    maxWidth: 420,
    backgroundColor: 'rgba(7, 19, 38, 0.94)',
    borderRadius: 18,
    borderWidth: 1.5,
    borderColor: 'rgba(0, 229, 255, 0.45)',
    padding: 22,
    gap: 10,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 4,
  },
  logo: {
    width: 48,
    height: 48,
    borderRadius: 12,
  },
  title: {
    color: theme.accent,
    fontSize: 22,
    fontWeight: '900',
    letterSpacing: 1.5,
  },
  subtitle: {
    color: theme.cyan,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1.1,
    marginTop: 2,
  },
  desc: {
    color: '#94a3b8',
    fontSize: 12,
    lineHeight: 18,
    marginBottom: 4,
  },
  errText: {
    color: '#ff6b6b',
    fontSize: 12,
    fontWeight: '700',
  },
  label: {
    color: theme.dim,
    fontSize: 10,
    fontWeight: '900',
    letterSpacing: 1.1,
    marginTop: 2,
  },
  input: {
    backgroundColor: '#0c1d38',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.22)',
    borderRadius: 10,
    paddingHorizontal: 13,
    paddingVertical: 11,
    color: '#f8fafc',
    fontSize: 15,
    fontWeight: '700',
  },
  primaryBtn: {
    marginTop: 8,
    backgroundColor: theme.accent,
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
  },
  primaryText: {
    color: '#04111d',
    fontSize: 14,
    fontWeight: '900',
    letterSpacing: 1,
  },
});
