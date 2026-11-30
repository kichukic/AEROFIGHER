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
    return await fetch(url, { headers, signal: controller.signal });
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

async function fetchManifest(): Promise<Partial<Update> | null> {
  for (const rawUrl of MANIFEST_URLS) {
    try {
      const res = await fetchWithTimeout(`${rawUrl}?t=${Date.now()}`, { Accept: 'application/json' }, 5000);
      if (res.ok) {
        const manifest = (await res.json()) as Partial<Update>;
        if (Number.isFinite(Number(manifest?.versionCode)) && manifest?.url) {
          return manifest;
        }
      }
    } catch {
      // try next source
    }
  }

  try {
    const res = await fetchWithTimeout(
      `https://api.github.com/repos/${REPO}/releases/latest`,
      { Accept: 'application/vnd.github+json', 'User-Agent': 'AeroFighter-Updater' },
      6000,
    );
    if (res.ok) {
      const release = (await res.json()) as { assets?: { name?: string; url?: string }[] };
      const jsonAsset = Array.isArray(release?.assets)
        ? release.assets.find((a) => a.name === 'version.json')
        : null;

      if (jsonAsset?.url) {
        const jsonRes = await fetchWithTimeout(
          jsonAsset.url,
          { Accept: 'application/octet-stream', 'User-Agent': 'AeroFighter-Updater' },
          6000,
        );
        if (jsonRes.ok) {
          const manifest = (await jsonRes.json()) as Partial<Update>;
          if (Number.isFinite(Number(manifest?.versionCode)) && manifest?.url) {
            return manifest;
          }
        }
      }
    }
  } catch {
    // ignore
  }

  return null;
}

export async function checkForUpdate(force = false): Promise<Update | null> {
  if (Platform.OS !== 'android') return null;
  let cached: { at: number; update: Update | null } | null = null;
  try {
    const raw = await AsyncStorage.getItem(CHECK_KEY);
    cached = raw ? JSON.parse(raw) : null;
  } catch {
    cached = null;
  }

  if (!force && cached?.update !== undefined && Date.now() - cached.at < CHECK_EVERY_MS) {
    return newer(cached.update);
  }

  try {
    const manifest = await fetchManifest();
    if (!manifest) return newer(cached?.update);

    const remoteCode = Number(manifest.versionCode);
    const sha = checksum(manifest.sha256);
    if (!Number.isFinite(remoteCode) || !manifest.url || !sha) return newer(cached?.update);

    const update: Update = {
      version: String(manifest.version ?? remoteCode),
      versionCode: remoteCode,
      url: String(manifest.url),
      size: manifest.size,
      sha256: sha,
      notes: manifest.notes,
    };
    await AsyncStorage.setItem(CHECK_KEY, JSON.stringify({ at: Date.now(), update }));
    return newer(update);
  } catch {
    return newer(cached?.update);
  }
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
