// Resilient in-game updater for AeroFighter:
// Checks GitHub (raw CDN + Releases + REST API fallback), downloads the APK with
// progress, verifies SHA-256 in 1 MB chunks, and launches Android's package installer.
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Application from 'expo-application';
import * as FileSystem from 'expo-file-system';
import { getContentUriAsync } from 'expo-file-system/legacy';
import * as IntentLauncher from 'expo-intent-launcher';
import { Platform } from 'react-native';

import { Sha256 } from './sha256';

export type Update = {
  version: string;
  versionCode: number;
  url: string;
  size?: number;
  sha256?: string;
  notes?: string;
};

export type UpdateCheckResult =
  | { status: 'update'; update: Update }
  | { status: 'up-to-date'; installedVersion: string; installedCode: number; remoteVersion: string; remoteCode: number }
  | { status: 'error'; reason: string };

const REPO = 'kichukic/AEROFIGHER';
const MANIFEST_URLS = [
  `https://raw.githubusercontent.com/${REPO}/dev/version.json`,
  `https://raw.githubusercontent.com/${REPO}/master/version.json`,
  `https://github.com/${REPO}/releases/latest/download/version.json`,
];

const CHECK_KEY = 'aerofighter-updater-last-check-v1';
const CHECK_EVERY_MS = 20 * 60 * 1000;

async function fetchWithTimeout(url: string, headers?: Record<string, string>, timeoutMs = 8000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      cache: 'no-store',
      headers: {
        'Cache-Control': 'no-cache, no-store, must-revalidate',
        Pragma: 'no-cache',
        ...headers,
      },
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

function checksum(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  return /^[0-9a-fA-F]{64}$/.test(value) ? value.toLowerCase() : undefined;
}

const READ_CHUNK = 1024 * 1024;

export type DownloadProgress = {
  phase: 'downloading' | 'verifying';
  written: number;
  total: number;
};

async function fileHash(
  file: FileSystem.File,
  onProgress?: (hashed: number, total: number) => void,
): Promise<string> {
  const readable = file as unknown as {
    open: (mode?: FileSystem.FileMode) => FileSystem.FileHandle;
    size?: number | null;
  };
  const total = typeof readable.size === 'number' && readable.size > 0 ? readable.size : 0;
  let hashed = 0;
  const handle = readable.open(FileSystem.FileMode.ReadOnly);
  try {
    const hasher = new Sha256();
    for (;;) {
      const piece = await handle.readBytes(READ_CHUNK);
      if (piece.length === 0) break;
      hasher.update(piece);
      hashed += piece.length;
      onProgress?.(hashed, total);
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
    return hasher.hex();
  } finally {
    handle.close();
  }
}

export function installedVersionCode(): number {
  const raw = Application.nativeBuildVersion;
  const n = Number(raw);
  return Number.isFinite(n) ? n : 0;
}

export function installedVersionName(): string {
  return Application.nativeApplicationVersion ?? '0';
}

function newer(update: Update | null | undefined): Update | null {
  return update && update.versionCode > installedVersionCode() ? update : null;
}

function parseValidUpdate(manifest: Partial<Update> | null | undefined): Update | null {
  if (!manifest) return null;
  const remoteCode = Number(manifest.versionCode);
  const sha = checksum(manifest.sha256);
  const url = typeof manifest.url === 'string' ? manifest.url.trim() : '';
  if (!Number.isFinite(remoteCode) || remoteCode <= 0 || !/^https:\/\//i.test(url) || !sha) {
    return null;
  }
  return {
    version: String(manifest.version ?? remoteCode),
    versionCode: remoteCode,
    url,
    size: manifest.size,
    sha256: sha,
    notes: manifest.notes,
  };
}

async function fetchUrlManifest(rawUrl: string): Promise<Update | null> {
  try {
    const sep = rawUrl.includes('?') ? '&' : '?';
    const res = await fetchWithTimeout(`${rawUrl}${sep}t=${Date.now()}`, { Accept: 'application/json' }, 8000);
    if (!res.ok) return null;
    const manifest = (await res.json()) as Partial<Update>;
    return parseValidUpdate(manifest);
  } catch {
    return null;
  }
}

async function fetchApiLatestManifest(): Promise<Update | null> {
  try {
    const res = await fetchWithTimeout(
      `https://api.github.com/repos/${REPO}/releases/latest`,
      { Accept: 'application/vnd.github+json', 'User-Agent': 'AeroFighter-Updater' },
      8000,
    );
    if (!res.ok) return null;
    const release = (await res.json()) as {
      assets?: { name?: string; url?: string; browser_download_url?: string }[];
    };
    const jsonAsset = Array.isArray(release?.assets)
      ? release.assets.find((a) => a.name === 'version.json')
      : null;
    if (!jsonAsset) return null;

    // Prefer direct browser_download_url first (works cleanly without API octet-stream redirects), fall back to API url
    if (jsonAsset.browser_download_url) {
      const direct = await fetchUrlManifest(jsonAsset.browser_download_url);
      if (direct) return direct;
    }
    if (jsonAsset.url) {
      const apiRes = await fetchWithTimeout(
        jsonAsset.url,
        { Accept: 'application/octet-stream', 'User-Agent': 'AeroFighter-Updater' },
        8000,
      );
      if (apiRes.ok) {
        const manifest = (await apiRes.json()) as Partial<Update>;
        return parseValidUpdate(manifest);
      }
    }
  } catch {
    // ignore
  }
  return null;
}

/**
 * Query all manifest sources in parallel and return the valid manifest with the
 * highest versionCode so stale Fastly caches on raw.githubusercontent never hide a new release.
 */
async function fetchManifest(): Promise<Update | null> {
  const candidates = await Promise.all([
    fetchApiLatestManifest(),
    ...MANIFEST_URLS.map((u) => fetchUrlManifest(u)),
  ]);
  let best: Update | null = null;
  for (const c of candidates) {
    if (c && (!best || c.versionCode > best.versionCode)) {
      best = c;
    }
  }
  return best;
}

export async function checkForUpdateDetailed(force = false): Promise<UpdateCheckResult> {
  const installedCode = installedVersionCode();
  const installedVersion = installedVersionName();
  if (Platform.OS !== 'android') {
    return { status: 'up-to-date', installedVersion, installedCode, remoteVersion: installedVersion, remoteCode: installedCode };
  }

  let cached: { at: number; update: Update | null } | null = null;
  try {
    const raw = await AsyncStorage.getItem(CHECK_KEY);
    cached = raw ? JSON.parse(raw) : null;
  } catch {
    cached = null;
  }

  if (!force && cached?.update !== undefined && Date.now() - cached.at < CHECK_EVERY_MS) {
    const hit = newer(cached.update);
    if (hit) return { status: 'update', update: hit };
    return {
      status: 'up-to-date',
      installedVersion,
      installedCode,
      remoteVersion: cached.update?.version ?? installedVersion,
      remoteCode: cached.update?.versionCode ?? installedCode,
    };
  }

  try {
    const update = await fetchManifest();
    if (!update) {
      const hit = newer(cached?.update);
      if (hit) return { status: 'update', update: hit };
      return { status: 'error', reason: 'Could not reach GitHub release manifest.' };
    }

    await AsyncStorage.setItem(CHECK_KEY, JSON.stringify({ at: Date.now(), update }));
    if (update.versionCode > installedCode) {
      return { status: 'update', update };
    }
    return {
      status: 'up-to-date',
      installedVersion,
      installedCode,
      remoteVersion: update.version,
      remoteCode: update.versionCode,
    };
  } catch (err) {
    const hit = newer(cached?.update);
    if (hit) return { status: 'update', update: hit };
    return { status: 'error', reason: String((err as Error)?.message ?? 'Network error') };
  }
}

export async function checkForUpdate(force = false): Promise<Update | null> {
  const res = await checkForUpdateDetailed(force);
  return res.status === 'update' ? res.update : null;
}

export async function downloadUpdate(
  update: Update,
  onProgress?: (progress: DownloadProgress) => void,
): Promise<string> {
  if (!update.url || !/^https:\/\//i.test(update.url)) {
    throw new Error('Update URL is not a trusted HTTPS link.');
  }
  if (!/github\.com|githubusercontent\.com/i.test(update.url)) {
    throw new Error('Update URL is not from the trusted release host.');
  }
  const dir = FileSystem.Paths.cache;
  const file = new FileSystem.File(dir, `aerofighter-${update.versionCode}.apk`);
  try {
    if (file.exists) file.delete();
  } catch {
    // ignore
  }

  const reportDownload = onProgress
    ? (p: { bytesWritten: number; totalBytes: number }) => {
        const total = p.totalBytes > 0 ? p.totalBytes : (update.size ?? 0);
        onProgress({ phase: 'downloading', written: p.bytesWritten, total });
      }
    : undefined;

  let output: FileSystem.File | null = null;
  let primaryError: unknown = null;

  try {
    output = await FileSystem.File.downloadFileAsync(update.url, file, {
      idempotent: true,
      onProgress: reportDownload,
    });
  } catch (err) {
    primaryError = err;
    try {
      if (file.exists) file.delete();
    } catch {
      // ignore
    }
  }

  if (!output || !file.exists) {
    try {
      const apiReleaseUrl = update.version
        ? `https://api.github.com/repos/${REPO}/releases/tags/v${update.version}`
        : `https://api.github.com/repos/${REPO}/releases/latest`;

      const releaseRes = await fetchWithTimeout(
        apiReleaseUrl,
        { Accept: 'application/vnd.github+json', 'User-Agent': 'AeroFighter-Updater' },
        8000,
      );
      if (releaseRes.ok) {
        const releaseData = (await releaseRes.json()) as { assets?: { name?: string; url?: string }[] };
        const apkAsset = Array.isArray(releaseData?.assets)
          ? releaseData.assets.find((a) => typeof a.name === 'string' && a.name.endsWith('.apk'))
          : null;
        if (apkAsset?.url) {
          output = await FileSystem.File.downloadFileAsync(apkAsset.url, file, {
            headers: { Accept: 'application/octet-stream', 'User-Agent': 'AeroFighter-Updater' },
            idempotent: true,
            onProgress: reportDownload,
          });
        }
      }
    } catch {
      // fall through
    }
  }

  if (!output || !file.exists) {
    throw primaryError || new Error('Failed to download update.');
  }

  if (!update.sha256) {
    try {
      file.delete();
    } catch {
      // ignore
    }
    throw new Error('Update manifest is missing an integrity checksum.');
  }

  const expectedTotal = update.size ?? 0;
  onProgress?.({ phase: 'verifying', written: 0, total: expectedTotal });
  const sum = await fileHash(output, (hashed, total) => {
    onProgress?.({ phase: 'verifying', written: hashed, total: total > 0 ? total : expectedTotal });
  });
  if (sum !== update.sha256) {
    try {
      file.delete();
    } catch {
      // ignore
    }
    throw new Error('Downloaded APK failed SHA-256 integrity verification.');
  }

  return output.uri;
}

export async function installUpdate(fileUri: string): Promise<void> {
  const contentUri = await getContentUriAsync(fileUri);
  await IntentLauncher.startActivityAsync('android.intent.action.VIEW', {
    data: contentUri,
    type: 'application/vnd.android.package-archive',
    flags: 1,
  });
}

export async function openInstallUnknownAppsSettings(): Promise<void> {
  try {
    await IntentLauncher.startActivityAsync(IntentLauncher.ActivityAction.MANAGE_UNKNOWN_APP_SOURCES, {
      data: `package:${Application.applicationId}`,
    });
  } catch {
    await IntentLauncher.startActivityAsync(IntentLauncher.ActivityAction.APPLICATION_DETAILS_SETTINGS, {
      data: `package:${Application.applicationId}`,
    });
  }
}
