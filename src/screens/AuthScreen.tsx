import { useState } from 'react';
import { ActivityIndicator, Image, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { AccountSession, completePhoneSignup, verifyPhoneOtp } from '../api/account';
import { MenuBackdrop } from './MenuBackdrop';
import { PhoneVerifyModal } from './PhoneVerifyModal';
import { theme } from './ui';

const ICON = require('../../assets/icon.png');

export function AuthScreen({
  defaultCallsign,
  onSuccess,
}: {
  defaultCallsign: string;
  onSuccess: (session: AccountSession) => void;
}) {
  const [callsign, setCallsign] = useState(defaultCallsign);
  const [showOtp, setShowOtp] = useState(false);
  const [pendingTicket, setPendingTicket] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleOtpVerified = async (accessToken: string) => {
    setShowOtp(false);
    setBusy(true);
    setError(null);
    try {
      const res = await verifyPhoneOtp(accessToken);
      if (res.status === 'done') {
        onSuccess(res.session);
      } else {
        const chosenName = callsign.trim() || res.suggestedName || 'Pilot';
        if (chosenName) {
          const session = await completePhoneSignup(res.ticket, chosenName);
          onSuccess(session);
        } else {
          setPendingTicket(res.ticket);
        }
      }
    } catch (e) {
      setError(String((e as Error)?.message ?? e));
    } finally {
      setBusy(false);
    }
  };

  const finishSignup = async () => {
    if (!pendingTicket) return;
    setBusy(true);
    setError(null);
    try {
      const session = await completePhoneSignup(pendingTicket, callsign.trim() || 'Pilot');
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
            <Text style={styles.subtitle}>OTP VERIFIED PILOT ACCOUNT</Text>
          </View>
        </View>

        <Text style={styles.desc}>
          {pendingTicket
            ? 'Mobile verified! Confirm your pilot callsign to create your cloud account.'
            : 'Verify your mobile number via SMS OTP to sign in or create your AeroFighter account and sync XP, medals, and unlocks.'}
        </Text>

        {error ? <Text style={styles.errText}>{error}</Text> : null}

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

        {pendingTicket ? (
          <Pressable
            disabled={busy}
            onPress={finishSignup}
            style={({ pressed }) => [styles.primaryBtn, pressed && { opacity: 0.85 }, busy && { opacity: 0.55 }]}
          >
            {busy ? <ActivityIndicator color="#04111d" /> : <Text style={styles.primaryText}>CREATE ACCOUNT  ›</Text>}
          </Pressable>
        ) : (
          <Pressable
            disabled={busy}
            onPress={() => {
              setError(null);
              setShowOtp(true);
            }}
            style={({ pressed }) => [styles.primaryBtn, pressed && { opacity: 0.85 }, busy && { opacity: 0.55 }]}
          >
            {busy ? <ActivityIndicator color="#04111d" /> : <Text style={styles.primaryText}>VERIFY MOBILE WITH OTP  ›</Text>}
          </Pressable>
        )}
      </View>

      <PhoneVerifyModal
        visible={showOtp}
        onVerified={handleOtpVerified}
        onClose={() => setShowOtp(false)}
      />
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
