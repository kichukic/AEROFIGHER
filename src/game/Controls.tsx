import { useEffect, useRef, useState } from 'react';
import { GestureResponderEvent, Image, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { Input } from '../sim/types';
import { adjustControlSize, ControlId, MAX_CONTROL_SIZE, MIN_CONTROL_SIZE, resetControlsLayout, setControlPos, useApp } from '../store/app';

const BTN_STICK_BASE = require('../../assets/btn_stick_base.png');
const BTN_STICK_KNOB = require('../../assets/btn_stick_knob.png');
const BTN_FIRE = require('../../assets/btn_fire.png');
const BTN_MISSILE = require('../../assets/btn_missile.png');
const BTN_SPECIAL_DASH = require('../../assets/btn_special_dash.png');
const BTN_SPECIAL_FLARE = require('../../assets/btn_special_flare.png');
const BTN_SPECIAL_FLAK = require('../../assets/btn_special_flak.png');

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
  lockProgress?: number; // 0..1
  editMode?: boolean;
  onDoneEditing?: () => void;
}

const CONTROL_NAMES: Record<ControlId, string> = {
  stick: 'JOYSTICK',
  fire: 'FIRE',
  missile: 'MISSILE',
  special: 'SPECIAL',
  auto: 'AUTO-FIRE',
};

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
  lockProgress = 0,
  editMode = false,
  onDoneEditing,
}: Props) {
  const isLandscape = width > height;
  const oriKey = isLandscape ? 'landscape' : 'portrait';
  const custom = useApp((s) => s.controlsLayout[oriKey]);
  const prefs = useApp((s) => s.controlPrefs);
  const sizes = prefs.sizes[oriKey];
  const k = (id: ControlId) => sizes[id] ?? 1;
  const stickR = STICK_R * k('stick');
  const knobR = 26 * k('stick');
  const fireR = FIRE.r * k('fire');
  const misR = MISSILE.r * k('missile');
  const spR = SPECIAL_R * k('special');
  const autoR = AUTO_R * k('auto');
  const fixedStick = prefs.stickMode === 'fixed';
  const [selected, setSelected] = useState<ControlId | null>(null);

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
    isLandscape ? Math.max(120, stickR + 24) : width - Math.max(105, stickR + 24),
    isLandscape ? height - Math.max(105, stickR + 24) : height - Math.max(120, stickR + 24),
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
    transform: [{ translateX: bxSv.value - stickR }, { translateY: bySv.value - stickR }],
  }));

  const knobAnimStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: kxSv.value - knobR },
      { translateY: kySv.value - knobR },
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
      const rawMag = Math.min(1, dist / stickR);
      const DEADZONE = 0.14; // Clean deadzone to prevent micro-drift
      if (rawMag > DEADZONE) {
        const norm = (rawMag - DEADZONE) / (1 - DEADZONE);
        const curvedMag = Math.pow(norm, 1.2);
        s.input = {
          aim: Math.atan2(dy, dx),
          throttle: 0.20 + 0.80 * curvedMag,
          fire: s.fireIds.size > 0,
          missile: s.missileIds.size > 0,
          special: s.specialIds.size > 0,
          afterburner: rawMag >= 0.88,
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
        { id: 'fire', c: fireC, r: fireR },
        { id: 'missile', c: misC, r: misR },
        { id: 'special', c: spC, r: spR },
        { id: 'auto', c: autoC, r: autoR },
        { id: 'stick', c: defaultBase, r: stickR },
      ];
      // Tapping empty space deselects, so size changes then apply to every control.
      setSelected(targets.find((item) => inCircle(t.pageX, t.pageY, item.c, item.r))?.id ?? null);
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
      if (inCircle(x, y, autoC, autoR)) {
        if (!s.autoToggledIds.has(id)) {
          s.autoToggledIds.add(id);
          onToggleAutoFire?.();
        }
      } else if (inCircle(x, y, fireC, fireR)) {
        s.fireIds.add(id);
      } else if (inCircle(x, y, misC, misR)) {
        s.missileIds.add(id);
      } else if (inCircle(x, y, spC, spR)) {
        s.specialIds.add(id);
      } else if (fixedStick) {
        // Fixed joystick: only grabs touches near its resting spot, and the base never moves.
        const dx = x - defaultBase.x;
        const dy = y - defaultBase.y;
        const d = Math.hypot(dx, dy);
        if (s.stickId === null && d <= stickR * 1.6) {
          s.stickId = id;
          s.base = { x: defaultBase.x, y: defaultBase.y };
          s.knob = d > stickR ? { x: defaultBase.x + (dx / d) * stickR, y: defaultBase.y + (dy / d) * stickR } : { x, y };
        }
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
        if (d > stickR) {
          s.knob = {
            x: s.base.x + (dx / d) * stickR,
            y: s.base.y + (dy / d) * stickR,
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
      if (inCircle(pt.x, pt.y, fireC, fireR)) {
        s.fireIds.add(id);
      } else {
        s.fireIds.delete(id);
      }
      if (inCircle(pt.x, pt.y, misC, misR)) {
        s.missileIds.add(id);
      } else {
        s.missileIds.delete(id);
      }
      if (inCircle(pt.x, pt.y, spC, spR)) {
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
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, { opacity: editMode ? 1 : prefs.opacity }]}>
      {/* Flight Joystick (floating or fixed) */}
      <Animated.View
        pointerEvents="none"
        style={[
          styles.base,
          {
            left: 0,
            top: 0,
            width: stickR * 2,
            height: stickR * 2,
            borderRadius: stickR,
            opacity: editMode ? 0.96 : view.active ? 0.96 : 0.68,
            borderColor: editMode ? (selected === 'stick' ? '#ffd23f' : 'rgba(255,210,63,0.7)') : 'transparent',
            borderStyle: editMode && selected !== 'stick' ? 'dashed' : 'solid',
            borderWidth: editMode ? (selected === 'stick' ? 3.5 : 2) : 0,
          },
          baseAnimStyle,
        ]}
      >
        <Image source={BTN_STICK_BASE} style={{ width: stickR * 2, height: stickR * 2 }} resizeMode="contain" />
        {!view.active ? (
          <Text style={[styles.steerLabel, { bottom: -14 }]}>{fixedStick ? 'STEER' : 'TOUCH TO STEER'}</Text>
        ) : null}
      </Animated.View>

      {/* Knob */}
      <Animated.View
        pointerEvents="none"
        style={[
          styles.knob,
          {
            left: 0,
            top: 0,
            width: knobR * 2,
            height: knobR * 2,
            borderRadius: knobR,
            opacity: view.active ? 1 : 0.85,
            borderWidth: 0,
            backgroundColor: 'transparent',
          },
          knobAnimStyle,
        ]}
      >
        <Image source={BTN_STICK_KNOB} style={{ width: knobR * 2, height: knobR * 2 }} resizeMode="contain" />
      </Animated.View>

      {/* Fire */}
      <View
        pointerEvents="none"
        style={[
          styles.spriteBtn,
          {
            width: fireR * 2,
            height: fireR * 2,
            borderRadius: fireR,
            left: fireC.x - fireR,
            top: fireC.y - fireR,
            borderColor: autoFiring ? '#ff4d4d' : 'transparent',
            borderWidth: autoFiring ? 2.5 : 0,
          },
          (view.fire || autoFiring) && styles.btnDown,
          editMode && (selected === 'fire' ? styles.editSelected : styles.editIdle),
        ]}
      >
        <Image source={BTN_FIRE} style={{ width: fireR * 2, height: fireR * 2 }} resizeMode="contain" />
        {autoFiring ? (
          <View style={[styles.badgePill, { bottom: 4, borderColor: '#ff4d4d', backgroundColor: 'rgba(120,10,15,0.85)' }]}>
            <Text style={[styles.badgeText, { color: '#ffccd5', fontSize: Math.max(7, 8 * k('fire')) }]}>TRACKING</Text>
          </View>
        ) : null}
      </View>

      {/* Auto-Fire Toggle */}
      <View
        pointerEvents="none"
        style={[
          styles.btn,
          styles.autoBtn,
          {
            width: autoR * 2,
            height: autoR * 2,
            borderRadius: autoR,
            left: autoC.x - autoR,
            top: autoC.y - autoR,
            borderColor: autoFiring ? '#ff4d4d' : autoFire ? '#00f5d4' : 'rgba(255,255,255,0.3)',
            backgroundColor: autoFiring ? 'rgba(255,77,77,0.35)' : autoFire ? 'rgba(0,245,212,0.22)' : 'rgba(10,25,45,0.6)',
          },
          editMode && (selected === 'auto' ? styles.editSelected : styles.editIdle),
        ]}
      >
        <Text style={[styles.btnTextSmall, { fontSize: 10 * k('auto'), fontWeight: '900', color: autoFiring ? '#ff4d4d' : autoFire ? '#00f5d4' : 'rgba(255,255,255,0.45)' }]}>
          {autoFiring ? 'TARGET' : 'AUTO'}
        </Text>
        <Text style={[styles.btnTextSmall, { fontSize: 8 * k('auto'), color: autoFiring ? '#ffb703' : autoFire ? '#00f5d4' : 'rgba(255,255,255,0.35)' }]}>
          {autoFiring ? 'ENGAGED' : autoFire ? 'ON' : 'OFF'}
        </Text>
      </View>

      {/* Missile */}
      <View
        pointerEvents="none"
        style={[
          styles.spriteBtn,
          {
            width: misR * 2,
            height: misR * 2,
            borderRadius: misR,
            left: misC.x - misR,
            top: misC.y - misR,
            borderColor: hasMissileLock && missiles > 0 ? (lockProgress >= 1 ? '#ff3b3b' : '#00e5ff') : 'transparent',
            borderWidth: hasMissileLock && missiles > 0 ? 2.5 : 0,
          },
          view.missile && styles.btnDown,
          missiles === 0 && styles.btnEmpty,
          editMode && (selected === 'missile' ? styles.editSelected : styles.editIdle),
        ]}
      >
        <Image source={BTN_MISSILE} style={{ width: misR * 2, height: misR * 2 }} resizeMode="contain" />
        <View style={[styles.countChip, { bottom: -4, borderColor: hasMissileLock && missiles > 0 ? '#ffd23f' : '#ffb703' }]}>
          <Text style={[styles.badgeText, { fontSize: Math.max(9, 10 * k('missile')), color: hasMissileLock && missiles > 0 ? (lockProgress >= 1 ? '#ff4d4d' : '#00e5ff') : '#ffd23f' }]}>
            {hasMissileLock && missiles > 0 ? (lockProgress >= 1 ? `LOCK ${missiles}` : `${Math.round(lockProgress * 100)}%`) : missiles}
          </Text>
        </View>
      </View>

      {/* Special */}
      <View
        pointerEvents="none"
        style={[
          styles.spriteBtn,
          {
            width: spR * 2,
            height: spR * 2,
            borderRadius: spR,
            left: spC.x - spR,
            top: spC.y - spR,
            overflow: 'hidden',
          },
          view.special && styles.btnDown,
          specialCd > 0 && styles.btnEmpty,
          editMode && (selected === 'special' ? styles.editSelected : styles.editIdle),
        ]}
      >
        <Image
          source={
            specialLabel === 'FLAK'
              ? BTN_SPECIAL_FLAK
              : specialLabel === 'FLARE' || specialLabel === 'CLOAK'
                ? BTN_SPECIAL_FLARE
                : BTN_SPECIAL_DASH
          }
          style={{ width: spR * 2, height: spR * 2 }}
          resizeMode="contain"
        />
        {specialCd > 0 ? (
          <>
            <View style={[styles.cdFill, { height: `${Math.min(100, (specialCd / specialMax) * 100)}%` }]} />
            <View style={styles.cdTextWrap}>
              <Text style={[styles.btnTextSmall, { fontSize: 15 * k('special'), textShadowColor: '#000', textShadowRadius: 4 }]}>{Math.ceil(specialCd)}</Text>
            </View>
          </>
        ) : null}
      </View>
      </View>

      {editMode ? (
        <View style={styles.editBar}>
          <Text style={styles.editTitle}>TAP TO SELECT · DRAG TO MOVE</Text>
          <View style={styles.editActions}>
            <Pressable
              onPress={() => adjustControlSize(oriKey, selected, -0.1)}
              disabled={selected ? k(selected) <= MIN_CONTROL_SIZE : false}
              hitSlop={6}
              style={({ pressed }) => [styles.sizeBtn, pressed && { opacity: 0.6 }]}
            >
              <Text style={styles.sizeBtnText}>−</Text>
            </Pressable>
            <View style={styles.sizeReadout}>
              <Text style={styles.sizeLabel}>{selected ? CONTROL_NAMES[selected] : 'ALL CONTROLS'}</Text>
              <Text style={styles.sizeValue}>{selected ? `${Math.round(k(selected) * 100)}%` : 'SIZE'}</Text>
            </View>
            <Pressable
              onPress={() => adjustControlSize(oriKey, selected, 0.1)}
              disabled={selected ? k(selected) >= MAX_CONTROL_SIZE : false}
              hitSlop={6}
              style={({ pressed }) => [styles.sizeBtn, pressed && { opacity: 0.6 }]}
            >
              <Text style={styles.sizeBtnText}>+</Text>
            </Pressable>
          </View>
          <View style={styles.editActions}>
            <Pressable
              onPress={() => {
                resetControlsLayout(oriKey);
                setSelected(null);
              }}
              style={({ pressed }) => [styles.editBtn, styles.editBtnReset, pressed && { opacity: 0.7 }]}
            >
              <Text style={styles.editBtnText}>RESET</Text>
            </Pressable>
            <Pressable
              onPress={() => {
                setSelected(null);
                onDoneEditing?.();
              }}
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
  spriteBtn: { position: 'absolute', alignItems: 'center', justifyContent: 'center', backgroundColor: 'transparent' },
  autoBtn: { backgroundColor: 'rgba(5,15,30,0.75)', borderWidth: 2.2 },
  cdFill: { position: 'absolute', left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.58)' },
  cdTextWrap: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' },
  badgePill: { position: 'absolute', paddingHorizontal: 5, paddingVertical: 1, borderRadius: 6, borderWidth: 1 },
  countChip: { position: 'absolute', paddingHorizontal: 6, paddingVertical: 1, borderRadius: 8, backgroundColor: 'rgba(5,12,24,0.9)', borderWidth: 1.2 },
  badgeText: { fontWeight: '900', letterSpacing: 0.6 },
  btnDown: { transform: [{ scale: 0.92 }] },
  btnEmpty: { opacity: 0.45 },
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
  editActions: { flexDirection: 'row', gap: 10, alignItems: 'center' },
  editBtn: { paddingHorizontal: 14, paddingVertical: 7, borderRadius: 8 },
  editBtnReset: { backgroundColor: 'rgba(255,255,255,0.12)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.25)' },
  editBtnSave: { backgroundColor: '#00f5d4' },
  editSelected: { borderColor: '#ffd23f', borderWidth: 4, borderStyle: 'solid' },
  editIdle: { borderColor: 'rgba(255,210,63,0.7)', borderStyle: 'dashed' },
  sizeBtn: {
    width: 40,
    height: 34,
    borderRadius: 8,
    backgroundColor: 'rgba(255,210,63,0.16)',
    borderWidth: 1.5,
    borderColor: '#ffd23f',
    alignItems: 'center',
    justifyContent: 'center',
  },
  sizeBtnText: { color: '#ffd23f', fontSize: 20, fontWeight: '900', lineHeight: 24 },
  sizeReadout: { minWidth: 110, alignItems: 'center', justifyContent: 'center' },
  sizeLabel: { color: '#e2e8f0', fontSize: 11, fontWeight: '900', letterSpacing: 0.8 },
  sizeValue: { color: '#ffd23f', fontSize: 13, fontWeight: '900' },
  editBtnText: { color: '#ffffff', fontSize: 11, fontWeight: '900', letterSpacing: 0.8 },
});
