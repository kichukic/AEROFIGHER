import { Modal, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Controls } from '../game/Controls';
import { playSfx } from '../game/audio';
import { installedVersionName } from '../api/updates';
import { resetControlsLayout, setBotDifficulty, setControlsOpacity, setOrientation, setStickMode, toggleSound, toggleVibration, useApp } from '../store/app';
import { DIFFICULTY_OPTIONS } from './common';
import { theme } from './ui';

interface SettingsModalProps {
  visible: boolean;
  onClose: () => void;
  onOpenControlsEditor: () => void;
  onOpenGuide?: () => void;
  onCheckUpdate?: () => void;
}

const OPACITY_STEPS = [0.4, 0.6, 0.8, 1];

export function SettingsModal({
  visible,
  onClose,
  onOpenControlsEditor,
  onOpenGuide,
  onCheckUpdate,
}: SettingsModalProps) {
  const sound = useApp((s) => s.sound);
  const vibration = useApp((s) => s.vibration);
  const orientation = useApp((s) => s.orientation);
  const botDifficulty = useApp((s) => s.botDifficulty);
  const isLandscape = orientation === 'landscape';
  const controlOpacity = useApp((s) => s.controlPrefs.opacity);
  const stickMode = useApp((s) => s.controlPrefs.stickMode);

  const switchOrientation = (target: 'portrait' | 'landscape') => {
    if (sound && target !== orientation) playSfx('special', 0.4);
    setOrientation(target);
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View style={styles.card}>
          <View style={styles.header}>
            <View>
              <Text style={styles.title}>⚙ SETTINGS</Text>
              <Text style={styles.subtitle}>AUDIO · DISPLAY · CONTROLS · v{installedVersionName()}</Text>
            </View>
            <Pressable onPress={onClose} hitSlop={10} style={styles.closeBtn}>
              <Text style={styles.closeText}>[X]</Text>
            </Pressable>
          </View>

          <ScrollView style={styles.scroll} showsVerticalScrollIndicator={false}>
          {/* Audio & Haptics */}
          <Text style={styles.sectionLabel}>AUDIO & HAPTICS</Text>
          <View style={styles.row}>
            <Pressable
              onPress={toggleSound}
              style={({ pressed }) => [styles.toggleBtn, sound ? styles.activeGold : styles.inactive, pressed && { opacity: 0.75 }]}
            >
              <Text style={[styles.toggleText, sound && { color: theme.accent }]}>
                🔊 SFX {sound ? 'ON' : 'OFF'}
              </Text>
            </Pressable>
            <Pressable
              onPress={toggleVibration}
              style={({ pressed }) => [styles.toggleBtn, vibration ? styles.activeCyan : styles.inactive, pressed && { opacity: 0.75 }]}
            >
              <Text style={[styles.toggleText, vibration && { color: theme.cyan }]}>
                📳 VIBRATION {vibration ? 'ON' : 'OFF'}
              </Text>
            </Pressable>
          </View>

          {/* Screen Orientation */}
          <Text style={styles.sectionLabel}>SCREEN ORIENTATION</Text>
          <View style={styles.row}>
            <Pressable
              onPress={() => switchOrientation('portrait')}
              style={({ pressed }) => [styles.toggleBtn, !isLandscape ? styles.activeGold : styles.inactive, pressed && { opacity: 0.75 }]}
            >
              <Text style={[styles.toggleText, !isLandscape && { color: theme.accent }]}>
                📱 PORTRAIT {!isLandscape ? '●' : ''}
              </Text>
            </Pressable>
            <Pressable
              onPress={() => switchOrientation('landscape')}
              style={({ pressed }) => [styles.toggleBtn, isLandscape ? styles.activeCyan : styles.inactive, pressed && { opacity: 0.75 }]}
            >
              <Text style={[styles.toggleText, isLandscape && { color: theme.cyan }]}>
                🔄 LANDSCAPE {isLandscape ? '●' : ''}
              </Text>
            </Pressable>
          </View>

          {/* Default Bot Level */}
          <Text style={styles.sectionLabel}>DEFAULT BOT LEVEL</Text>
          <View style={styles.row}>
            {DIFFICULTY_OPTIONS.map((opt) => {
              const active = botDifficulty === opt.value;
              return (
                <Pressable
                  key={opt.value}
                  onPress={() => {
                    if (sound && !active) playSfx('pickup', 0.4);
                    setBotDifficulty(opt.value);
                  }}
                  style={({ pressed }) => [styles.toggleBtn, active ? styles.activeGold : styles.inactive, pressed && { opacity: 0.75 }]}
                >
                  <Text style={[styles.toggleText, active && { color: theme.accent }]}>{opt.label}</Text>
                </Pressable>
              );
            })}
          </View>

          {/* Controls Layout */}
          <Text style={styles.sectionLabel}>CONTROLS LAYOUT ({orientation.toUpperCase()})</Text>
          <Text style={styles.hint}>Move and resize the joystick and every button. Tap one to select it, drag to move, use − / + to resize. Portrait and landscape are saved separately.</Text>
          <View style={styles.row}>
            <Pressable
              onPress={() => {
                onClose();
                onOpenControlsEditor();
              }}
              style={({ pressed }) => [styles.primaryBtn, { flex: 2 }, pressed && { opacity: 0.8 }]}
            >
              <Text style={styles.primaryBtnText}>🎛 REARRANGE BUTTONS</Text>
            </Pressable>
            <Pressable
              onPress={() => resetControlsLayout(orientation)}
              style={({ pressed }) => [styles.toggleBtn, styles.inactive, { flex: 1 }, pressed && { opacity: 0.75 }]}
            >
              <Text style={styles.toggleText}>RESET</Text>
            </Pressable>
          </View>

          {/* Joystick style */}
          <Text style={styles.sectionLabel}>JOYSTICK</Text>
          <View style={styles.row}>
            <Pressable
              onPress={() => setStickMode('floating')}
              style={({ pressed }) => [styles.toggleBtn, stickMode === 'floating' ? styles.activeCyan : styles.inactive, pressed && { opacity: 0.75 }]}
            >
              <Text style={[styles.toggleText, stickMode === 'floating' && { color: theme.cyan }]}>FLOATING</Text>
              <Text style={styles.optionSub}>appears under your thumb</Text>
            </Pressable>
            <Pressable
              onPress={() => setStickMode('fixed')}
              style={({ pressed }) => [styles.toggleBtn, stickMode === 'fixed' ? styles.activeGold : styles.inactive, pressed && { opacity: 0.75 }]}
            >
              <Text style={[styles.toggleText, stickMode === 'fixed' && { color: theme.accent }]}>FIXED</Text>
              <Text style={styles.optionSub}>stays where you put it</Text>
            </Pressable>
          </View>

          {/* Control opacity */}
          <Text style={styles.sectionLabel}>BUTTON OPACITY</Text>
          <View style={styles.row}>
            {OPACITY_STEPS.map((v) => {
              const active = Math.abs(controlOpacity - v) < 0.01;
              return (
                <Pressable
                  key={v}
                  onPress={() => setControlsOpacity(v)}
                  style={({ pressed }) => [styles.toggleBtn, active ? styles.activeCyan : styles.inactive, pressed && { opacity: 0.75 }]}
                >
                  <Text style={[styles.toggleText, active && { color: theme.cyan }]}>{Math.round(v * 100)}%</Text>
                </Pressable>
              );
            })}
          </View>

          {/* Help & Updates (home screen only) */}
          {onOpenGuide || onCheckUpdate ? (
            <Text style={styles.sectionLabel}>SYSTEM & HELP</Text>
          ) : null}
          {onOpenGuide || onCheckUpdate ? (
          <View style={styles.row}>
            {onOpenGuide ? (
            <Pressable
              onPress={() => {
                onClose();
                onOpenGuide();
              }}
              style={({ pressed }) => [styles.toggleBtn, styles.inactive, pressed && { opacity: 0.75 }]}
            >
              <Text style={styles.toggleText}>📖 HOTSPOT GUIDE</Text>
            </Pressable>
            ) : null}
            {onCheckUpdate ? (
              <Pressable
                onPress={() => {
                  onClose();
                  onCheckUpdate();
                }}
                style={({ pressed }) => [styles.toggleBtn, styles.activeCyan, pressed && { opacity: 0.75 }]}
              >
                <Text style={[styles.toggleText, { color: theme.cyan }]}>⬇ CHECK UPDATE</Text>
              </Pressable>
            ) : null}
          </View>
          ) : null}

          </ScrollView>

          <Pressable onPress={onClose} style={({ pressed }) => [styles.doneBtn, pressed && { opacity: 0.85 }]}>
            <Text style={styles.doneBtnText}>DONE</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

/** Full-screen interactive button layout editor usable directly from HomeScreen Settings. */
export function ControlsEditorModal({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { width, height } = useWindowDimensions();
  return (
    <Modal visible={visible} animationType="fade" onRequestClose={onClose}>
      <View style={styles.editorScreen}>
        <Controls
          width={width}
          height={height}
          onInput={() => {}}
          missiles={6}
          specialLabel="FLARE"
          specialCd={0}
          specialMax={10}
          autoFire={true}
          editMode={true}
          onDoneEditing={onClose}
        />
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(2, 6, 16, 0.82)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 18,
  },
  card: {
    width: '100%',
    maxWidth: 420,
    maxHeight: '96%',
    backgroundColor: '#071326',
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: 'rgba(0, 229, 255, 0.4)',
    padding: 18,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  title: {
    color: theme.accent,
    fontSize: 18,
    fontWeight: '900',
    letterSpacing: 1.2,
  },
  subtitle: {
    color: theme.dim,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1,
    marginTop: 2,
  },
  closeBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  closeText: {
    color: theme.dim,
    fontSize: 14,
    fontWeight: '900',
  },
  sectionLabel: {
    color: theme.dim,
    fontSize: 10,
    fontWeight: '900',
    letterSpacing: 1.3,
    marginTop: 10,
    marginBottom: 6,
  },
  optionSub: {
    color: theme.dim,
    fontSize: 9,
    fontWeight: '700',
    marginTop: 2,
  },
  scroll: {
    flexGrow: 0,
    flexShrink: 1,
  },
  hint: {
    color: theme.dim,
    fontSize: 10,
    lineHeight: 14,
    marginBottom: 6,
  },
  row: {
    flexDirection: 'row',
    gap: 8,
  },
  toggleBtn: {
    flex: 1,
    paddingVertical: 11,
    paddingHorizontal: 10,
    borderRadius: 10,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  inactive: {
    backgroundColor: 'rgba(255, 255, 255, 0.04)',
    borderColor: 'rgba(255, 255, 255, 0.16)',
  },
  activeGold: {
    backgroundColor: 'rgba(255, 210, 63, 0.12)',
    borderColor: theme.accent,
  },
  activeCyan: {
    backgroundColor: 'rgba(0, 229, 255, 0.12)',
    borderColor: theme.cyan,
  },
  toggleText: {
    color: '#e2e8f0',
    fontSize: 12,
    fontWeight: '900',
    letterSpacing: 0.6,
  },
  primaryBtn: {
    paddingVertical: 11,
    paddingHorizontal: 12,
    borderRadius: 10,
    backgroundColor: 'rgba(0, 229, 255, 0.16)',
    borderWidth: 1.5,
    borderColor: theme.cyan,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: {
    color: theme.cyan,
    fontSize: 12,
    fontWeight: '900',
    letterSpacing: 0.6,
  },
  doneBtn: {
    marginTop: 16,
    paddingVertical: 12,
    borderRadius: 10,
    backgroundColor: theme.accent,
    alignItems: 'center',
  },
  doneBtnText: {
    color: '#04111d',
    fontSize: 13,
    fontWeight: '900',
    letterSpacing: 1,
  },
  editorScreen: {
    flex: 1,
    backgroundColor: '#050c18',
  },
});
