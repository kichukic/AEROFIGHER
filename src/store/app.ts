import { create } from 'zustand';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as ScreenOrientation from 'expo-screen-orientation';
import { HostServer } from '../net/hostServer';
import { ClientConnection } from '../net/client';
import { LobbyState } from '../net/protocol';
import { GameSession, LocalSession, RemoteSession } from '../game/session';
import { configFor, standings } from '../sim/world';
import { createDefaultPilotProfile, PilotProfile, sanitizePilotProfile } from '../sim/pilotMemory';
import { PLANE_TYPES } from '../sim/planes';
import { BotDifficulty, GameMode, MapId, MatchConfig, Plane, PlaneType, PlayerSlot } from '../sim/types';
import { DEFAULT_PROGRESSION, loadProgression, Progression } from './progression';

export type ControlId = 'stick' | 'fire' | 'missile' | 'special' | 'auto';
export type ControlsLayout = Partial<Record<ControlId, { x: number; y: number }>>;
const CONTROLS_KEY = 'aerofighter-controls-v1';
const CONTROL_PREFS_KEY = 'aerofighter-control-prefs-v1';
export type StickMode = 'floating' | 'fixed';
export type ControlSizes = Partial<Record<ControlId, number>>;
export interface ControlPrefs {
  /** Per-orientation size multiplier for each control (1 = default). */
  sizes: { portrait: ControlSizes; landscape: ControlSizes };
  /** Opacity of the on-screen controls during play (0.25..1). */
  opacity: number;
  /** Floating: joystick appears where the thumb lands. Fixed: joystick stays put. */
  stickMode: StickMode;
}
export const CONTROL_IDS: ControlId[] = ['stick', 'fire', 'missile', 'special', 'auto'];
export const MIN_CONTROL_SIZE = 0.6;
export const MAX_CONTROL_SIZE = 1.8;
export const MIN_CONTROL_OPACITY = 0.25;
const DEFAULT_CONTROL_PREFS: ControlPrefs = { sizes: { portrait: {}, landscape: {} }, opacity: 1, stickMode: 'floating' };
const SETTINGS_KEY = 'aerofighter-settings-v1';
const PILOT_DNA_KEY = 'aerofighter-pilot-dna-v1';

export type Screen = 'home' | 'solo' | 'hostLobby' | 'join' | 'clientLobby' | 'game' | 'results';

export interface Results {
  kind: 'solo' | 'host' | 'client';
  mode: GameMode;
  myId: string;
  planes: Plane[];
  teamScores: [number, number];
  winner: string | null;
  winnerTeam: number | null;
}

interface AppState {
  screen: Screen;
  playerName: string;
  planeType: PlaneType;
  host: HostServer | null;
  client: ClientConnection | null;
  lobby: LobbyState | null;
  session: GameSession | null;
  results: Results | null;
  error: string | null;
  sound: boolean;
  vibration: boolean;
  orientation: 'portrait' | 'landscape';
  botDifficulty: BotDifficulty;
  controlsLayout: { portrait: ControlsLayout; landscape: ControlsLayout };
  controlPrefs: ControlPrefs;
  progression: Progression;
  pilotProfile: PilotProfile;
}

export const useApp = create<AppState>(() => ({
  screen: 'home',
  playerName: 'Pilot' + Math.floor(Math.random() * 900 + 100),
  planeType: 'fighter',
  host: null,
  client: null,
  lobby: null,
  session: null,
  results: null,
  error: null,
  sound: true,
  vibration: true,
  orientation: 'portrait',
  botDifficulty: 'medium',
  controlsLayout: { portrait: {}, landscape: {} },
  controlPrefs: DEFAULT_CONTROL_PREFS,
  progression: DEFAULT_PROGRESSION,
  pilotProfile: createDefaultPilotProfile(),
}));

const set = useApp.setState;
const get = useApp.getState;

export const go = (screen: Screen) => set({ screen, error: null });
export const setName = (playerName: string) => set({ playerName: playerName.slice(0, 16) });
export const setPlaneType = (planeType: PlaneType) => {
  const { progression } = get();
  if (!progression.unlockedPlanes.includes(planeType)) return;
  set({ planeType });
};
export const setProgression = (progression: Progression) => {
  const curPlane = get().planeType;
  set({
    progression,
    planeType: progression.unlockedPlanes.includes(curPlane) ? curPlane : 'fighter',
  });
};
export async function refreshProgression() {
  const p = await loadProgression();
  setProgression(p);
  return p;
}
function saveSettings() {
  const { sound, vibration, orientation, botDifficulty } = get();
  AsyncStorage.setItem(SETTINGS_KEY, JSON.stringify({ sound, vibration, orientation, botDifficulty })).catch(() => {});
}

/** Restores saved audio/haptics/orientation settings. Call once at startup, before locking orientation. */
export async function loadSettings() {
  refreshProgression().catch(() => {});
  try {
    const [raw, rawDna] = await Promise.all([AsyncStorage.getItem(SETTINGS_KEY), AsyncStorage.getItem(PILOT_DNA_KEY)]);
    const dnaPatch = rawDna ? { pilotProfile: sanitizePilotProfile(JSON.parse(rawDna)) } : {};
    if (!raw) {
      if (rawDna) set(dnaPatch);
      return;
    }
    const parsed = JSON.parse(raw) as { sound?: unknown; vibration?: unknown; orientation?: unknown; botDifficulty?: unknown };
    set({
      ...dnaPatch,
      ...(typeof parsed.sound === 'boolean' ? { sound: parsed.sound } : {}),
      ...(typeof parsed.vibration === 'boolean' ? { vibration: parsed.vibration } : {}),
      ...(parsed.orientation === 'portrait' || parsed.orientation === 'landscape' ? { orientation: parsed.orientation } : {}),
      ...(parsed.botDifficulty === 'easy' || parsed.botDifficulty === 'medium' || parsed.botDifficulty === 'hard' || parsed.botDifficulty === 'elite'
        ? { botDifficulty: parsed.botDifficulty }
        : {}),
    });
  } catch {
    // ignore corrupt storage
  }
}

function saveLearnedPilot(next: PilotProfile) {
  set({ pilotProfile: next });
  AsyncStorage.setItem(PILOT_DNA_KEY, JSON.stringify(next)).catch(() => {});
}

export const toggleSound = () => {
  set((s) => ({ sound: !s.sound }));
  saveSettings();
};
export const toggleVibration = () => {
  set((s) => ({ vibration: !s.vibration }));
  saveSettings();
};
export const setOrientation = async (orientation: 'portrait' | 'landscape') => {
  set({ orientation });
  saveSettings();
  try {
    if (orientation === 'landscape') {
      // LANDSCAPE_RIGHT (value 7) maps to ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE on Android,
      // which forces immediate rotation to landscape even if device auto-rotate is off or held upright.
      await ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE_RIGHT);
    } else {
      // PORTRAIT_UP (value 3) maps to ActivityInfo.SCREEN_ORIENTATION_PORTRAIT on Android,
      // which forces immediate rotation to portrait.
      await ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP);
    }
  } catch (err) {
    console.warn('Orientation change error:', err);
  }
};
export const toggleOrientation = async () => {
  const next = get().orientation === 'portrait' ? 'landscape' : 'portrait';
  await setOrientation(next);
};
export const clearError = () => set({ error: null });
export const setBotDifficulty = (botDifficulty: BotDifficulty) => {
  set({ botDifficulty });
  saveSettings();
};

export async function loadControlsLayout() {
  try {
    const rawPrefs = await AsyncStorage.getItem(CONTROL_PREFS_KEY);
    if (rawPrefs) {
      const p = JSON.parse(rawPrefs) as Partial<ControlPrefs>;
      set({
        controlPrefs: {
          sizes: { portrait: p.sizes?.portrait ?? {}, landscape: p.sizes?.landscape ?? {} },
          opacity: typeof p.opacity === 'number' ? Math.min(1, Math.max(MIN_CONTROL_OPACITY, p.opacity)) : 1,
          stickMode: p.stickMode === 'fixed' ? 'fixed' : 'floating',
        },
      });
    }
  } catch {
    // ignore corrupt storage
  }
  try {
    const raw = await AsyncStorage.getItem(CONTROLS_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as { portrait?: ControlsLayout; landscape?: ControlsLayout };
    set({
      controlsLayout: {
        portrait: parsed.portrait ?? {},
        landscape: parsed.landscape ?? {},
      },
    });
  } catch {
    // ignore corrupt storage
  }
}

export function setControlPos(ori: 'portrait' | 'landscape', id: ControlId, x: number, y: number) {
  const prev = get().controlsLayout;
  const next = {
    ...prev,
    [ori]: { ...prev[ori], [id]: { x, y } },
  };
  set({ controlsLayout: next });
  AsyncStorage.setItem(CONTROLS_KEY, JSON.stringify(next)).catch(() => {});
}

function setControlPrefs(next: ControlPrefs) {
  set({ controlPrefs: next });
  AsyncStorage.setItem(CONTROL_PREFS_KEY, JSON.stringify(next)).catch(() => {});
}

/** Grows/shrinks one control, or every control when `id` is null. */
export function adjustControlSize(ori: 'portrait' | 'landscape', id: ControlId | null, delta: number) {
  const prefs = get().controlPrefs;
  const sizes = { ...prefs.sizes[ori] };
  for (const c of id ? [id] : CONTROL_IDS) {
    const cur = sizes[c] ?? 1;
    sizes[c] = Math.round(Math.min(MAX_CONTROL_SIZE, Math.max(MIN_CONTROL_SIZE, cur + delta)) * 10) / 10;
  }
  setControlPrefs({ ...prefs, sizes: { ...prefs.sizes, [ori]: sizes } });
}

export function setControlsOpacity(opacity: number) {
  const v = Math.round(Math.min(1, Math.max(MIN_CONTROL_OPACITY, opacity)) * 100) / 100;
  setControlPrefs({ ...get().controlPrefs, opacity: v });
}

export function setStickMode(stickMode: StickMode) {
  setControlPrefs({ ...get().controlPrefs, stickMode });
}

/** Restores default positions and sizes for one orientation. */
export function resetControlsLayout(ori: 'portrait' | 'landscape') {
  const prev = get().controlsLayout;
  const next = { ...prev, [ori]: {} };
  set({ controlsLayout: next });
  AsyncStorage.setItem(CONTROLS_KEY, JSON.stringify(next)).catch(() => {});
  const prefs = get().controlPrefs;
  setControlPrefs({ ...prefs, sizes: { ...prefs.sizes, [ori]: {} } });
}

const newSeed = () => Math.floor(Math.random() * 2 ** 31);

// ---------- Solo ----------
export interface SoloOptions {
  mode: GameMode;
  map: MapId;
  bots: number;
  timeLimit: number;
  killLimit: number;
  captureLimit: number;
  difficulty?: BotDifficulty;
}

let lastSolo: SoloOptions | null = null;

export function startSolo(opts: SoloOptions) {
  lastSolo = opts;
  const { playerName, planeType, botDifficulty, pilotProfile } = get();
  const config: MatchConfig = configFor(opts.mode, opts.map, {
    timeLimit: opts.timeLimit,
    killLimit: opts.killLimit,
    captureLimit: opts.captureLimit,
    botDifficulty: opts.difficulty ?? botDifficulty,
  });
  const slots: PlayerSlot[] = [{ id: 'me', name: playerName, team: 0, type: planeType, isBot: false }];
  const types: PlaneType[] = PLANE_TYPES;
  const names = ['Viper', 'Falcon', 'Ghost', 'Raptor', 'Hawk', 'Talon', 'Blaze'];
  for (let i = 0; i < opts.bots; i++) {
    const t0 = slots.filter((s) => s.team === 0).length;
    const t1 = slots.filter((s) => s.team === 1).length;
    slots.push({ id: 'bot' + i, name: 'Bot ' + names[i % names.length], team: t0 <= t1 ? 0 : 1, type: types[i % types.length], isBot: true });
  }
  set({
    session: new LocalSession('me', config, slots, newSeed(), null, pilotProfile, saveLearnedPilot),
    screen: 'game',
    results: null,
  });
}

// ---------- Host ----------
export async function hostGame() {
  const { playerName, planeType, botDifficulty } = get();
  const host = new HostServer(playerName, planeType);
  host.setConfig({ botDifficulty });
  host.setListener({
    onLobby: (lobby) => set({ lobby }),
    onError: (msg) => set({ error: msg }),
  });
  try {
    await host.start();
  } catch (e) {
    host.stop();
    set({ error: 'Could not start host: ' + String((e as Error)?.message ?? e) });
    return;
  }
  set({ host, lobby: { ...host.lobby, players: [...host.lobby.players] }, screen: 'hostLobby' });
}

export function hostStartMatch() {
  const { host, pilotProfile } = get();
  if (!host) return;
  const seed = newSeed();
  const slots = host.startMatch(seed);
  set({
    session: new LocalSession('host', host.lobby.config, slots, seed, host, pilotProfile, saveLearnedPilot),
    screen: 'game',
    results: null,
  });
}

// ---------- Client ----------
export async function joinGame(ip: string, port?: number) {
  const { playerName } = get();
  const client = new ClientConnection();
  client.setListener({
    onLobby: (lobby) => set({ lobby }),
    onStart: (config, slots, seed) => {
      // A rematch can arrive while we're still showing the end of the last match.
      get().session?.dispose();
      set({ session: new RemoteSession(client.id, config, slots, seed, client), screen: 'game', results: null });
    },
    onSnap: (s, e) => {
      const sess = get().session;
      if (sess instanceof RemoteSession) sess.onSnap(s, e);
    },
    onClosed: (reason) => {
      get().session?.dispose();
      set({ client: null, session: null, lobby: null, screen: 'home', error: reason });
    },
  });
  await client.connect(ip.trim(), playerName, port);
  set({ client, lobby: client.lobby, screen: 'clientLobby' });
}

export function clientSetup(s: { team?: number; type?: PlaneType; ready?: boolean }) {
  get().client?.send({ t: 'setup', ...s });
  if (s.type) set({ planeType: s.type });
}

// ---------- Match flow ----------
export function finishMatch() {
  const { session } = get();
  if (!session) return;
  const w = session.world;
  const results: Results = {
    kind: session.kind,
    mode: w.config.mode,
    myId: session.myId,
    planes: standings(w).map((p) => ({ ...p })),
    teamScores: [...w.teamScores] as [number, number],
    winner: w.winner,
    winnerTeam: w.winnerTeam,
  };
  session.dispose();
  set({ session: null, results, screen: 'results' });
}

export function backToLobby() {
  const { host, client } = get();
  if (host) {
    host.endMatch();
    set({ screen: 'hostLobby' });
  } else if (client) {
    set({ screen: 'clientLobby', lobby: client.lobby });
  } else {
    set({ screen: 'solo' });
  }
}

/** Instant rematch: same players and settings, new match. */
export function rematch() {
  const { host } = get();
  if (host) {
    host.rematch();
    hostStartMatch();
  } else if (lastSolo) {
    startSolo(lastSolo);
  }
}

/** Leave whatever we're in and return to the main menu. */
export function leaveToHome() {
  const { host, client, session } = get();
  session?.dispose();
  host?.stop();
  if (client) {
    client.setListener({});
    client.close();
  }
  set({ host: null, client: null, session: null, lobby: null, screen: 'home' });
}
