import { useEffect, useState } from 'react';
import { Animated, Easing, Image, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import {
  downloadUpdate,
  installUpdate,
  installedVersionName,
  openInstallUnknownAppsSettings,
  type Update,
} from '../api/updates';
import { theme } from './ui';

type Props = {
  update: Update | null;
  onClose: () => void;
};

type Phase = 'offer' | 'downloading' | 'verifying' | 'installing' | 'error';

const ICON = require('../../assets/icon.png');
const MB = 1024 * 1024;

export function UpdatePrompt({ update, onClose }: Props) {
  const [shown, setShown] = useState<Update | null>(update);
  const [phase, setPhase] = useState<Phase>('offer');
  const [bytes, setBytes] = useState({ written: 0, total: 0 });
  const [error, setError] = useState<string | null>(null);

  const [appear] = useState(() => new Animated.Value(0));
  const [halo] = useState(() => new Animated.Value(0));

  const [offered, setOffered] = useState<Update | null>(null);
  if (update && update !== offered) {
    setOffered(update);
    setShown(update);
    setPhase('offer');
    setError(null);
    setBytes({ written: 0, total: 0 });
  }

  useEffect(() => {
    if (!update) return;
    appear.setValue(0);
    Animated.spring(appear, { toValue: 1, useNativeDriver: true, speed: 12, bounciness: 7 }).start();
  }, [update, appear]);

  useEffect(() => {
    if (!update || phase !== 'offer') return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(halo, { toValue: 1, duration: 1300, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
        Animated.timing(halo, { toValue: 0, duration: 1300, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [update, phase, halo]);

  const close = () => {
    Animated.timing(appear, { toValue: 0, duration: 160, easing: Easing.in(Easing.quad), useNativeDriver: true }).start(
      () => onClose(),
    );
  };

  const start = async () => {
    if (!shown) return;
    setPhase('downloading');
    setError(null);
    setBytes({ written: 0, total: shown.size ?? 0 });
    try {
      const uri = await downloadUpdate(shown, (p) => {
        setPhase(p.phase);
        setBytes({ written: p.written, total: p.total });
      });
      setPhase('installing');
      await installUpdate(uri);
    } catch (e) {
      setError(String((e as Error)?.message ?? e));
      setPhase('error');
    }
  };

  if (!shown) return null;

  const total = bytes.total > 0 ? bytes.total : shown.size || 0;
  const share = total > 0 ? Math.min(1, Math.max(0, bytes.written / total)) : 0;
  const notes = (shown.notes ?? '')
    .split(/\n+/)
    .map((line) => line.replace(/^[-*•]\s*/, '').trim())
    .filter(Boolean)
    .slice(0, 4);
  const busy = phase === 'downloading' || phase === 'verifying' || phase === 'installing';

  return (
    <Modal visible={!!update} transparent animationType="none" onRequestClose={busy ? () => {} : close}>
      <View style={styles.backdrop}>
        {!busy && <Pressable style={StyleSheet.absoluteFill} onPress={close} />}
        <Animated.View
          style={[
            styles.card,
            {
              opacity: appear,
              transform: [
                { translateY: appear.interpolate({ inputRange: [0, 1], outputRange: [48, 0] }) },
                { scale: appear.interpolate({ inputRange: [0, 1], outputRange: [0.94, 1] }) },
              ],
            },
          ]}
        >
          <View style={styles.banner}>
            <Animated.View
              style={[
                styles.halo,
                {
                  opacity: halo.interpolate({ inputRange: [0, 1], outputRange: [0.2, 0.5] }),
                  transform: [{ scale: halo.interpolate({ inputRange: [0, 1], outputRange: [0.9, 1.25] }) }],
                },
              ]}
            />
            <Image source={ICON} style={styles.icon} />
            <View style={styles.chip}>
              <Text style={styles.chipText}>IN-GAME UPDATE</Text>
            </View>
          </View>

          <View style={styles.body}>
            <Text style={styles.title}>AeroFighter {shown.version}</Text>
            <View style={styles.versions}>
              <Text style={styles.versionOld}>v{installedVersionName()}</Text>
              <Text style={styles.arrow}>→</Text>
              <Text style={styles.versionNew}>v{shown.version}</Text>
              {shown.size ? <Text style={styles.size}>· {Math.round(shown.size / MB)} MB</Text> : null}
            </View>

            {phase === 'offer' && notes.length > 0 && (
              <View style={styles.notes}>
                {notes.map((line, i) => (
                  <Text key={i} style={styles.noteText}>• {line}</Text>
                ))}
              </View>
            )}

            {(phase === 'downloading' || phase === 'verifying') && (
              <View style={styles.progressBlock}>
                <View style={styles.progressText}>
                  <Text style={styles.progressLabel}>
                    {phase === 'verifying' ? 'VERIFYING INTEGRITY...' : 'DOWNLOADING UPDATE...'}
                  </Text>
                  <Text style={styles.progressValue}>{Math.round(share * 100)}%</Text>
                </View>
                <View style={styles.track}>
                  <View style={[styles.fill, { width: `${Math.max(2, share * 100)}%` }]} />
                </View>
                {total > 0 ? (
                  <Text style={styles.hint}>
                    {(bytes.written / MB).toFixed(1)} / {(total / MB).toFixed(0)} MB
                  </Text>
                ) : null}
              </View>
            )}

            {phase === 'installing' && (
              <View style={styles.progressBlock}>
                <Text style={styles.progressLabel}>Verified! Opening Android installer...</Text>
                <Text style={styles.hint}>If prompted, allow AeroFighter to install unknown apps, then tap Install.</Text>
              </View>
            )}

            {phase === 'error' && (
              <View style={styles.progressBlock}>
                <Text style={styles.errorText}>Update failed to download.</Text>
                {error ? <Text style={styles.hint} numberOfLines={3}>{error}</Text> : null}
              </View>
            )}

            <View style={styles.buttons}>
              {phase === 'installing' ? (
                <>
                  <Pressable onPress={openInstallUnknownAppsSettings} style={({ pressed }) => [styles.btnQuiet, pressed && { opacity: 0.7 }]}>
                    <Text style={styles.btnQuietText}>ALLOW INSTALLS</Text>
                  </Pressable>
                  <Pressable onPress={close} style={({ pressed }) => [styles.btnPrimary, pressed && { opacity: 0.8 }]}>
                    <Text style={styles.btnPrimaryText}>DONE</Text>
                  </Pressable>
                </>
              ) : phase === 'downloading' || phase === 'verifying' ? null : (
                <>
                  <Pressable onPress={close} style={({ pressed }) => [styles.btnQuiet, pressed && { opacity: 0.7 }]}>
                    <Text style={styles.btnQuietText}>LATER</Text>
                  </Pressable>
                  <Pressable onPress={start} style={({ pressed }) => [styles.btnPrimary, pressed && { opacity: 0.8 }]}>
                    <Text style={styles.btnPrimaryText}>{phase === 'error' ? 'TRY AGAIN' : 'UPDATE NOW'}</Text>
                  </Pressable>
                </>
              )}
            </View>
          </View>
        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(2, 6, 16, 0.86)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  card: {
    width: '100%',
    maxWidth: 400,
    backgroundColor: '#071224',
    borderRadius: 18,
    borderWidth: 1.5,
    borderColor: theme.cyan,
    overflow: 'hidden',
  },
  banner: {
    height: 120,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#0b1e3b',
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(0, 229, 255, 0.25)',
  },
  halo: {
    position: 'absolute',
    width: 110,
    height: 110,
    borderRadius: 55,
    backgroundColor: theme.cyan,
  },
  icon: { width: 68, height: 68, borderRadius: 16 },
  chip: {
    position: 'absolute',
    top: 10,
    left: 12,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    backgroundColor: 'rgba(0, 229, 255, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(0, 229, 255, 0.4)',
  },
  chipText: { color: theme.cyan, fontSize: 9, fontWeight: '900', letterSpacing: 1 },
  body: { padding: 18 },
  title: { color: '#ffffff', fontSize: 20, fontWeight: '900', letterSpacing: 0.5 },
  versions: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4 },
  versionOld: { color: '#94a3b8', fontSize: 12, fontWeight: '700' },
  arrow: { color: '#64748b', fontSize: 12, fontWeight: '900' },
  versionNew: { color: theme.accent, fontSize: 13, fontWeight: '900' },
  size: { color: '#94a3b8', fontSize: 12, fontWeight: '700' },
  notes: { marginTop: 12, gap: 4 },
  noteText: { color: '#cbd5e1', fontSize: 12, lineHeight: 17 },
  progressBlock: { marginTop: 14, gap: 8 },
  progressText: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
  progressLabel: { color: '#ffffff', fontSize: 12, fontWeight: '800', letterSpacing: 0.5 },
  progressValue: { color: theme.cyan, fontSize: 16, fontWeight: '900' },
  track: { height: 8, borderRadius: 4, backgroundColor: 'rgba(255,255,255,0.1)', overflow: 'hidden' },
  fill: { height: 8, borderRadius: 4, backgroundColor: theme.cyan },
  hint: { color: '#94a3b8', fontSize: 11, lineHeight: 16 },
  errorText: { color: theme.danger, fontSize: 13, fontWeight: '800' },
  buttons: { flexDirection: 'row', gap: 10, marginTop: 18 },
  btnQuiet: {
    flex: 1,
    paddingVertical: 11,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.15)',
    alignItems: 'center',
  },
  btnQuietText: { color: '#cbd5e1', fontSize: 12, fontWeight: '900', letterSpacing: 0.8 },
  btnPrimary: {
    flex: 1,
    paddingVertical: 11,
    borderRadius: 10,
    backgroundColor: theme.accent,
    alignItems: 'center',
  },
  btnPrimaryText: { color: '#040d1a', fontSize: 12, fontWeight: '900', letterSpacing: 0.8 },
});
