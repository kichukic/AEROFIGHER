import { forwardRef, memo, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, useWindowDimensions, View, Image } from 'react-native';
import { Canvas, createPicture, Picture, SkPicture } from '@shopify/react-native-skia';
import { useSharedValue } from 'react-native-reanimated';
import { useKeepAwake } from 'expo-keep-awake';
import { finishMatch, leaveToHome, useApp } from '../store/app';
import { GameEvent, IDLE_INPUT, Input } from '../sim/types';
import { SPECIALS, PLANES } from '../sim/planes';
import { Controls } from './Controls';
import { AccoladeItem, Hud, KillFeedItem } from './Hud';
import { drawFrame, FxSystem, planeColor, warmTornadoSprites } from './render';
import { warmPlaneSprite } from './planeArt';
import { warmTerrainCache } from './terrainArt';
import { MAPS } from '../sim/maps';
import { GameSession } from './session';
import { SettingsModal } from '../screens/SettingsModal';
import { startBgm, stopBgm } from './audio';
import { sendPlaytimeHeartbeat } from '../api/account';
import { Feedback, FeedbackSettings } from './feedback';
import { findAutoFireTarget, findLockTarget } from '../sim/world';

const MemoControls = memo(Controls);

interface HudHandle {
  update: (feed: KillFeedItem[], accolade: AccoladeItem | null) => void;
}

/** Isolated HUD wrapper so 10Hz HUD/feed updates never re-render GameScreen or Controls. */
const HudContainer = memo(
  forwardRef<HudHandle, { session: GameSession }>(function HudContainer({ session }, ref) {
    const [tick, setTick] = useState(0);
    const [feed, setFeed] = useState<KillFeedItem[]>([]);
    const [accolade, setAccolade] = useState<AccoladeItem | null>(null);
    useImperativeHandle(
      ref,
      () => ({
        update: (nextFeed: KillFeedItem[], nextAccolade: AccoladeItem | null) => {
          setFeed(nextFeed);
          setAccolade(nextAccolade);
          setTick((n) => (n + 1) % 1e6);
        },
      }),
      [],
    );
    return <Hud session={session} feed={feed} tick={tick} accolade={accolade} />;
  }),
);

interface GameCanvasHandle {
  setPicture: (pic: SkPicture) => void;
}

/** Isolated canvas wrapper using an opaque SurfaceView + SharedValue Picture (zero per-frame React re-renders). */
const GameCanvas = memo(
  forwardRef<GameCanvasHandle>(function GameCanvas(_props, ref) {
    const emptyPic = useMemo(() => createPicture(() => {}, { width: 1, height: 1 }), []);
    const picture = useSharedValue<SkPicture>(emptyPic);
    useImperativeHandle(
      ref,
      () => ({
        setPicture: (pic: SkPicture) => {
          picture.value = pic;
        },
      }),
      [picture],
    );
    return (
      <Canvas opaque style={StyleSheet.absoluteFill}>
        <Picture picture={picture} />
      </Canvas>
    );
  }),
);

const BTN_PAUSE = require('../../assets/btn_pause.png');

const END_DELAY = 2.5;

export function GameScreen() {
  useKeepAwake();
  const session = useApp((s) => s.session);
  const sound = useApp((s) => s.sound);
  const vibration = useApp((s) => s.vibration);
  const inputRef = useRef<Input>(IDLE_INPUT);
  const { width, height } = useWindowDimensions();
  const canvasRef = useRef<GameCanvasHandle | null>(null);
  const hudRef = useRef<HudHandle | null>(null);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [editControls, setEditControls] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [autoFire, setAutoFire] = useState(true);
  const [autoFiring, setAutoFiring] = useState(false);
  const [ctrlState, setCtrlState] = useState({
    missiles: 0,
    specialCdTenths: 0,
    hasMissileLock: false,
    lockTenths: 0,
    ended: false,
  });
  const accoladeRef = useRef<AccoladeItem | null>(null);
  const accoladeTimer = useRef<any>(null);
  const autoFireRef = useRef(true);
  const autoFiringRef = useRef(false);
  const feed = useRef<KillFeedItem[]>([]);
  const size = useRef({ width, height });
  const spectatorTarget = useRef<string | null>(null);
  useEffect(() => {
    size.current = { width, height };
  }, [width, height]);
  useEffect(() => {
    autoFireRef.current = autoFire;
  }, [autoFire]);

  // Live-mutable feedback settings so toggling sound/vibration mid-match never restarts the game loop.
  const feedbackSettings = useRef<FeedbackSettings>({ sound, vibration });
  useEffect(() => {
    feedbackSettings.current.sound = sound;
    feedbackSettings.current.vibration = vibration;
  }, [sound, vibration]);
  useEffect(() => {
    if (!session) return;
    if (sound) startBgm(0.2);
    else stopBgm();
  }, [session, sound]);

  // Track active gameplay duration (sent every 30s and flushed on match exit).
  useEffect(() => {
    if (!session) return;
    let lastFlushAt = Date.now();
    const timer = setInterval(() => {
      const now = Date.now();
      const sec = Math.round((now - lastFlushAt) / 1000);
      lastFlushAt = now;
      if (sec > 0) sendPlaytimeHeartbeat(sec).catch(() => {});
    }, 30000);
    return () => {
      clearInterval(timer);
      const sec = Math.round((Date.now() - lastFlushAt) / 1000);
      if (sec > 0) sendPlaytimeHeartbeat(sec).catch(() => {});
    };
  }, [session]);

  useEffect(() => {
    if (!session) return;
    const { config, planes } = session.world;
    warmTerrainCache(config.map, config.arenaW, config.arenaH, MAPS[config.map].palette);
    warmTornadoSprites();
    for (const p of planes) {
      warmPlaneSprite(p.type, planeColor(session.world, p, session.myId));
    }
    const fx = new FxSystem();
    const feedback = new Feedback(session, feedbackSettings.current);
    let shake = 0;
    let lastHp = -1;
    let lockTargetId: string | null = null;
    let lockProgress = 0;
    const { width: initW, height: initH } = size.current;
    const cam = {
      x: session.world.config.arenaW / 2,
      y: session.world.config.arenaH / 2,
      zoom: initW < initH ? 0.78 : 0.9,
      lockProgress: 0,
    };
    let last = performance.now();
    let raf = 0;
    let hudAcc = 0;
    let endTimer = -1;
    let time = 0;
    let running = true;

    const handleEvents = (events: GameEvent[]) => {
      if (!events.length) return;
      fx.push(events, session.myId);
      const w = session.world;
      const name = (id: string | null) => (id ? w.planes.find((p) => p.id === id)?.name ?? '?' : null);
      const teamName = (t: number) => (t === 0 ? 'BLUE' : 'RED');
      for (const e of events) {
        if (e.t === 'hit') {
          const dist = Math.hypot(e.x - cam.x, e.y - cam.y);
          if (dist < 80) {
            const impact = Math.min(18, (e.dmg ?? 10) * 0.9);
            shake = Math.max(shake, impact);
          }
        }
        if (e.t === 'explode') {
          const dist = Math.hypot(e.x - cam.x, e.y - cam.y);
          if (dist < 420) {
            const prox = 1 - dist / 420;
            const blastShake = (e.big ? 18 : 9) * prox;
            shake = Math.max(shake, blastShake);
          }
        }
        if (e.t === 'accolade' && e.id === session.myId) {
          if (accoladeTimer.current) clearTimeout(accoladeTimer.current);
          accoladeRef.current = { title: e.title, subtitle: e.subtitle, color: e.color };
          accoladeTimer.current = setTimeout(() => {
            accoladeRef.current = null;
          }, 2500);
          shake = Math.max(shake, 14);
        }
        if (e.t === 'flag' && e.action !== 'drop') {
          const who = name(e.by);
          const verb = e.action === 'take' ? 'took' : e.action === 'capture' ? 'CAPTURED' : 'returned';
          feed.current.unshift({
            key: `${time}-flag-${e.team}-${e.action}`,
            killer: null,
            victim: '',
            weapon: 'gun',
            text: who ? `⚑ ${who} ${verb} the ${teamName(e.team)} flag` : `⚑ ${teamName(e.team)} flag returned`,
            mine: e.by === session.myId,
            at: time,
          });
          feed.current = feed.current.slice(0, 5);
        }
        if (e.t !== 'kill') continue;
        feed.current.unshift({
          key: `${time}-${e.victim}`,
          killer: name(e.killer),
          victim: name(e.victim) ?? '?',
          weapon: e.weapon,
          mine: e.killer === session.myId || e.victim === session.myId,
          at: time,
        });
        feed.current = feed.current.slice(0, 5);
      }
    };

    const frame = (now: number) => {
      if (!running) return;
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      time += dt;

      // Auto-Fire target evaluation for player's plane
      const mePlane = session.world.planes.find((p) => p.id === session.myId);
      if (mePlane && mePlane.alive) {
        const autoTarget = autoFireRef.current ? findAutoFireTarget(session.world, mePlane) : null;
        const inSights = autoTarget?.inSights ?? false;
        if (inSights !== autoFiringRef.current) {
          autoFiringRef.current = inSights;
          setAutoFiring(inSights);
        }
        const shouldFire = inputRef.current.fire || inSights;
        const curInput = session.getInput();
        if (curInput.fire !== shouldFire) {
          session.setInput({ ...curInput, fire: shouldFire });
        }
      }

      const events = session.update(dt);
      handleEvents(events);
      feedback.update(dt, events, inputRef.current, cam);
      fx.update(dt, session.world.planes, session.world.clouds, session.world.time, session.world.missiles, session.world.config.map, session.world.config.arenaW, session.world.config.arenaH);

      // Look-Ahead Camera + Dynamic Speed Zoom + Missile Lock Progression
      const me = session.world.planes.find((p) => p.id === session.myId);
      const { width: vw, height: vh } = size.current;
      const baseZoom = vw < vh ? 0.78 : 0.9;
      if (me && me.alive) {
        const pose = session.pose(me);
        const st = PLANES[me.type];
        const lookAhead = Math.min(135, me.speed * 0.34);
        const targetX = Math.max(0, Math.min(session.world.config.arenaW, pose.x + Math.cos(pose.angle) * lookAhead));
        const targetY = Math.max(0, Math.min(session.world.config.arenaH, pose.y + Math.sin(pose.angle) * lookAhead));
        const k = 1 - Math.exp(-dt * 7.5);
        cam.x += (targetX - cam.x) * k;
        cam.y += (targetY - cam.y) * k;

        const speedFrac = Math.max(0, Math.min(1, (me.speed - st.minSpeed) / Math.max(1, st.maxSpeed * 1.4 - st.minSpeed)));
        const targetZoom = baseZoom * (1.04 - 0.17 * speedFrac);
        cam.zoom += (targetZoom - cam.zoom) * (1 - Math.exp(-dt * 4));

        const nextLockId = me.missiles > 0 ? findLockTarget(session.world, me) : null;
        if (nextLockId && nextLockId === lockTargetId) {
          lockProgress = Math.min(1, lockProgress + dt / 0.38);
        } else if (nextLockId) {
          lockTargetId = nextLockId;
          lockProgress = 0.18;
        } else {
          lockTargetId = null;
          lockProgress = 0;
        }
        cam.lockProgress = lockProgress;

        if (lastHp >= 0 && me.hp < lastHp - 0.5) {
          const dmg = lastHp - me.hp;
          const hpShake = dmg >= 20 ? 16 : dmg >= 10 ? 11 : 6;
          shake = Math.max(shake, hpShake);
        }
        lastHp = me.hp;
        spectatorTarget.current = null;
      } else {
        lastHp = -1;
        lockTargetId = null;
        lockProgress = 0;
        cam.lockProgress = 0;
        cam.zoom += (baseZoom - cam.zoom) * (1 - Math.exp(-dt * 4));
        // Spectator: follow an alive plane.
        let target = spectatorTarget.current ? session.world.planes.find((p) => p.id === spectatorTarget.current && p.alive) : null;
        if (!target) {
          target = session.world.planes.find((p) => p.alive && p.id !== session.myId) ?? null;
          spectatorTarget.current = target?.id ?? null;
        }
        if (target) {
          const pose = session.pose(target);
          const k = 1 - Math.exp(-dt * 6);
          cam.x += (pose.x - cam.x) * k;
          cam.y += (pose.y - cam.y) * k;
        }
      }
      shake = Math.max(0, shake - dt * 25);
      const view = shake > 0
        ? { x: cam.x + (Math.random() - 0.5) * shake * 2, y: cam.y + (Math.random() - 0.5) * shake * 2, zoom: cam.zoom, lockProgress: cam.lockProgress }
        : cam;

      canvasRef.current?.setPicture(createPicture((c) => drawFrame(c, session, fx, view, vw, vh, time), { width: vw, height: vh }));

      hudAcc += dt;
      if (hudAcc > 0.1) {
        hudAcc = 0;
        feed.current = feed.current.filter((f) => time - f.at < 6);
        hudRef.current?.update(feed.current, accoladeRef.current);

        const nextMissiles = me?.missiles ?? 0;
        const nextCdTenths = Math.ceil((me?.specialCd ?? 0) * 10);
        const nextLock = Boolean(me && me.alive && nextMissiles > 0 && lockTargetId !== null);
        const nextLockTenths = Math.round(lockProgress * 10);
        const nextEnded = session.world.ended;
        setCtrlState((prev) =>
          prev.missiles === nextMissiles &&
          prev.specialCdTenths === nextCdTenths &&
          prev.hasMissileLock === nextLock &&
          prev.lockTenths === nextLockTenths &&
          prev.ended === nextEnded
            ? prev
            : {
                missiles: nextMissiles,
                specialCdTenths: nextCdTenths,
                hasMissileLock: nextLock,
                lockTenths: nextLockTenths,
                ended: nextEnded,
              },
        );
      }

      if (session.world.ended) {
        if (endTimer < 0) endTimer = time;
        else if (time - endTimer > END_DELAY) {
          running = false;
          finishMatch();
          return;
        }
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => {
      running = false;
      stopBgm();
      cancelAnimationFrame(raf);
    };
  }, [session]);

  const onToggleAutoFire = useCallback(() => setAutoFire((v) => !v), []);
  const onDoneEditing = useCallback(() => setEditControls(false), []);
  const onControlInput = useCallback(
    (i: Input) => {
      inputRef.current = i;
      if (!session) return;
      const mePlane = session.world.planes.find((p) => p.id === session.myId);
      const autoTarget = autoFireRef.current && mePlane ? findAutoFireTarget(session.world, mePlane) : null;
      const shouldFire = i.fire || (autoTarget?.inSights ?? false);
      session.setInput({ ...i, fire: shouldFire });
    },
    [session],
  );

  if (!session) return null;
  const me = session.world.planes.find((p) => p.id === session.myId);

  return (
    <View style={{ flex: 1, backgroundColor: '#050c18' }}>
      <GameCanvas ref={canvasRef} />
      <HudContainer ref={hudRef} session={session} />
      {!ctrlState.ended ? (
        <MemoControls
          width={width}
          height={height}
          missiles={ctrlState.missiles}
          specialLabel={me ? SPECIALS[me.type].label : ''}
          specialCd={ctrlState.specialCdTenths / 10}
          specialMax={me ? SPECIALS[me.type].cooldown : 1}
          autoFire={autoFire}
          autoFiring={autoFiring}
          hasMissileLock={ctrlState.hasMissileLock}
          lockProgress={ctrlState.lockTenths / 10}
          editMode={editControls}
          onDoneEditing={onDoneEditing}
          onToggleAutoFire={onToggleAutoFire}
          onInput={onControlInput}
        />
      ) : null}
      <Pressable onPress={() => setConfirmLeave(true)} style={({ pressed }) => [styles.menuBtn, pressed && { transform: [{ scale: 0.92 }] }]} hitSlop={10}>
        <Image source={BTN_PAUSE} style={{ width: 42, height: 42 }} resizeMode="contain" />
      </Pressable>
      {confirmLeave ? (
        <View style={styles.overlay}>
          <View style={styles.dialog}>
            <Text style={styles.dialogTitle}>
              {session.kind === 'host' ? 'End the match for everyone?' : 'Leave the match?'}
            </Text>
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
              <Pressable style={[styles.dialogBtn, { backgroundColor: '#1d4170' }]} onPress={() => setConfirmLeave(false)}>
                <Text style={styles.dialogBtnText}>RESUME</Text>
              </Pressable>
              <Pressable style={[styles.dialogBtn, { backgroundColor: '#ff4d4d' }]} onPress={leaveToHome}>
                <Text style={styles.dialogBtnText}>LEAVE</Text>
              </Pressable>
            </View>
            <Pressable
              style={[styles.dialogBtn, { width: '100%', alignItems: 'center', marginTop: 10, backgroundColor: '#0c1a2e', borderWidth: 1.5, borderColor: '#00e5ff' }]}
              onPress={() => setShowSettings(true)}
            >
              <Text style={[styles.dialogBtnText, { color: '#00e5ff' }]}>{'\u2699\uFE0E'} SETTINGS</Text>
            </Pressable>
            {session.kind !== 'solo' ? <Text style={styles.dialogNote}>The game keeps running while this is open.</Text> : null}
          </View>
        </View>
      ) : null}
      <SettingsModal
        visible={showSettings}
        onClose={() => setShowSettings(false)}
        onOpenControlsEditor={() => {
          setConfirmLeave(false);
          setEditControls(true);
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  menuBtn: { position: 'absolute', top: 8, left: 8, width: 42, height: 42, alignItems: 'center', justifyContent: 'center' },
  overlay: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.5)', alignItems: 'center', justifyContent: 'center' },
  dialog: { backgroundColor: '#14304f', padding: 20, borderRadius: 16, minWidth: 300, alignItems: 'center' },
  dialogTitle: { color: 'white', fontSize: 18, fontWeight: '800' },
  dialogBtn: { paddingVertical: 10, paddingHorizontal: 22, borderRadius: 10 },
  dialogBtnText: { color: 'white', fontWeight: '900' },
  dialogNote: { color: '#9fb3c8', fontSize: 12, marginTop: 10 },
});
