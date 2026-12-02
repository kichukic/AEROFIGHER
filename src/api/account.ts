import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Device from 'expo-device';
import { Platform } from 'react-native';

export const BACKEND_URL = process.env.EXPO_PUBLIC_BACKEND_URL ?? 'https://mytvstreamappbackend.onrender.com';
const TOKEN_KEY = 'aerofighter.auth.token.v1';
const ACCOUNT_KEY = 'aerofighter.auth.user.v1';

export interface CloudProfile {
  callsign: string;
  xp: number;
  level: number;
  coins?: number;
  kills: number;
  deaths: number;
  wins: number;
  matches: number;
  highScore: number;
  medals: string[];
  unlockedPlanes: string[];
}

export interface AccountSession {
  token: string;
  phone: string;
  name: string;
  isAdmin?: boolean;
  profile: CloudProfile;
}

export interface AdminUserAnalytics {
  userId: string;
  callsign: string;
  level: number;
  xp: number;
  kills: number;
  wins: number;
  matches: number;
  coins: number;
  deviceName: string;
  platform: string;
  totalPlayTimeSeconds: number;
  todayPlayTimeSeconds: number;
  dailyBreakdown: { date: string; seconds: number }[];
  lastPlayedAt: string;
}

export interface AdminAnalyticsReport {
  today: string;
  totalPilots: number;
  activeTodayCount: number;
  totalPlayTimeSeconds: number;
  todayPlayTimeSeconds: number;
  users: AdminUserAnalytics[];
}

export interface LeaderboardPilot {
  callsign: string;
  level: number;
  xp: number;
  kills: number;
  wins: number;
  highScore: number;
  medals: string[];
}

export type FriendRelation = 'none' | 'pending_out' | 'pending_in' | 'friend';

export interface GlobalPerson {
  userId: string;
  callsign: string;
  level: number;
  xp: number;
  kills: number;
  wins: number;
  medals: string[];
  relation: FriendRelation;
  requestId: string | null;
}

async function apiFetch<T>(path: string, init: RequestInit = {}, token?: string | null): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(init.headers as Record<string, string> | undefined),
    };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(`${BACKEND_URL}${path}`, { ...init, headers, signal: controller.signal });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error((data as { error?: string; message?: string })?.error ?? (data as { message?: string })?.message ?? `HTTP ${res.status}`);
    }
    return data as T;
  } finally {
    clearTimeout(timer);
  }
}

export async function getStoredSession(): Promise<AccountSession | null> {
  try {
    const [token, raw] = await Promise.all([AsyncStorage.getItem(TOKEN_KEY), AsyncStorage.getItem(ACCOUNT_KEY)]);
    if (!token || !raw) return null;
    return { token, ...(JSON.parse(raw) as Omit<AccountSession, 'token'>) };
  } catch {
    return null;
  }
}

export async function saveStoredSession(session: AccountSession | null): Promise<void> {
  if (!session) {
    await AsyncStorage.multiRemove([TOKEN_KEY, ACCOUNT_KEY]);
    return;
  }
  await Promise.all([
    AsyncStorage.setItem(TOKEN_KEY, session.token),
    AsyncStorage.setItem(ACCOUNT_KEY, JSON.stringify({ phone: session.phone, name: session.name, profile: session.profile })),
  ]);
}

export type OtpAuthResult =
  | { status: 'done'; session: AccountSession }
  | { status: 'need_signup'; ticket: string; suggestedName?: string };

export async function verifyPhoneOtp(accessToken: string): Promise<OtpAuthResult> {
  const res = await apiFetch<
    | { isNew: false; token: string; user: { phone?: string | null; name: string; isAdmin?: boolean } }
    | { isNew: true; ticket: string; suggestedName?: string }
  >('/auth/phone', {
    method: 'POST',
    body: JSON.stringify({ accessToken }),
  });

  if (res.isNew) {
    return { status: 'need_signup', ticket: res.ticket, suggestedName: res.suggestedName };
  }

  const profRes = await apiFetch<{ user: { phone?: string | null; name: string; isAdmin?: boolean }; profile: CloudProfile }>(
    '/aerofighter/profile',
    { method: 'GET' },
    res.token,
  );
  const session: AccountSession = {
    token: res.token,
    phone: profRes.user.phone ?? res.user.phone ?? '',
    name: profRes.user.name,
    isAdmin: !!(profRes.user.isAdmin ?? res.user.isAdmin),
    profile: profRes.profile,
  };
  await saveStoredSession(session);
  return { status: 'done', session };
}

export async function completePhoneSignup(ticket: string, callsign: string): Promise<AccountSession> {
  const res = await apiFetch<{ token: string; user: { phone?: string | null; name: string; isAdmin?: boolean } }>('/auth/signup', {
    method: 'POST',
    body: JSON.stringify({ ticket, name: callsign.trim() || 'Pilot' }),
  });
  const profRes = await apiFetch<{ user: { phone?: string | null; name: string; isAdmin?: boolean }; profile: CloudProfile }>(
    '/aerofighter/profile',
    { method: 'GET' },
    res.token,
  );
  const session: AccountSession = {
    token: res.token,
    phone: profRes.user.phone ?? res.user.phone ?? '',
    name: profRes.user.name,
    isAdmin: !!(profRes.user.isAdmin ?? res.user.isAdmin),
    profile: profRes.profile,
  };
  await saveStoredSession(session);
  return session;
}

export async function loginWithPhone(phone: string, callsign?: string): Promise<AccountSession> {
  const res = await apiFetch<{
    token: string;
    user: { phone?: string | null; name: string; isAdmin?: boolean };
    profile: CloudProfile;
  }>('/aerofighter/auth', {
    method: 'POST',
    body: JSON.stringify({ phone: phone.trim(), callsign: callsign?.trim() || undefined }),
  });

  const session: AccountSession = {
    token: res.token,
    phone: res.user.phone ?? phone.replace(/\D/g, ''),
    name: res.user.name,
    isAdmin: !!res.user.isAdmin,
    profile: res.profile,
  };
  await saveStoredSession(session);
  return session;
}

export async function refreshCloudProfile(): Promise<AccountSession | null> {
  const cur = await getStoredSession();
  if (!cur) return null;
  const res = await apiFetch<{ user: { phone?: string | null; name: string; isAdmin?: boolean }; profile: CloudProfile }>(
    '/aerofighter/profile',
    { method: 'GET' },
    cur.token,
  );
  const next: AccountSession = {
    token: cur.token,
    phone: res.user.phone ?? cur.phone,
    name: res.user.name,
    isAdmin: !!(res.user.isAdmin ?? cur.isAdmin),
    profile: res.profile,
  };
  await saveStoredSession(next);
  return next;
}

export async function pushMatchProgress(payload: {
  xpEarned: number;
  coinsEarned?: number;
  kills: number;
  deaths: number;
  won: boolean;
  score: number;
  medals: string[];
  callsign?: string;
}): Promise<CloudProfile | null> {
  const cur = await getStoredSession();
  if (!cur) return null;
  const { deviceName, platform } = getDeviceInfo();
  const res = await apiFetch<{ profile: CloudProfile }>(
    '/aerofighter/progress',
    { method: 'POST', body: JSON.stringify({ ...payload, deviceName, platform }) },
    cur.token,
  );
  await saveStoredSession({ ...cur, profile: res.profile });
  return res.profile;
}

export async function buyPlaneCloud(plane: string): Promise<CloudProfile | null> {
  const cur = await getStoredSession();
  if (!cur) return null;
  const res = await apiFetch<{ profile: CloudProfile }>(
    '/aerofighter/planes/buy',
    { method: 'POST', body: JSON.stringify({ plane }) },
    cur.token,
  );
  await saveStoredSession({ ...cur, profile: res.profile });
  return res.profile;
}

export async function fetchLeaderboard(): Promise<LeaderboardPilot[]> {
  const res = await apiFetch<{ pilots: LeaderboardPilot[] }>('/aerofighter/leaderboard', { method: 'GET' });
  return res.pilots ?? [];
}

export async function fetchGlobalPeoples(): Promise<GlobalPerson[]> {
  const cur = await getStoredSession();
  if (!cur) return [];
  const res = await apiFetch<{ peoples: GlobalPerson[] }>('/aerofighter/peoples', { method: 'GET' }, cur.token);
  return res.peoples ?? [];
}

export async function addFriend(targetUserId: string): Promise<{ relation: FriendRelation; requestId?: string }> {
  const cur = await getStoredSession();
  if (!cur) throw new Error('Sign in required.');
  return apiFetch<{ relation: FriendRelation; requestId?: string }>(
    '/aerofighter/friends/add',
    { method: 'POST', body: JSON.stringify({ targetUserId }) },
    cur.token,
  );
}

export async function acceptFriend(requestId: string): Promise<{ relation: FriendRelation }> {
  const cur = await getStoredSession();
  if (!cur) throw new Error('Sign in required.');
  return apiFetch<{ relation: FriendRelation }>(
    '/aerofighter/friends/accept',
    { method: 'POST', body: JSON.stringify({ requestId }) },
    cur.token,
  );
}

export async function removeFriend(targetUserId: string): Promise<{ relation: FriendRelation }> {
  const cur = await getStoredSession();
  if (!cur) throw new Error('Sign in required.');
  return apiFetch<{ relation: FriendRelation }>(
    `/aerofighter/friends/${encodeURIComponent(targetUserId)}`,
    { method: 'DELETE' },
    cur.token,
  );
}

export function getDeviceInfo(): { deviceName: string; platform: string } {
  const c = (Platform.constants ?? {}) as {
    Brand?: string;
    Manufacturer?: string;
    Model?: string;
    Release?: string;
    systemName?: string;
    interfaceIdiom?: string;
  };
  const brand = (Device.brand || c.Brand || c.Manufacturer || '').trim();
  const model = (Device.modelName || c.Model || '').trim();
  const friendly = (Device.deviceName || '').trim();
  const osVer = Device.osVersion || c.Release || '';

  if (Platform.OS === 'android') {
    const hw = [brand.toUpperCase(), model].filter(Boolean).join(' ');
    const base = friendly && friendly !== model ? `${friendly} (${hw || 'Android'})` : hw || friendly || 'Android Device';
    const full = osVer ? `${base} · Android ${osVer}` : base;
    return { deviceName: full.slice(0, 80), platform: 'android' };
  }

  const iosHw = [friendly || Device.modelName || c.systemName || 'iOS', osVer ? `iOS ${osVer}` : ''].filter(Boolean).join(' · ');
  return { deviceName: iosHw.slice(0, 80), platform: Platform.OS };
}

function localDateKey(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export async function sendPlaytimeHeartbeat(seconds: number): Promise<void> {
  const cur = await getStoredSession();
  if (!cur) return;
  const { deviceName, platform } = getDeviceInfo();
  await apiFetch(
    '/aerofighter/analytics/heartbeat',
    {
      method: 'POST',
      body: JSON.stringify({
        seconds: Math.max(0, Math.min(300, Math.round(seconds))),
        deviceName,
        platform,
        dateKey: localDateKey(),
      }),
    },
    cur.token,
  );
}

export async function fetchAdminAnalytics(): Promise<AdminAnalyticsReport> {
  const cur = await getStoredSession();
  if (!cur) throw new Error('Sign in required.');
  await sendPlaytimeHeartbeat(0).catch(() => {});
  return apiFetch<AdminAnalyticsReport>('/aerofighter/admin/analytics', { method: 'GET' }, cur.token);
}

export async function logoutAccount(): Promise<void> {
  await saveStoredSession(null);
}
