import { useEffect, useRef, useState } from 'react';
import { GestureResponderEvent, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { Input } from '../sim/types';
import { ControlId, resetControlsLayout, setControlPos, useApp } from '../store/app';

const STICK_R = 65;
const FIRE = { r: 46, side: 24, bottom: 48 };
const MISSILE = { r: 34 };
const SPECIAL_R = 34;
const AUTO_R = 26;

interface Props {
  width: number;
  height: number;
  onInput: (i: Input) => void;
  missiles: number;
  specialLabel: string;
  specialCd: number; // seconds until ready
  specialMax: number;
  autoFire?: boolean;
  autoFiring?: boolean;
  onToggleAutoFire?: () => void;
  hasMissileLock?: boolean;
  editMode?: boolean;
  onDoneEditing?: () => void;
}

function clamp(v: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, v));
}

/**
 * Multi-touch controls with configurable drag-and-drop positioning per orientation.
 */
export function Controls({
  width,
  height,
  onInput,
  missiles,
  specialLabel,
  specialCd,
  specialMax,
  autoFire = true,
  autoFiring = false,
  onToggleAutoFire,
  hasMissileLock = false,
  editMode = false,
  onDoneEditing,
}: Props) {
  const isLandscape = width > height;
  const oriKey = isLandscape ? 'landscape' : 'portrait';
  const custom = useApp((s) => s.controlsLayout[oriKey]);

  const resolve = (id: ControlId, defX: number, defY: number) => {
    const saved = custom[id];
    if (!saved) return { x: defX, y: defY };
    return {
      x: clamp(saved.x * width, 36, Math.max(36, width - 36)),
      y: clamp(saved.y * height, 48, Math.max(48, height - 36)),
    };
  };

  // Default resting position when idle:
  // In landscape: Left side of screen for left thumb
  // In portrait: Right side of screen for right thumb
  const defaultBase = resolve(
    'stick',
    isLandscape ? 120 : width - 105,
    isLandscape ? height - 105 : height - 120,
  );

  const state = useRef({
    stickId: null as string | null,
    base: { x: defaultBase.x, y: defaultBase.y },
    knob: { x: defaultBase.x, y: defaultBase.y },
    fireIds: new Set<string>(),
    missileIds: new Set<string>(),
    specialIds: new Set<string>(),
    autoToggledIds: new Set<string>(),
    input: { aim: null, throttle: 0.65, fire: false, missile: false, special: false } as Input,
  });

  const bxSv = useSharedValue(defaultBase.x);
  const bySv = useSharedValue(defaultBase.y);
  const kxSv = useSharedValue(defaultBase.x);
  const kySv = useSharedValue(defaultBase.y);
  const activeSv = useSharedValue(0);

  const [view, setView] = useState<{
    active: boolean;
    fire: boolean;
    missile: boolean;
    special: boolean;
  }>({
    active: false,
    fire: false,
    missile: false,
    special: false,
  });

  const redraw = () => {
    const s = state.current;
    const isActive = s.stickId !== null;
    bxSv.value = s.base.x;
    bySv.value = s.base.y;
    kxSv.value = s.knob.x;
    kySv.value = s.knob.y;
    activeSv.value = isActive ? 1 : 0;

    const fire = s.fireIds.size > 0;
    const missile = s.missileIds.size > 0;
    const special = s.specialIds.size > 0;
    setView((prev) =>
      prev.active === isActive && prev.fire === fire && prev.missile === missile && prev.special === special
        ? prev
        : { active: isActive, fire, missile, special },
    );
  };

  const baseAnimStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: bxSv.value - STICK_R }, { translateY: bySv.value - STICK_R }],
  }));

  const knobAnimStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: kxSv.value - 26 },
      { translateY: kySv.value - 26 },
      { scale: activeSv.value ? 1.08 : 0.85 },
    ],
  }));

  // Keep joystick base anchored to new orientation default when idle
  useEffect(() => {
    if (state.current.stickId === null) {
      state.current.base = { x: defaultBase.x, y: defaultBase.y };
      state.current.knob = { x: defaultBase.x, y: defaultBase.y };
      bxSv.value = defaultBase.x;
      bySv.value = defaultBase.y;
      kxSv.value = defaultBase.x;
      kySv.value = defaultBase.y;
    }
  }, [defaultBase.x, defaultBase.y, bxSv, bySv, kxSv, kySv]);

  // Button cluster layout (respects custom dragged positions):
  const defFire = isLandscape
    ? { x: width - FIRE.side - FIRE.r - 20, y: height - FIRE.bottom - FIRE.r + 10 }
    : { x: FIRE.side + FIRE.r, y: height - FIRE.bottom - FIRE.r };
  const fireC = resolve('fire', defFire.x, defFire.y);
  const misC = resolve('missile', isLandscape ? defFire.x - 108 : defFire.x + 108, isLandscape ? defFire.y + 12 : defFire.y + 14);
  const spC = resolve('special', isLandscape ? defFire.x - 8 : defFire.x + 6, isLandscape ? defFire.y - 104 : defFire.y - 108);
  const autoC = resolve('auto', isLandscape ? defFire.x - 94 : defFire.x + 94, isLandscape ? defFire.y - 68 : defFire.y - 72);
  const inCircle = (x: number, y: number, c: { x: number; y: number }, r: number) => (x - c.x) ** 2 + (y - c.y) ** 2 <= (r + 18) ** 2;
  const dragRef = useRef<{ id: ControlId; touchId: string; offX: number; offY: number } | null>(null);

  const emit = () => {
    const s = state.current;
    if (s.stickId !== null) {
      const dx = s.knob.x - s.base.x;
      const dy = s.knob.y - s.base.y;
      const dist = Math.hypot(dx, dy);
      const rawMag = Math.min(1, dist / STICK_R);
      const DEADZONE = 0.14; // Clean deadzone to prevent micro-drift
      if (rawMag > DEADZONE) {
        const norm = (rawMag - DEADZONE) / (1 - DEADZONE);
        const curvedMag = Math.pow(norm, 1.2);
        s.input = {
          aim: Math.atan2(dy, dx),
          throttle: 0.50 + 0.45 * curvedMag,
          fire: s.fireIds.size > 0,
          missile: s.missileIds.size > 0,
          special: s.specialIds.size > 0,
        };
      } else {
        s.input = {
          aim: null,
          throttle: 0.65,
          fire: s.fireIds.size > 0,
          missile: s.missileIds.size > 0,
          special: s.specialIds.size > 0,
        };
      }
    } else {
      s.input = {
        aim: null,
        throttle: 0.65,
        fire: s.fireIds.size > 0,
        missile: s.missileIds.size > 0,
        special: s.specialIds.size > 0,
      };
    }
    onInput(s.input);
  };

  const onStart = (e: GestureResponderEvent) => {
    if (editMode) {
      const t = e.nativeEvent.changedTouches[0];
      if (!t) return;
      const targets: { id: ControlId; c: { x: number; y: number }; r: number }[] = [
        { id: 'fire', c: fireC, r: FIRE.r },
        { id: 'missile', c: misC, r: MISSILE.r },
        { id: 'special', c: spC, r: SPECIAL_R },
        { id: 'auto', c: autoC, r: AUTO_R },
        { id: 'stick', c: defaultBase, r: STICK_R },
      ];
      for (const item of targets) {
        if (inCircle(t.pageX, t.pageY, item.c, item.r)) {
          dragRef.current = {
            id: item.id,
            touchId: String(t.identifier),
            offX: item.c.x - t.pageX,
            offY: item.c.y - t.pageY,
          };
          break;
        }
      }
      return;
    }

    const s = state.current;
    const activeTouches = new Map<string, { x: number; y: number }>();
    for (const t of e.nativeEvent.touches) {
      activeTouches.set(String(t.identifier), { x: t.pageX, y: t.pageY });
    }

    // Clean up any stale stickId if that touch is no longer active
    if (s.stickId !== null && !activeTouches.has(s.stickId)) {
      s.stickId = null;
    }

    for (const t of e.nativeEvent.changedTouches) {
      const id = String(t.identifier);
      const x = t.pageX;
      const y = t.pageY;
      if (inCircle(x, y, autoC, AUTO_R)) {
        if (!s.autoToggledIds.has(id)) {
          s.autoToggledIds.add(id);
          onToggleAutoFire?.();
        }
      } else if (inCircle(x, y, fireC, FIRE.r)) {
        s.fireIds.add(id);
      } else if (inCircle(x, y, misC, MISSILE.r)) {
        s.missileIds.add(id);
      } else if (inCircle(x, y, spC, SPECIAL_R)) {
        s.specialIds.add(id);
      } else {
        // Activate joystick on the stick's side of the screen (supports custom stick placement)
        const isStickSide = defaultBase.x < width * 0.5 ? x < width * 0.62 : x > width * 0.38;
        if (isStickSide && s.stickId === null) {
          s.stickId = id;
          // Spawn base right at touch-down point and KEEP IT ANCHORED during the gesture!
          s.base = { x, y };
          s.knob = { x, y };
        }
      }
    }
    emit();
    redraw();
  };

  const onMove = (e: GestureResponderEvent) => {
    if (editMode) {
      const d = dragRef.current;
      if (!d) return;
      for (const t of e.nativeEvent.touches) {
        if (String(t.identifier) === d.touchId) {
          const nx = clamp((t.pageX + d.offX) / Math.max(1, width), 0.06, 0.94);
          const ny = clamp((t.pageY + d.offY) / Math.max(1, height), 0.12, 0.93);
          setControlPos(oriKey, d.id, nx, ny);
          break;
        }
      }
      return;
    }

    const s = state.current;
    const activeTouches = new Map<string, { x: number; y: number }>();
    for (const t of e.nativeEvent.touches) {
      activeTouches.set(String(t.identifier), { x: t.pageX, y: t.pageY });
    }

    // 1. Process stick touch
    if (s.stickId !== null) {
      const stickTouch = activeTouches.get(s.stickId);
      if (stickTouch) {
        const dx = stickTouch.x - s.base.x;
        const dy = stickTouch.y - s.base.y;
        const d = Math.hypot(dx, dy);

        // Clamped knob with firmly anchored base (NEVER slide the base!)
        // This ensures 100% predictable steering: reversing direction is instant and doesn't orbit.
        if (d > STICK_R) {
          s.knob = {
            x: s.base.x + (dx / d) * STICK_R,
            y: s.base.y + (dy / d) * STICK_R,
          };
        } else {
          s.knob = { x: stickTouch.x, y: stickTouch.y };
        }
      } else {
        // Stick touch was lifted
        s.stickId = null;
        s.base = { x: defaultBase.x, y: defaultBase.y };
        s.knob = { x: defaultBase.x, y: defaultBase.y };
      }
    }

    // 2. Synchronize non-stick touches with buttons (handles finger sliding / rolling)
    for (const [id, pt] of activeTouches.entries()) {
      if (id === s.stickId) continue;
      if (inCircle(pt.x, pt.y, fireC, FIRE.r)) {
        s.fireIds.add(id);
      } else {
        s.fireIds.delete(id);
      }
      if (inCircle(pt.x, pt.y, misC, MISSILE.r)) {
        s.missileIds.add(id);
      } else {
        s.missileIds.delete(id);
      }
      if (inCircle(pt.x, pt.y, spC, SPECIAL_R)) {
        s.specialIds.add(id);
      } else {
        s.specialIds.delete(id);
      }
    }

    // Clean up IDs of touches that are no longer on the screen
    for (const id of s.fireIds) if (!activeTouches.has(id)) s.fireIds.delete(id);
    for (const id of s.missileIds) if (!activeTouches.has(id)) s.missileIds.delete(id);
    for (const id of s.specialIds) if (!activeTouches.has(id)) s.specialIds.delete(id);

    emit();
    redraw();
  };

  const onEnd = (e: GestureResponderEvent) => {
    if (editMode) {
      dragRef.current = null;
      return;
    }
    const s = state.current;
    for (const t of e.nativeEvent.changedTouches) {
      const id = String(t.identifier);
      s.fireIds.delete(id);
      s.missileIds.delete(id);
      s.specialIds.delete(id);
      s.autoToggledIds.delete(id);
      if (id === s.stickId) {
        s.stickId = null;
        s.base = { x: defaultBase.x, y: defaultBase.y };
        s.knob = { x: defaultBase.x, y: defaultBase.y };
      }
    }

    // Comprehensive release safety check against all remaining active touches
    const remainingTouches = new Set(e.nativeEvent.touches.map((t) => String(t.identifier)));
    if (s.stickId !== null && !remainingTouches.has(s.stickId)) {
      s.stickId = null;
      s.base = { x: defaultBase.x, y: defaultBase.y };
      s.knob = { x: defaultBase.x, y: defaultBase.y };
    }
    for (const id of s.fireIds) if (!remainingTouches.has(id)) s.fireIds.delete(id);
    for (const id of s.missileIds) if (!remainingTouches.has(id)) s.missileIds.delete(id);
    for (const id of s.specialIds) if (!remainingTouches.has(id)) s.specialIds.delete(id);
    for (const id of s.autoToggledIds) if (!remainingTouches.has(id)) s.autoToggledIds.delete(id);

    if (e.nativeEvent.touches.length === 0) {
      s.fireIds.clear();
      s.missileIds.clear();
      s.specialIds.clear();
      s.autoToggledIds.clear();
      s.stickId = null;
      s.base = { x: defaultBase.x, y: defaultBase.y };
      s.knob = { x: defaultBase.x, y: defaultBase.y };
    }
    emit();
    redraw();
  };

  return (
    <View
      style={StyleSheet.absoluteFill}
      onStartShouldSetResponder={() => true}
      onMoveShouldSetResponder={() => true}
      onResponderTerminationRequest={() => false}
      onResponderGrant={onStart}
      onResponderStart={onStart}
      onResponderMove={onMove}
      onResponderRelease={onEnd}
      onResponderEnd={onEnd}
      onResponderTerminate={onEnd}
    >
      {/* Dynamic Floating Flight Joystick */}
      <Animated.View
        pointerEvents="none"
        style={[
          styles.base,
          {
            left: 0,
            top: 0,
            opacity: editMode ? 0.95 : view.active ? 1 : 0.45,
            borderColor: editMode ? '#ffd23f' : view.active ? '#4cc9f0' : 'rgba(255,255,255,0.3)',
            borderStyle: editMode ? 'dashed' : 'solid',
            backgroundColor: view.active ? 'rgba(76,201,240,0.12)' : 'rgba(0,0,0,0.22)',
          },
          baseAnimStyle,
        ]}
      >
        {/* Cardinal tick marks */}
        <View style={[styles.tick, { top: 3, left: STICK_R - 1, width: 2, height: 7 }]} />
        <View style={[styles.tick, { bottom: 3, left: STICK_R - 1, width: 2, height: 7 }]} />
        <View style={[styles.tick, { left: 3, top: STICK_R - 1, width: 7, height: 2 }]} />
        <View style={[styles.tick, { right: 3, top: STICK_R - 1, width: 7, height: 2 }]} />
        <View style={styles.centerDot} />
        {!view.active ? <Text style={styles.steerLabel}>TOUCH TO STEER</Text> : null}
      </Animated.View>

      {/* Dynamic knob */}
      <Animated.View
        pointerEvents="none"
        style={[
          styles.knob,
          {
            left: 0,
            top: 0,
            opacity: view.active ? 1 : 0.5,
            borderColor: view.active ? '#4cc9f0' : 'rgba(255,255,255,0.7)',
            backgroundColor: view.active ? 'rgba(255,255,255,0.92)' : 'rgba(255,255,255,0.55)',
          },
          knobAnimStyle,
        ]}
      >
        <View style={styles.knobInner} />
      </Animated.View>
      <View
        pointerEvents="none"
        style={[
          styles.btn,
          {
            width: FIRE.r * 2,
            height: FIRE.r * 2,
            borderRadius: FIRE.r,
            left: fireC.x - FIRE.r,
            top: fireC.y - FIRE.r,
            borderColor: autoFiring ? '#ff4d4d' : undefined,
          },
          (view.fire || autoFiring) && styles.btnDown,
        ]}
      >
        <Text style={[styles.btnText, { fontSize: 13 }]}>{autoFiring ? 'TRACKING' : 'FIRE'}</Text>
      </View>
      {/* Auto-Fire Toggle */}
      <View
        pointerEvents="none"
        style={[
          styles.btn,
          styles.autoBtn,
          {
            width: AUTO_R * 2,
            height: AUTO_R * 2,
            borderRadius: AUTO_R,
            left: autoC.x - AUTO_R,
            top: autoC.y - AUTO_R,
            borderColor: autoFiring ? '#ff4d4d' : autoFire ? '#00f5d4' : 'rgba(255,255,255,0.3)',
            backgroundColor: autoFiring ? 'rgba(255,77,77,0.35)' : autoFire ? 'rgba(0,245,212,0.22)' : 'rgba(10,25,45,0.6)',
          },
        ]}
      >
        <Text style={[styles.btnTextSmall, { fontSize: 10, fontWeight: '900', color: autoFiring ? '#ff4d4d' : autoFire ? '#00f5d4' : 'rgba(255,255,255,0.45)' }]}>
          {autoFiring ? 'TARGET' : 'AUTO'}
        </Text>
        <Text style={[styles.btnTextSmall, { fontSize: 8, color: autoFiring ? '#ffb703' : autoFire ? '#00f5d4' : 'rgba(255,255,255,0.35)' }]}>
          {autoFiring ? 'ENGAGED' : autoFire ? 'ON' : 'OFF'}
        </Text>
      </View>
      <View
        pointerEvents="none"
        style={[
          styles.btn, styles.missileBtn,
          {
            width: MISSILE.r * 2,
            height: MISSILE.r * 2,
            borderRadius: MISSILE.r,
            left: misC.x - MISSILE.r,
            top: misC.y - MISSILE.r,
            borderColor: hasMissileLock && missiles > 0 ? '#ff3b3b' : undefined,
            backgroundColor: hasMissileLock && missiles > 0 ? 'rgba(255,59,59,0.35)' : undefined,
          },
          view.missile && styles.btnDown, missiles === 0 && styles.btnEmpty,
        ]}
      >
        <Text style={[styles.btnTextSmall, hasMissileLock && missiles > 0 ? { color: '#ffb703', fontWeight: '900' } : null]}>
          {hasMissileLock && missiles > 0 ? 'LOCK' : 'MISSILE'}
        </Text>
        <Text style={styles.btnTextSmall}>{missiles}</Text>
      </View>
      <View
        pointerEvents="none"
        style={[
          styles.btn, styles.specialBtn,
          { width: SPECIAL_R * 2, height: SPECIAL_R * 2, borderRadius: SPECIAL_R, left: spC.x - SPECIAL_R, top: spC.y - SPECIAL_R },
          view.special && styles.btnDown, specialCd > 0 && styles.btnEmpty,
        ]}
      >
        {specialCd > 0 ? (
          <View style={[styles.cdFill, { height: `${Math.min(100, (specialCd / specialMax) * 100)}%` }]} />
        ) : null}
        <Text style={styles.btnTextSmall}>
          {specialLabel}
        </Text>
        {specialCd > 0 ? <Text style={styles.btnTextSmall}>{Math.ceil(specialCd)}</Text> : null}
      </View>

      {editMode ? (
        <View style={styles.editBar}>
          <Text style={styles.editTitle}>DRAG BUTTONS OR JOYSTICK ANYWHERE</Text>
          <View style={styles.editActions}>
            <Pressable
              onPress={() => resetControlsLayout(oriKey)}
              style={({ pressed }) => [styles.editBtn, styles.editBtnReset, pressed && { opacity: 0.7 }]}
            >
              <Text style={styles.editBtnText}>RESET</Text>
            </Pressable>
            <Pressable
              onPress={onDoneEditing}
              style={({ pressed }) => [styles.editBtn, styles.editBtnSave, pressed && { opacity: 0.8 }]}
            >
              <Text style={[styles.editBtnText, { color: '#040d1a' }]}>SAVE & DONE</Text>
            </Pressable>
          </View>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  base: {
    position: 'absolute',
    width: STICK_R * 2,
    height: STICK_R * 2,
    borderRadius: STICK_R,
    borderWidth: 2.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tick: {
    position: 'absolute',
    backgroundColor: 'rgba(255,255,255,0.45)',
    borderRadius: 1,
  },
  centerDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: 'rgba(255,255,255,0.3)',
  },
  steerLabel: {
    position: 'absolute',
    bottom: STICK_R - 22,
    color: 'rgba(255,255,255,0.35)',
    fontWeight: '800',
    fontSize: 10,
    letterSpacing: 1.5,
  },
  knob: {
    position: 'absolute',
    width: 52,
    height: 52,
    borderRadius: 26,
    borderWidth: 2.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  knobInner: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: '#00e5ff',
    opacity: 0.9,
  },
  btn: { position: 'absolute', alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(230,57,70,0.65)', borderWidth: 2.5, borderColor: 'rgba(0,229,255,0.6)' },
  autoBtn: { backgroundColor: 'rgba(5,15,30,0.75)', borderWidth: 2.2 },
  missileBtn: { backgroundColor: 'rgba(255,170,0,0.65)', borderColor: 'rgba(255,210,63,0.7)' },
  specialBtn: { backgroundColor: 'rgba(0,229,255,0.65)', borderColor: 'rgba(0,245,212,0.8)', overflow: 'hidden' },
  cdFill: { position: 'absolute', left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.45)' },
  btnDown: { transform: [{ scale: 0.92 }], backgroundColor: 'rgba(255,255,255,0.55)' },
  btnEmpty: { opacity: 0.4 },
  btnText: { color: 'white', fontWeight: '900', fontSize: 16 },
  btnTextSmall: { color: 'white', fontWeight: '900', fontSize: 12 },
  editBar: {
    position: 'absolute',
    top: 16,
    alignSelf: 'center',
    backgroundColor: 'rgba(7, 18, 36, 0.94)',
    borderWidth: 1.5,
    borderColor: '#ffd23f',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    alignItems: 'center',
    gap: 8,
  },
  editTitle: { color: '#ffd23f', fontSize: 11, fontWeight: '900', letterSpacing: 1 },
  editActions: { flexDirection: 'row', gap: 10 },
  editBtn: { paddingHorizontal: 14, paddingVertical: 7, borderRadius: 8 },
  editBtnReset: { backgroundColor: 'rgba(255,255,255,0.12)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.25)' },
  editBtnSave: { backgroundColor: '#00f5d4' },
  editBtnText: { color: '#ffffff', fontSize: 11, fontWeight: '900', letterSpacing: 0.8 },
});
