import AsyncStorage from '@react-native-async-storage/async-storage';
import { pushMatchProgress } from '../api/account';

const KEY = 'aerofighter.progression.v1';

export interface Progression {
  xp: number;
  level: number;
  medals: string[];
  unlockedPlanes: string[];
}

const DEFAULT: Progression = { xp: 0, level: 1, medals: [], unlockedPlanes: ['fighter'] };

export async function loadProgression(): Promise<Progression> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    if (!raw) return { ...DEFAULT };
    const p = JSON.parse(raw) as Progression;
    return {
      xp: p.xp ?? 0,
      level: p.level ?? 1,
      medals: p.medals ?? [],
      unlockedPlanes: p.unlockedPlanes ?? ['fighter'],
    };
  } catch {
    return { ...DEFAULT };
  }
}

export function levelForXp(xp: number): number {
  return Math.floor(xp / 1000) + 1;
}

// Planes unlock at certain levels.
export const PLANE_UNLOCKS: Record<string, number> = {
  fighter: 1,
  interceptor: 2,
  bomber: 3,
  stealth: 5,
  gunship: 7,
};

export function unlockedPlanesForLevel(level: number): string[] {
  return Object.keys(PLANE_UNLOCKS).filter((k) => PLANE_UNLOCKS[k] <= level);
}

export interface MatchStatsPayload {
  kills: number;
  deaths: number;
  won: boolean;
  score: number;
  callsign?: string;
}

export async function addProgress(xp: number, medals: string[] = [], stats?: MatchStatsPayload): Promise<Progression> {
  const p = await loadProgression();
  p.xp = Math.max(0, p.xp + xp);
  p.level = levelForXp(p.xp);
  for (const m of medals) if (!p.medals.includes(m)) p.medals.push(m);
  const unlocked = unlockedPlanesForLevel(p.level);
  for (const u of unlocked) if (!p.unlockedPlanes.includes(u)) p.unlockedPlanes.push(u);
  try {
    const cloud = await pushMatchProgress({
      xpEarned: Math.max(0, xp),
      kills: stats?.kills ?? 0,
      deaths: stats?.deaths ?? 0,
      won: stats?.won ?? false,
      score: stats?.score ?? 0,
      medals,
      callsign: stats?.callsign,
    });
    if (cloud) {
      p.xp = Math.max(p.xp, cloud.xp);
      p.level = Math.max(p.level, cloud.level);
      for (const m of cloud.medals) if (!p.medals.includes(m)) p.medals.push(m);
      for (const u of cloud.unlockedPlanes) if (!p.unlockedPlanes.includes(u)) p.unlockedPlanes.push(u);
    }
  } catch {
    // Offline or backend sleeping; keep local progress safely
  }
  try { await AsyncStorage.setItem(KEY, JSON.stringify(p)); } catch { /* ignore */ }
  return p;
}
