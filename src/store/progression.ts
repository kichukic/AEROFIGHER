import AsyncStorage from '@react-native-async-storage/async-storage';
import { buyPlaneCloud, CloudProfile, getStoredSession, pushMatchProgress } from '../api/account';
import { PlaneType } from '../sim/types';

const KEY = 'aerofighter.progression.v1';

export interface Progression {
  xp: number;
  level: number;
  coins: number;
  medals: string[];
  unlockedPlanes: string[];
}

export const DEFAULT_PROGRESSION: Progression = {
  xp: 0,
  level: 1,
  coins: 0,
  medals: [],
  unlockedPlanes: ['fighter'],
};

export function levelForXp(xp: number): number {
  return Math.floor(Math.max(0, xp) / 1000) + 1;
}

export function xpForLevel(level: number): number {
  return Math.max(0, level - 1) * 1000;
}

// Planes unlock automatically at certain levels (or can be bought early with coins).
export const PLANE_UNLOCKS: Record<PlaneType, number> = {
  fighter: 1,
  interceptor: 2,
  bomber: 3,
  stealth: 5,
  gunship: 7,
  striker: 9,
  phantom: 11,
  valkyrie: 14,
};

export const PLANE_COIN_COSTS: Record<PlaneType, number> = {
  fighter: 0,
  interceptor: 200,
  bomber: 350,
  stealth: 600,
  gunship: 900,
  striker: 1250,
  phantom: 1750,
  valkyrie: 2500,
};

export function unlockedPlanesForLevel(level: number): string[] {
  return (Object.keys(PLANE_UNLOCKS) as PlaneType[]).filter((k) => PLANE_UNLOCKS[k] <= level);
}

export function coinsForMatch(kills: number, won: boolean, score: number): number {
  return Math.max(0, kills) * 25 + (won ? 100 : 25) + Math.floor(Math.max(0, score) / 50);
}

function normalizeProgression(raw: Partial<Progression>): Progression {
  const xp = Math.max(0, raw.xp ?? 0);
  const level = Math.max(raw.level ?? 1, levelForXp(xp));
  const coins = Math.max(0, raw.coins ?? 0);
  const medals = Array.isArray(raw.medals) ? [...raw.medals] : [];
  const unlockedSet = new Set<string>(['fighter', ...(raw.unlockedPlanes ?? []), ...unlockedPlanesForLevel(level)]);
  return { xp, level, coins, medals, unlockedPlanes: Array.from(unlockedSet) };
}

export async function saveProgression(p: Progression): Promise<void> {
  try {
    await AsyncStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    /* ignore */
  }
}

export async function loadProgression(): Promise<Progression> {
  let local: Progression = { ...DEFAULT_PROGRESSION };
  try {
    const raw = await AsyncStorage.getItem(KEY);
    if (raw) {
      local = normalizeProgression(JSON.parse(raw) as Partial<Progression>);
    }
  } catch {
    /* ignore */
  }
  try {
    const session = await getStoredSession();
    if (session?.profile) {
      local = mergeCloudProfile(local, session.profile);
    }
  } catch {
    /* ignore */
  }
  return local;
}

export function mergeCloudProfile(local: Progression, cloud: CloudProfile): Progression {
  const xp = Math.max(local.xp, cloud.xp ?? 0);
  const level = Math.max(local.level, cloud.level ?? 1, levelForXp(xp));
  const coins = typeof cloud.coins === 'number' ? Math.max(0, cloud.coins) : local.coins;
  const medals = Array.from(new Set([...local.medals, ...(cloud.medals ?? [])]));
  const unlockedPlanes = Array.from(
    new Set(['fighter', ...local.unlockedPlanes, ...(cloud.unlockedPlanes ?? []), ...unlockedPlanesForLevel(level)]),
  );
  return { xp, level, coins, medals, unlockedPlanes };
}

export interface MatchStatsPayload {
  kills: number;
  deaths: number;
  won: boolean;
  score: number;
  callsign?: string;
}

export async function addProgress(
  xp: number,
  medals: string[] = [],
  stats?: MatchStatsPayload,
  coinsEarned?: number,
): Promise<Progression> {
  const p = await loadProgression();
  const earnedCoins = coinsEarned ?? coinsForMatch(stats?.kills ?? 0, stats?.won ?? false, stats?.score ?? 0);
  p.xp = Math.max(0, p.xp + xp);
  p.level = levelForXp(p.xp);
  p.coins = Math.max(0, p.coins + earnedCoins);
  for (const m of medals) if (!p.medals.includes(m)) p.medals.push(m);
  for (const u of unlockedPlanesForLevel(p.level)) if (!p.unlockedPlanes.includes(u)) p.unlockedPlanes.push(u);

  let next = p;
  try {
    const cloud = await pushMatchProgress({
      xpEarned: Math.max(0, xp),
      coinsEarned: earnedCoins,
      kills: stats?.kills ?? 0,
      deaths: stats?.deaths ?? 0,
      won: stats?.won ?? false,
      score: stats?.score ?? 0,
      medals,
      callsign: stats?.callsign,
    });
    if (cloud) {
      next = mergeCloudProfile(p, cloud);
    }
  } catch {
    // Offline or backend sleeping; keep local progress safely
  }
  await saveProgression(next);
  return next;
}

export async function buyPlane(plane: PlaneType): Promise<{ ok: boolean; error?: string; progression: Progression }> {
  const p = await loadProgression();
  if (p.unlockedPlanes.includes(plane)) {
    return { ok: true, progression: p };
  }
  const cost = PLANE_COIN_COSTS[plane] ?? 0;
  if (p.coins < cost) {
    return { ok: false, error: `Need ${cost} coins (you have ${p.coins}).`, progression: p };
  }

  try {
    const cloud = await buyPlaneCloud(plane);
    if (cloud) {
      const next = mergeCloudProfile({ ...p, coins: cloud.coins ?? p.coins - cost }, cloud);
      if (!next.unlockedPlanes.includes(plane)) next.unlockedPlanes.push(plane);
      await saveProgression(next);
      return { ok: true, progression: next };
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Purchase failed', progression: p };
  }

  const next: Progression = {
    ...p,
    coins: Math.max(0, p.coins - cost),
    unlockedPlanes: Array.from(new Set([...p.unlockedPlanes, plane])),
  };
  await saveProgression(next);
  return { ok: true, progression: next };
}
