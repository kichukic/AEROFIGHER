import { Image as RNImage } from 'react-native';
import { BlendMode, FilterMode, matchFont, MipmapMode, PaintStyle, Skia, SkCanvas, SkFont, SkImage, SkPaint, SkPath, SkRect, SkRSXform, StrokeCap, TileMode } from '@shopify/react-native-skia';
import { PLANES } from '../sim/planes';
import { Cloud, GameEvent, isTeamMode, MapId, Missile, PickupKind, Plane, PlaneType, World } from '../sim/types';
import { MAPS, MapPalette } from '../sim/maps';
import { findAutoFireTarget, findLockTarget, FLAG_RADIUS, getMapHazards, getRunway, REARM_MISSILES } from '../sim/world';
import { GameSession } from './session';
import { drawPlane, drawPlaneShadow, planeScheme } from './planeArt';
import { drawCachedGround, drawCachedTrees, drawMovingCarrier, drawShatteredStumps, getTerrain, ShatteredTreeStump } from './terrainArt';

// ---------- Palette (Sky Force Reloaded Cinematic Sci-Fi Theme) ----------
export const COLORS = {
  sky: '#0a1d37',
  skyDark: '#061122',
  grid: 'rgba(0,229,255,0.08)',
  cloud: 'rgba(255,255,255,0.48)',
  zone: 'rgba(220,30,50,0.3)',
  border: 'rgba(0,229,255,0.9)',
  me: '#ffd23f',
  team: ['#00b4d8', '#ff3b3b'],
  ffa: ['#ff3b3b', '#9b5de5', '#00f5d4', '#f15bb5', '#fe7f2d', '#00b4d8', '#ffd23f', '#e63946'],
  bullet: '#ffffff',
  bulletGlow: '#00e5ff',
  missile: '#ffffff',
  pickup: { repair: '#00f5d4', shield: '#00e5ff', missiles: '#ffaa00', boost: '#c77dff', weapon: '#ff6b1a' } as Record<PickupKind, string>,
};

export function planeColor(w: World, p: Plane, myId: string): string {
  if (p.id === myId) return COLORS.me;
  if (isTeamMode(w.config.mode)) return COLORS.team[p.team] ?? COLORS.team[1];
  const idx = w.planes.findIndex((q) => q.id === p.id);
  return COLORS.ffa[idx % COLORS.ffa.length];
}

// ---------- Cached Skia objects ----------
function paint(color: string, stroke = 0, alpha = 1): SkPaint {
  const p = Skia.Paint();
  p.setAntiAlias(true);
  p.setColor(Skia.Color(color));
  if (stroke > 0) {
    p.setStyle(PaintStyle.Stroke);
    p.setStrokeWidth(stroke);
    p.setStrokeCap(StrokeCap.Round);
  }
  p.setAlphaf(alpha);
  return p;
}

function radialPaint(colors: string[], pos: number[]): SkPaint {
  const p = Skia.Paint();
  p.setAntiAlias(true);
  p.setShader(
    Skia.Shader.MakeRadialGradient(
      { x: 0, y: 0 },
      1,
      colors.map((c) => Skia.Color(c)),
      pos,
      TileMode.Clamp,
    ),
  );
  return p;
}

function polyPath(pts: [number, number][]): SkPath {
  const d = 'M ' + pts.map(([x, y]) => `${x} ${y}`).join(' L ') + ' Z';
  return Skia.Path.MakeFromSVGString(d)!;
}

function planePath(type: PlaneType): SkPath {
  // Unit shapes pointing along +x; scaled by plane radius at draw time.
  const pts: Record<PlaneType, [number, number][]> = {
    interceptor: [[1.3, 0], [0.2, 0.25], [-0.3, 1.0], [-0.55, 1.0], [-0.45, 0.25], [-0.9, 0.45], [-1.0, 0.45], [-0.85, 0],
      [-1.0, -0.45], [-0.9, -0.45], [-0.45, -0.25], [-0.55, -1.0], [-0.3, -1.0], [0.2, -0.25]],
    fighter: [[1.2, 0], [0.5, 0.18], [0.1, 1.1], [-0.25, 1.1], [-0.3, 0.22], [-0.8, 0.55], [-1.0, 0.55], [-0.9, 0],
      [-1.0, -0.55], [-0.8, -0.55], [-0.3, -0.22], [-0.25, -1.1], [0.1, -1.1], [0.5, -0.18]],
    bomber: [[1.1, 0], [0.8, 0.25], [0.3, 0.3], [0.0, 1.2], [-0.35, 1.2], [-0.35, 0.3], [-0.85, 0.3], [-1.0, 0.6], [-1.1, 0.6],
      [-1.0, 0], [-1.1, -0.6], [-1.0, -0.6], [-0.85, -0.3], [-0.35, -0.3], [-0.35, -1.2], [0.0, -1.2], [0.3, -0.3], [0.8, -0.25]],
    stealth: [[1.35, 0], [0.3, 0.22], [-0.15, 1.15], [-0.45, 1.15], [-0.55, 0.65], [-0.5, 0.2], [-0.85, 0.45], [-1.05, 0.4], [-0.95, 0],
      [-1.05, -0.4], [-0.85, -0.45], [-0.5, -0.2], [-0.55, -0.65], [-0.45, -1.15], [-0.15, -1.15], [0.3, -0.22]],
    gunship: [[1.3, 0], [1.1, 0.2], [0.3, 0.22], [0.15, 1.3], [-0.2, 1.3], [-0.3, 0.22], [-0.75, 0.18], [-0.85, 0.65], [-1.1, 0.65],
      [-1.05, 0.15], [-1.05, 0], [-1.05, -0.15], [-1.1, -0.65], [-0.85, -0.65], [-0.75, -0.18], [-0.3, -0.22], [-0.2, -1.3], [0.15, -1.3], [0.3, -0.22], [1.1, -0.2]],
    striker: [[1.35, 0], [0.8, 0.18], [0.65, 0.42], [0.45, 0.2], [-0.1, 1.2], [-0.4, 1.2], [-0.45, 0.2], [-0.95, 0.55], [-1.12, 0.5],
      [-1.02, 0], [-1.12, -0.5], [-0.95, -0.55], [-0.45, -0.2], [-0.4, -1.2], [-0.1, -1.2], [0.45, -0.2], [0.65, -0.42], [0.8, -0.18]],
    phantom: [[1.45, 0], [0.45, 0.18], [-0.2, 1.25], [-0.5, 1.2], [-0.55, 0.2], [-0.98, 0.55], [-1.15, 0.5], [-1.05, 0],
      [-1.15, -0.5], [-0.98, -0.55], [-0.55, -0.2], [-0.5, -1.2], [-0.2, -1.25], [0.45, -0.18]],
    valkyrie: [[1.45, 0], [0.85, 0.16], [0.7, 0.5], [0.35, 0.2], [0.1, 1.35], [-0.2, 1.38], [-0.45, 0.22], [-0.95, 0.6], [-1.18, 0.55],
      [-1.08, 0], [-1.18, -0.55], [-0.95, -0.6], [-0.45, -0.22], [-0.2, -1.38], [0.1, -1.35], [0.35, -0.2], [0.7, -0.5], [0.85, -0.16]],
  };
  return polyPath(pts[type]);
}

function idHash(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  return Math.abs(h);
}

let cache: {
  paths: Record<PlaneType, SkPath>;
  arrow: SkPath;
  missileBody: SkPath;
  missileNose: SkPath;
  missileFins: SkPath;
  muzzleCone: SkPath;
  pickupHex: SkPath;
  iconRepair: SkPath;
  iconShield: SkPath;
  iconMissiles: SkPath;
  iconBoost: SkPath;
  iconWeapon: SkPath;
  rockPoly: SkPath;
  rockRidge: SkPath;
  machCone: SkPath;
  enemyMark: SkPath;
  birdWingPath: SkPath;
  birdTailPath: SkPath;
  partWingChunk: SkPath;
  partAileron: SkPath;
  partTailFin: SkPath;
  partHullPlate: SkPath;
  partCanopyGlass: SkPath;
  partCowling: SkPath;
  partStrut: SkPath;
  woodLogPath: SkPath;
  treeBranchPath: SkPath;
  leafShardPath: SkPath;
  woodSplinterPath: SkPath;
  flameTonguePath: SkPath;
  vortexBandPath: SkPath;
  vortexStreakPath: SkPath;
  fill: Record<string, SkPaint>;
  outline: SkPaint;
  font: SkFont;
  smallFont: SkFont;
  p: Record<string, SkPaint>;
} | null = null;

interface BulletStyle {
  outer: SkPaint;
  trail: SkPaint;
  flame: SkPaint;
  hot: SkPaint;
  core: SkPaint;
  white: SkPaint;
  streak: SkPaint;
  radius: number;
  tailLen: number;
}

interface MissileStyle {
  body: SkPaint;
  nose: SkPaint;
  fins: SkPaint;
  flameOuter: SkPaint;
  flameInner: SkPaint;
  scale: number;
}

let bulletStylesCache: Record<PlaneType | 'flak', BulletStyle> | null = null;
let missileStylesCache: Record<PlaneType, MissileStyle> | null = null;

function makeBulletStyle(outer: string, flame: string, hot: string, core: string, radius: number, tailLen: number): BulletStyle {
  return {
    outer: paint(outer, 0, 0.32),
    trail: paint(flame, 1.4, 0.26),
    flame: paint(flame, radius * 0.85, 0.88),
    hot: paint(hot, radius * 0.52, 0.96),
    core: paint(core),
    white: paint('#ffffff'),
    streak: paint(core, radius * 0.32, 0.95),
    radius,
    tailLen,
  };
}

function getBulletStyles(): Record<PlaneType | 'flak', BulletStyle> {
  if (bulletStylesCache) return bulletStylesCache;
  bulletStylesCache = {
    interceptor: makeBulletStyle('#00b4d8', '#00e5ff', '#7dd3fc', '#e0f2fe', 3.4, 13),
    fighter: makeBulletStyle('#ff2200', '#ff5500', '#ff9900', '#ffd23f', 4.0, 10),
    bomber: makeBulletStyle('#dc2626', '#ff3b3b', '#ff7700', '#fde047', 5.0, 11),
    stealth: makeBulletStyle('#7e22ce', '#a855f7', '#e879f9', '#fae8ff', 3.5, 14),
    gunship: makeBulletStyle('#059669', '#10b981', '#a3e635', '#ecfccb', 3.6, 11),
    striker: makeBulletStyle('#ea580c', '#f97316', '#fb923c', '#ffedd5', 4.0, 12),
    phantom: makeBulletStyle('#0284c7', '#38bdf8', '#7dd3fc', '#f0f9ff', 3.6, 15),
    valkyrie: makeBulletStyle('#e11d48', '#f43f5e', '#fb7185', '#fff1f2', 4.1, 14),
    flak: makeBulletStyle('#b91c1c', '#ef4444', '#fb923c', '#fef08a', 4.8, 8),
  };
  return bulletStylesCache;
}

function getMissileStyles(): Record<PlaneType, MissileStyle> {
  if (missileStylesCache) return missileStylesCache;
  missileStylesCache = {
    interceptor: {
      body: paint('#e2e8f0'),
      nose: paint('#00e5ff'),
      fins: paint('#38bdf8'),
      flameOuter: paint('#00e5ff', 0, 0.9),
      flameInner: paint('#ffffff', 0, 0.98),
      scale: 1.0,
    },
    fighter: {
      body: paint('#f1f5f9'),
      nose: paint('#ff3b3b'),
      fins: paint('#64748b'),
      flameOuter: paint('#ff6b00', 0, 0.9),
      flameInner: paint('#fff3b0', 0, 0.98),
      scale: 1.05,
    },
    bomber: {
      body: paint('#cbd5e1'),
      nose: paint('#dc2626'),
      fins: paint('#475569'),
      flameOuter: paint('#ff4400', 0, 0.92),
      flameInner: paint('#fef08a', 0, 0.98),
      scale: 1.28,
    },
    stealth: {
      body: paint('#1e1b4b'),
      nose: paint('#c084fc'),
      fins: paint('#7e22ce'),
      flameOuter: paint('#a855f7', 0, 0.9),
      flameInner: paint('#fae8ff', 0, 0.98),
      scale: 1.05,
    },
    gunship: {
      body: paint('#334155'),
      nose: paint('#10b981'),
      fins: paint('#10b981'),
      flameOuter: paint('#f59e0b', 0, 0.9),
      flameInner: paint('#ffffff', 0, 0.98),
      scale: 1.15,
    },
    striker: {
      body: paint('#e2e8f0'),
      nose: paint('#f97316'),
      fins: paint('#ea580c'),
      flameOuter: paint('#f97316', 0, 0.9),
      flameInner: paint('#fff7ed', 0, 0.98),
      scale: 1.08,
    },
    phantom: {
      body: paint('#0f172a'),
      nose: paint('#38bdf8'),
      fins: paint('#0284c7'),
      flameOuter: paint('#38bdf8', 0, 0.9),
      flameInner: paint('#f0f9ff', 0, 0.98),
      scale: 1.1,
    },
    valkyrie: {
      body: paint('#1f1224'),
      nose: paint('#f43f5e'),
      fins: paint('#e11d48'),
      flameOuter: paint('#f43f5e', 0, 0.92),
      flameInner: paint('#fff1f2', 0, 0.98),
      scale: 1.16,
    },
  };
  return missileStylesCache;
}

function spiralRibbonPath(rIn: number, rSpan: number, turnsRad: number, maxHalfW: number): SkPath {
  const steps = 20;
  const ptsOut: string[] = [];
  const ptsIn: string[] = [];
  for (let i = 0; i <= steps; i++) {
    const u = i / steps;
    const r = rIn + u * rSpan;
    const theta = (1 - u) * turnsRad;
    const w = maxHalfW * Math.sin(u * Math.PI) + 0.008;
    const cs = Math.cos(theta);
    const sn = Math.sin(theta);
    ptsOut.push(`${i === 0 ? 'M' : 'L'} ${((r + w) * cs).toFixed(3)} ${((r + w) * sn).toFixed(3)}`);
    ptsIn.unshift(`L ${((r - w) * cs).toFixed(3)} ${((r - w) * sn).toFixed(3)}`);
  }
  return Skia.Path.MakeFromSVGString(`${ptsOut.join(' ')} ${ptsIn.join(' ')} Z`)!;
}

function getCache() {
  if (cache) return cache;
  const font = matchFont({ fontFamily: 'sans-serif', fontSize: 13, fontWeight: 'bold' });
  const smallFont = matchFont({ fontFamily: 'sans-serif', fontSize: 11, fontWeight: 'bold' });
  cache = {
    paths: {
      interceptor: planePath('interceptor'),
      fighter: planePath('fighter'),
      bomber: planePath('bomber'),
      stealth: planePath('stealth'),
      gunship: planePath('gunship'),
      striker: planePath('striker'),
      phantom: planePath('phantom'),
      valkyrie: planePath('valkyrie'),
    },
    arrow: polyPath([[12, 0], [-8, 8], [-8, -8]]),
    missileBody: polyPath([[7, -2.1], [-9, -2.1], [-9, 2.1], [7, 2.1]]),
    missileNose: polyPath([[13.5, 0], [7, -2.2], [7, 2.2]]),
    missileFins: Skia.Path.MakeFromSVGString(
      'M -4 -2 L -9.5 -6 L -11 -6 L -8.5 -2 Z M -4 2 L -9.5 6 L -11 6 L -8.5 2 Z M 2 -2 L -0.5 -4.2 L -2 -4.2 L -1.2 -2 Z M 2 2 L -0.5 4.2 L -2 4.2 L -1.2 2 Z',
    )!,
    muzzleCone: Skia.Path.MakeFromSVGString(
      'M 0 0 L 14 -3.2 L 8 -0.8 L 17 0 L 8 0.8 L 14 3.2 Z M 0 0 L 5 -6 L 2.5 -1.2 L 5 6 L 2.5 1.2 Z',
    )!,
    pickupHex: polyPath([[20, 0], [10, 17.3], [-10, 17.3], [-20, 0], [-10, -17.3], [10, -17.3]]),
    // Medical cross (+)
    iconRepair: Skia.Path.MakeFromSVGString(
      'M -3.2 -9.5 L 3.2 -9.5 L 3.2 -3.2 L 9.5 -3.2 L 9.5 3.2 L 3.2 3.2 L 3.2 9.5 L -3.2 9.5 L -3.2 3.2 L -9.5 3.2 L -9.5 -3.2 L -3.2 -3.2 Z',
    )!,
    // Tactical energy shield crest
    iconShield: polyPath([[0, -10.5], [9, -6.5], [8, 3], [0, 10.5], [-8, 3], [-9, -6.5]]),
    // Twin angled rockets
    iconMissiles: Skia.Path.MakeFromSVGString(
      'M -3 -10 L 0.5 -4 L -1.2 -4 L -1.2 7 L -4.8 7 L -4.8 -4 L -6.5 -4 Z M 4 -7 L 7.5 -1 L 5.8 -1 L 5.8 10 L 2.2 10 L 2.2 -1 L 0.5 -1 Z',
    )!,
    // High-speed twin afterburner chevrons / bolt
    iconBoost: Skia.Path.MakeFromSVGString(
      'M 2 -11 L -6 1 L -0.5 1 L -3 11 L 7 -1.5 L 1.2 -1.5 Z',
    )!,
    // Triple-barrel cannon / starburst upgrade emblem
    iconWeapon: Skia.Path.MakeFromSVGString(
      'M 0 -11 L 2.6 -3.5 L 10.5 -3.5 L 4.2 1.2 L 6.5 9.5 L 0 4.8 L -6.5 9.5 L -4.2 1.2 L -10.5 -3.5 L -2.6 -3.5 Z',
    )!,
    // Craggy faceted rock/mountain silhouette & sunlit ridge
    rockPoly: polyPath([
      [1.0, -0.15], [0.85, 0.45], [0.42, 0.88], [-0.15, 0.98], [-0.72, 0.72],
      [-0.98, 0.22], [-0.88, -0.45], [-0.4, -0.92], [0.22, -0.95], [0.75, -0.65],
    ]),
    rockRidge: polyPath([
      [0.35, -0.25], [0.15, 0.35], [-0.45, 0.3], [-0.6, -0.25], [-0.2, -0.62],
    ]),
    // Supersonic Mach shockwave cone
    machCone: Skia.Path.MakeFromSVGString('M 1.6 0 L -0.9 -1.5 L -0.75 -1.5 L 1.75 0 L -0.75 1.5 L -0.9 1.5 Z')!,
    enemyMark: Skia.Path.MakeFromSVGString('M -6 -6 L 6 -6 L 0 4 Z')!,
    birdWingPath: Skia.Path.MakeFromSVGString('M 0.28 0 Q 0.12 -0.52 -0.22 -1.0 Q -0.45 -0.75 -0.35 -0.35 Q -0.22 -0.12 -0.18 0 Q -0.22 0.12 -0.35 0.35 Q -0.45 0.75 -0.22 1.0 Q 0.12 0.52 0.28 0 Z')!,
    birdTailPath: Skia.Path.MakeFromSVGString('M -0.15 0 L -0.68 -0.24 L -0.74 0 L -0.68 0.24 Z')!,
    partWingChunk: polyPath([[-1.1, -0.55], [0.9, -0.35], [1.1, 0.45], [0.1, 0.55], [-0.45, 0.15], [-0.95, 0.45]]),
    partAileron: polyPath([[-1.2, -0.26], [1.2, -0.26], [1.05, 0.28], [-1.05, 0.28]]),
    partTailFin: polyPath([[-0.8, -0.7], [0.65, -0.2], [0.9, 0.55], [-0.35, 0.72], [-0.75, 0.15]]),
    partHullPlate: polyPath([[-0.9, -0.48], [0.85, -0.4], [0.95, 0.18], [0.35, 0.5], [-0.75, 0.44]]),
    partCanopyGlass: polyPath([[-0.75, -0.2], [0.8, -0.45], [0.35, 0.55], [-0.4, 0.3]]),
    partCowling: polyPath([[-0.85, -0.55], [0.7, -0.55], [0.95, 0.25], [0.25, 0.45], [-0.6, 0.38]]),
    partStrut: polyPath([[-1.1, -0.14], [0.1, -0.18], [1.15, 0.08], [1.05, 0.28], [0.05, 0.06], [-1.05, 0.12]]),
    woodLogPath: polyPath([[-1.1, -0.26], [0.9, -0.22], [1.25, -0.04], [0.85, 0.24], [-1.15, 0.22], [-0.95, 0.02]]),
    treeBranchPath: polyPath([[-1.0, 0], [0.1, -0.2], [0.9, -0.75], [0.45, -0.05], [1.15, 0.25], [0.25, 0.2], [-0.3, 0.7]]),
    leafShardPath: Skia.Path.MakeFromSVGString('M -0.9 0 Q 0 -0.65 1.05 0 Q 0 0.65 -0.9 0 Z')!,
    woodSplinterPath: polyPath([[-1.1, -0.1], [1.2, 0], [-1.0, 0.14]]),
    flameTonguePath: Skia.Path.MakeFromSVGString('M -0.45 -0.22 Q 0.25 -0.36 1.28 0 Q 0.25 0.36 -0.45 0.22 Q -0.72 0 -0.45 -0.22 Z')!,
    vortexBandPath: spiralRibbonPath(0.21, 0.77, 2.55, 0.055),
    vortexStreakPath: spiralRibbonPath(0.19, 0.74, 3.15, 0.022),
    fill: {},
    outline: paint('#1b1b2f', 0.12),
    font,
    smallFont,
    p: {
      sky: paint(COLORS.sky),
      grid: paint(COLORS.grid, 2),
      cloud: paint(COLORS.cloud),
      zone: paint(COLORS.zone),
      border: paint(COLORS.border, 6),
      bullet: paint(COLORS.bullet, 3),
      bulletGlow: paint('#00e5ff', 5.5, 0.45),
      bulletCore: paint('#ffffff', 2.2),
      missile: paint(COLORS.missile),
      trail: paint('#ffffff', 0, 0.35),
      shield: paint('#00e5ff', 3, 0.8),
      hpBg: paint('#050c18', 0, 0.65),
      hpFg: paint('#00f5d4'),
      hpLow: paint('#ff2a4a'),
      text: paint('#ffffff'),
      textShadow: paint('#000000', 0, 0.7),
      shadow: paint('#000000', 0, 0.22),
      fx: paint('#ffb703'),
      fxSmoke: paint('#334155'),
      spark: paint('#fff3b0'),
      sparkStreak: paint('#ffeedd', 2.2),
      starGold: paint('#ffd23f'),
      starCore: paint('#fff8d6'),
      miniBg: paint('#050f1d', 0, 0.65),
      miniBorder: paint('#00e5ff', 1.5, 0.7),
      arrow: paint('#ffffff'),
      lock: paint('#ff2a4a', 2),
      pole: paint('#ffffff', 3),
      aimLine: paint('#00e5ff', 2, 0.45),
      aimChevron: paint('#00e5ff', 2.5, 0.85),
      aimGlow: paint('#00e5ff', 0, 0.25),
      alertVignette: paint('#ff1e42', 8, 0.4),
      techBracket: paint('#00e5ff', 2, 0.4),
      birdOutline: paint('#0f172a', 0.12),
      birdWing: paint('#e2e8f0'),
      birdTip: paint('#334155'),
      birdBody: paint('#f8fafc'),
      birdBeak: paint('#f59e0b'),
      cloudShadow: paint('rgba(0, 10, 28, 0.16)'),
      cloudShade: paint('rgba(165, 195, 225, 0.52)'),
      cloudBody: paint('rgba(255, 255, 255, 0.80)'),
      cloudCrest: paint('rgba(255, 255, 255, 0.96)'),
      cloudVapor: paint('rgba(255, 255, 255, 0.88)'),
      cloudMist: paint('rgba(240, 248, 255, 0.72)'),
      craterSoot: paint('rgba(15, 12, 10, 0.7)'),
      craterBowl: paint('rgba(5, 5, 5, 0.88)'),
      craterEmber: paint('#ff6b1a', 2.2),
      craterEmberGlow: paint('#ff3300', 0, 0.45),
      groundShockwave: paint('rgba(230, 195, 150, 0.68)', 3),
      groundShockwaveWater: paint('rgba(200, 240, 255, 0.78)', 3),
      groundFireCore: paint('#ffffff'),
      groundFireMid: paint('#ff9900'),
      groundFireOuter: paint('#e62200'),
      groundSmoke: paint('rgba(28, 32, 38, 0.75)'),
      missileShadow: paint('rgba(0, 8, 20, 0.3)'),
      casing: paint('#fbbf24', 0, 0.9),
      // Enhanced explosion paints (Sky Force Reloaded cinematic fireballs)
      boomBloom: paint('#ff4400', 0, 0.35),
      boomFireOuter: paint('#cc2200'),
      boomFireMid: paint('#ff6600'),
      boomFireInner: paint('#ff9922'),
      boomFireCore: paint('#ffffcc'),
      boomCoreWhite: paint('#ffffff'),
      boomEmber: paint('#ffaa00', 0, 0.85),
      boomSmokeRing: paint('rgba(40, 20, 10, 0.55)'),
      boomHeatDistort: paint('rgba(255, 60, 20, 0.18)'),
      boomFlash: paint('#ffffff', 0, 0.65),
      // Enhanced bullet paints (glowing plasma bolts)
      bulletOuter: paint('#ff2200', 0, 0.45),
      bulletFlame: paint('#ff5500', 0, 0.85),
      bulletHot: paint('#ff8800'),
      bulletCoreHot: paint('#ffcc44'),
      bulletWhiteHot: paint('#ffffff'),
      bulletTrailGlow: paint('#ff4400', 0, 0.3),
      partOutline: paint('#090d16', 0.24, 0.92),
      partScorch: paint('#0a0c10', 0, 0.72),
      partGlass: paint('#7dd3fc', 0, 0.85),
      partGlassGlint: paint('#e0f2fe', 0, 0.9),
      partRivet: paint('#cbd5e1'),
      partOil: paint('#0f172a', 0, 0.82),
      woodBark: paint('#4a2c14'),
      woodCore: paint('#d6b37c'),
      woodSplinter: paint('#c29b61'),
      // HDR radial gradient explosion shaders
      hdrFlash: radialPaint(['#ffffff', '#fef9c3', '#ff9900', 'rgba(255,80,0,0)'], [0, 0.28, 0.62, 1]),
      hdrFireball: radialPaint(['#ffffff', '#fde047', '#ff7b00', '#dc2626', 'rgba(80,10,0,0)'], [0, 0.22, 0.5, 0.78, 1]),
      hdrGlowHalo: radialPaint(['rgba(255,150,40,0.46)', 'rgba(255,65,10,0.2)', 'rgba(0,0,0,0)'], [0, 0.48, 1]),
      hdrLitSmoke: radialPaint(['rgba(165,65,22,0.78)', 'rgba(52,40,36,0.68)', 'rgba(24,24,27,0.42)', 'rgba(15,15,18,0)'], [0, 0.35, 0.72, 1]),
      hdrSmokeCloud: radialPaint(['rgba(30,32,38,0.86)', 'rgba(48,52,60,0.62)', 'rgba(65,70,80,0.28)', 'rgba(24,26,30,0)'], [0, 0.38, 0.74, 1]),
      hdrWaterPlume: radialPaint(['rgba(255,255,255,0.9)', 'rgba(186,230,253,0.65)', 'rgba(14,165,233,0.25)', 'rgba(14,165,233,0)'], [0, 0.32, 0.7, 1]),
      hdrFlameTongue: radialPaint(['#ffffff', '#fde047', '#ff6b00', 'rgba(220,30,0,0)'], [0, 0.3, 0.68, 1]),
      blastRingWarm: paint('#ffecb3', 3.4, 0.9),
      blastRingOuter: paint('#ff9800', 2.0, 0.7),
      // Realistic tornado / typhoon vortex shaders
      vortexOuterCloud: radialPaint(['rgba(8,20,38,0.6)', 'rgba(18,40,68,0.46)', 'rgba(42,88,128,0.22)', 'rgba(14,116,144,0)'], [0, 0.36, 0.74, 1]),
      vortexFunnelWall: radialPaint(['rgba(3,8,18,0.88)', 'rgba(10,24,42,0.72)', 'rgba(186,230,253,0.72)', 'rgba(56,120,165,0.45)', 'rgba(15,23,42,0)'], [0, 0.24, 0.45, 0.74, 1]),
      vortexWaterSpray: radialPaint(['rgba(255,255,255,0.82)', 'rgba(186,230,253,0.46)', 'rgba(56,189,248,0.16)', 'rgba(56,189,248,0)'], [0, 0.34, 0.7, 1]),
      vortexArmDark: paint('rgba(10,22,40,0.46)'),
      vortexArmMist: paint('rgba(203,234,252,0.34)'),
      vortexArmStreak: paint('rgba(240,249,255,0.54)'),
      vortexDebris: paint('#0f172a', 0, 0.78),
      vortexFoamDot: paint('#e0f2fe', 0, 0.88),
      // 3D corkscrew supercell tornado column & surface whirlpool/dust shaders
      tornadoShadow: radialPaint(['rgba(2,5,12,0.5)', 'rgba(5,10,20,0.32)', 'rgba(0,0,0,0)'], [0, 0.56, 1]),
      tornadoWhirlSea: radialPaint(['rgba(4,16,32,0.8)', 'rgba(14,74,110,0.62)', 'rgba(186,230,253,0.48)', 'rgba(56,189,248,0.16)', 'rgba(14,116,144,0)'], [0, 0.25, 0.55, 0.82, 1]),
      tornadoWhirlDust: radialPaint(['rgba(28,18,10,0.8)', 'rgba(92,64,38,0.62)', 'rgba(168,128,84,0.42)', 'rgba(120,86,52,0.16)', 'rgba(90,60,30,0)'], [0, 0.26, 0.58, 0.84, 1]),
      tornadoColCharcoal: radialPaint(['rgba(6,8,14,0.9)', 'rgba(20,24,32,0.78)', 'rgba(42,48,58,0.48)', 'rgba(60,68,80,0)'], [0, 0.34, 0.72, 1]),
      tornadoSilverRim: radialPaint(['rgba(226,232,240,0.4)', 'rgba(148,163,184,0.2)', 'rgba(71,85,105,0.06)', 'rgba(30,41,59,0)'], [0, 0.36, 0.72, 1]),
      tornadoCoreBlack: radialPaint(['rgba(2,4,8,0.95)', 'rgba(8,10,16,0.76)', 'rgba(15,23,42,0.2)', 'rgba(0,0,0,0)'], [0, 0.42, 0.78, 1]),
      tornadoCondenseBand: paint('rgba(203,213,225,0.28)'),
      tornadoDarkBand: paint('rgba(6,9,15,0.44)'),
      tornadoLightningGlow: radialPaint(['rgba(240,249,255,0.95)', 'rgba(147,197,253,0.65)', 'rgba(59,130,246,0.2)', 'rgba(30,58,138,0)'], [0, 0.28, 0.65, 1]),
      tornadoDustSwirl: paint('rgba(168,130,88,0.34)'),
      tornadoSeaFoamSwirl: paint('rgba(224,242,254,0.42)'),
      tornadoSprite: paint('#ffffff'),
      cloudSpriteShadow: (() => {
        const sp = paint('#ffffff');
        sp.setColorFilter(Skia.ColorFilter.MakeBlend(Skia.Color('#040d1d'), BlendMode.SrcIn));
        return sp;
      })(),
    },
  };
  return cache;
}

const palettePaints: Record<string, Record<keyof MapPalette, SkPaint>> = {};
function mapPaints(pal: MapPalette, key: string) {
  if (!palettePaints[key]) {
    palettePaints[key] = {
      sky: paint(pal.sky),
      grid: paint(pal.grid, 2),
      cloud: paint(pal.cloud),
      zone: paint(pal.zone),
      border: paint(pal.border, 6),
      rock: paint(pal.rock),
      rockEdge: paint(pal.rockEdge, 5),
      rockTop: paint(pal.rockTop),
    };
  }
  return palettePaints[key];
}

function fillFor(color: string): SkPaint {
  const c = getCache();
  if (!c.fill[color]) c.fill[color] = paint(color);
  return c.fill[color];
}

function strokeFor(color: string, width: number): SkPaint {
  const c = getCache();
  const key = `${color}_s${width}`;
  if (!c.fill[key]) c.fill[key] = paint(color, width);
  return c.fill[key];
}

// ---------- Visual effects (client-side only) ----------
type JetPartKind = 'wingChunk' | 'aileron' | 'tailFin' | 'hullPlate' | 'canopyGlass' | 'engineCowling' | 'strut';
const ALL_JET_PARTS: JetPartKind[] = ['wingChunk', 'aileron', 'tailFin', 'hullPlate', 'canopyGlass', 'engineCowling', 'strut'];

interface Fx {
  x: number;
  y: number;
  age: number;
  life: number;
  kind: 'boom' | 'smallboom' | 'spark' | 'flare' | 'flak' | 'dash' | 'dmgText' | 'smokePuff' | 'fireEmber' | 'shockwave' | 'shrapnel' | 'casing' | 'cloak' | 'overdrive' | 'cloudVapor' | 'cloudMist' | 'cloudTrail' | 'groundShockwave' | 'groundFireball' | 'groundSmoke' | 'engineTrail' | 'missileSmoke' | 'jetPart' | 'rivet' | 'oilDrop' | 'woodLog' | 'treeBranch' | 'leafShard' | 'woodSplinter' | 'fireTongue' | 'waterGeyser';
  vx?: number;
  vy?: number;
  text?: string;
  color?: string;
  accentColor?: string;
  part?: JetPartKind;
  hot?: boolean;
  flutter?: number;
  radius?: number;
  angle?: number;
  vAngle?: number;
}

export interface CloudWake {
  x: number;
  y: number;
  dirX: number;
  dirY: number;
  perpX: number;
  perpY: number;
  radius: number;
  age: number;
  life: number;
  split?: boolean;
}

export interface GroundCrater {
  x: number;
  y: number;
  radius: number;
  angle: number;
  age: number;
  life: number;
}

export interface HitArc {
  angle: number; // angle pointing toward the attacker
  age: number;
  life: number;
}

export interface HitMarker {
  x: number;
  y: number;
  age: number;
  life: number;
  isKill: boolean;
  shielded: boolean;
}

export interface GroundWake {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  age: number;
  life: number;
  color: string;
}

export interface FallingJet {
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  turnRate: number;
  bankSpeed: number;
  type: PlaneType;
  scale: number;
  age: number;
  life: number;
}

export interface CrashedWreck {
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  type: PlaneType;
  scale: number;
  age: number;
  life: number;
}

export class FxSystem {
  list: Fx[] = [];
  craters: GroundCrater[] = [];
  fallingJets: FallingJet[] = [];
  crashedWrecks: CrashedWreck[] = [];
  wakes: CloudWake[] = [];
  groundWakes: GroundWake[] = [];
  hitArcs: HitArc[] = [];
  hitMarkers: HitMarker[] = [];
  shatteredTreeIds = new Set<number>();
  shatteredStumps: ShatteredTreeStump[] = [];
  shatteredClipPath: SkPath | null = null;
  private pendingTreeBlasts: { x: number; y: number }[] = [];
  private terrainKey = '';
  planeMoisture: Record<string, number> = {};
  private prevFast: Record<string, boolean> = {};
  private prevHp: Record<string, number> = {};
  private shedTimers: Record<string, number> = {};
  private lastHitBurstAt: Record<string, number> = {};
  private planeMeta: Record<string, { type: PlaneType; angle: number; speed: number; base: string; wing: string; light: string; accent: string }> = {};
  private simTime = 0;
  private smokeTimer = 0;
  private wakeDropTimer = 0;

  spawnHitBreakage(
    x: number,
    y: number,
    planeAngle: number,
    planeSpeed: number,
    baseColor: string,
    wingColor: string,
    accentColor: string,
    dmg: number,
    isHeavy: boolean,
  ) {
    const cosP = Math.cos(planeAngle);
    const sinP = Math.sin(planeAngle);
    const perpX = -sinP;
    const perpY = cosP;
    const partCount = isHeavy || dmg >= 22 ? 12 : dmg >= 13 ? 7 : 5;
    const rivetCount = isHeavy || dmg >= 22 ? 10 : 6;
    const oilCount = isHeavy || dmg >= 22 ? 6 : 3;

    // Flying structural aircraft chunks peeling back & outward from impact
    for (let i = 0; i < partCount; i++) {
      const part = ALL_JET_PARTS[Math.floor(Math.random() * ALL_JET_PARTS.length)];
      const side = Math.random() > 0.5 ? 1 : -1;
      const latSpd = (55 + Math.random() * 145) * side;
      const backSpd = Math.max(40, planeSpeed * (0.28 + Math.random() * 0.42));
      const color =
        part === 'wingChunk' || part === 'aileron' ? wingColor :
        part === 'canopyGlass' ? '#7dd3fc' :
        part === 'engineCowling' ? '#1e293b' :
        part === 'strut' ? '#94a3b8' :
        baseColor;
      this.list.push({
        x: x + (Math.random() - 0.5) * 10,
        y: y + (Math.random() - 0.5) * 10,
        vx: -cosP * backSpd + perpX * latSpd,
        vy: -sinP * backSpd + perpY * latSpd,
        age: 0,
        life: (isHeavy ? 1.15 : 0.78) + Math.random() * 0.65,
        kind: 'jetPart',
        part,
        color,
        accentColor: part === 'tailFin' || part === 'wingChunk' ? accentColor : undefined,
        hot: isHeavy ? Math.random() < 0.78 : Math.random() < 0.35,
        flutter: 9 + Math.random() * 14,
        radius: (isHeavy ? 7.8 : 5.2) + Math.random() * (isHeavy ? 5.2 : 4.2),
        angle: Math.random() * Math.PI * 2,
        vAngle: (Math.random() - 0.5) * 26,
      });
    }

    // High-velocity metallic rivets, bolts & hull chips
    for (let i = 0; i < rivetCount; i++) {
      const a = planeAngle + Math.PI + (Math.random() - 0.5) * 2.1;
      const spd = 95 + Math.random() * 185;
      this.list.push({
        x: x + (Math.random() - 0.5) * 6,
        y: y + (Math.random() - 0.5) * 6,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd,
        age: 0,
        life: 0.45 + Math.random() * 0.35,
        kind: 'rivet',
        radius: 1.5 + Math.random() * 1.4,
      });
    }

    // Ruptured hydraulic / fuel oil spray droplets
    for (let i = 0; i < oilCount; i++) {
      const a = planeAngle + Math.PI + (Math.random() - 0.5) * 1.3;
      const spd = 65 + Math.random() * 120;
      this.list.push({
        x,
        y,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd,
        age: 0,
        life: 0.42 + Math.random() * 0.28,
        kind: 'oilDrop',
        radius: 2.0 + Math.random() * 2.0,
      });
    }
  }

  private readonly dispOut = { x: 0, y: 0, scale: 1, rot: 0 };

  getCloudDisplacement(wx: number, wy: number, lobeR: number): { x: number; y: number; scale: number; rot: number } {
    if (this.wakes.length === 0) {
      this.dispOut.x = 0;
      this.dispOut.y = 0;
      this.dispOut.scale = 1;
      this.dispOut.rot = 0;
      return this.dispOut;
    }
    let dispX = 0;
    let dispY = 0;
    let rotDeg = 0;
    let maxSplit = 0;
    for (let i = 0; i < this.wakes.length; i++) {
      const wk = this.wakes[i];
      const dx = wx - wk.x;
      const dy = wy - wk.y;
      const d2 = dx * dx + dy * dy;
      const maxR = wk.radius + lobeR * 0.75;
      if (d2 < maxR * maxR) {
        const d = Math.sqrt(d2);
        const tLife = 1 - wk.age / wk.life;
        const tDist = 1 - d / maxR;
        const strength = tLife * tDist;
        const lateral = dx * wk.perpX + dy * wk.perpY;
        const sign = lateral >= 0 ? 1 : -1;

        if (wk.split) {
          if (strength > maxSplit) maxSplit = strength;
          // Forward slipstream tug, wide lateral split & aerodynamic outward peel twist
          const fwdPush = strength * 16.0;
          const latPush = strength * 68.0;
          dispX += wk.dirX * fwdPush + wk.perpX * sign * latPush;
          dispY += wk.dirY * fwdPush + wk.perpY * sign * latPush;
          rotDeg += sign * strength * 28.0;
        } else {
          // Aerodynamic cloud wobble + subtle slipstream ripple when flying through normally
          const wobble = Math.sin(wk.age * 16 + wx * 0.06 + wy * 0.06) * strength * 7.5;
          const fwdPush = strength * 13.0;
          const latPush = strength * 9.0 + wobble;
          dispX += wk.dirX * fwdPush + wk.perpX * sign * latPush;
          dispY += wk.dirY * fwdPush + wk.perpY * sign * latPush;
          rotDeg += Math.sin(wk.age * 12 + wx * 0.05) * strength * 11.0;
        }
      }
    }
    this.dispOut.x = Math.max(-78, Math.min(78, dispX));
    this.dispOut.y = Math.max(-78, Math.min(78, dispY));
    this.dispOut.scale = Math.max(0.54, 1 - maxSplit * 0.44);
    this.dispOut.rot = Math.max(-35, Math.min(35, rotDeg));
    return this.dispOut;
  }

  spawnGroundExplosion(x: number, y: number) {
    // Register persistent ground crater
    this.craters.push({
      x,
      y,
      radius: 22 + Math.random() * 8,
      angle: Math.random() * Math.PI * 2,
      age: 0,
      life: 14.0,
    });
    if (this.craters.length > 35) this.craters.splice(0, this.craters.length - 35);
    this.pendingTreeBlasts.push({ x, y });

    // Kinetic dual-wave ground shockwave blast rings
    this.list.push({
      x,
      y,
      age: 0,
      life: 0.52,
      kind: 'groundShockwave',
      radius: 125,
    });

    // Multi-lobed volumetric fireball dome
    this.list.push({
      x,
      y,
      age: 0,
      life: 0.68,
      kind: 'groundFireball',
      radius: 38,
    });
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + (Math.random() - 0.5) * 0.45;
      const dist = 10 + Math.random() * 16;
      this.list.push({
        x: x + Math.cos(a) * dist,
        y: y + Math.sin(a) * dist,
        vx: Math.cos(a) * 38,
        vy: Math.sin(a) * 38 - 16,
        age: 0,
        life: 0.48 + Math.random() * 0.22,
        kind: 'groundFireball',
        radius: 22 + Math.random() * 10,
      });
    }

    // Directional supersonic flame jets (fire tongues)
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 + (Math.random() - 0.5) * 0.4;
      const spd = 85 + Math.random() * 130;
      this.list.push({
        x: x + Math.cos(a) * 6,
        y: y + Math.sin(a) * 6,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd - 14,
        angle: a,
        age: 0,
        life: 0.22 + Math.random() * 0.14,
        kind: 'fireTongue',
        radius: 16 + Math.random() * 14,
      });
    }

    // Billowing dark soot / underlit charcoal smoke rising from the crater
    for (let i = 0; i < 8; i++) {
      this.list.push({
        x: x + (Math.random() - 0.5) * 24,
        y: y + (Math.random() - 0.5) * 16,
        vx: (Math.random() - 0.5) * 34,
        vy: -36 - Math.random() * 32,
        age: 0,
        life: 1.3 + Math.random() * 0.6,
        kind: 'groundSmoke',
        radius: 16 + Math.random() * 11,
      });
    }

    // Glowing embers rising out of the fireball
    for (let i = 0; i < 10; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 45 + Math.random() * 95;
      this.list.push({
        x: x + (Math.random() - 0.5) * 14,
        y: y + (Math.random() - 0.5) * 14,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd - 26,
        age: 0,
        life: 0.45 + Math.random() * 0.35,
        kind: 'fireEmber',
        radius: 4 + Math.random() * 4,
      });
    }

    // Radial starburst of tumbling dirt clods, scorching shrapnel & debris
    const debrisColors = ['#ff7700', '#4a2c14', '#1e1e1e', '#ffaa00'];
    for (let i = 0; i < 18; i++) {
      const a = (i / 10) * Math.PI * 2 + (Math.random() - 0.5) * 0.5;
      const spd = 90 + Math.random() * 160;
      this.list.push({
        x,
        y,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd - 20,
        age: 0,
        life: 0.9 + Math.random() * 0.5,
        kind: 'shrapnel',
        radius: 4 + Math.random() * 6,
        angle: Math.random() * Math.PI * 2,
        vAngle: (Math.random() - 0.5) * 16,
        color: debrisColors[i % debrisColors.length],
      });
    }

    // Fiery molten sparks
    for (let i = 0; i < 22; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 120 + Math.random() * 200;
      this.list.push({
        x,
        y,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd,
        age: 0,
        life: 0.35 + Math.random() * 0.25,
        kind: 'spark',
      });
    }
  }

  push(events: GameEvent[], myId?: string) {
    // Map recent hit coordinates or kill victim to planeMeta so explosions inherit the exact paint & angle
    const batchHits: { x: number; y: number; victim: string }[] = [];
    let fallbackKillVictim: string | undefined;
    for (const ev of events) {
      if (ev.t === 'hit' && ev.victim) batchHits.push({ x: ev.x, y: ev.y, victim: ev.victim });
      else if (ev.t === 'kill' && ev.victim) fallbackKillVictim = ev.victim;
    }
    const resolveVictimMeta = (ex: number, ey: number) => {
      let bestId: string | undefined;
      let bestD2 = 120 * 120;
      for (const h of batchHits) {
        const d2 = (h.x - ex) * (h.x - ex) + (h.y - ey) * (h.y - ey);
        if (d2 < bestD2) {
          bestD2 = d2;
          bestId = h.victim;
        }
      }
      const id = bestId ?? fallbackKillVictim;
      return id ? this.planeMeta[id] : undefined;
    };

    for (const e of events) {
      if (e.t === 'explode') {
        const isGround = Boolean(e.ground);
        if (isGround) {
          this.spawnGroundExplosion(e.x, e.y);
        } else {
          const victimMeta = resolveVictimMeta(e.x, e.y);
          const vBase = victimMeta?.base ?? '#334155';
          const vWing = victimMeta?.wing ?? '#475569';
          const vAccent = victimMeta?.light ?? victimMeta?.accent ?? '#ff5500';
          const vAngle = victimMeta?.angle ?? Math.random() * Math.PI * 2;
          const vSpeed = victimMeta?.speed ?? 190;

          // Randomly send shot-down planes into an out-of-control spiral crash vs instant mid-air detonation
          if (e.big && victimMeta && Math.random() < 0.55) {
            const turnSign = Math.random() > 0.5 ? 1 : -1;
            const crashScale = PLANES[victimMeta.type].radius * 1.25;
            this.fallingJets.push({
              x: e.x,
              y: e.y,
              vx: Math.cos(vAngle) * Math.max(130, vSpeed * 0.88),
              vy: Math.sin(vAngle) * Math.max(130, vSpeed * 0.88),
              angle: vAngle,
              turnRate: turnSign * (1.45 + Math.random() * 1.55),
              bankSpeed: 7.5 + Math.random() * 4.5,
              type: victimMeta.type,
              scale: crashScale,
              age: 0,
              life: 1.05 + Math.random() * 0.5,
            });
            if (this.fallingJets.length > 10) this.fallingJets.shift();

            // Initial crippling mid-air hit blast + flying damaged parts before the death spiral
            this.list.push({ x: e.x, y: e.y, age: 0, life: 0.44, kind: 'shockwave', radius: 110 });
            for (const part of ['wingChunk', 'canopyGlass', 'tailFin'] as JetPartKind[]) {
              const a = vAngle + (Math.random() - 0.5) * 2.2;
              const spd = 95 + Math.random() * 130;
              this.list.push({
                x: e.x,
                y: e.y,
                vx: Math.cos(a) * spd,
                vy: Math.sin(a) * spd,
                age: 0,
                life: 1.15 + Math.random() * 0.45,
                kind: 'jetPart',
                part,
                color: part === 'canopyGlass' ? '#7dd3fc' : vWing,
                accentColor: vAccent,
                hot: true,
                flutter: 10 + Math.random() * 10,
                radius: 10.5 + Math.random() * 3.5,
                angle: Math.random() * Math.PI * 2,
                vAngle: (Math.random() - 0.5) * 22,
              });
            }
            this.list.push({ x: e.x, y: e.y, age: 0, life: 0.62, kind: 'smallboom' });
            continue;
          }

          // 1) Kinetic shockwave ring & smoke puffs behind the fireball
          this.list.push({ x: e.x, y: e.y, age: 0, life: e.big ? 0.68 : 0.44, kind: 'shockwave', radius: e.big ? 165 : 105 });
          const smokeCount = e.big ? 10 : 5;
          for (let i = 0; i < smokeCount; i++) {
            this.list.push({
              x: e.x + (Math.random() - 0.5) * (e.big ? 22 : 12),
              y: e.y + (Math.random() - 0.5) * (e.big ? 22 : 12),
              vx: (Math.random() - 0.5) * (e.big ? 52 : 36),
              vy: -16 - Math.random() * (e.big ? 36 : 22),
              age: 0,
              life: (e.big ? 1.55 : 0.85) + Math.random() * 0.45,
              kind: 'smokePuff',
              radius: (e.big ? 14 : 11) + Math.random() * (e.big ? 10 : 7),
            });
          }

          // 2) Directional fiery blast jets shooting from the detonation core
          const tongueCount = e.big ? 14 : 7;
          for (let i = 0; i < tongueCount; i++) {
            const a = (i / tongueCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.5;
            const spd = (e.big ? 120 : 85) + Math.random() * (e.big ? 170 : 105);
            this.list.push({
              x: e.x + Math.cos(a) * 6,
              y: e.y + Math.sin(a) * 6,
              vx: Math.cos(a) * spd,
              vy: Math.sin(a) * spd,
              angle: a,
              age: 0,
              life: (e.big ? 0.28 : 0.2) + Math.random() * 0.12,
              kind: 'fireTongue',
              radius: (e.big ? 24 : 16) + Math.random() * (e.big ? 16 : 10),
            });
          }

          // 3) Thrown-off wings, tail fins, engine pods, canopy glass & hull chunks!
          if (e.big) {
            // Left & right full swept wings thrown violently perpendicular outward
            for (const side of [-1, 1]) {
              const wingAngle = vAngle + side * (Math.PI * 0.5 + (Math.random() - 0.5) * 0.55);
              const wSpd = 110 + Math.random() * 90;
              this.list.push({
                x: e.x + Math.cos(wingAngle) * 10,
                y: e.y + Math.sin(wingAngle) * 10,
                vx: Math.cos(wingAngle) * wSpd,
                vy: Math.sin(wingAngle) * wSpd,
                age: 0,
                life: 1.6 + Math.random() * 0.65,
                kind: 'jetPart',
                part: 'wingChunk',
                color: vWing,
                accentColor: vAccent,
                hot: true,
                flutter: 8 + Math.random() * 8,
                radius: 15.5 + Math.random() * 4.5,
                angle: wingAngle,
                vAngle: side * (11 + Math.random() * 9),
              });
            }
            // Additional torn tail fins, engine cowlings, canopy glass, hull plates & struts
            const wreckParts: JetPartKind[] = [
              'tailFin', 'tailFin', 'engineCowling', 'engineCowling', 'canopyGlass',
              'hullPlate', 'hullPlate', 'aileron', 'aileron', 'strut', 'wingChunk', 'hullPlate',
            ];
            for (let i = 0; i < wreckParts.length; i++) {
              const a = (i / wreckParts.length) * Math.PI * 2 + (Math.random() - 0.5) * 0.5;
              const spd = 90 + Math.random() * 175;
              const part = wreckParts[i];
              this.list.push({
                x: e.x + (Math.random() - 0.5) * 10,
                y: e.y + (Math.random() - 0.5) * 10,
                vx: Math.cos(a) * spd,
                vy: Math.sin(a) * spd,
                age: 0,
                life: 1.35 + Math.random() * 0.75,
                kind: 'jetPart',
                part,
                color: part === 'canopyGlass' ? '#7dd3fc' : part === 'engineCowling' ? '#1e293b' : part === 'strut' ? '#94a3b8' : part === 'aileron' ? vWing : vBase,
                accentColor: part === 'tailFin' || part === 'wingChunk' || part === 'hullPlate' ? vAccent : undefined,
                hot: i % 2 === 0 || part === 'engineCowling',
                flutter: 10 + Math.random() * 14,
                radius: (part === 'tailFin' || part === 'engineCowling' ? 11.5 : part === 'canopyGlass' ? 11 : 9) + Math.random() * 4.5,
                angle: Math.random() * Math.PI * 2,
                vAngle: (Math.random() - 0.5) * 24,
              });
            }
            // Flaming fuselage shrapnel & molten sparks
            for (let i = 0; i < 16; i++) {
              const a = (i / 16) * Math.PI * 2 + (Math.random() - 0.5) * 0.55;
              const spd = 85 + Math.random() * 140;
              this.list.push({
                x: e.x,
                y: e.y,
                vx: Math.cos(a) * spd,
                vy: Math.sin(a) * spd,
                age: 0,
                life: 1.1 + Math.random() * 0.5,
                kind: 'shrapnel',
                radius: 6 + Math.random() * 6,
                angle: Math.random() * Math.PI * 2,
                vAngle: (Math.random() - 0.5) * 16,
                color: i % 3 === 0 ? '#ffb703' : i % 3 === 1 ? '#333333' : '#ff5500',
              });
            }
            for (let i = 0; i < 12; i++) {
              const a = Math.random() * Math.PI * 2;
              const spd = 60 + Math.random() * 120;
              this.list.push({
                x: e.x + (Math.random() - 0.5) * 12,
                y: e.y + (Math.random() - 0.5) * 12,
                vx: Math.cos(a) * spd,
                vy: Math.sin(a) * spd,
                age: 0,
                life: 0.48 + Math.random() * 0.35,
                kind: 'fireEmber',
                radius: 4.5 + Math.random() * 4,
              });
            }
            for (let i = 0; i < 24; i++) {
              const a = Math.random() * Math.PI * 2;
              const spd = 140 + Math.random() * 210;
              this.list.push({
                x: e.x,
                y: e.y,
                vx: Math.cos(a) * spd,
                vy: Math.sin(a) * spd,
                age: 0,
                life: 0.32 + Math.random() * 0.28,
                kind: 'spark',
              });
            }
          } else {
            // Missile hit impact: thrown-off wing chunk, tail fin, hull debris & glowing shrapnel
            const impactParts: JetPartKind[] = ['wingChunk', 'tailFin', 'aileron', 'hullPlate'];
            for (let i = 0; i < impactParts.length; i++) {
              const a = vAngle + (i % 2 === 0 ? 1 : -1) * (0.9 + Math.random() * 1.4);
              const spd = 85 + Math.random() * 135;
              const part = impactParts[i];
              this.list.push({
                x: e.x + (Math.random() - 0.5) * 8,
                y: e.y + (Math.random() - 0.5) * 8,
                vx: Math.cos(a) * spd,
                vy: Math.sin(a) * spd,
                age: 0,
                life: 0.95 + Math.random() * 0.55,
                kind: 'jetPart',
                part,
                color: part === 'wingChunk' || part === 'aileron' ? vWing : vBase,
                accentColor: vAccent,
                hot: i < 2,
                flutter: 10 + Math.random() * 12,
                radius: (part === 'wingChunk' ? 11.5 : 8.5) + Math.random() * 3.5,
                angle: Math.random() * Math.PI * 2,
                vAngle: (Math.random() - 0.5) * 22,
              });
            }
            for (let i = 0; i < 8; i++) {
              const a = Math.random() * Math.PI * 2;
              const spd = 95 + Math.random() * 145;
              this.list.push({
                x: e.x,
                y: e.y,
                vx: Math.cos(a) * spd,
                vy: Math.sin(a) * spd,
                age: 0,
                life: 0.55 + Math.random() * 0.35,
                kind: 'shrapnel',
                radius: 4.5 + Math.random() * 4.5,
                angle: Math.random() * Math.PI * 2,
                vAngle: (Math.random() - 0.5) * 18,
                color: i % 2 === 0 ? '#ffb703' : '#ff5500',
              });
            }
            for (let i = 0; i < 14; i++) {
              const a = Math.random() * Math.PI * 2;
              const spd = 100 + Math.random() * 165;
              this.list.push({
                x: e.x,
                y: e.y,
                vx: Math.cos(a) * spd,
                vy: Math.sin(a) * spd,
                age: 0,
                life: 0.25 + Math.random() * 0.2,
                kind: 'spark',
              });
            }
          }

          // 4) Push primary fireball burst last so it renders visibly on top of smoke & sparks
          this.list.push({ x: e.x, y: e.y, age: 0, life: e.big ? 1.12 : 0.72, kind: e.big ? 'boom' : 'smallboom' });
        }
      } else if (e.t === 'hit') {
        // High-velocity armor spark shower in all directions
        for (let i = 0; i < 6; i++) {
          const a = (i / 6) * Math.PI * 2 + (Math.random() - 0.5) * 0.7;
          const spd = 110 + Math.random() * 180;
          this.list.push({
            x: e.x,
            y: e.y,
            age: 0,
            life: 0.18 + Math.random() * 0.14,
            kind: 'spark',
            vx: Math.cos(a) * spd,
            vy: Math.sin(a) * spd,
          });
        }
        // Broken & cracked-off aircraft structural parts on hit!
        const meta = e.victim ? this.planeMeta[e.victim] : undefined;
        const baseColor = meta ? meta.base : '#334155';
        const wingColor = meta ? meta.wing : '#475569';
        const accentColor = meta ? meta.accent : '#ffb703';
        const ang = e.dirX !== undefined && e.dirY !== undefined
          ? Math.atan2(e.dirY, e.dirX) + Math.PI
          : (meta ? meta.angle : Math.random() * Math.PI * 2);
        const spd = meta ? meta.speed : 180;
        const dmgVal = e.dmg ?? 10;
        const lightColor = meta ? meta.light : '#ffb703';
        if (!e.shielded && (e.victim || dmgVal >= 8)) {
          this.spawnHitBreakage(e.x, e.y, ang, spd, baseColor, wingColor, lightColor || accentColor, dmgVal, dmgVal >= 20);
          if (e.victim) this.lastHitBurstAt[e.victim] = this.simTime;
        }
        // Floating combat damage numbers with upward drift
        if (e.dmg && e.dmg >= 1) {
          const dmgVal = Math.round(e.dmg);
          const color = dmgVal >= 25 ? '#ff4d4d' : dmgVal >= 14 ? '#ffb703' : '#ffffff';
          this.list.push({
            x: e.x + (Math.random() - 0.5) * 14,
            y: e.y - 8,
            age: 0,
            life: 0.7,
            kind: 'dmgText',
            text: `-${dmgVal}`,
            vx: (Math.random() - 0.5) * 20,
            vy: -48 - Math.random() * 18,
            color,
          });
        }
        // Directional hit arc when local player is struck
        if (myId && e.victim === myId && e.dirX !== undefined && e.dirY !== undefined) {
          this.hitArcs.push({
            angle: Math.atan2(-e.dirY, -e.dirX),
            age: 0,
            life: 0.55,
          });
          if (this.hitArcs.length > 6) this.hitArcs.shift();
        }
        // World-space reticle hitmarker when local player lands a hit
        if (myId && e.attacker === myId && e.victim && e.victim !== myId) {
          this.hitMarkers.push({
            x: e.x,
            y: e.y,
            age: 0,
            life: 0.18,
            isKill: false,
            shielded: Boolean(e.shielded),
          });
          if (this.hitMarkers.length > 10) this.hitMarkers.shift();
        }
      } else if (e.t === 'kill' && myId && e.killer === myId && e.victim !== myId) {
        const last = this.hitMarkers[this.hitMarkers.length - 1];
        if (last) {
          last.isKill = true;
          last.life = 0.32;
        }
      } else if (e.t === 'special') {
        const life = e.kind === 'flare' ? 1.0 : e.kind === 'cloak' ? 1.2 : e.kind === 'overdrive' ? 0.75 : 0.4;
        this.list.push({ x: e.x, y: e.y, age: 0, life, kind: e.kind });
      }
    }
    if (this.list.length > 900) this.list.splice(0, this.list.length - 900);
  }

  private shatterTreesAt(bx: number, by: number, mapId: MapId, arenaW: number, arenaH: number) {
    const terrain = getTerrain(mapId, arenaW, arenaH);
    const blastRadius = 145;
    let addedStumps = false;

    for (let i = 0; i < terrain.trees.length; i++) {
      if (this.shatteredTreeIds.has(i)) continue;
      const tr = terrain.trees[i];
      const dx = tr.x - bx;
      const dy = tr.y - by;
      const reach = blastRadius + tr.r;
      if (dx * dx + dy * dy > reach * reach) continue;

      this.shatteredTreeIds.add(i);
      const baseAngle = Math.atan2(dy, dx);
      this.shatteredStumps.push({
        x: tr.x,
        y: tr.y,
        r: tr.r,
        type: tr.type,
        angle: baseAngle,
      });
      addedStumps = true;

      // 1) Splintered timber logs flying outward from the blast
      for (let k = 0; k < 4; k++) {
        const a = baseAngle + (Math.random() - 0.5) * 1.3;
        const spd = 110 + Math.random() * 125;
        this.list.push({
          x: tr.x + (Math.random() - 0.5) * 8,
          y: tr.y + (Math.random() - 0.5) * 8,
          vx: Math.cos(a) * spd,
          vy: Math.sin(a) * spd,
          age: 0,
          life: 0.9 + Math.random() * 0.55,
          kind: 'woodLog',
          radius: 4.5 + Math.random() * 3.8,
          flutter: 8 + Math.random() * 10,
          angle: Math.random() * Math.PI * 2,
          vAngle: (Math.random() - 0.5) * 20,
        });
      }

      // 2) Torn leafy branches / pine boughs / palm fronds
      const branchColors =
        tr.type === 'palm'
          ? ['#2a6b22', '#4aad3a', '#7dd66a']
          : tr.type === 'pine'
            ? ['#183d21', '#254714', '#32753a']
            : ['#1c4217', '#3c802b', '#62b047'];
      for (let k = 0; k < 4; k++) {
        const a = baseAngle + (Math.random() - 0.5) * 1.9;
        const spd = 95 + Math.random() * 115;
        this.list.push({
          x: tr.x + (Math.random() - 0.5) * tr.r * 0.7,
          y: tr.y + (Math.random() - 0.5) * tr.r * 0.7,
          vx: Math.cos(a) * spd,
          vy: Math.sin(a) * spd,
          age: 0,
          life: 0.95 + Math.random() * 0.5,
          kind: 'treeBranch',
          color: branchColors[k % branchColors.length],
          radius: 4.5 + Math.random() * 3.5,
          flutter: 9 + Math.random() * 12,
          angle: Math.random() * Math.PI * 2,
          vAngle: (Math.random() - 0.5) * 18,
        });
      }

      // 3) Sharp flying wood splinters
      for (let k = 0; k < 10; k++) {
        const a = Math.random() * Math.PI * 2;
        const spd = 135 + Math.random() * 165;
        this.list.push({
          x: tr.x,
          y: tr.y,
          vx: Math.cos(a) * spd,
          vy: Math.sin(a) * spd,
          age: 0,
          life: 0.65 + Math.random() * 0.45,
          kind: 'woodSplinter',
          radius: 3.5 + Math.random() * 3.0,
          angle: a,
          vAngle: (Math.random() - 0.5) * 24,
        });
      }

      // 4) Swirling shattered leaves & pine needles
      for (let k = 0; k < 14; k++) {
        const a = Math.random() * Math.PI * 2;
        const spd = 65 + Math.random() * 155;
        this.list.push({
          x: tr.x + (Math.random() - 0.5) * tr.r,
          y: tr.y + (Math.random() - 0.5) * tr.r,
          vx: Math.cos(a) * spd,
          vy: Math.sin(a) * spd,
          age: 0,
          life: 1.05 + Math.random() * 0.65,
          kind: 'leafShard',
          color: branchColors[k % branchColors.length],
          radius: 2.6 + Math.random() * 2.4,
          flutter: 11 + Math.random() * 14,
          angle: Math.random() * Math.PI * 2,
          vAngle: (Math.random() - 0.5) * 22,
        });
      }
    }

    if (addedStumps) {
      const svg = this.shatteredStumps
        .map((st) => {
          const cr = st.r * 1.32;
          const cx = st.x + st.r * 0.08;
          const cy = st.y + st.r * 0.08;
          return `M ${cx - cr} ${cy} A ${cr} ${cr} 0 1 0 ${cx + cr} ${cy} A ${cr} ${cr} 0 1 0 ${cx - cr} ${cy} Z`;
        })
        .join(' ');
      this.shatteredClipPath = Skia.Path.MakeFromSVGString(svg);
    }
  }

  update(dt: number, planes?: Plane[], clouds?: Cloud[], worldTime = 0, missiles?: Missile[], mapId?: MapId, arenaW = 0, arenaH = 0) {
    this.simTime += dt;
    if (mapId && arenaW > 0 && arenaH > 0) {
      const tKey = `${mapId}_${arenaW}_${arenaH}`;
      if (this.terrainKey !== tKey) {
        this.terrainKey = tKey;
        this.shatteredTreeIds.clear();
        this.shatteredStumps = [];
        this.shatteredClipPath = null;
      }
      if (this.pendingTreeBlasts.length > 0) {
        for (const blast of this.pendingTreeBlasts) {
          this.shatterTreesAt(blast.x, blast.y, mapId, arenaW, arenaH);
          if (mapId === 'ocean') {
            // High-spray ocean splash geyser plumes on sea impacts
            for (let i = 0; i < 7; i++) {
              this.list.push({
                x: blast.x + (Math.random() - 0.5) * 20,
                y: blast.y + (Math.random() - 0.5) * 12,
                vx: (Math.random() - 0.5) * 95,
                vy: -45 - Math.random() * 75,
                age: 0,
                life: 0.65 + Math.random() * 0.35,
                kind: 'waterGeyser',
                radius: 16 + Math.random() * 14,
              });
            }
          }
        }
        this.pendingTreeBlasts = [];
      }
    }
    // 0) Update ground craters, falling out-of-control planes, crashed wrecks & hit arcs
    for (let i = 0; i < this.craters.length; i++) {
      this.craters[i].age += dt;
    }
    this.craters = this.craters.filter((cr) => cr.age < cr.life);

    if (this.fallingJets.length > 0) {
      const keptFalling: FallingJet[] = [];
      for (const fj of this.fallingJets) {
        fj.age += dt;
        fj.angle += fj.turnRate * dt;
        const curSpd = Math.hypot(fj.vx, fj.vy) * (1 - 0.18 * dt);
        fj.vx = Math.cos(fj.angle) * curSpd;
        fj.vy = Math.sin(fj.angle) * curSpd;
        fj.x += fj.vx * dt;
        fj.y += fj.vy * dt;
        if (arenaW > 200 && arenaH > 200) {
          fj.x = Math.max(90, Math.min(arenaW - 90, fj.x));
          fj.y = Math.max(90, Math.min(arenaH - 90, fj.y));
        }
        // Dense black spiraling smoke & fire trail during death dive
        if (Math.random() < dt * 28 && this.list.length < 950) {
          this.list.push({
            x: fj.x - Math.cos(fj.angle) * 10,
            y: fj.y - Math.sin(fj.angle) * 10,
            vx: (Math.random() - 0.5) * 26,
            vy: (Math.random() - 0.5) * 26,
            age: 0,
            life: 0.72 + Math.random() * 0.35,
            kind: Math.random() < 0.68 ? 'smokePuff' : 'fireEmber',
            radius: 7 + Math.random() * 5,
          });
        }
        if (fj.age >= fj.life) {
          this.spawnGroundExplosion(fj.x, fj.y);
          this.crashedWrecks.push({
            x: fj.x,
            y: fj.y,
            vx: Math.cos(fj.angle) * 175,
            vy: Math.sin(fj.angle) * 175,
            angle: fj.angle,
            type: fj.type,
            scale: fj.scale,
            age: 0,
            life: 16.0,
          });
          if (this.crashedWrecks.length > 14) this.crashedWrecks.shift();
        } else {
          keptFalling.push(fj);
        }
      }
      this.fallingJets = keptFalling;
    }

    if (this.crashedWrecks.length > 0) {
      const skidDecay = Math.exp(-dt * 5.8);
      for (const wr of this.crashedWrecks) {
        wr.age += dt;
        wr.x += wr.vx * dt;
        wr.y += wr.vy * dt;
        wr.vx *= skidDecay;
        wr.vy *= skidDecay;
        // Smoldering smoke wisps & tiny sparks off grounded wreck
        if (wr.age < 8.5 && Math.random() < dt * 5.5 && this.list.length < 950) {
          this.list.push({
            x: wr.x + (Math.random() - 0.5) * 14,
            y: wr.y + (Math.random() - 0.5) * 14,
            vx: (Math.random() - 0.5) * 14,
            vy: -14 - Math.random() * 14,
            age: 0,
            life: 0.7 + Math.random() * 0.4,
            kind: Math.random() < 0.78 ? 'missileSmoke' : 'fireEmber',
            radius: 4.5 + Math.random() * 3.5,
            angle: Math.random() * Math.PI * 2,
            vAngle: (Math.random() - 0.5) * 1.6,
          });
        }
      }
      this.crashedWrecks = this.crashedWrecks.filter((wr) => wr.age < wr.life);
    }
    for (let i = 0; i < this.hitArcs.length; i++) {
      this.hitArcs[i].age += dt;
    }
    this.hitArcs = this.hitArcs.filter((ha) => ha.age < ha.life);
    for (let i = 0; i < this.hitMarkers.length; i++) {
      this.hitMarkers[i].age += dt;
    }
    this.hitMarkers = this.hitMarkers.filter((hm) => hm.age < hm.life);

    // Update ground surface wakes under flying shadows
    for (let i = 0; i < this.groundWakes.length; i++) {
      const gw = this.groundWakes[i];
      gw.age += dt;
      gw.x += gw.vx * dt;
      gw.y += gw.vy * dt;
    }
    this.groundWakes = this.groundWakes.filter((gw) => gw.age < gw.life);
    if (this.groundWakes.length > 260) this.groundWakes.splice(0, this.groundWakes.length - 260);

    // 1) Update active cloud wakes
    for (let i = 0; i < this.wakes.length; i++) {
      this.wakes[i].age += dt;
    }
    this.wakes = this.wakes.filter((wk) => wk.age < wk.life);
    if (this.wakes.length > 70) this.wakes.splice(0, this.wakes.length - 70);

    // 2) Update active particles
    for (const f of this.list) {
      f.age += dt;
      if (f.vx) f.x += f.vx * dt;
      if (f.vy) f.y += f.vy * dt;
      if (f.vAngle) f.angle = (f.angle ?? 0) + f.vAngle * dt;
      if (f.kind === 'shrapnel' || f.kind === 'jetPart' || f.kind === 'rivet' || f.kind === 'oilDrop' || f.kind === 'woodLog' || f.kind === 'woodSplinter') {
        f.vx = (f.vx ?? 0) * (f.kind === 'jetPart' ? 0.965 : f.kind === 'woodLog' ? 0.95 : 0.97);
        f.vy = (f.vy ?? 0) * (f.kind === 'jetPart' ? 0.965 : f.kind === 'woodLog' ? 0.95 : 0.97);
      }
      if (f.kind === 'treeBranch' || f.kind === 'leafShard') {
        f.vx = (f.vx ?? 0) * 0.91;
        f.vy = (f.vy ?? 0) * 0.91;
      }
      if (f.kind === 'jetPart' && f.hot && Math.random() < dt * 20 && this.list.length < 900) {
        const isSmoke = Math.random() < 0.65;
        this.list.push({
          x: f.x,
          y: f.y,
          vx: (Math.random() - 0.5) * 22,
          vy: (Math.random() - 0.5) * 22,
          age: 0,
          life: isSmoke ? 0.42 + Math.random() * 0.25 : 0.22 + Math.random() * 0.14,
          kind: isSmoke ? 'missileSmoke' : 'fireEmber',
          radius: isSmoke ? 4.2 + Math.random() * 3.2 : 3.2 + Math.random() * 2.2,
          angle: Math.random() * Math.PI * 2,
          vAngle: (Math.random() - 0.5) * 2,
        });
      }
      if (f.kind === 'groundSmoke' || f.kind === 'smokePuff' || f.kind === 'missileSmoke') {
        f.vx = (f.vx ?? 0) * 0.95;
        f.vy = (f.vy ?? 0) * 0.95;
        f.radius = (f.radius ?? 14) * (1 + dt * (f.kind === 'missileSmoke' ? 0.65 : 1.15));
      }
      if (f.kind === 'groundFireball') {
        f.vx = (f.vx ?? 0) * 0.92;
        f.vy = (f.vy ?? 0) * 0.92;
        f.radius = (f.radius ?? 20) * (1 + dt * 0.95);
      }
      if (f.kind === 'fireTongue') {
        f.vx = (f.vx ?? 0) * 0.88;
        f.vy = (f.vy ?? 0) * 0.88;
        f.radius = (f.radius ?? 18) * (1 + dt * 1.4);
      }
      if (f.kind === 'waterGeyser') {
        f.vx = (f.vx ?? 0) * 0.94;
        f.vy = (f.vy ?? 0) * 0.94 + 55 * dt;
        f.radius = (f.radius ?? 16) * (1 + dt * 1.45);
      }
      if (f.kind === 'cloudVapor' || f.kind === 'cloudTrail') {
        f.vx = (f.vx ?? 0) * 0.94;
        f.vy = (f.vy ?? 0) * 0.94;
        f.radius = (f.radius ?? 5) * (1 + dt * 1.5);
      }
      if (f.kind === 'cloudMist') {
        f.vx = (f.vx ?? 0) * 0.91;
        f.vy = (f.vy ?? 0) * 0.91;
        f.radius = (f.radius ?? 10) * (1 + dt * 2.2);
      }
    }
    this.list = this.list.filter((f) => f.age < f.life);
    // Persistent engine exhaust trails
    if (planes) {
      for (const p of planes) {
        if (!p.alive) {
          this.prevHp[p.id] = p.hp;
          continue;
        }
        const st = PLANES[p.type];
        const scheme = planeScheme(p.type);
        const accent = p.team === 0 ? '#00b4d8' : p.team === 1 ? '#ff3b3b' : '#ffd23f';
        this.planeMeta[p.id] = {
          type: p.type,
          angle: p.angle,
          speed: p.speed,
          base: scheme.base,
          wing: scheme.wing,
          light: scheme.light,
          accent,
        };

        // Detect HP drop directly (covers remote multiplayer clients & crash/zone hits too)
        const prevHp = this.prevHp[p.id];
        if (prevHp !== undefined && p.hp < prevHp - 0.5 && this.simTime - (this.lastHitBurstAt[p.id] ?? -99) > 0.04) {
          const dmg = prevHp - p.hp;
          this.spawnHitBreakage(p.x, p.y, p.angle, p.speed, scheme.base, scheme.wing, accent, dmg, dmg >= 22);
          this.lastHitBurstAt[p.id] = this.simTime;
        }
        this.prevHp[p.id] = p.hp;

        // Continuous while-flying cracked-off parts, rivets, oil & sparks when damaged
        const frac = p.hp / st.hp;
        if (frac < 0.72) {
          const gStress = Math.abs(p.bank ?? 0) > 0.5 || p.afterburnerActive ? 1.55 : 1.0;
          const interval = Math.max(0.085, (0.09 + frac * 0.34) / gStress);
          const nextT = (this.shedTimers[p.id] ?? 0) + dt;
          if (nextT >= interval) {
            this.shedTimers[p.id] = 0;
            const cosP = Math.cos(p.angle);
            const sinP = Math.sin(p.angle);
            const perpX = -sinP;
            const perpY = cosP;
            const pieceCount = frac < 0.28 ? 3 : frac < 0.48 ? 2 : 1;
            for (let k = 0; k < pieceCount; k++) {
              const part = ALL_JET_PARTS[Math.floor(Math.random() * ALL_JET_PARTS.length)];
              const side = Math.random() > 0.5 ? 1 : -1;
              const latSpd = (32 + Math.random() * 90) * side;
              const backSpd = p.speed * (0.22 + Math.random() * 0.32);
              const spawnOffLat = (Math.random() - 0.5) * st.radius * 1.4;
              const color =
                part === 'wingChunk' || part === 'aileron' ? scheme.wing :
                part === 'canopyGlass' ? '#7dd3fc' :
                part === 'engineCowling' ? '#1e293b' :
                part === 'strut' ? '#94a3b8' :
                scheme.base;
              this.list.push({
                x: p.x + perpX * spawnOffLat - cosP * st.radius * 0.3,
                y: p.y + perpY * spawnOffLat - sinP * st.radius * 0.3,
                vx: -cosP * backSpd + perpX * latSpd,
                vy: -sinP * backSpd + perpY * latSpd,
                age: 0,
                life: 0.65 + Math.random() * 0.5,
                kind: 'jetPart',
                part,
                color,
                accentColor: Math.random() < 0.45 ? accent : undefined,
                hot: frac < 0.42 && Math.random() < 0.5,
                flutter: 10 + Math.random() * 14,
                radius: 3.6 + Math.random() * 3.8,
                angle: Math.random() * Math.PI * 2,
                vAngle: (Math.random() - 0.5) * 24,
              });
            }
            // Spraying rivets & leaking oil droplets
            this.list.push({
              x: p.x - cosP * st.radius * 0.4,
              y: p.y - sinP * st.radius * 0.4,
              vx: -cosP * (p.speed * 0.35 + 40) + (Math.random() - 0.5) * 90,
              vy: -sinP * (p.speed * 0.35 + 40) + (Math.random() - 0.5) * 90,
              age: 0,
              life: 0.38 + Math.random() * 0.22,
              kind: Math.random() < 0.5 ? 'oilDrop' : 'rivet',
              radius: 1.8 + Math.random() * 1.6,
            });
            // Short-circuit electrical sparks snapping off damaged airframes
            if (frac < 0.48) {
              const sSide = Math.random() > 0.5 ? 1 : -1;
              this.list.push({
                x: p.x + perpX * sSide * (st.radius * 0.65),
                y: p.y + perpY * sSide * (st.radius * 0.65),
                vx: -cosP * 60 + perpX * sSide * 85,
                vy: -sinP * 60 + perpY * sSide * 85,
                age: 0,
                life: 0.16 + Math.random() * 0.12,
                kind: 'spark',
              });
            }
          } else {
            this.shedTimers[p.id] = nextT;
          }
        }
        const cosP = Math.cos(p.angle);
        const sinP = Math.sin(p.angle);
        this.list.push({
          x: p.x - cosP * st.radius * 1.1,
          y: p.y - sinP * st.radius * 1.1,
          vx: -cosP * 14,
          vy: -sinP * 14,
          age: 0,
          life: 0.55 + Math.random() * 0.25,
          kind: 'engineTrail',
          radius: 2 + Math.random() * 1.6,
        });
      }
      if (this.list.length > 900) this.list.splice(0, this.list.length - 900);
    }
    // World-space rocket exhaust plume + billowing missile smoke trail (curves naturally with rocket trajectory)
    if (missiles && missiles.length > 0) {
      for (const mi of missiles) {
        const cosM = Math.cos(mi.angle);
        const sinM = Math.sin(mi.angle);
        const tailX = mi.x - cosM * 14;
        const tailY = mi.y - sinM * 14;
        this.list.push({
          x: tailX - cosM * 2,
          y: tailY - sinM * 2,
          vx: -cosM * 24 + (Math.random() - 0.5) * 14,
          vy: -sinM * 24 + (Math.random() - 0.5) * 14,
          age: 0,
          life: 0.48 + Math.random() * 0.22,
          kind: 'missileSmoke',
          radius: 2.8 + Math.random() * 1.4,
          angle: Math.random() * Math.PI * 2,
          vAngle: (Math.random() - 0.5) * 1.6,
        });
        this.list.push({
          x: tailX - cosM * 4,
          y: tailY - sinM * 4,
          vx: -cosM * 78 + (Math.random() - 0.5) * 30,
          vy: -sinM * 78 + (Math.random() - 0.5) * 30,
          age: 0,
          life: 0.14 + Math.random() * 0.1,
          kind: 'fireEmber',
          radius: 2.5 + Math.random() * 1.4,
        });
      }
      if (this.list.length > 950) this.list.splice(0, this.list.length - 950);
    }

    // 3) Aircraft cloud interactions & smoke trails
    if (planes) {
      this.wakeDropTimer += dt;
      const dropWake = this.wakeDropTimer >= 0.035;
      if (dropWake) this.wakeDropTimer = 0;

      this.smokeTimer += dt;
      const dropSmoke = this.smokeTimer >= 0.05;
      if (dropSmoke) this.smokeTimer = 0;

      for (const p of planes) {
        if (!p.alive) {
          this.prevHp[p.id] = p.hp;
          continue;
        }
        const st = PLANES[p.type];
        const scheme = planeScheme(p.type);
        const accent = p.team === 0 ? '#00b4d8' : p.team === 1 ? '#ff3b3b' : '#ffd23f';
        this.planeMeta[p.id] = {
          type: p.type,
          angle: p.angle,
          speed: p.speed,
          base: scheme.base,
          wing: scheme.wing,
          light: scheme.light,
          accent,
        };

        // Detect HP drop directly (covers remote multiplayer clients & crash/zone hits too)
        const prevHp = this.prevHp[p.id];
        if (prevHp !== undefined && p.hp < prevHp - 0.5 && this.simTime - (this.lastHitBurstAt[p.id] ?? -99) > 0.04) {
          const dmg = prevHp - p.hp;
          this.spawnHitBreakage(p.x, p.y, p.angle, p.speed, scheme.base, scheme.wing, accent, dmg, dmg >= 22);
          this.lastHitBurstAt[p.id] = this.simTime;
        }
        this.prevHp[p.id] = p.hp;

        // Continuous while-flying cracked-off parts, rivets, oil & sparks when damaged
        const frac = p.hp / st.hp;
        if (frac < 0.72) {
          const gStress = Math.abs(p.bank ?? 0) > 0.5 || p.afterburnerActive ? 1.55 : 1.0;
          const interval = Math.max(0.085, (0.09 + frac * 0.34) / gStress);
          const nextT = (this.shedTimers[p.id] ?? 0) + dt;
          if (nextT >= interval) {
            this.shedTimers[p.id] = 0;
            const cosP = Math.cos(p.angle);
            const sinP = Math.sin(p.angle);
            const perpX = -sinP;
            const perpY = cosP;
            const pieceCount = frac < 0.28 ? 3 : frac < 0.48 ? 2 : 1;
            for (let k = 0; k < pieceCount; k++) {
              const part = ALL_JET_PARTS[Math.floor(Math.random() * ALL_JET_PARTS.length)];
              const side = Math.random() > 0.5 ? 1 : -1;
              const latSpd = (32 + Math.random() * 90) * side;
              const backSpd = p.speed * (0.22 + Math.random() * 0.32);
              const spawnOffLat = (Math.random() - 0.5) * st.radius * 1.4;
              const color =
                part === 'wingChunk' || part === 'aileron' ? scheme.wing :
                part === 'canopyGlass' ? '#7dd3fc' :
                part === 'engineCowling' ? '#1e293b' :
                part === 'strut' ? '#94a3b8' :
                scheme.base;
              this.list.push({
                x: p.x + perpX * spawnOffLat - cosP * st.radius * 0.3,
                y: p.y + perpY * spawnOffLat - sinP * st.radius * 0.3,
                vx: -cosP * backSpd + perpX * latSpd,
                vy: -sinP * backSpd + perpY * latSpd,
                age: 0,
                life: 0.65 + Math.random() * 0.5,
                kind: 'jetPart',
                part,
                color,
                accentColor: Math.random() < 0.45 ? accent : undefined,
                hot: frac < 0.42 && Math.random() < 0.5,
                flutter: 10 + Math.random() * 14,
                radius: 3.6 + Math.random() * 3.8,
                angle: Math.random() * Math.PI * 2,
                vAngle: (Math.random() - 0.5) * 24,
              });
            }
            // Spraying rivets & leaking oil droplets
            this.list.push({
              x: p.x - cosP * st.radius * 0.4,
              y: p.y - sinP * st.radius * 0.4,
              vx: -cosP * (p.speed * 0.35 + 40) + (Math.random() - 0.5) * 90,
              vy: -sinP * (p.speed * 0.35 + 40) + (Math.random() - 0.5) * 90,
              age: 0,
              life: 0.38 + Math.random() * 0.22,
              kind: Math.random() < 0.5 ? 'oilDrop' : 'rivet',
              radius: 1.8 + Math.random() * 1.6,
            });
            // Short-circuit electrical sparks snapping off damaged airframes
            if (frac < 0.48) {
              const sSide = Math.random() > 0.5 ? 1 : -1;
              this.list.push({
                x: p.x + perpX * sSide * (st.radius * 0.65),
                y: p.y + perpY * sSide * (st.radius * 0.65),
                vx: -cosP * 60 + perpX * sSide * 85,
                vy: -sinP * 60 + perpY * sSide * 85,
                age: 0,
                life: 0.16 + Math.random() * 0.12,
                kind: 'spark',
              });
            }
          } else {
            this.shedTimers[p.id] = nextT;
          }
        }

        // Eject spinning brass shell casings while firing
        if (dropSmoke && p.fireCd > st.fireInterval * 0.55) {
          const perpX = -Math.sin(p.angle);
          const perpY = Math.cos(p.angle);
          const side = Math.random() > 0.5 ? 1 : -1;
          const ejectSpd = 55 + Math.random() * 40;
          this.list.push({
            x: p.x + Math.cos(p.angle) * (st.radius * 0.25) + perpX * side * 6,
            y: p.y + Math.sin(p.angle) * (st.radius * 0.25) + perpY * side * 6,
            vx: perpX * side * ejectSpd - Math.cos(p.angle) * 20,
            vy: perpY * side * ejectSpd - Math.sin(p.angle) * 20,
            age: 0,
            life: 0.38 + Math.random() * 0.15,
            kind: 'casing',
            angle: Math.random() * Math.PI * 2,
            vAngle: (Math.random() - 0.5) * 28,
          });
        }

        // Low-HP distress smoke trails
        if (dropSmoke && frac < 0.5) {
          const behindX = p.x - Math.cos(p.angle) * st.radius;
          const behindY = p.y - Math.sin(p.angle) * st.radius;
          this.list.push({
            x: behindX + (Math.random() - 0.5) * 6,
            y: behindY + (Math.random() - 0.5) * 6,
            age: 0,
            life: 0.85 + Math.random() * 0.4,
            kind: 'smokePuff',
            vx: (Math.random() - 0.5) * 14,
            vy: (Math.random() - 0.5) * 14,
            radius: 8 + (1 - frac) * 10,
          });

          if (frac < 0.25) {
            this.list.push({
              x: behindX + (Math.random() - 0.5) * 8,
              y: behindY + (Math.random() - 0.5) * 8,
              age: 0,
              life: 0.35 + Math.random() * 0.2,
              kind: 'fireEmber',
              vx: (Math.random() - 0.5) * 22,
              vy: (Math.random() - 0.5) * 22,
              radius: 4 + Math.random() * 3,
            });
          }
        }

        // Check if inside or slicing through a cloud
        let nearCloud = p.inCloud;
        if (!nearCloud && clouds) {
          for (const cl of clouds) {
            const d2 = (p.x - cl.x) ** 2 + (p.y - cl.y) ** 2;
            if (d2 <= (cl.r + st.radius + 20) ** 2) {
              nearCloud = true;
              break;
            }
          }
        }

        const isOverride =
          worldTime < (p.overdriveUntil ?? 0) ||
          (p.perk?.kind === 'overdrive' && worldTime < p.perk.until) ||
          worldTime < p.dashUntil ||
          worldTime < p.boostUntil;
        const isFast = Boolean(p.afterburnerActive) || isOverride;

        if (nearCloud) {
          const dirX = Math.cos(p.angle);
          const dirY = Math.sin(p.angle);
          const perpX = -dirY;
          const perpY = dirX;

          if (isOverride) {
            // Brief condensation on aircraft cutting through cloud (0.45s)
            this.planeMoisture[p.id] = 0.45;
          }

          // Always wobble clouds softly during normal pass-through; split clouds wide open only during override/dash/boost
          if (dropWake) {
            this.wakes.push({
              x: p.x,
              y: p.y,
              dirX,
              dirY,
              perpX,
              perpY,
              radius: isOverride ? st.radius * 3.4 + 48 : st.radius * 2.1 + 22,
              age: 0,
              life: isOverride ? 2.6 : 1.05,
              split: isOverride,
            });
            if (isOverride || p.afterburnerActive) {
              for (const side of [-1, 1]) {
                this.list.push({
                  x: p.x + perpX * side * (st.radius * 0.9),
                  y: p.y + perpY * side * (st.radius * 0.9),
                  vx: perpX * side * (isOverride ? 36 : 20) + (Math.random() - 0.5) * 14 - dirX * 14,
                  vy: perpY * side * (isOverride ? 36 : 20) + (Math.random() - 0.5) * 14 - dirY * 14,
                  age: 0,
                  life: isOverride ? 0.55 + Math.random() * 0.25 : 0.35 + Math.random() * 0.15,
                  kind: isOverride ? 'cloudMist' : 'cloudVapor',
                  radius: isOverride ? 9 + Math.random() * 6 : 3 + Math.random() * 2,
                });
              }
            }
          }
        }

        // Sonic boom burst the exact frame a jet transitions into Afterburner / Dash / Boost
        if (isFast && !this.prevFast[p.id]) {
          this.list.push({ x: p.x, y: p.y, age: 0, life: 0.32, kind: 'shockwave', radius: st.radius * 3.4 });
        }
        this.prevFast[p.id] = isFast;

        // Wing-shadow ground surface wakes (water spray on ocean, valley dust on farmland)
        if (dropSmoke && (isFast || p.speed > st.minSpeed + (st.maxSpeed - st.minSpeed) * 0.45)) {
          const cosA = Math.cos(p.angle);
          const sinA = Math.sin(p.angle);
          const perpX = -sinA;
          const perpY = cosA;
          const shX = p.x + 28;
          const shY = p.y + 34;
          const span = st.radius * 0.9;
          const wakeColor = mapId === 'ocean' ? '#bae6fd' : '#cbd5e1';
          for (const side of [-1, 1]) {
            this.groundWakes.push({
              x: shX + perpX * side * span,
              y: shY + perpY * side * span,
              vx: perpX * side * (isFast ? 26 : 16) - cosA * 12,
              vy: perpY * side * (isFast ? 26 : 16) - sinA * 12,
              radius: isFast ? 5.5 : 3.8,
              age: 0,
              life: isFast ? 0.85 : 0.6,
              color: wakeColor,
            });
          }
        }

        // Thin aerodynamic wingtip condensation threads (during high-G turns / boost / cloud pass-through)
        const highG = Math.abs(p.bank ?? 0) > 0.52 || isFast;
        const moist = this.planeMoisture[p.id] ?? 0;
        if (moist > 0) this.planeMoisture[p.id] = Math.max(0, moist - dt);
        if ((moist > 0 && dropSmoke) || (highG && dropSmoke)) {
          const moistFrac = moist > 0 ? Math.min(1, moist / 0.45) : 0.65;

          const span = st.radius * 0.85;
          const tipBack = st.radius * 0.2;
          const cosA = Math.cos(p.angle);
          const sinA = Math.sin(p.angle);

          // Left wingtip vortex
          const tipLx = p.x - cosA * tipBack - sinA * span;
          const tipLy = p.y - sinA * tipBack + cosA * span;
          this.list.push({
            x: tipLx,
            y: tipLy,
            vx: -cosA * 6,
            vy: -sinA * 6,
            age: 0,
            life: 0.22 * moistFrac + 0.08,
            kind: 'cloudVapor',
            radius: 1.4 + moistFrac * 0.6,
          });

          // Right wingtip vortex
          const tipRx = p.x - cosA * tipBack + sinA * span;
          const tipRy = p.y - sinA * tipBack - cosA * span;
          this.list.push({
            x: tipRx,
            y: tipRy,
            vx: -cosA * 6,
            vy: -sinA * 6,
            age: 0,
            life: 0.22 * moistFrac + 0.08,
            kind: 'cloudVapor',
            radius: 1.4 + moistFrac * 0.6,
          });
        }
      }
    }
    if (this.list.length > 650) this.list.splice(0, this.list.length - 650);
  }
}

interface CloudLobe {
  ox: number;
  oy: number;
  r: number;
}

type CloudSpriteKind = 'cumulus' | 'wispy';

interface CloudStamp {
  ox: number;
  oy: number;
  r: number;
  deg: number;
  mirrorY: number;
  kind: CloudSpriteKind;
  alpha: number;
}

interface CloudMesh {
  shadowOffset: { x: number; y: number };
  baseLobes: CloudLobe[];
  crestLobes: CloudLobe[];
  stamps: CloudStamp[];
}

const cloudCache = new WeakMap<Cloud, CloudMesh>();

function getCloudMesh(cl: Cloud): CloudMesh {
  let hit = cloudCache.get(cl);
  if (hit) return hit;

  let s = Math.floor(Math.abs(cl.x * 31 + cl.y * 73 + cl.r * 101)) % 2147483647;
  const rnd = () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };

  const baseLobes: CloudLobe[] = [];
  const crestLobes: CloudLobe[] = [];

  // Core central mound (procedural fallback)
  baseLobes.push({ ox: 0, oy: 0, r: cl.r * 0.75 });
  crestLobes.push({ ox: -cl.r * 0.12, oy: -cl.r * 0.14, r: cl.r * 0.52 });

  const numPerimeter = 7 + Math.floor(rnd() * 3);
  for (let i = 0; i < numPerimeter; i++) {
    const baseAngle = (i / numPerimeter) * Math.PI * 2;
    const angle = baseAngle + (rnd() - 0.5) * 0.35;
    const dist = cl.r * (0.36 + rnd() * 0.3);
    const lobeR = cl.r * (0.42 + rnd() * 0.28);
    const ox = Math.cos(angle) * dist;
    const oy = Math.sin(angle) * dist;

    baseLobes.push({ ox, oy, r: lobeR });
    crestLobes.push({
      ox: ox - lobeR * 0.16,
      oy: oy - lobeR * 0.16,
      r: lobeR * 0.6,
    });

    if (rnd() > 0.45) {
      const wAngle = angle + (rnd() - 0.5) * 0.45;
      const wDist = dist + lobeR * 0.55;
      baseLobes.push({
        ox: Math.cos(wAngle) * wDist,
        oy: Math.sin(wAngle) * wDist,
        r: lobeR * 0.42,
      });
    }
  }

  // Bright sunlit white cumulus + wispy cloud cluster (zero dark storm clouds)
  const stamps: CloudStamp[] = [];
  const baseDeg = rnd() * 360;
  // Soft sunlit wispy base veil
  stamps.push({
    ox: (rnd() - 0.5) * cl.r * 0.16,
    oy: cl.r * 0.1,
    r: cl.r * (0.95 + rnd() * 0.15),
    deg: rnd() * 360,
    mirrorY: rnd() > 0.5 ? 1 : -1,
    kind: 'wispy',
    alpha: 0.72,
  });
  // 6 white perimeter puffs arranged around edge so planes cutting through peel left vs right halves apart
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + (rnd() - 0.5) * 0.45;
    const dist = cl.r * (0.42 + rnd() * 0.24);
    const kind: CloudSpriteKind = i % 3 === 1 ? 'wispy' : 'cumulus';
    stamps.push({
      ox: Math.cos(a) * dist,
      oy: Math.sin(a) * dist,
      r: cl.r * (0.58 + rnd() * 0.22),
      deg: baseDeg + i * 57 + rnd() * 30,
      mirrorY: rnd() > 0.5 ? 1 : -1,
      kind,
      alpha: kind === 'wispy' ? 0.76 : 0.9,
    });
  }
  // Luminous central white cumulus crown
  stamps.push({
    ox: -cl.r * 0.08 + (rnd() - 0.5) * cl.r * 0.12,
    oy: -cl.r * 0.08 + (rnd() - 0.5) * cl.r * 0.12,
    r: cl.r * (0.82 + rnd() * 0.14),
    deg: baseDeg,
    mirrorY: rnd() > 0.5 ? 1 : -1,
    kind: 'cumulus',
    alpha: 0.96,
  });

  hit = {
    shadowOffset: { x: 34 + rnd() * 8, y: 46 + rnd() * 10 },
    baseLobes,
    crestLobes,
    stamps,
  };
  cloudCache.set(cl, hit);
  return hit;
}

function getCloudSpriteByKind(kind: CloudSpriteKind): LoadedSprite | null {
  if (kind === 'wispy') return tornadoSprites.cloudWispy;
  return tornadoSprites.cloudCumulus;
}

function drawCloudGroundShadows(
  canvas: SkCanvas,
  clouds: Cloud[],
  visible: (x: number, y: number, pad: number) => boolean,
  fx: FxSystem,
  c: ReturnType<typeof getCache>,
) {
  if (tornadoSprites.cloudCumulus && tornadoSprites.cloudWispy) {
    for (const cl of clouds) {
      if (!visible(cl.x, cl.y, cl.r * 2.5)) continue;
      const mesh = getCloudMesh(cl);
      const sx = cl.x + mesh.shadowOffset.x;
      const sy = cl.y + mesh.shadowOffset.y;
      for (const st of mesh.stamps) {
        const pair = st.kind === 'wispy'
          ? { main: tornadoSprites.cloudWispy, shadow: tornadoSprites.cloudWispyShadow }
          : { main: tornadoSprites.cloudCumulus, shadow: tornadoSprites.cloudCumulusShadow };
        const sprite = pair.shadow ?? pair.main;
        if (!sprite) continue;
        const origX = cl.x + st.ox;
        const origY = cl.y + st.oy;
        const disp = fx.getCloudDisplacement(origX, origY, st.r * 0.75);
        drawCenteredSprite(
          canvas,
          sprite,
          sx + st.ox + disp.x,
          sy + st.oy + disp.y,
          st.r * disp.scale,
          st.deg + disp.rot,
          st.mirrorY,
          st.alpha * 0.2,
          pair.shadow ? c.p.tornadoSprite : c.p.cloudSpriteShadow,
        );
      }
    }
    return;
  }

  const pShadow = c.p.cloudShadow;
  for (const cl of clouds) {
    if (!visible(cl.x, cl.y, cl.r * 2.5)) continue;
    const mesh = getCloudMesh(cl);
    const sx = cl.x + mesh.shadowOffset.x;
    const sy = cl.y + mesh.shadowOffset.y;
    for (const lobe of mesh.baseLobes) {
      const origX = cl.x + lobe.ox;
      const origY = cl.y + lobe.oy;
      const disp = fx.getCloudDisplacement(origX, origY, lobe.r);
      canvas.drawCircle(sx + lobe.ox + disp.x, sy + lobe.oy + disp.y, lobe.r * disp.scale, pShadow);
    }
  }
}

function drawVolumetricClouds(
  canvas: SkCanvas,
  clouds: Cloud[],
  visible: (x: number, y: number, pad: number) => boolean,
  fx: FxSystem,
  c: ReturnType<typeof getCache>,
) {
  if (tornadoSprites.cloudCumulus && tornadoSprites.cloudWispy) {
    for (const cl of clouds) {
      if (!visible(cl.x, cl.y, cl.r * 2.5)) continue;
      const mesh = getCloudMesh(cl);
      for (const st of mesh.stamps) {
        const sprite = getCloudSpriteByKind(st.kind);
        if (!sprite) continue;
        const origX = cl.x + st.ox;
        const origY = cl.y + st.oy;
        const disp = fx.getCloudDisplacement(origX, origY, st.r * 0.75);
        drawCenteredSprite(
          canvas,
          sprite,
          origX + disp.x,
          origY + disp.y,
          st.r * disp.scale,
          st.deg + disp.rot,
          st.mirrorY,
          st.alpha,
          c.p.tornadoSprite,
        );
      }
    }
    return;
  }

  const pShade = c.p.cloudShade;
  const pBody = c.p.cloudBody;
  const pCrest = c.p.cloudCrest;

  for (const cl of clouds) {
    if (!visible(cl.x, cl.y, cl.r * 2.5)) continue;
    const mesh = getCloudMesh(cl);

    for (const lobe of mesh.baseLobes) {
      const origX = cl.x + lobe.ox;
      const origY = cl.y + lobe.oy;
      const disp = fx.getCloudDisplacement(origX, origY, lobe.r);
      canvas.drawCircle(origX + disp.x, origY + disp.y + lobe.r * 0.12, lobe.r * 1.02 * disp.scale, pShade);
    }

    for (const lobe of mesh.baseLobes) {
      const origX = cl.x + lobe.ox;
      const origY = cl.y + lobe.oy;
      const disp = fx.getCloudDisplacement(origX, origY, lobe.r);
      canvas.drawCircle(origX + disp.x, origY + disp.y, lobe.r * disp.scale, pBody);
    }

    for (const lobe of mesh.crestLobes) {
      const origX = cl.x + lobe.ox;
      const origY = cl.y + lobe.oy;
      const disp = fx.getCloudDisplacement(origX, origY, lobe.r);
      canvas.drawCircle(origX + disp.x, origY + disp.y, lobe.r * disp.scale, pCrest);
    }
  }
}

function drawFlag(canvas: SkCanvas, x: number, y: number, color: string, time: number, c: ReturnType<typeof getCache>) {
  // Pole
  canvas.drawLine(x, y + 14, x, y - 22, c.p.pole);
  // Waving cloth
  const wave = Math.sin(time * 8) * 3;
  const d = `M ${x} ${y - 22} L ${x + 22} ${y - 16 + wave} L ${x} ${y - 8} Z`;
  const cloth = Skia.Path.MakeFromSVGString(d);
  if (cloth) {
    canvas.drawPath(cloth, fillFor(color));
    canvas.drawPath(cloth, c.p.miniBorder);
  }
}

function drawGroundCraters(
  canvas: SkCanvas,
  craters: GroundCrater[],
  visible: (x: number, y: number, pad: number) => boolean,
  c: ReturnType<typeof getCache>,
  mapId: string
) {
  const isOcean = mapId === 'ocean';
  for (let i = 0; i < craters.length; i++) {
    const cr = craters[i];
    if (!visible(cr.x, cr.y, cr.radius * 2.5)) continue;

    if (isOcean) {
      // Concentric expanding white water foam blast rings & splash wake
      if (cr.age < 3.0) {
        const t = cr.age / 3.0;
        const wAlpha = Math.max(0, (1 - t) * 0.75);
        c.p.groundShockwaveWater.setAlphaf(wAlpha);
        // Outer expanding foaming spray ring
        canvas.drawCircle(cr.x, cr.y, cr.radius * (1 + t * 2.2), c.p.groundShockwaveWater);
        // Inner splash ring
        if (t < 0.6) {
          c.p.groundShockwaveWater.setAlphaf(wAlpha * 0.8);
          canvas.drawCircle(cr.x, cr.y, cr.radius * (0.5 + t * 1.4), c.p.groundShockwaveWater);
        }
      }
    } else {
      // Land maps: scorched cracked earth + hot molten crater cooling into smoking craters & missile tail wreckage
      const alpha = cr.age > 11.0 ? Math.max(0, (14.0 - cr.age) / 3.0) : 1.0;
      const deg = (cr.angle * 180) / Math.PI;
      if (tornadoSprites.groundScorch) {
        drawCenteredSprite(canvas, tornadoSprites.groundScorch, cr.x, cr.y, cr.radius * 2.05, deg, 1, 0.88 * alpha, c.p.tornadoSprite);
        if (cr.age < 4.5 && tornadoSprites.groundCraterHot) {
          const hotA = cr.age > 2.2 ? Math.max(0, (4.5 - cr.age) / 2.3) : 1;
          drawCenteredSprite(canvas, tornadoSprites.groundCraterHot, cr.x, cr.y, cr.radius * 1.62, deg, 1, hotA * alpha, c.p.tornadoSprite);
        }
        const coolSprite = i % 2 === 0 ? tornadoSprites.groundMissileWreck : tornadoSprites.groundCraterSmoke;
        if (coolSprite && cr.age >= 1.4) {
          const coolIn = Math.min(1, (cr.age - 1.4) / 1.4);
          drawCenteredSprite(canvas, coolSprite, cr.x, cr.y, cr.radius * 1.62, deg, 1, coolIn * alpha * 0.95, c.p.tornadoSprite);
        }
        continue;
      }

      // Outer jagged soot & burnt dirt halo
      c.p.craterSoot.setAlphaf(0.68 * alpha);
      canvas.drawCircle(cr.x, cr.y, cr.radius * 1.25, c.p.craterSoot);

      // 6 radiating jagged scorch ray marks
      for (let rIdx = 0; rIdx < 6; rIdx++) {
        const rayAngle = cr.angle + (rIdx / 6) * Math.PI * 2;
        const rayLen = cr.radius * (1.25 + ((rIdx * 7) % 5) * 0.16);
        canvas.drawLine(
          cr.x + Math.cos(rayAngle) * (cr.radius * 0.35),
          cr.y + Math.sin(rayAngle) * (cr.radius * 0.35),
          cr.x + Math.cos(rayAngle) * rayLen,
          cr.y + Math.sin(rayAngle) * rayLen,
          c.p.craterSoot
        );
      }

      // Inner blackened impact depression bowl
      c.p.craterBowl.setAlphaf(0.85 * alpha);
      canvas.drawCircle(cr.x, cr.y, cr.radius * 0.72, c.p.craterBowl);

      // Molten ember crack fractures (cooling down over 3.5s)
      if (cr.age < 3.5) {
        const emberFrac = 1 - cr.age / 3.5;
        c.p.craterEmberGlow.setAlphaf(0.65 * emberFrac * alpha);
        canvas.drawCircle(cr.x, cr.y, cr.radius * 0.45 * emberFrac, c.p.craterEmberGlow);

        c.p.craterEmber.setAlphaf(0.92 * emberFrac * alpha);
        for (let fIdx = 0; fIdx < 3; fIdx++) {
          const fA = cr.angle + (fIdx / 3) * Math.PI * 2 + 0.35;
          const fLen = cr.radius * 0.38 * emberFrac;
          canvas.drawLine(cr.x, cr.y, cr.x + Math.cos(fA) * fLen, cr.y + Math.sin(fA) * fLen, c.p.craterEmber);
        }
      }
    }
  }
}

// ---------- Main draw ----------
export interface Camera {
  x: number;
  y: number;
  zoom?: number;
  lockProgress?: number;
}

interface LoadedSprite {
  img: SkImage;
  src: SkRect;
}

const UNIT_SPRITE_DST = Skia.XYWHRect(-1, -1, 2, 2);
let tornadoAssetsLoading = false;
const tornadoSprites: {
  funnel: LoadedSprite | null;
  whirlOcean: LoadedSprite | null;
  whirlLand: LoadedSprite | null;
  cloudCumulus: LoadedSprite | null;
  cloudCumulusShadow: LoadedSprite | null;
  cloudWispy: LoadedSprite | null;
  cloudWispyShadow: LoadedSprite | null;
  missileBody: LoadedSprite | null;
  missileFlame: LoadedSprite | null;
  missileSmoke: LoadedSprite | null;
  missileSmokePuff: LoadedSprite | null;
  explosionBurst: LoadedSprite | null;
  partWingRed: LoadedSprite | null;
  partHullRed: LoadedSprite | null;
  partTailRed: LoadedSprite | null;
  partCanopy: LoadedSprite | null;
  partEngine: LoadedSprite | null;
  partFlapDark: LoadedSprite | null;
  partTailWhite: LoadedSprite | null;
  partWingWhite: LoadedSprite | null;
  partShrapnel: LoadedSprite | null;
  cannonAtlas: LoadedSprite | null;
  structSamTwin: LoadedSprite | null;
  structMlrsTank: LoadedSprite | null;
  structSamQuad: LoadedSprite | null;
  structDesertAa: LoadedSprite | null;
  structSilo: LoadedSprite | null;
  structFlak: LoadedSprite | null;
  structSandbag: LoadedSprite | null;
  structRuined: LoadedSprite | null;
  groundBlastFire: LoadedSprite | null;
  groundBlastSmoke: LoadedSprite | null;
  groundCraterHot: LoadedSprite | null;
  groundScorch: LoadedSprite | null;
  groundMissileWreck: LoadedSprite | null;
  groundCraterSmoke: LoadedSprite | null;
  crashSprites: Partial<Record<PlaneType, LoadedSprite>>;
} = {
  funnel: null,
  whirlOcean: null,
  whirlLand: null,
  cloudCumulus: null,
  cloudCumulusShadow: null,
  cloudWispy: null,
  cloudWispyShadow: null,
  missileBody: null,
  missileFlame: null,
  missileSmoke: null,
  missileSmokePuff: null,
  explosionBurst: null,
  partWingRed: null,
  partHullRed: null,
  partTailRed: null,
  partCanopy: null,
  partEngine: null,
  partFlapDark: null,
  partTailWhite: null,
  partWingWhite: null,
  partShrapnel: null,
  cannonAtlas: null,
  structSamTwin: null,
  structMlrsTank: null,
  structSamQuad: null,
  structDesertAa: null,
  structSilo: null,
  structFlak: null,
  structSandbag: null,
  structRuined: null,
  groundBlastFire: null,
  groundBlastSmoke: null,
  groundCraterHot: null,
  groundScorch: null,
  groundMissileWreck: null,
  groundCraterSmoke: null,
  crashSprites: {},
};

const CANNON_CELL_RECTS: SkRect[][] = Array.from({ length: 8 }, (_, style) =>
  Array.from({ length: 4 }, (_, tier) => Skia.XYWHRect(tier * 256, style * 128, 256, 128)),
);

const CANNON_STYLE_ROW: Record<PlaneType | 'flak', number> = {
  interceptor: 0,
  fighter: 1,
  stealth: 2,
  striker: 3,
  gunship: 4,
  valkyrie: 5,
  phantom: 6,
  bomber: 7,
  flak: 7,
};

function pickDamagedPartSprite(f: { part?: JetPartKind; color?: string }): LoadedSprite | null {
  const col = (f.color ?? '').toLowerCase();
  const isWarm = col === '#b91c1c' || col === '#991b1b' || col === '#b69766' || col === '#9c7e4e';
  const isDark = col === '#1f2937' || col === '#111827' || col === '#2f5a38' || col === '#23452a' || col === '#4b5d33' || col === '#3a4a27';
  switch (f.part) {
    case 'canopyGlass':
      return tornadoSprites.partCanopy;
    case 'engineCowling':
      return tornadoSprites.partEngine;
    case 'wingChunk':
      if (isWarm) return tornadoSprites.partWingRed;
      if (isDark) return tornadoSprites.partFlapDark ?? tornadoSprites.partWingRed;
      return tornadoSprites.partWingWhite ?? tornadoSprites.partWingRed;
    case 'aileron':
      return isDark || !isWarm ? (tornadoSprites.partFlapDark ?? tornadoSprites.partWingWhite) : tornadoSprites.partWingRed;
    case 'tailFin':
      return isWarm ? tornadoSprites.partTailRed : (tornadoSprites.partTailWhite ?? tornadoSprites.partTailRed);
    case 'hullPlate':
      return isWarm ? tornadoSprites.partHullRed : isDark ? tornadoSprites.partFlapDark : (tornadoSprites.partHullRed ?? tornadoSprites.partShrapnel);
    case 'strut':
    default:
      return tornadoSprites.partShrapnel;
  }
}

const ATLAS_SAMPLING = { filter: FilterMode.Linear, mipmap: MipmapMode.Linear };
const bulletSrcBatch: SkRect[] = [];
const bulletDstBatch: SkRSXform[] = [];
const bulletXformPool: SkRSXform[] = [];
const muzzleSrcBatch: SkRect[] = [];
const muzzleDstBatch: SkRSXform[] = [];
const muzzleXformPool: SkRSXform[] = [];

function getPooledXform(pool: SkRSXform[], idx: number, scos: number, ssin: number, tx: number, ty: number): SkRSXform {
  let xf = pool[idx];
  if (!xf) {
    xf = Skia.RSXform(scos, ssin, tx, ty);
    pool[idx] = xf;
  } else {
    xf.set(scos, ssin, tx, ty);
  }
  return xf;
}

interface LabelSprite {
  img: SkImage;
  src: SkRect;
  w: number;
  h: number;
  baseY: number;
}
const labelSpriteCache = new Map<string, LabelSprite | null>();

function getLabelSprite(text: string, color: string, withShadow: boolean, font: SkFont, shadowPaint: SkPaint): LabelSprite | null {
  const key = `${text}|${color}|${withShadow ? 1 : 0}`;
  const hit = labelSpriteCache.get(key);
  if (hit !== undefined) return hit;

  const padX = 3;
  const ascent = 12;
  const descent = 4;
  const tw = Math.ceil(font.measureText(text).width);
  const w = Math.max(8, tw + padX * 2 + (withShadow ? 1 : 0));
  const h = ascent + descent;
  const surface = Skia.Surface.Make(w, h);
  if (!surface) {
    labelSpriteCache.set(key, null);
    return null;
  }
  const sc = surface.getCanvas();
  sc.clear(Skia.Color('transparent'));
  if (withShadow) {
    const sh = paint('#000000', 0, shadowPaint.getAlphaf?.() ?? 0.65);
    sc.drawText(text, padX + 1, ascent + 1, sh, font);
  }
  const fillP = fillFor(color);
  const prevA = fillP.getAlphaf();
  fillP.setAlphaf(1);
  sc.drawText(text, padX, ascent, fillP, font);
  fillP.setAlphaf(prevA);
  surface.flush();
  const entry: LabelSprite = { img: surface.makeImageSnapshot(), src: Skia.XYWHRect(0, 0, w, h), w, h, baseY: ascent };
  if (labelSpriteCache.size >= 120) {
    const oldest = labelSpriteCache.keys().next().value;
    if (oldest !== undefined) labelSpriteCache.delete(oldest);
  }
  labelSpriteCache.set(key, entry);
  return entry;
}

function drawCachedLabel(
  canvas: SkCanvas,
  text: string,
  centerX: number,
  baselineY: number,
  color: string,
  withShadow: boolean,
  alpha: number,
  font: SkFont,
  p: SkPaint,
) {
  const lbl = getLabelSprite(text, color, withShadow, font, p);
  if (lbl) {
    p.setAlphaf(alpha);
    canvas.drawImageRect(
      lbl.img,
      lbl.src,
      Skia.XYWHRect(centerX - lbl.w * 0.5, baselineY - lbl.baseY, lbl.w, lbl.h),
      p,
      false,
    );
    p.setAlphaf(1);
  } else {
    const tw = font.measureText(text).width;
    const fillP = fillFor(color);
    fillP.setAlphaf(alpha);
    canvas.drawText(text, centerX - tw * 0.5, baselineY, fillP, font);
    fillP.setAlphaf(1);
  }
}

function bakeSpriteTint(src: LoadedSprite, color: string, maxPx = 192): LoadedSprite | null {
  const scale = Math.min(1, maxPx / Math.max(1, src.img.width(), src.img.height()));
  const dw = Math.max(16, Math.round(src.img.width() * scale));
  const dh = Math.max(16, Math.round(src.img.height() * scale));
  const surface = Skia.Surface.Make(dw, dh);
  if (!surface) return null;
  const sc = surface.getCanvas();
  sc.clear(Skia.Color('transparent'));
  const tp = paint('#ffffff');
  tp.setColorFilter(Skia.ColorFilter.MakeBlend(Skia.Color(color), BlendMode.SrcIn));
  sc.drawImageRect(src.img, src.src, Skia.XYWHRect(0, 0, dw, dh), tp, true);
  surface.flush();
  return { img: surface.makeImageSnapshot(), src: Skia.XYWHRect(0, 0, dw, dh) };
}

async function loadSkiaSprite(mod: number): Promise<LoadedSprite | null> {
  try {
    const resolved = RNImage.resolveAssetSource(mod);
    if (!resolved?.uri) return null;
    const data = await Skia.Data.fromURI(resolved.uri);
    const img = data ? Skia.Image.MakeImageFromEncoded(data) : null;
    if (!img) return null;
    return { img, src: Skia.XYWHRect(0, 0, img.width(), img.height()) };
  } catch {
    return null;
  }
}

export function warmTornadoSprites(): void {
  if (tornadoAssetsLoading) return;
  tornadoAssetsLoading = true;
  loadSkiaSprite(require('../../assets/tornado_funnel.png')).then((s) => { tornadoSprites.funnel = s; });
  loadSkiaSprite(require('../../assets/tornado_whirl_ocean.png')).then((s) => { tornadoSprites.whirlOcean = s; });
  loadSkiaSprite(require('../../assets/tornado_whirl_land.png')).then((s) => { tornadoSprites.whirlLand = s; });
  loadSkiaSprite(require('../../assets/cloud_cumulus.png')).then((s) => {
    tornadoSprites.cloudCumulus = s;
    if (s) tornadoSprites.cloudCumulusShadow = bakeSpriteTint(s, '#040d1d', 160);
  });
  loadSkiaSprite(require('../../assets/cloud_wispy.png')).then((s) => {
    tornadoSprites.cloudWispy = s;
    if (s) tornadoSprites.cloudWispyShadow = bakeSpriteTint(s, '#040d1d', 160);
  });
  loadSkiaSprite(require('../../assets/missile_body.png')).then((s) => { tornadoSprites.missileBody = s; });
  loadSkiaSprite(require('../../assets/missile_flame.png')).then((s) => { tornadoSprites.missileFlame = s; });
  loadSkiaSprite(require('../../assets/missile_smoke.png')).then((s) => { tornadoSprites.missileSmoke = s; });
  loadSkiaSprite(require('../../assets/missile_smoke_puff.png')).then((s) => { tornadoSprites.missileSmokePuff = s; });
  loadSkiaSprite(require('../../assets/explosion_burst.png')).then((s) => { tornadoSprites.explosionBurst = s; });
  loadSkiaSprite(require('../../assets/part_wing_red.png')).then((s) => { tornadoSprites.partWingRed = s; });
  loadSkiaSprite(require('../../assets/part_hull_red.png')).then((s) => { tornadoSprites.partHullRed = s; });
  loadSkiaSprite(require('../../assets/part_tail_red.png')).then((s) => { tornadoSprites.partTailRed = s; });
  loadSkiaSprite(require('../../assets/part_canopy.png')).then((s) => { tornadoSprites.partCanopy = s; });
  loadSkiaSprite(require('../../assets/part_engine.png')).then((s) => { tornadoSprites.partEngine = s; });
  loadSkiaSprite(require('../../assets/part_flap_dark.png')).then((s) => { tornadoSprites.partFlapDark = s; });
  loadSkiaSprite(require('../../assets/part_tail_white.png')).then((s) => { tornadoSprites.partTailWhite = s; });
  loadSkiaSprite(require('../../assets/part_wing_white.png')).then((s) => { tornadoSprites.partWingWhite = s; });
  loadSkiaSprite(require('../../assets/part_shrapnel.png')).then((s) => { tornadoSprites.partShrapnel = s; });
  loadSkiaSprite(require('../../assets/cannon_atlas.png')).then((s) => { tornadoSprites.cannonAtlas = s; });
  loadSkiaSprite(require('../../assets/structure_sam_twin.png')).then((s) => { tornadoSprites.structSamTwin = s; });
  loadSkiaSprite(require('../../assets/structure_mlrs_tank.png')).then((s) => { tornadoSprites.structMlrsTank = s; });
  loadSkiaSprite(require('../../assets/structure_sam_quad.png')).then((s) => { tornadoSprites.structSamQuad = s; });
  loadSkiaSprite(require('../../assets/structure_desert_aa.png')).then((s) => { tornadoSprites.structDesertAa = s; });
  loadSkiaSprite(require('../../assets/structure_silo.png')).then((s) => { tornadoSprites.structSilo = s; });
  loadSkiaSprite(require('../../assets/structure_flak.png')).then((s) => { tornadoSprites.structFlak = s; });
  loadSkiaSprite(require('../../assets/structure_sandbag.png')).then((s) => { tornadoSprites.structSandbag = s; });
  loadSkiaSprite(require('../../assets/structure_ruined.png')).then((s) => { tornadoSprites.structRuined = s; });
  loadSkiaSprite(require('../../assets/ground_blast_fire.png')).then((s) => { tornadoSprites.groundBlastFire = s; });
  loadSkiaSprite(require('../../assets/ground_blast_smoke.png')).then((s) => { tornadoSprites.groundBlastSmoke = s; });
  loadSkiaSprite(require('../../assets/ground_crater_hot.png')).then((s) => { tornadoSprites.groundCraterHot = s; });
  loadSkiaSprite(require('../../assets/ground_scorch.png')).then((s) => { tornadoSprites.groundScorch = s; });
  loadSkiaSprite(require('../../assets/ground_missile_wreck.png')).then((s) => { tornadoSprites.groundMissileWreck = s; });
  loadSkiaSprite(require('../../assets/ground_crater_smoke.png')).then((s) => { tornadoSprites.groundCraterSmoke = s; });
  loadSkiaSprite(require('../../assets/crash_interceptor.png')).then((s) => { if (s) tornadoSprites.crashSprites.interceptor = s; });
  loadSkiaSprite(require('../../assets/crash_fighter.png')).then((s) => { if (s) tornadoSprites.crashSprites.fighter = s; });
  loadSkiaSprite(require('../../assets/crash_stealth.png')).then((s) => { if (s) tornadoSprites.crashSprites.stealth = s; });
  loadSkiaSprite(require('../../assets/crash_bomber.png')).then((s) => { if (s) tornadoSprites.crashSprites.bomber = s; });
  loadSkiaSprite(require('../../assets/crash_gunship.png')).then((s) => { if (s) tornadoSprites.crashSprites.gunship = s; });
  loadSkiaSprite(require('../../assets/crash_valkyrie.png')).then((s) => { if (s) tornadoSprites.crashSprites.valkyrie = s; });
  loadSkiaSprite(require('../../assets/crash_phantom.png')).then((s) => { if (s) tornadoSprites.crashSprites.phantom = s; });
  loadSkiaSprite(require('../../assets/crash_striker.png')).then((s) => { if (s) tornadoSprites.crashSprites.striker = s; });
}

function drawSpriteBox(
  canvas: SkCanvas,
  sprite: LoadedSprite,
  cx: number,
  cy: number,
  halfW: number,
  halfH: number,
  deg: number,
  alpha: number,
  p: SkPaint,
) {
  if (halfW <= 0.1 || halfH <= 0.1 || alpha <= 0.01) return;
  p.setAlphaf(Math.min(1, alpha));
  canvas.save();
  canvas.translate(cx, cy);
  if (deg !== 0) canvas.rotate(deg, 0, 0);
  canvas.scale(halfW, halfH);
  canvas.drawImageRect(sprite.img, sprite.src, UNIT_SPRITE_DST, p, true);
  canvas.restore();
  p.setAlphaf(1);
}

function drawCenteredSprite(
  canvas: SkCanvas,
  sprite: LoadedSprite,
  cx: number,
  cy: number,
  radius: number,
  deg: number,
  mirrorY: number,
  alpha: number,
  p: SkPaint,
) {
  if (radius <= 0.1 || alpha <= 0.01) return;
  p.setAlphaf(Math.min(1, alpha));
  canvas.save();
  canvas.translate(cx, cy);
  canvas.rotate(deg, 0, 0);
  canvas.scale(radius, radius * mirrorY);
  canvas.drawImageRect(sprite.img, sprite.src, UNIT_SPRITE_DST, p, true);
  canvas.restore();
  p.setAlphaf(1);
}

function drawRadialCircle(canvas: SkCanvas, x: number, y: number, r: number, p: SkPaint, alpha = 1) {
  if (r <= 0.1 || alpha <= 0.01) return;
  p.setAlphaf(Math.min(1, alpha));
  canvas.save();
  canvas.translate(x, y);
  canvas.scale(r, r);
  canvas.drawCircle(0, 0, 1, p);
  canvas.restore();
  p.setAlphaf(1);
}

function drawTornadoGroundFootprint(
  canvas: SkCanvas,
  h: ReturnType<typeof getMapHazards>[number],
  isOcean: boolean,
  time: number,
  c: ReturnType<typeof getCache>,
) {
  const swirlDir = h.vx >= 0 ? 1 : -1;
  const mirrorY = -swirlDir;
  // Oblique cast storm shadow across ocean/farmland (down-right)
  drawRadialCircle(canvas, h.x + 38, h.y + 46, h.r * 0.85, c.p.tornadoShadow, 0.72);

  const whirl = isOcean ? tornadoSprites.whirlOcean : tornadoSprites.whirlLand;
  if (whirl) {
    // Outer sweeping sea whirlpool / farmland dust bowl
    drawCenteredSprite(canvas, whirl, h.x, h.y, h.r * 0.88, time * 115 * swirlDir, mirrorY, 0.84, c.p.tornadoSprite);
    // Inner faster churning vortex core
    drawCenteredSprite(canvas, whirl, h.x, h.y, h.innerR * 1.95, time * 245 * swirlDir + 95, mirrorY, 0.9, c.p.tornadoSprite);
    return;
  }

  // Fallback before async decode finishes
  const footPaint = isOcean ? c.p.tornadoWhirlSea : c.p.tornadoWhirlDust;
  const ringPaint = isOcean ? c.p.tornadoSeaFoamSwirl : c.p.tornadoDustSwirl;
  drawRadialCircle(canvas, h.x, h.y, h.innerR * 2.1, footPaint, 0.92);

  const footSpinDeg = ((time * 4.4 * swirlDir) * 180) / Math.PI;
  for (let arm = 0; arm < 5; arm++) {
    canvas.save();
    canvas.translate(h.x, h.y);
    canvas.rotate(footSpinDeg + arm * 72, 0, 0);
    canvas.scale(h.innerR * 2.4, h.innerR * 2.4 * swirlDir);
    canvas.drawPath(c.vortexStreakPath, ringPaint);
    canvas.restore();
  }
}

function drawTornadoColumn(
  canvas: SkCanvas,
  h: ReturnType<typeof getMapHazards>[number],
  isOcean: boolean,
  time: number,
  c: ReturnType<typeof getCache>,
) {
  if (!tornadoAssetsLoading) warmTornadoSprites();
  const swirlDir = h.vx >= 0 ? 1 : -1;
  const mirrorY = -swirlDir;
  const tiltX = -30;
  const tiltY = -70;
  const baseR = h.innerR * 0.5;
  const crownR = h.r * 0.82;

  // Deterministic cloud-to-cloud internal lightning flash rhythm
  const flashWave = Math.sin(time * 11.3 + h.id * 4.7) + Math.cos(time * 6.9 + h.id * 1.3);
  const lightningA = flashWave > 1.48 ? Math.min(1, (flashWave - 1.48) * 2.2) : 0;

  const funnel = tornadoSprites.funnel;
  if (funnel) {
    // Stack 6 tilted helical photographic funnel slices from narrow sea/dirt touchpoint to wide crown
    const imgLayers = 6;
    for (let s = 0; s < imgLayers; s++) {
      const z = s / (imgLayers - 1);
      const bendAng = time * 2.9 * swirlDir - z * 4.6 + h.id * 1.9;
      const bendAmp = Math.sin(z * Math.PI) * 18;
      const sx = h.x + tiltX * z + Math.cos(bendAng) * bendAmp;
      const sy = h.y + tiltY * z + Math.sin(bendAng) * bendAmp * 0.65;
      const r = baseR + (crownR - baseR) * Math.pow(z, 1.38);
      const spinSpeedDeg = 275 - z * 175; // rapid spin at narrow base, majestic spin at wide crown
      const deg = time * spinSpeedDeg * swirlDir + s * 64;
      const alpha = z < 0.75 ? 0.88 : 0.72; // slight crown translucency so jets remain legible underneath
      drawCenteredSprite(canvas, funnel, sx, sy, r, deg, mirrorY, alpha, c.p.tornadoSprite);

      // Internal storm lightning blooming between upper funnel layers
      if (lightningA > 0 && s === 4) {
        const lx = sx + Math.cos(h.id * 3 + time * 5) * (r * 0.28);
        const ly = sy + Math.sin(h.id * 5 + time * 4) * (r * 0.28);
        drawRadialCircle(canvas, lx, ly, r * 0.68, c.p.tornadoLightningGlow, lightningA * 0.82);
      }
    }
  } else {
    // Procedural fallback
    const slices = 12;
    for (let s = 0; s < slices; s++) {
      const z = s / (slices - 1);
      const bendAng = time * 2.9 * swirlDir - z * 4.8 + h.id * 1.9;
      const bendAmp = Math.sin(z * Math.PI) * 18;
      const sx = h.x + tiltX * z + Math.cos(bendAng) * bendAmp;
      const sy = h.y + tiltY * z + Math.sin(bendAng) * bendAmp * 0.65;
      const r = baseR + (crownR - baseR) * Math.pow(z, 1.52);
      drawRadialCircle(canvas, sx, sy, r, c.p.tornadoColCharcoal, 0.84 - z * 0.16);
      drawRadialCircle(canvas, sx - r * 0.16, sy - r * 0.16, r * 0.9, c.p.tornadoSilverRim, 0.7 - z * 0.15);
      if (z >= 0.2) drawRadialCircle(canvas, sx, sy, r * 0.44, c.p.tornadoCoreBlack, 0.68);
    }
  }

  // Swept airborne debris (splinters/leaves on Farmland, white sea-spray droplets on Ocean)
  for (let i = 0; i < 10; i++) {
    const z = 0.08 + ((i * 0.17 + time * 0.18) % 0.78);
    const bendAng = time * 2.9 * swirlDir - z * 4.6 + h.id * 1.9;
    const bendAmp = Math.sin(z * Math.PI) * 18;
    const cx = h.x + tiltX * z + Math.cos(bendAng) * bendAmp;
    const cy = h.y + tiltY * z + Math.sin(bendAng) * bendAmp * 0.65;
    const r = (baseR + (crownR - baseR) * Math.pow(z, 1.38)) * (0.68 + (i % 3) * 0.14);
    const orbAng = time * (5.6 - 2.8 * z) * swirlDir + i * 2.09;
    const dx = cx + Math.cos(orbAng) * r;
    const dy = cy + Math.sin(orbAng) * r;

    if (isOcean) {
      canvas.drawCircle(dx, dy, 2.5 + (i % 2), i % 2 === 0 ? c.p.vortexFoamDot : c.p.vortexDebris);
    } else {
      canvas.save();
      canvas.translate(dx, dy);
      canvas.rotate(((orbAng + time * 6) * 180) / Math.PI, 0, 0);
      canvas.scale(4.5 + (i % 3), 4.5 + (i % 3));
      canvas.drawPath(i % 2 === 0 ? c.leafShardPath : c.woodSplinterPath, i % 2 === 0 ? c.p.birdTip : c.p.woodBark);
      canvas.restore();
    }
  }

  // Jagged cloud-to-cloud lightning bolts cracking across the supercell crown
  if (lightningA > 0.25) {
    const crownX = h.x + tiltX;
    const crownY = h.y + tiltY;
    const boltP = strokeFor('#e0f2fe', 2.8);
    boltP.setAlphaf(lightningA * 0.9);
    for (let b = 0; b < 3; b++) {
      const ba = time * 9 + b * 2.1 + h.id;
      const sx = crownX + Math.cos(ba) * (crownR * 0.22);
      const sy = crownY + Math.sin(ba) * (crownR * 0.22);
      const mx = crownX + Math.cos(ba + 0.35) * (crownR * 0.54);
      const my = crownY + Math.sin(ba + 0.35) * (crownR * 0.54);
      const ex = crownX + Math.cos(ba - 0.15) * (crownR * 0.8);
      const ey = crownY + Math.sin(ba - 0.15) * (crownR * 0.8);
      canvas.drawLine(sx, sy, mx, my, boltP);
      canvas.drawLine(mx, my, ex, ey, boltP);
    }
    boltP.setAlphaf(1);
  }
}

export function drawFrame(canvas: SkCanvas, s: GameSession, fx: FxSystem, cam: Camera, vw: number, vh: number, time: number) {
  const c = getCache();
  const w = s.world;
  const { arenaW, arenaH } = w.config;
  const ex = s.extra();

  const mapDef = MAPS[w.config.map] ?? MAPS.ocean;
  const mp = mapPaints(mapDef.palette, mapDef.id);
  canvas.drawRect(Skia.XYWHRect(0, 0, vw, vh), mp.zone);

  // Dynamic speed zoom (fallback to aspect default)
  const zoom = cam.zoom ?? (vw < vh ? 0.78 : 0.9);
  const wvw = vw / zoom;
  const wvh = vh / zoom;
  canvas.save();
  canvas.scale(zoom, zoom);
  canvas.translate(wvw / 2 - cam.x, wvh / 2 - cam.y);
  // Screen shake on recent explosions
  if ((w.shakeUntil ?? 0) > w.time) {
    const mag = w.shakeMag ?? 6;
    const decay = Math.max(0, ((w.shakeUntil ?? 0) - w.time) / 0.35);
    canvas.translate((Math.random() - 0.5) * mag * decay, (Math.random() - 0.5) * mag * decay);
  }

  // Arena in map sky colour; the area outside is tinted as the danger zone.
  const m = 2000;
  canvas.drawRect(Skia.XYWHRect(-m, -m, arenaW + 2 * m, arenaH + 2 * m), mp.zone);
  canvas.drawRect(Skia.XYWHRect(0, 0, arenaW, arenaH), mp.sky);

  const visible = (x: number, y: number, pad: number) =>
    Math.abs(x - cam.x) < wvw / 2 + pad && Math.abs(y - cam.y) < wvh / 2 + pad;

  // 2D Ground: Pre-rasterized GPU texture (1 draw call; viewport-culled fallback)
  drawCachedGround(canvas, w.config.map, arenaW, arenaH, mapDef.palette, visible);

  // Animated Ocean Shimmering Wave Glints
  if (w.config.map === 'ocean') {
    const step = 160;
    const minX = Math.max(40, Math.floor((cam.x - wvw / 2) / step) * step);
    const maxX = Math.min(arenaW - 40, cam.x + wvw / 2 + step);
    const minY = Math.max(40, Math.floor((cam.y - wvh / 2) / step) * step);
    const maxY = Math.min(arenaH - 40, cam.y + wvh / 2 + step);
    c.p.trail.setAlphaf(0.14);
    for (let wx = minX; wx <= maxX; wx += step) {
      for (let wy = minY; wy <= maxY; wy += step) {
        const shift = Math.sin(time * 2.2 + wx * 0.01 + wy * 0.01) * 14;
        const len = 14 + Math.cos(time * 1.7 + wy * 0.02) * 6;
        canvas.drawLine(wx + shift, wy, wx + shift + len, wy, c.p.trail);
      }
    }
    c.p.trail.setAlphaf(0.35);
  }

  // Persistent scorched ground impact craters, splash waves, and crashed burning jet wrecks
  drawGroundCraters(canvas, fx.craters, visible, c, w.config.map);
  for (const wr of fx.crashedWrecks) {
    if (!visible(wr.x, wr.y, wr.scale * 3.5)) continue;
    const crashSprite = tornadoSprites.crashSprites[wr.type];
    const alpha = wr.age > wr.life - 3.0 ? Math.max(0, (wr.life - wr.age) / 3.0) : 1;
    if (crashSprite) {
      drawSpriteBox(
        canvas,
        crashSprite,
        wr.x,
        wr.y,
        wr.scale * 2.05,
        wr.scale * 1.58,
        (wr.angle * 180) / Math.PI,
        alpha * 0.96,
        c.p.tornadoSprite,
      );
    }
  }

  // 2D Trees & Forest groves (pre-rasterized GPU texture, subtracting shattered trees)
  drawCachedTrees(canvas, w.config.map, arenaW, arenaH, visible, fx.shatteredClipPath, fx.shatteredTreeIds);
  drawShatteredStumps(canvas, fx.shatteredStumps, visible);

  // Soft atmospheric cloud shadows projected onto the ground terrain
  drawCloudGroundShadows(canvas, w.clouds, visible, fx, c);

  // Cache weather hazards & draw surface whirlpool / dust-bowl tornado footprints beneath planes
  const mapHazards = getMapHazards(w.config, w.time);
  const isOceanMap = w.config.map === 'ocean';
  for (const h of mapHazards) {
    if (h.kind === 'cyclone' && visible(h.x, h.y, h.r + 120)) {
      drawTornadoGroundFootprint(canvas, h, isOceanMap, time, c);
    }
  }

  // Moving CV-88 Supercarrier on Ocean map + Landing/Rearm Runway Track beacon
  const rw = getRunway(w.config, w.time);
  if (w.config.map === 'ocean' && visible(rw.x, rw.y, rw.length)) {
    drawMovingCarrier(canvas, rw, time);
  }
  if (visible(rw.x, rw.y, rw.length * 0.6)) {
    const pulse = 0.45 + 0.3 * Math.sin(time * 4);
    const rwPaint = fillFor('#ffd23f');
    rwPaint.setAlphaf(pulse);
    canvas.save();
    canvas.translate(rw.x, rw.y);
    canvas.rotate((rw.angle * 180) / Math.PI, 0, 0);
    const hl = rw.length * 0.48;
    const hw = rw.width * 0.48;
    canvas.drawLine(-hl, -hw, hl, -hw, c.p.sparkStreak);
    canvas.drawLine(-hl, hw, hl, hw, c.p.sparkStreak);
    canvas.drawText('REARM +2 MSL/s · +HP', -62, hw + 16, rwPaint, c.smallFont);
    canvas.restore();
    rwPaint.setAlphaf(1);
  }

  // Unique Destructible Map Structures (Bunkers, Fuel Silos, Radar Towers, Oil Rigs & Naval Cruisers)
  if (w.structures?.length) {
    for (const st of w.structures) {
      if (!visible(st.x, st.y, st.r + 65)) continue;
      if (st.hp <= 0) {
        c.p.craterSoot.setAlphaf(0.75);
        canvas.drawCircle(st.x, st.y, st.r * 0.95, c.p.craterSoot);
        if (!isOceanMap && tornadoSprites.structRuined) {
          drawCenteredSprite(canvas, tornadoSprites.structRuined, st.x, st.y, st.r * 1.48, ((st.id * 73) % 4) * 90, 1, 0.95, c.p.tornadoSprite);
        } else {
          c.p.craterBowl.setAlphaf(0.8);
          canvas.drawCircle(st.x, st.y, st.r * 0.5, c.p.craterBowl);
        }
        c.p.craterSoot.setAlphaf(0.7);
        c.p.craterBowl.setAlphaf(0.88);
        continue;
      }

      const hpFrac = Math.max(0, st.hp / Math.max(1, st.maxHp));
      canvas.save();
      canvas.translate(st.x, st.y);
      if (st.kind === 'aa_bunker') {
        const aimDeg = ((st.angle ?? (Math.sin(time * 0.7 + st.id * 1.9) * 1.1)) * 180) / Math.PI;
        const bunkerSprite =
          st.id % 3 === 1 ? tornadoSprites.structFlak :
          st.id % 3 === 2 ? tornadoSprites.structSandbag :
          tornadoSprites.structMlrsTank;
        if (bunkerSprite) {
          canvas.drawCircle(5, 7, st.r * 1.2, c.p.shadow);
          drawCenteredSprite(canvas, bunkerSprite, 0, 0, st.r * 1.55, aimDeg, 1, 1, c.p.tornadoSprite);
        } else {
          canvas.drawCircle(4, 6, st.r, c.p.shadow);
          canvas.drawCircle(0, 0, st.r, fillFor('#334155'));
          canvas.drawCircle(0, 0, st.r * 0.72, fillFor('#475569'));
          canvas.rotate(aimDeg, 0, 0);
          const barrelP = strokeFor('#0f172a', 4);
          canvas.drawLine(0, -5, st.r * 1.1, -5, barrelP);
          canvas.drawLine(0, 5, st.r * 1.1, 5, barrelP);
          canvas.drawCircle(0, 0, 7, fillFor('#f97316'));
        }
      } else if (st.kind === 'fuel_silo') {
        if (tornadoSprites.structSilo) {
          canvas.drawCircle(5, 7, st.r * 1.25, c.p.shadow);
          drawCenteredSprite(canvas, tornadoSprites.structSilo, 0, 0, st.r * 1.58, (st.id % 2) * 45, 1, 1, c.p.tornadoSprite);
        } else {
          for (const ox of [-10, 10]) {
            canvas.drawCircle(ox + 3, 5, 13, c.p.shadow);
            canvas.drawCircle(ox, 0, 13, fillFor('#dc2626'));
            canvas.drawCircle(ox, 0, 8, fillFor('#f8fafc'));
            canvas.drawCircle(ox, 0, 4, fillFor('#fbbf24'));
          }
        }
      } else if (st.kind === 'radar_tower') {
        const sweep = (time * 2.4) % (Math.PI * 2);
        if (tornadoSprites.structSamTwin) {
          canvas.drawCircle(5, 7, st.r * 1.2, c.p.shadow);
          drawCenteredSprite(canvas, tornadoSprites.structSamTwin, 0, 0, st.r * 1.58, (sweep * 180) / Math.PI, 1, 1, c.p.tornadoSprite);
        } else {
          canvas.drawCircle(4, 5, st.r, c.p.shadow);
          canvas.drawCircle(0, 0, st.r * 0.85, fillFor('#1e293b'));
        }
        const beamPaint = fillFor('#00f5d4');
        beamPaint.setAlphaf(0.18);
        canvas.drawCircle(Math.cos(sweep) * 32, Math.sin(sweep) * 32, 24, beamPaint);
        beamPaint.setAlphaf(1);
        canvas.drawLine(0, 0, Math.cos(sweep) * st.r * 0.9, Math.sin(sweep) * st.r * 0.9, strokeFor('#00f5d4', 3));
        canvas.drawCircle(0, 0, 5, fillFor('#00e5ff'));
      } else if (st.kind === 'oil_rig') {
        canvas.drawRect(Skia.XYWHRect(-st.r + 5, -st.r + 7, st.r * 2, st.r * 2), c.p.shadow);
        canvas.drawRect(Skia.XYWHRect(-st.r, -st.r, st.r * 2, st.r * 2), fillFor('#1e293b'));
        canvas.drawRect(Skia.XYWHRect(-st.r + 4, -st.r + 4, st.r * 2 - 8, st.r * 2 - 8), strokeFor('#ffd23f', 2.5));
        if (tornadoSprites.structDesertAa) {
          drawCenteredSprite(canvas, tornadoSprites.structDesertAa, 0, 0, st.r * 0.92, (time * 22 + st.id * 60) % 360, 1, 1, c.p.tornadoSprite);
        } else {
          canvas.drawCircle(-10, -10, 8, fillFor('#475569'));
          canvas.drawText('RIG', -12, 4, c.p.spark, c.smallFont);
        }
        canvas.drawCircle(st.r * 0.45, st.r * 0.45, 5.5 + Math.sin(time * 18) * 1.5, fillFor('#ff6b1a'));
      } else if (st.kind === 'cruiser_sam') {
        canvas.rotate(((st.angle ?? 0) * 180) / Math.PI, 0, 0);
        c.p.groundShockwaveWater.setAlphaf(0.35);
        canvas.drawOval(Skia.XYWHRect(-st.r * 1.55, -st.r * 0.48, st.r * 0.9, st.r * 0.96), c.p.groundShockwaveWater);
        c.p.groundShockwaveWater.setAlphaf(0.78);
        canvas.drawOval(Skia.XYWHRect(-st.r * 1.1 + 4, -st.r * 0.45 + 6, st.r * 2.2, st.r * 0.9), c.p.shadow);
        canvas.drawOval(Skia.XYWHRect(-st.r * 1.1, -st.r * 0.45, st.r * 2.2, st.r * 0.9), fillFor('#334155'));
        if (tornadoSprites.structSamQuad) {
          drawCenteredSprite(canvas, tornadoSprites.structSamQuad, 0, 0, st.r * 0.88, 0, 1, 1, c.p.tornadoSprite);
        } else {
          canvas.drawRect(Skia.XYWHRect(-12, -10, 22, 20), fillFor('#1e293b'));
          canvas.drawCircle(16, 0, 6, fillFor('#ff3b3b'));
          canvas.drawCircle(-18, 0, 5, fillFor('#ffd23f'));
        }
      }
      canvas.restore();

      // Structure HP bar
      const bw = 42;
      canvas.drawRect(Skia.XYWHRect(st.x - bw / 2, st.y - st.r - 12, bw, 4), c.p.hpBg);
      canvas.drawRect(Skia.XYWHRect(st.x - bw / 2, st.y - st.r - 12, bw * hpFrac, 4), hpFrac < 0.35 ? c.p.hpLow : fillFor('#ffd23f'));
    }
  }

  // Wing-shadow surface wakes directly on ocean/desert/snow beneath flying jets
  for (const gw of fx.groundWakes) {
    if (!visible(gw.x, gw.y, 24)) continue;
    const t = gw.age / gw.life;
    const wakePaint = fillFor(gw.color);
    wakePaint.setAlphaf(Math.max(0, (1 - t) * 0.34));
    canvas.drawCircle(gw.x, gw.y, gw.radius * (1 + t * 2.1), wakePaint);
    wakePaint.setAlphaf(1);
  }

  canvas.drawRect(Skia.XYWHRect(0, 0, arenaW, arenaH), mp.border);

  // Rocks / mountains (faceted craggy peaks with ocean shoreline foam & sunlit ridges)
  for (let oi = 0; oi < w.obstacles.length; oi++) {
    const o = w.obstacles[oi];
    if (!visible(o.x, o.y, o.r + 30)) continue;
    const rotDeg = ((oi * 53) % 360);

    // Shoreline foam ring on ocean islands
    if (isOceanMap) {
      const wavePulse = 1.12 + Math.sin(time * 2.5 + oi) * 0.04;
      c.p.groundShockwaveWater.setAlphaf(0.32);
      canvas.drawCircle(o.x, o.y, o.r * wavePulse, c.p.groundShockwaveWater);
    }

    // Ground shadow
    canvas.save();
    canvas.translate(o.x + 14, o.y + 18);
    canvas.rotate(rotDeg, 0, 0);
    canvas.scale(o.r, o.r);
    canvas.drawPath(c.rockPoly, c.p.shadow);
    canvas.restore();

    // Faceted rock body + dark cliff rim + sunlit upper-left ridge + peak highlight
    canvas.save();
    canvas.translate(o.x, o.y);
    canvas.rotate(rotDeg, 0, 0);
    canvas.scale(o.r, o.r);
    canvas.drawPath(c.rockPoly, mp.rock);
    mp.rockEdge.setStrokeWidth(5 / Math.max(20, o.r));
    canvas.drawPath(c.rockPoly, mp.rockEdge);
    canvas.drawPath(c.rockRidge, mp.rockTop);
    canvas.drawCircle(-0.22, -0.25, 0.22, c.p.cloud);
    canvas.restore();
  }
  mp.rockEdge.setStrokeWidth(5);

  // King of the Hill center capture zone
  if (w.config.mode === 'kh') {
    const hx = arenaW / 2;
    const hy = arenaH / 2;
    const hr = 260;
    const mePlane = w.planes.find((p) => p.id === s.myId);
    const inHill = mePlane && mePlane.alive && Math.hypot(mePlane.x - hx, mePlane.y - hy) <= hr;
    const hillFill = fillFor(inHill ? '#ffd23f' : '#00e5ff');
    hillFill.setAlphaf(0.1 + Math.sin(time * 3) * 0.03);
    canvas.drawCircle(hx, hy, hr, hillFill);
    hillFill.setAlphaf(1);
    canvas.drawCircle(hx, hy, hr, strokeFor(inHill ? '#ffd23f' : '#00e5ff', 3));
  }

  // CTF bases and flags
  for (const f of w.flags) {
    const col = COLORS.team[f.team];
    if (visible(f.homeX, f.homeY, 120)) {
      const base = fillFor(col);
      base.setAlphaf(0.18);
      canvas.drawCircle(f.homeX, f.homeY, FLAG_RADIUS + 40, base);
      base.setAlphaf(1);
      const ring = c.p.miniBorder;
      canvas.drawCircle(f.homeX, f.homeY, FLAG_RADIUS + 40, ring);
    }
    if (f.carrier) continue; // drawn on the carrier
    if (!visible(f.x, f.y, 60)) continue;
    drawFlag(canvas, f.x, f.y, col, time, c);
    if (f.droppedAt !== null) {
      const left = Math.max(0, 15 - (w.time - f.droppedAt));
      const txt = String(Math.ceil(left));
      const tw = c.smallFont.measureText(txt).width;
      canvas.drawText(txt, f.x - tw / 2, f.y + 24, c.p.text, c.smallFont);
    }
  }

  // Pickups (Distinct glowing Sky Force hexagonal tactical pods with unique vector icons)
  for (const k of w.pickups) {
    if (!visible(k.x, k.y, 48)) continue;
    const col = COLORS.pickup[k.kind];
    const pulse = 1 + Math.sin(time * 5.5 + k.id) * 0.08;
    const bobY = Math.sin(time * 4 + k.id * 1.7) * 3;
    const py = k.y + bobY;
    const pCol = fillFor(col);

    // 1) Soft ground shadow + expanding radar pulse ring
    canvas.drawCircle(k.x + 4, k.y + 8, 17 * pulse, c.p.shadow);
    const ringPhase = (time * 0.9 + k.id * 0.37) % 1;
    pCol.setAlphaf((1 - ringPhase) * 0.35);
    canvas.drawCircle(k.x, py, 16 + ringPhase * 18, pCol);

    // 2) Outer radiant glow aura
    pCol.setAlphaf(0.24);
    canvas.drawCircle(k.x, py, 24 * pulse, pCol);
    pCol.setAlphaf(1);

    // 3) Rotating hexagonal pod frame + dark tactical core
    canvas.save();
    canvas.translate(k.x, py);
    canvas.scale(pulse, pulse);
    canvas.save();
    canvas.rotate(((time * 35 + k.id * 25) % 360), 0, 0);
    canvas.drawPath(c.pickupHex, pCol);
    canvas.scale(0.82, 0.82);
    canvas.drawPath(c.pickupHex, c.p.miniBg);
    canvas.restore();

    // 4) Orbiting energy pips
    for (let oi = 0; oi < 2; oi++) {
      const oa = time * 3.8 + oi * Math.PI + k.id;
      canvas.drawCircle(Math.cos(oa) * 21, Math.sin(oa) * 21, 2.2, c.p.spark);
    }

    // 5) Unique vector emblem per bonus type
    const iconPath =
      k.kind === 'repair'
        ? c.iconRepair
        : k.kind === 'shield'
          ? c.iconShield
          : k.kind === 'missiles'
            ? c.iconMissiles
            : k.kind === 'boost'
              ? c.iconBoost
              : c.iconWeapon;
    canvas.drawPath(iconPath, pCol);
    canvas.scale(0.65, 0.65);
    canvas.drawPath(iconPath, c.p.text);
    canvas.restore();
  }

  // Air-Drop Supply Crates
  if (w.crates) {
    for (const cr of w.crates) {
      if (!visible(cr.x, cr.y + cr.descentY, 60)) continue;
      const crateY = cr.y + cr.descentY;

      // Expanding radar beacon ring on ground
      const pulseR = 10 + (cr.beaconPhase / (Math.PI * 2)) * 28;
      c.p.shield.setAlphaf(Math.max(0, 1 - pulseR / 38));
      canvas.drawCircle(cr.x, cr.y, pulseR, c.p.shield);
      c.p.shield.setAlphaf(0.8);

      // Parachute if descending
      if (!cr.landed) {
        const chuteR = 18;
        const chuteY = crateY - 26;
        canvas.drawCircle(cr.x, chuteY, chuteR, c.p.cloud);
        canvas.drawLine(cr.x - chuteR + 3, chuteY + 2, cr.x - 7, crateY - 8, c.p.pole);
        canvas.drawLine(cr.x + chuteR - 3, chuteY + 2, cr.x + 7, crateY - 8, c.p.pole);
      }

      // Military steel crate box
      canvas.drawRect(Skia.XYWHRect(cr.x - 11, crateY - 11, 22, 22), c.p.miniBg);
      canvas.drawRect(Skia.XYWHRect(cr.x - 11, crateY - 11, 22, 22), c.p.miniBorder);

      // Distinct perk colored badge & symbol
      const pColor = cr.perk === 'twin_vulcan' ? '#ff4d4d' : cr.perk === 'energy_shield' ? '#00f5d4' : cr.perk === 'cluster_missile' ? '#ffd23f' : '#c77dff';
      const pBadge = cr.perk === 'twin_vulcan' ? 'V' : cr.perk === 'energy_shield' ? 'S' : cr.perk === 'cluster_missile' ? 'M' : 'O';
      const fillP = fillFor(pColor);
      canvas.drawCircle(cr.x, crateY, 7, fillP);
      const tw = c.smallFont.measureText(pBadge).width;
      canvas.drawText(pBadge, cr.x - tw / 2, crateY + 4, c.p.textShadow, c.smallFont);
    }
  }

  // Build quick owner -> PlaneType lookup for per-flight ordnance visuals
  const ownerTypes: Record<string, PlaneType> = {};
  for (const pl of w.planes) ownerTypes[pl.id] = pl.type;
  const bStyles = getBulletStyles();
  const mStyles = getMissileStyles();

  // Bullets: Photographic tracer rounds & energetic bolts per aircraft (batched via drawAtlas)
  const cannonAtlasImg = tornadoSprites.cannonAtlas?.img ?? null;
  bulletSrcBatch.length = 0;
  bulletDstBatch.length = 0;
  for (const b of w.bullets) {
    const bx = b.x + b.vx * ex;
    const by = b.y + b.vy * ex;
    if (!visible(bx, by, 40)) continue;
    const bSpeed = Math.hypot(b.vx, b.vy);
    const bDirX = bSpeed > 0 ? b.vx / bSpeed : 1;
    const bDirY = bSpeed > 0 ? b.vy / bSpeed : 0;
    const ownerKind: PlaneType | 'flak' = b.flak ? 'flak' : (ownerTypes[b.owner] ?? 'fighter');
    const bs = bStyles[ownerKind];

    if (cannonAtlasImg) {
      const styleRow = CANNON_STYLE_ROW[ownerKind];
      const tier = b.flak || (b.dmg ?? 0) >= 11 ? 1 : 0;
      const halfW = 14 + bs.radius * 2.1;
      const cx = bx - bDirX * (halfW * 0.48);
      const cy = by - bDirY * (halfW * 0.48);
      const uScale = (halfW * 2) / 256;
      const scos = uScale * bDirX;
      const ssin = uScale * bDirY;
      bulletSrcBatch.push(CANNON_CELL_RECTS[styleRow][tier]);
      bulletDstBatch.push(
        getPooledXform(bulletXformPool, bulletDstBatch.length, scos, ssin, cx - scos * 128 + ssin * 64, cy - ssin * 128 - scos * 64),
      );
      continue;
    }

    const streakLen = bs.tailLen * 1.9;

    // 1) Long supersonic tracer wake + mid flame body
    canvas.drawLine(bx - bDirX * streakLen, by - bDirY * streakLen, bx, by, bs.trail);
    canvas.drawLine(bx - bDirX * (streakLen * 0.48), by - bDirY * (streakLen * 0.48), bx, by, bs.flame);
    // 2) Incandescent projectile core + white-hot tip
    canvas.drawLine(bx - bDirX * 7, by - bDirY * 7, bx + bDirX * 3.5, by + bDirY * 3.5, bs.hot);
    canvas.drawCircle(bx + bDirX * 2.5, by + bDirY * 2.5, bs.radius * 0.36, bs.white);
  }
  if (cannonAtlasImg && bulletDstBatch.length > 0) {
    canvas.drawAtlas(cannonAtlasImg, bulletSrcBatch, bulletDstBatch, c.p.tornadoSprite, undefined, undefined, ATLAS_SAMPLING);
  }

  // Missiles: Per-flight tactical guided ordnance with sleek airframe, canards, fins & thruster cone
  for (const mi of w.missiles) {
    const mx = mi.x + Math.cos(mi.angle) * mi.speed * ex;
    const my = mi.y + Math.sin(mi.angle) * mi.speed * ex;
    if (!visible(mx, my, 45)) continue;
    const ms = mStyles[ownerTypes[mi.owner] ?? 'fighter'];

    // Missile drop shadow cast onto ground: converges onto missile as flight altitude drops
    const alt = Math.max(0, Math.min(1, mi.life / 0.85));
    const shadowX = mx + 18 * alt;
    const shadowY = my + 22 * alt;
    c.p.missileShadow.setAlphaf(0.28 * alt);
    canvas.save();
    canvas.translate(shadowX, shadowY);
    canvas.rotate((mi.angle * 180) / Math.PI, 0, 0);
    canvas.scale(ms.scale, ms.scale);
    canvas.drawPath(c.missileBody, c.p.missileShadow);
    canvas.restore();

    // Sleek missile airframe, rocket exhaust flame jet, and trailing smoke plume
    canvas.save();
    canvas.translate(mx, my);
    canvas.rotate((mi.angle * 180) / Math.PI, 0, 0);
    canvas.scale(ms.scale, ms.scale);

    const mFlicker = 0.88 + Math.sin(time * 55 + mi.id * 3) * 0.22;

    if (tornadoSprites.missileSmoke) {
      const smokeLen = 11 * (0.94 + Math.sin(time * 24 + mi.id) * 0.08);
      drawSpriteBox(canvas, tornadoSprites.missileSmoke, -13 - smokeLen, 0, smokeLen, 4.5, 0, 0.72, c.p.tornadoSprite);
    }

    if (tornadoSprites.missileFlame) {
      const flameHalfW = 11.5 * mFlicker;
      const flameHalfH = 5.4 * (0.94 + Math.cos(time * 42 + mi.id) * 0.08);
      drawSpriteBox(canvas, tornadoSprites.missileFlame, -11.5 - flameHalfW * 0.84, 0, flameHalfW, flameHalfH, 0, 0.96, c.p.tornadoSprite);
    } else {
      const coneLen = 19 * mFlicker;
      canvas.drawOval(Skia.XYWHRect(-9 - coneLen, -3.5, coneLen + 2, 7.0), ms.flameOuter);
      canvas.drawOval(Skia.XYWHRect(-9 - coneLen * 0.58, -1.8, coneLen * 0.62, 3.6), ms.flameInner);
      canvas.drawCircle(-13.5 - coneLen * 0.25, 0, 1.5, ms.flameInner);
    }

    if (tornadoSprites.missileBody) {
      drawSpriteBox(canvas, tornadoSprites.missileBody, 1.5, 0, 14.5, 5.2, 0, 1, c.p.tornadoSprite);
    } else {
      canvas.drawPath(c.missileFins, ms.fins);
      canvas.drawPath(c.missileBody, ms.body);
      canvas.drawPath(c.missileNose, ms.nose);
    }

    // Active seeker lock pulse on nose tip when tracking a target
    if (mi.target && Math.sin(time * 22 + mi.id) > 0) {
      canvas.drawCircle(14.5, 0, 1.7, ms.flameInner);
    }
    canvas.restore();
  }

  // Out-of-control spiraling jets diving down to crash (rendered below active combat planes)
  for (const fj of fx.fallingJets) {
    if (!visible(fj.x, fj.y, 90)) continue;
    const t = Math.min(1, fj.age / Math.max(0.01, fj.life));
    const altScale = 1 - t * 0.42;
    const fallScale = fj.scale * altScale;
    const bank = Math.sin(fj.age * fj.bankSpeed);
    const shadowOff = (1 - t) * fallScale * 0.85;
    drawPlaneShadow(canvas, fj.type, fj.x + shadowOff * 0.5, fj.y + shadowOff * 0.7, fj.angle, fallScale, bank);
    drawPlane(canvas, fj.type, fj.x, fj.y, fj.angle, fallScale, '#334155', 0.25, time, bank, false, 0.2, 7);
  }

  // Planes: single pass to collect visible planes, ace ID, myTeam, and landing rearm planes
  const ART_SCALE = 1.25; // artwork is drawn a bit larger than the hit radius
  let topKills = 0;
  let topKillerId: string | null = null;
  let topKillerTied = false;
  let myTeam: number | undefined;
  const visiblePlanes: { p: Plane; pose: { x: number; y: number; angle: number } }[] = [];
  const rearmingPlanes: { p: Plane; pose: { x: number; y: number; angle: number } }[] = [];
  for (const p of w.planes) {
    if (p.id === s.myId) myTeam = p.team;
    if (p.kills > topKills) {
      topKills = p.kills;
      topKillerId = p.id;
      topKillerTied = false;
    } else if (p.kills === topKills && topKills > 0) {
      topKillerTied = true;
    }
    if (!p.alive) continue;
    const pose = s.pose(p);
    if (!visible(pose.x, pose.y, 80)) continue;
    const vp = { p, pose };
    visiblePlanes.push(vp);
    if (p.landing) rearmingPlanes.push(vp);
  }
  const aceId = topKills >= 2 && !topKillerTied ? topKillerId : null;

  for (const { p, pose } of visiblePlanes) {
    drawPlaneShadow(canvas, p.type, pose.x, pose.y, pose.angle, PLANES[p.type].radius * ART_SCALE, p.bank ?? 0);
  }

  muzzleSrcBatch.length = 0;
  muzzleDstBatch.length = 0;
  const teamCombatMode = isTeamMode(w.config.mode);

  for (const { p, pose } of visiblePlanes) {
    const st = PLANES[p.type];
    const protectedBlink = w.time < p.spawnProtectUntil && Math.floor(time * 10) % 2 === 0;
    if (p.id === s.myId) {
      c.p.trail.setAlphaf(0.18);
      canvas.drawCircle(pose.x, pose.y, st.radius * 1.9, c.p.trail);
      c.p.trail.setAlphaf(0.35);

      // Visual Flight Path Guide & Aim Chevron
      const myInput = s.getInput ? s.getInput() : null;
      if (myInput && myInput.aim !== null && Number.isFinite(myInput.aim)) {
        const aimAngle = myInput.aim;
        const noseDist = st.radius + 6;
        const chevronDist = noseDist + 78;
        const targetX = pose.x + Math.cos(aimAngle) * chevronDist;
        const targetY = pose.y + Math.sin(aimAngle) * chevronDist;

        // Glowing trajectory line forward to target heading
        const midX = pose.x + Math.cos(aimAngle) * (noseDist + 40);
        const midY = pose.y + Math.sin(aimAngle) * (noseDist + 40);
        canvas.drawLine(pose.x + Math.cos(aimAngle) * noseDist, pose.y + Math.sin(aimAngle) * noseDist, midX, midY, c.p.aimLine);

        // Holographic chevron pointing along commanded heading
        canvas.save();
        canvas.translate(targetX, targetY);
        canvas.rotate((aimAngle * 180) / Math.PI, 0, 0);

        // Soft glow halo
        canvas.drawCircle(0, 0, 14, c.p.aimGlow);

        // Twin aerodynamic chevrons
        canvas.drawLine(-8, -9, 4, 0, c.p.aimChevron);
        canvas.drawLine(-8, 9, 4, 0, c.p.aimChevron);
        canvas.drawLine(-14, -7, -3, 0, c.p.aimLine);
        canvas.drawLine(-14, 7, -3, 0, c.p.aimLine);

        canvas.restore();
      }

      // Auto-Fire / Lead Targeting Reticle for local player
      const autoTarget = findAutoFireTarget(w, p);
      if (autoTarget) {
        const tgt = autoTarget.target;
        const tPose = s.pose(tgt);
        const rad = PLANES[tgt.type].radius + 8;
        const inSights = autoTarget.inSights;

        // Color: Fiery Red when in sights & firing, Cyan when tracking
        const reticlePaint = inSights ? c.p.lock : c.p.aimLine;
        const pulse = 1 + Math.sin(time * 16) * 0.08;

        // 4 corner targeting brackets around enemy
        const bLen = 8;
        const r = rad * pulse;
        // Top-Left
        canvas.drawLine(tPose.x - r, tPose.y - r + bLen, tPose.x - r, tPose.y - r, reticlePaint);
        canvas.drawLine(tPose.x - r, tPose.y - r, tPose.x - r + bLen, tPose.y - r, reticlePaint);
        // Top-Right
        canvas.drawLine(tPose.x + r, tPose.y - r + bLen, tPose.x + r, tPose.y - r, reticlePaint);
        canvas.drawLine(tPose.x + r, tPose.y - r, tPose.x + r - bLen, tPose.y - r, reticlePaint);
        // Bottom-Left
        canvas.drawLine(tPose.x - r, tPose.y + r - bLen, tPose.x - r, tPose.y + r, reticlePaint);
        canvas.drawLine(tPose.x - r, tPose.y + r, tPose.x - r + bLen, tPose.y + r, reticlePaint);
        // Bottom-Right
        canvas.drawLine(tPose.x + r, tPose.y + r - bLen, tPose.x + r, tPose.y + r, reticlePaint);
        canvas.drawLine(tPose.x + r, tPose.y + r, tPose.x + r - bLen, tPose.y + r, reticlePaint);

        // Lead intercept pip
        canvas.drawCircle(autoTarget.leadX, autoTarget.leadY, inSights ? 4.5 : 3, reticlePaint);
        if (inSights) {
          canvas.drawCircle(autoTarget.leadX, autoTarget.leadY, 7, c.p.aimGlow);
        }
      }

      // Dedicated Missile Lock Reticle with progressive seek-to-lock animation
      const mLockTargetId = findLockTarget(w, p);
      if (mLockTargetId && p.missiles > 0) {
        const mTarget = w.planes.find((pl) => pl.id === mLockTargetId);
        if (mTarget && mTarget.alive) {
          const mtPose = s.pose(mTarget);
          const lockProg = Math.max(0, Math.min(1, cam.lockProgress ?? 1));
          const isLocked = lockProg >= 1;
          const baseRad = PLANES[mTarget.type].radius + 14;
          const mRad = baseRad * (isLocked ? 1 + Math.sin(time * 18) * 0.08 : 1.75 - 0.75 * lockProg);
          const reticlePaint = isLocked ? c.p.lock : c.p.aimLine;
          canvas.save();
          canvas.translate(mtPose.x, mtPose.y);
          if (!isLocked) {
            canvas.rotate((1 - lockProg) * 55 + Math.sin(time * 10) * 6, 0, 0);
          }
          // Diamond reticle lines
          canvas.drawLine(0, -mRad, mRad, 0, reticlePaint);
          canvas.drawLine(mRad, 0, 0, mRad, reticlePaint);
          canvas.drawLine(0, mRad, -mRad, 0, reticlePaint);
          canvas.drawLine(-mRad, 0, 0, -mRad, reticlePaint);
          if (isLocked) {
            canvas.drawLine(-mRad * 0.45, 0, mRad * 0.45, 0, reticlePaint);
            canvas.drawLine(0, -mRad * 0.45, 0, mRad * 0.45, reticlePaint);
          }
          canvas.restore();
          const lockLabel = isLocked ? 'LOCK!' : `SEEK ${Math.round(lockProg * 100)}%`;
          canvas.drawText(lockLabel, mtPose.x - 18, mtPose.y + mRad + 14, reticlePaint, c.smallFont);
        }
      }

      // Incoming Missile Alert on player
      const incomingMissile = w.missiles.find((m) => m.target === p.id);
      if (incomingMissile) {
        const blink = Math.sin(time * 24) > 0;
        if (blink) {
          canvas.drawText('! MISSILE ALERT !', pose.x - 44, pose.y - st.radius - 24, c.p.hpLow, c.smallFont);
        }
      }
    }
    if (!protectedBlink) {
      const thr = Math.max(0, Math.min(1, (p.speed - st.minSpeed) / (st.maxSpeed - st.minSpeed)));
      const isHit = w.time < (p.hitFlashUntil ?? 0);
      // High-G wingtip vapor ribbons + high-speed contrails
      const speedRatio = (p.speed - st.minSpeed) / Math.max(1, st.maxSpeed - st.minSpeed);
      const pullingHighG = Math.abs(p.bank ?? 0) > 0.55;
      if (speedRatio > 0.55 || pullingHighG || p.afterburnerActive) {
        const cosP = Math.cos(pose.angle);
        const sinP = Math.sin(pose.angle);
        const perpX = -sinP;
        const perpY = cosP;
        const wingSpan = st.radius * ART_SCALE * 0.95;
        const intensity = pullingHighG || p.afterburnerActive ? 0.9 : Math.min(1, (speedRatio - 0.55) / 0.45);
        for (let i = 1; i <= 6; i++) {
          const dist = 10 + i * 11;
          const alpha = Math.max(0, 0.34 * intensity - i * 0.045);
          c.p.trail.setAlphaf(alpha);
          if (pullingHighG) {
            const p1x = pose.x - cosP * dist + perpX * wingSpan;
            const p1y = pose.y - sinP * dist + perpY * wingSpan;
            const p2x = pose.x - cosP * dist - perpX * wingSpan;
            const p2y = pose.y - sinP * dist - perpY * wingSpan;
            canvas.drawCircle(p1x, p1y, 1.8 + i * 0.25, c.p.trail);
            canvas.drawCircle(p2x, p2y, 1.8 + i * 0.25, c.p.trail);
          } else {
            const px = pose.x - cosP * dist;
            const py = pose.y - sinP * dist;
            canvas.drawCircle(px, py, (1.4 + i * 0.5) * (st.radius * ART_SCALE / 12), c.p.trail);
          }
        }
        c.p.trail.setAlphaf(0.35);
      }
      const hpRatio = Math.max(0, p.hp / Math.max(1, PLANES[p.type].hp));
      drawPlane(
        canvas,
        p.type,
        pose.x,
        pose.y,
        pose.angle,
        st.radius * ART_SCALE,
        planeColor(w, p, s.myId),
        thr,
        time,
        p.bank ?? 0,
        isHit,
        hpRatio,
        idHash(p.id),
      );
      // Engine exhaust smoke when at high throttle
      if (thr > 0.6) {
        const cosP = Math.cos(pose.angle);
        const sinP = Math.sin(pose.angle);
        const intensity = (thr - 0.6) / 0.4;
        for (let i = 1; i <= 4; i++) {
          const dist = 6 + i * 6;
          const turb = Math.sin(time * 5 + i * 1.2) * 0.8;
          const px = pose.x - cosP * dist - sinP * turb;
          const py = pose.y - sinP * dist + cosP * turb;
          c.p.fxSmoke.setAlphaf(0.12 * intensity - i * 0.02);
          canvas.drawCircle(px, py, (1.6 + i * 0.7) * (st.radius * ART_SCALE / 12), c.p.fxSmoke);
        }
        c.p.fxSmoke.setAlphaf(1);
      }

      // Intermittent ember glow & fuel leak streak when heavily damaged
      if (hpRatio < 0.45) {
        const sev = 1 - hpRatio / 0.45;
        const cosP = Math.cos(pose.angle);
        const sinP = Math.sin(pose.angle);
        const sideSign = (idHash(p.id) & 1) === 0 ? 1 : -1;
        const leakX = pose.x - sinP * sideSign * (st.radius * 0.75);
        const leakY = pose.y + cosP * sideSign * (st.radius * 0.75);
        c.p.cloudVapor.setAlphaf(0.24 * sev);
        canvas.drawLine(leakX, leakY, leakX - cosP * (16 + sev * 18), leakY - sinP * (16 + sev * 18), c.p.sparkStreak);
        c.p.cloudVapor.setAlphaf(0.88);
        c.p.fx.setAlphaf(0.45 * sev);
        canvas.drawCircle(leakX, leakY, 2.2 + sev * 2, c.p.fx);
        c.p.fx.setAlphaf(1);
      }

      // Supersonic Mach vapor shock cone during afterburner / dash / boost / overdrive
      if (p.afterburnerActive || w.time < p.dashUntil || w.time < p.boostUntil || w.time < (p.overdriveUntil ?? 0)) {
        const flutter = 0.28 + Math.sin(time * 28 + p.x) * 0.08;
        canvas.save();
        canvas.translate(pose.x, pose.y);
        canvas.rotate((pose.angle * 180) / Math.PI, 0, 0);
        canvas.scale(st.radius * ART_SCALE * 1.15, st.radius * ART_SCALE * 1.15);
        c.p.cloudVapor.setAlphaf(flutter);
        canvas.drawPath(c.machCone, c.p.cloudVapor);
        canvas.scale(0.68, 0.68);
        c.p.cloudVapor.setAlphaf(flutter * 0.8);
        canvas.drawPath(c.machCone, c.p.cloudVapor);
        canvas.restore();
      }

      // Realistic directional muzzle blast at active gun ports when firing
      if (p.fireCd > st.fireInterval * 0.62) {
        const bs = bStyles[p.type];
        const cosA = Math.cos(pose.angle);
        const sinA = Math.sin(pose.angle);
        const perpX = -sinA;
        const perpY = cosA;
        const noseDist = st.radius * 1.48;
        const isTwin = p.perk?.kind === 'twin_vulcan' && w.time < p.perk.until;
        const wpnLv = Math.max(1, Math.min(4, (p.weaponLevel ?? 1) + (isTwin ? 1 : 0)));
        const drawBlast = (mx: number, my: number, scaleM = 1) => {
          if (cannonAtlasImg) {
            const styleRow = CANNON_STYLE_ROW[p.type];
            const mHalfW = 16 * scaleM;
            const cx = mx + cosA * (mHalfW * 0.52);
            const cy = my + sinA * (mHalfW * 0.52);
            const uScale = (mHalfW * 2) / 256;
            const scos = uScale * cosA;
            const ssin = uScale * sinA;
            muzzleSrcBatch.push(CANNON_CELL_RECTS[styleRow][3]);
            muzzleDstBatch.push(
              getPooledXform(muzzleXformPool, muzzleDstBatch.length, scos, ssin, cx - scos * 128 + ssin * 64, cy - ssin * 128 - scos * 64),
            );
            return;
          }
          canvas.save();
          canvas.translate(mx, my);
          canvas.rotate((pose.angle * 180) / Math.PI, 0, 0);
          canvas.scale(scaleM, scaleM);
          canvas.drawCircle(2, 0, 7, bs.outer);
          canvas.drawPath(c.muzzleCone, bs.hot);
          canvas.drawOval(Skia.XYWHRect(0, -1.6, 8, 3.2), bs.white);
          canvas.restore();
        };

        if (wpnLv === 1) {
          drawBlast(pose.x + cosA * noseDist, pose.y + sinA * noseDist, 1.0);
        } else if (wpnLv === 2) {
          const off = st.radius * 0.58;
          drawBlast(pose.x + cosA * (noseDist * 0.85) - perpX * off, pose.y + sinA * (noseDist * 0.85) - perpY * off, 0.9);
          drawBlast(pose.x + cosA * (noseDist * 0.85) + perpX * off, pose.y + sinA * (noseDist * 0.85) + perpY * off, 0.9);
        } else if (wpnLv === 3) {
          const off = st.radius * 0.65;
          drawBlast(pose.x + cosA * noseDist, pose.y + sinA * noseDist, 1.05);
          drawBlast(pose.x + cosA * (noseDist * 0.8) - perpX * off, pose.y + sinA * (noseDist * 0.8) - perpY * off, 0.85);
          drawBlast(pose.x + cosA * (noseDist * 0.8) + perpX * off, pose.y + sinA * (noseDist * 0.8) + perpY * off, 0.85);
        } else {
          const inner = st.radius * 0.36;
          const outer = st.radius * 0.78;
          drawBlast(pose.x + cosA * noseDist - perpX * inner, pose.y + sinA * noseDist - perpY * inner, 0.95);
          drawBlast(pose.x + cosA * noseDist + perpX * inner, pose.y + sinA * noseDist + perpY * inner, 0.95);
          drawBlast(pose.x + cosA * (noseDist * 0.78) - perpX * outer, pose.y + sinA * (noseDist * 0.78) - perpY * outer, 0.85);
          drawBlast(pose.x + cosA * (noseDist * 0.78) + perpX * outer, pose.y + sinA * (noseDist * 0.78) + perpY * outer, 0.85);
        }
      }
    }
    // Low-HP distress smoke & engine fire trails (or bird-strike fire/smoke slowdown)
    const bw = 40;
    const frac = Math.max(0, p.hp / st.hp);
    const birdStruck = w.time < (p.birdSlowUntil ?? 0);
    if (frac < 0.5 || birdStruck) {
      const behindX = pose.x - Math.cos(pose.angle) * st.radius;
      const behindY = pose.y - Math.sin(pose.angle) * st.radius;
      const smokeP = Math.sin(time * 14 + p.x) * 4;
      c.p.fxSmoke.setAlphaf(0.5);
      canvas.drawCircle(behindX + smokeP, behindY, 8 + (1 - frac) * 12, c.p.fxSmoke);
      if (frac < 0.25 || birdStruck) {
        const fireP = Math.cos(time * 30 + p.y) * 3;
        c.p.fx.setAlphaf(0.85);
        canvas.drawCircle(behindX + fireP, behindY, 6, c.p.fx);
        c.p.spark.setAlphaf(0.9);
        canvas.drawCircle(behindX - fireP, behindY, 3, c.p.spark);
      }
    }
    if (p.inCloud) {
      c.p.cloud.setAlphaf(0.38);
      canvas.drawCircle(pose.x, pose.y, st.radius * 1.8, c.p.cloud);
    }
    if (w.time < p.shieldUntil) {
      if (p.type === 'stealth') {
        const cloakPaint = fillFor('#c084fc');
        cloakPaint.setAlphaf(0.35 + Math.sin(time * 12) * 0.15);
        canvas.drawCircle(pose.x, pose.y, st.radius + 12, cloakPaint);
        cloakPaint.setAlphaf(1);
      } else {
        canvas.drawCircle(pose.x, pose.y, st.radius + 10, c.p.shield);
      }
    }
    if ((p.perk?.kind === 'overdrive' && w.time < p.perk.until) || w.time < (p.overdriveUntil ?? 0)) {
      const odPulse = 1 + Math.sin(time * 25) * 0.12;
      const odPaint = fillFor('#10b981');
      odPaint.setAlphaf(0.32);
      canvas.drawCircle(pose.x, pose.y, (st.radius + 10) * odPulse, odPaint);
      odPaint.setAlphaf(1);
    }
    if (w.time < p.dashUntil) {
      for (let i = 1; i <= 5; i++) {
        c.p.trail.setAlphaf(0.35 - i * 0.05);
        canvas.drawCircle(pose.x - Math.cos(pose.angle) * i * 14, pose.y - Math.sin(pose.angle) * i * 14, st.radius * (1 - i * 0.12), c.p.trail);
      }
      c.p.trail.setAlphaf(0.35);
    }
    if (w.time < (p.stunUntil ?? 0)) {
      const stunPaint = strokeFor('#a855f7', 2.5);
      stunPaint.setAlphaf(0.55 + Math.sin(time * 24) * 0.3);
      canvas.drawCircle(pose.x, pose.y, st.radius + 14, stunPaint);
      stunPaint.setAlphaf(1);
    }
    if (w.time < (p.railgunUntil ?? 0)) {
      const railPaint = strokeFor('#00ffff', 2.2);
      railPaint.setAlphaf(0.5 + Math.cos(time * 18) * 0.25);
      canvas.drawCircle(pose.x, pose.y, st.radius + 11, railPaint);
      railPaint.setAlphaf(1);
    }
    if (p.vip) {
      const vipPaint = strokeFor('#ffd23f', 3);
      canvas.drawCircle(pose.x, pose.y, st.radius + 16, vipPaint);
    }
    const carried = w.flags.find((f) => f.carrier === p.id);
    if (carried) drawFlag(canvas, pose.x - Math.cos(pose.angle) * st.radius, pose.y - Math.sin(pose.angle) * st.radius, COLORS.team[carried.team], time, c);
    // HP bar + name
    canvas.drawRect(Skia.XYWHRect(pose.x - bw / 2, pose.y - st.radius - 14, bw, 5), c.p.hpBg);
    canvas.drawRect(Skia.XYWHRect(pose.x - bw / 2, pose.y - st.radius - 14, bw * frac, 5), frac < 0.35 ? c.p.hpLow : c.p.hpFg);
    if (aceId && p.id === aceId) {
      const crownBob = Math.sin(time * 5) * 3;
      const crownY = pose.y - st.radius - 28 + crownBob;
      drawCachedLabel(canvas, 'ACE', pose.x, crownY, '#ffd23f', true, 0.95, c.smallFont, c.p.tornadoSprite);
    }
    if (p.nemesis && p.id !== s.myId) {
      const nemY = pose.y - st.radius - (aceId && p.id === aceId ? 40 : 30);
      drawCachedLabel(canvas, 'NEMESIS', pose.x, nemY, '#fb7185', true, 1, c.smallFont, c.p.tornadoSprite);
    }
    if (p.id !== s.myId) {
      const nameCol = p.nemesis ? '#fecdd3' : '#f1f5f9';
      drawCachedLabel(canvas, p.name, pose.x, pose.y - st.radius - 20, nameCol, true, 1, c.smallFont, c.p.tornadoSprite);

      const isEnemy = !teamCombatMode || myTeam === undefined || p.team !== myTeam;
      if (isEnemy) {
        const extraY = (aceId && p.id === aceId ? 10 : 0) + (p.nemesis ? 12 : 0);
        const markY = pose.y - st.radius - (34 + extraY);
        canvas.save();
        canvas.translate(pose.x, markY);
        canvas.drawPath(c.enemyMark, c.p.textShadow);
        canvas.translate(0, -1);
        canvas.drawPath(c.enemyMark, c.p.hpLow);
        canvas.restore();
      }
    }
  }
  if (cannonAtlasImg && muzzleDstBatch.length > 0) {
    canvas.drawAtlas(cannonAtlasImg, muzzleSrcBatch, muzzleDstBatch, c.p.tornadoSprite, undefined, undefined, ATLAS_SAMPLING);
  }

  // Flapping sky birds (curved feathered gulls/hawks; hitting one blasts fire & slows the plane)
  if (w.birds?.length) {
    const birdOutline = c.p.birdOutline;
    const birdWing = c.p.birdWing;
    const birdTip = c.p.birdTip;
    const birdBody = c.p.birdBody;
    const birdBeak = c.p.birdBeak;
    const birdShadow = c.p.cloudShadow;
    for (let bi = 0; bi < w.birds.length; bi++) {
      const b = w.birds[bi];
      if (!visible(b.x, b.y, 36)) continue;
      const ang = Math.atan2(b.vy, b.vx);
      const flap = Math.sin(time * 11 + b.flapPhase);
      const wingScaleY = 0.68 + 0.32 * Math.cos(flap * 1.15);
      const sc = b.size;

      // Ground shadow
      canvas.save();
      canvas.translate(b.x + 15, b.y + 19);
      canvas.rotate((ang * 180) / Math.PI, 0, 0);
      canvas.scale(sc * 0.9, sc * 0.9 * wingScaleY);
      canvas.drawPath(c.birdTailPath, birdShadow);
      canvas.drawPath(c.birdWingPath, birdShadow);
      canvas.restore();

      // Detailed multi-tone feathered bird
      canvas.save();
      canvas.translate(b.x, b.y);
      canvas.rotate((ang * 180) / Math.PI, 0, 0);
      canvas.scale(sc, sc * wingScaleY);
      canvas.drawPath(c.birdTailPath, birdTip);
      canvas.drawPath(c.birdTailPath, birdOutline);
      canvas.drawPath(c.birdWingPath, birdWing);
      canvas.drawPath(c.birdWingPath, birdOutline);
      // Dark primary wingtips
      canvas.drawCircle(-0.22, -0.84, 0.14, birdTip);
      canvas.drawCircle(-0.22, 0.84, 0.14, birdTip);
      canvas.restore();

      // Streamlined torso, head & golden beak (un-squashed by wing flap)
      canvas.save();
      canvas.translate(b.x, b.y);
      canvas.rotate((ang * 180) / Math.PI, 0, 0);
      canvas.scale(sc, sc);
      canvas.drawOval(Skia.XYWHRect(-0.32, -0.15, 0.72, 0.30), birdBody);
      canvas.drawOval(Skia.XYWHRect(-0.32, -0.15, 0.72, 0.30), birdOutline);
      canvas.drawCircle(0.38, 0, 0.13, birdBody);
      canvas.drawCircle(0.38, 0, 0.13, birdOutline);
      canvas.drawOval(Skia.XYWHRect(0.46, -0.05, 0.22, 0.10), birdBeak);
      canvas.restore();
    }
  }

  // Volumetric Sky Force clouds with dynamic aerodynamic wake parting
  drawVolumetricClouds(canvas, w.clouds, visible, fx, c);

  // Unique Map Weather & Wind Hazards (Farmland Thunderstorms + Tornado, Ocean Supercell Waterspouts)
  for (const h of mapHazards) {
    if (!visible(h.x, h.y, h.r + 140)) continue;
    if (h.kind === 'thunderstorm') {
      const wispImg = tornadoSprites.cloudWispy;
      if (wispImg) {
        drawCenteredSprite(canvas, wispImg, h.x, h.y, h.r * 0.98, time * 12 + h.id * 45, 1, 0.52, c.p.tornadoSprite);
        if (tornadoSprites.cloudCumulus) {
          drawCenteredSprite(canvas, tornadoSprites.cloudCumulus, h.x + 20, h.y - 16, h.r * 0.72, -time * 16 + h.id * 90, -1, 0.55, c.p.tornadoSprite);
        }
        if (h.charge > 0.78) {
          drawRadialCircle(canvas, h.x, h.y, h.innerR * 1.45, c.p.tornadoLightningGlow, (h.charge - 0.78) * 3.4);
        }
      } else {
        drawRadialCircle(canvas, h.x, h.y, h.r * 0.92, c.p.vortexOuterCloud, 0.55);
      }
      // Tailwind streaks across storm zone
      const wNorm = Math.hypot(h.vx, h.vy) || 1;
      const wx = h.vx / wNorm;
      const wy = h.vy / wNorm;
      c.p.aimLine.setAlphaf(0.45);
      for (let i = -2; i <= 2; i++) {
        const px = -wy * i * 32 + (((time * 90 + i * 37) % 80) - 40) * wx;
        const py = wx * i * 32 + (((time * 90 + i * 37) % 80) - 40) * wy;
        canvas.drawLine(h.x + px - wx * 22, h.y + py - wy * 22, h.x + px + wx * 22, h.y + py + wy * 22, c.p.aimLine);
      }
      c.p.aimLine.setAlphaf(0.45);
      // Lightning charge warning ring + branching electric bolts
      if (h.charge > 0.65) {
        const warnP = strokeFor('#fde047', h.striking ? 3.5 : 2);
        warnP.setAlphaf(h.striking ? 0.95 : (h.charge - 0.65) * 2.1);
        canvas.drawCircle(h.x, h.y, h.innerR, warnP);
        warnP.setAlphaf(1);
      }
      if (h.striking) {
        const boltP = strokeFor('#e0f2fe', 3);
        for (let b = 0; b < 4; b++) {
          const ba = (b / 4) * Math.PI * 2 + time * 19;
          const mx = h.x + Math.cos(ba) * (h.innerR * 0.55);
          const my = h.y + Math.sin(ba) * (h.innerR * 0.55);
          canvas.drawLine(h.x, h.y, mx, my, boltP);
          canvas.drawLine(mx, my, mx + Math.cos(ba + 0.5) * 26, my + Math.sin(ba + 0.5) * 26, boltP);
        }
        canvas.drawCircle(h.x, h.y, 18, c.p.spark);
      }
    } else {
      drawTornadoColumn(canvas, h, isOceanMap, time, c);
    }
  }

  // Effects (viewport-culled so off-screen explosions/smoke never burn GPU fill-rate)
  for (const f of fx.list) {
    const cullPad =
      f.kind === 'flak' ? 340 :
      f.kind === 'boom' ? 240 :
      f.kind === 'smallboom' || f.kind === 'groundShockwave' || f.kind === 'shockwave' ? (f.radius ?? 125) + 80 :
      (f.radius ?? 24) * 3 + 48;
    if (!visible(f.x, f.y, cullPad)) continue;
    const t = f.age / f.life;
    if (f.kind === 'cloudVapor') {
      const alpha = Math.max(0, (1 - t) * 0.22);
      c.p.cloudVapor.setAlphaf(alpha);
      const rad = (f.radius ?? 1.8) * (1 + t * 0.4);
      canvas.drawCircle(f.x, f.y, rad, c.p.cloudVapor);
    } else if (f.kind === 'cloudTrail') {
      const alpha = Math.max(0, (1 - t * t) * 0.65);
      const rad = (f.radius ?? 9) * (1 + t * 2.1);
      if (tornadoSprites.cloudWispy) {
        drawCenteredSprite(canvas, tornadoSprites.cloudWispy, f.x, f.y, rad * 1.6, f.x * 0.7 + t * 45, 1, alpha * 0.82, c.p.tornadoSprite);
      } else {
        c.p.cloudBody.setAlphaf(alpha);
        canvas.drawCircle(f.x, f.y, rad, c.p.cloudBody);
      }
    } else if (f.kind === 'cloudMist') {
      const alpha = Math.max(0, (1 - t) * 0.72);
      const rad = (f.radius ?? 12) * (1 + t * 2.3);
      if (tornadoSprites.cloudWispy) {
        drawCenteredSprite(canvas, tornadoSprites.cloudWispy, f.x, f.y, rad * 1.85, f.y * 0.9 - t * 65, -1, alpha * 0.85, c.p.tornadoSprite);
      } else {
        c.p.cloudMist.setAlphaf(alpha);
        canvas.drawCircle(f.x, f.y, rad, c.p.cloudMist);
      }
    } else if (f.kind === 'engineTrail') {
      const alpha = Math.max(0, (1 - t * t) * 0.35);
      c.p.trail.setAlphaf(alpha);
      canvas.drawCircle(f.x, f.y, (f.radius ?? 2) * (1 + t * 1.6), c.p.trail);
      c.p.trail.setAlphaf(0.35);
    } else if (f.kind === 'missileSmoke') {
      const rad = (f.radius ?? 3.4) * (0.85 + t * 1.05);
      const alpha = Math.max(0, (1 - Math.pow(t, 1.2)) * 0.62);
      if (tornadoSprites.missileSmokePuff) {
        drawCenteredSprite(canvas, tornadoSprites.missileSmokePuff, f.x, f.y, rad * 1.05, ((f.angle ?? 0) * 180) / Math.PI, 1, alpha, c.p.tornadoSprite);
      } else {
        drawRadialCircle(canvas, f.x, f.y, rad, c.p.hdrSmokeCloud, alpha * 0.65);
      }
    } else if (f.kind === 'flare') {
      // Bright decoy flares scattering behind the plane.
      for (let i = 0; i < 6; i++) {
        const a = i * 1.05 + 0.3;
        const r = 20 + t * 90;
        c.p.spark.setAlphaf(1 - t);
        canvas.drawCircle(f.x + Math.cos(a) * r, f.y + Math.sin(a) * r, 5, c.p.spark);
      }
    } else if (f.kind === 'flak') {
      c.p.shield.setAlphaf(1 - t);
      canvas.drawCircle(f.x, f.y, 20 + t * 300, c.p.shield);
      c.p.shield.setAlphaf(0.8);
    } else if (f.kind === 'dash') {
      c.p.trail.setAlphaf((1 - t) * 0.6);
      canvas.drawCircle(f.x, f.y, 15 + t * 40, c.p.trail);
      c.p.trail.setAlphaf(0.35);
    } else if (f.kind === 'cloak') {
      const alpha = Math.max(0, (1 - t) * 0.85);
      const cloakPaint = fillFor('#c084fc');
      cloakPaint.setAlphaf(alpha);
      canvas.drawCircle(f.x, f.y, 16 + t * 90, cloakPaint);
      c.p.spark.setAlphaf(alpha);
      for (let i = 0; i < 4; i++) {
        const a = i * (Math.PI / 2) + t * 4;
        const rad = 20 + t * 70;
        canvas.drawCircle(f.x + Math.cos(a) * rad, f.y + Math.sin(a) * rad, 3.5, c.p.spark);
      }
      cloakPaint.setAlphaf(1);
    } else if (f.kind === 'overdrive') {
      const alpha = Math.max(0, (1 - t) * 0.85);
      const odPaint = fillFor('#10b981');
      odPaint.setAlphaf(alpha);
      canvas.drawCircle(f.x, f.y, 16 + t * 80, odPaint);
      c.p.fx.setAlphaf(alpha);
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2 + t * 3;
        const rad = 14 + t * 55;
        canvas.drawCircle(f.x + Math.cos(a) * rad, f.y + Math.sin(a) * rad, 4, c.p.fx);
      }
      odPaint.setAlphaf(1);
    } else if (f.kind === 'groundShockwave') {
      const isOcean = w.config.map === 'ocean';
      const swPaint = isOcean ? c.p.groundShockwaveWater : c.p.blastRingWarm;
      const alpha = Math.max(0, (1 - t) * 0.9);
      swPaint.setAlphaf(alpha);
      const rad = 12 + t * (f.radius ?? 125);
      canvas.drawCircle(f.x, f.y, rad, swPaint);
      swPaint.setAlphaf(1);
      // Secondary trailing heat pressure wave
      c.p.blastRingOuter.setAlphaf(Math.max(0, (1 - t * 1.15) * 0.65));
      canvas.drawCircle(f.x, f.y, 6 + t * ((f.radius ?? 125) * 0.72), c.p.blastRingOuter);
      c.p.blastRingOuter.setAlphaf(1);
    } else if (f.kind === 'groundFireball') {
      const rad = (f.radius ?? 26) * (0.55 + t * 0.85);
      // Warm ground illumination halo
      drawRadialCircle(canvas, f.x, f.y, rad * 2.1, c.p.hdrGlowHalo, Math.max(0, (1 - t) * 0.85));
      if (tornadoSprites.groundBlastFire) {
        drawCenteredSprite(canvas, tornadoSprites.groundBlastFire, f.x, f.y, rad * 1.48, (f.x * 13 + t * 25) % 360, 1, Math.max(0, (1 - t * t) * 0.96), c.p.tornadoSprite);
      } else {
        drawRadialCircle(canvas, f.x, f.y, rad, c.p.hdrFireball, Math.max(0, (1 - t * t) * 0.95));
      }
      if (t < 0.32) {
        drawRadialCircle(canvas, f.x, f.y, rad * 0.72, c.p.hdrFlash, (1 - t / 0.32) * 0.9);
      }
    } else if (f.kind === 'fireTongue') {
      const alpha = Math.max(0, (1 - t * t) * 0.92);
      const scaleR = (f.radius ?? 18) * (0.7 + t * 0.65);
      c.p.hdrFlameTongue.setAlphaf(alpha);
      canvas.save();
      canvas.translate(f.x, f.y);
      canvas.rotate(((f.angle ?? 0) * 180) / Math.PI, 0, 0);
      canvas.scale(scaleR * 1.45, scaleR * 0.58);
      canvas.drawPath(c.flameTonguePath, c.p.hdrFlameTongue);
      canvas.restore();
      c.p.hdrFlameTongue.setAlphaf(1);
    } else if (f.kind === 'waterGeyser') {
      const rad = (f.radius ?? 16) * (0.7 + t * 1.15);
      drawRadialCircle(canvas, f.x, f.y, rad, c.p.hdrWaterPlume, Math.max(0, (1 - t * 0.9) * 0.88));
    } else if (f.kind === 'groundSmoke') {
      const rad = (f.radius ?? 16) * (0.85 + t * 1.25);
      if (tornadoSprites.groundBlastSmoke) {
        drawCenteredSprite(canvas, tornadoSprites.groundBlastSmoke, f.x, f.y, rad * 1.45, (f.y * 17 - t * 28) % 360, 1, Math.max(0, (1 - Math.pow(t, 1.25)) * 0.88), c.p.tornadoSprite);
      } else {
        // Early smoke catches orange firelight underneath, cooling into dense charcoal cloud
        if (t < 0.48) {
          drawRadialCircle(canvas, f.x, f.y, rad, c.p.hdrLitSmoke, Math.max(0, (1 - t / 0.48) * 0.85));
        }
        drawRadialCircle(canvas, f.x, f.y, rad * 1.05, c.p.hdrSmokeCloud, Math.max(0, (1 - t) * 0.78));
      }
    } else if (f.kind === 'shockwave') {
      const alpha = Math.max(0, (1 - t) * 0.85);
      c.p.blastRingWarm.setAlphaf(alpha);
      const rad = 14 + t * (f.radius ?? 110);
      canvas.drawCircle(f.x, f.y, rad, c.p.blastRingWarm);
      c.p.blastRingWarm.setAlphaf(1);
      c.p.blastRingOuter.setAlphaf(Math.max(0, (1 - t * 1.1) * 0.6));
      canvas.drawCircle(f.x, f.y, 8 + t * ((f.radius ?? 110) * 0.75), c.p.blastRingOuter);
      c.p.blastRingOuter.setAlphaf(1);
    } else if (f.kind === 'jetPart') {
      const alpha = Math.max(0, 1 - t * 0.78);
      const size = (f.radius ?? 6) * (1 - t * 0.22);
      const flipY = 0.42 + 0.58 * Math.abs(Math.cos(f.age * (f.flutter ?? 12)));
      const partSprite = pickDamagedPartSprite(f);
      if (partSprite) {
        drawSpriteBox(
          canvas,
          partSprite,
          f.x,
          f.y,
          size * 1.48,
          size * 1.48 * flipY,
          ((f.angle ?? 0) * 180) / Math.PI,
          alpha,
          c.p.tornadoSprite,
        );
        continue;
      }
      const partPath =
        f.part === 'wingChunk' ? c.partWingChunk :
        f.part === 'aileron' ? c.partAileron :
        f.part === 'tailFin' ? c.partTailFin :
        f.part === 'hullPlate' ? c.partHullPlate :
        f.part === 'canopyGlass' ? c.partCanopyGlass :
        f.part === 'engineCowling' ? c.partCowling :
        c.partStrut;

      canvas.save();
      canvas.translate(f.x, f.y);
      canvas.rotate(((f.angle ?? 0) * 180) / Math.PI, 0, 0);
      canvas.scale(size, size * flipY);

      if (f.part === 'canopyGlass') {
        c.p.partGlass.setAlphaf(alpha * 0.85);
        canvas.drawPath(partPath, c.p.partGlass);
        c.p.partGlassGlint.setAlphaf(alpha * 0.9);
        canvas.drawLine(-0.4, -0.1, 0.4, -0.25, c.p.partGlassGlint);
        c.p.partOutline.setAlphaf(alpha * 0.8);
        canvas.drawPath(partPath, c.p.partOutline);
      } else {
        const partPaint = fillFor(f.color ?? '#334155');
        partPaint.setAlphaf(alpha);
        canvas.drawPath(partPath, partPaint);
        partPaint.setAlphaf(1);

        // Team / aircraft painted stripe on broken wing & tail chunks
        if (f.accentColor) {
          const accPaint = fillFor(f.accentColor);
          accPaint.setAlphaf(alpha * 0.92);
          canvas.drawRect(Skia.XYWHRect(-0.45, -0.14, 0.9, 0.28), accPaint);
          accPaint.setAlphaf(1);
        }

        // Scorch spot on hot/broken engine & hull armor pieces
        if (f.hot || f.part === 'engineCowling') {
          c.p.partScorch.setAlphaf(alpha * 0.72);
          canvas.drawCircle(-0.2, 0.05, 0.35, c.p.partScorch);
        }
        c.p.partOutline.setAlphaf(alpha * 0.95);
        canvas.drawPath(partPath, c.p.partOutline);
      }
      canvas.restore();
    } else if (f.kind === 'rivet') {
      const alpha = Math.max(0, 1 - t);
      c.p.partRivet.setAlphaf(alpha);
      canvas.drawCircle(f.x, f.y, f.radius ?? 1.8, c.p.partRivet);
      c.p.partRivet.setAlphaf(1);
    } else if (f.kind === 'oilDrop') {
      const alpha = Math.max(0, (1 - t) * 0.85);
      c.p.partOil.setAlphaf(alpha);
      const r = f.radius ?? 2.4;
      canvas.drawLine(f.x - (f.vx ?? 0) * 0.025, f.y - (f.vy ?? 0) * 0.025, f.x, f.y, c.p.partOil);
      canvas.drawCircle(f.x, f.y, r * (1 - t * 0.35), c.p.partOil);
      c.p.partOil.setAlphaf(0.82);
    } else if (f.kind === 'woodLog') {
      const alpha = Math.max(0, 1 - t * 0.72);
      const size = (f.radius ?? 5.5) * (1 - t * 0.2);
      const flipY = 0.45 + 0.55 * Math.abs(Math.cos(f.age * (f.flutter ?? 10)));
      canvas.save();
      canvas.translate(f.x, f.y);
      canvas.rotate(((f.angle ?? 0) * 180) / Math.PI, 0, 0);
      canvas.scale(size, size * flipY);
      c.p.woodBark.setAlphaf(alpha);
      canvas.drawPath(c.woodLogPath, c.p.woodBark);
      c.p.woodCore.setAlphaf(alpha * 0.92);
      canvas.drawCircle(0.85, 0, 0.22, c.p.woodCore);
      canvas.drawCircle(-0.9, 0.02, 0.2, c.p.woodCore);
      c.p.partOutline.setAlphaf(alpha * 0.85);
      canvas.drawPath(c.woodLogPath, c.p.partOutline);
      canvas.restore();
    } else if (f.kind === 'treeBranch') {
      const alpha = Math.max(0, 1 - t * 0.78);
      const size = (f.radius ?? 5) * (1 - t * 0.22);
      const flipY = 0.4 + 0.6 * Math.abs(Math.cos(f.age * (f.flutter ?? 11)));
      const bPaint = fillFor(f.color ?? '#3c802b');
      bPaint.setAlphaf(alpha);
      canvas.save();
      canvas.translate(f.x, f.y);
      canvas.rotate(((f.angle ?? 0) * 180) / Math.PI, 0, 0);
      canvas.scale(size, size * flipY);
      canvas.drawPath(c.treeBranchPath, bPaint);
      c.p.partOutline.setAlphaf(alpha * 0.7);
      canvas.drawPath(c.treeBranchPath, c.p.partOutline);
      canvas.restore();
      bPaint.setAlphaf(1);
    } else if (f.kind === 'leafShard') {
      const alpha = Math.max(0, 1 - t * 0.82);
      const size = (f.radius ?? 3.2) * (1 - t * 0.15);
      const flipY = 0.25 + 0.75 * Math.abs(Math.cos(f.age * (f.flutter ?? 14)));
      const lPaint = fillFor(f.color ?? '#62b047');
      lPaint.setAlphaf(alpha);
      canvas.save();
      canvas.translate(f.x, f.y);
      canvas.rotate(((f.angle ?? 0) * 180) / Math.PI, 0, 0);
      canvas.scale(size, size * flipY);
      canvas.drawPath(c.leafShardPath, lPaint);
      canvas.restore();
      lPaint.setAlphaf(1);
    } else if (f.kind === 'woodSplinter') {
      const alpha = Math.max(0, 1 - t * 0.85);
      const size = f.radius ?? 4;
      c.p.woodSplinter.setAlphaf(alpha);
      canvas.save();
      canvas.translate(f.x, f.y);
      canvas.rotate(((f.angle ?? 0) * 180) / Math.PI, 0, 0);
      canvas.scale(size, size);
      canvas.drawPath(c.woodSplinterPath, c.p.woodSplinter);
      canvas.restore();
      c.p.woodSplinter.setAlphaf(1);
    } else if (f.kind === 'shrapnel') {
      const alpha = Math.max(0, 1 - t * 0.8);
      const len = f.radius ?? 6;
      const shrapPaint = fillFor(f.color ?? '#333333');
      shrapPaint.setAlphaf(alpha);
      canvas.save();
      canvas.translate(f.x, f.y);
      canvas.rotate(((f.angle ?? 0) * 180) / Math.PI, 0, 0);
      canvas.drawRect(Skia.XYWHRect(-len, -len / 3, len * 2, len * 0.7), shrapPaint);
      // Fiery glowing tip
      c.p.spark.setAlphaf(alpha * 0.9);
      canvas.drawCircle(len * 0.7, 0, len * 0.45, c.p.spark);
      canvas.restore();
    } else if (f.kind === 'casing') {
      c.p.casing.setAlphaf(Math.max(0, 1 - t) * 0.9);
      canvas.save();
      canvas.translate(f.x, f.y);
      canvas.rotate(((f.angle ?? 0) * 180) / Math.PI, 0, 0);
      canvas.drawRect(Skia.XYWHRect(-2.4, -0.9, 4.8, 1.8), c.p.casing);
      canvas.restore();
    } else if (f.kind === 'spark') {
      const alpha = Math.max(0, 1 - t);
      c.p.spark.setAlphaf(alpha);
      c.p.sparkStreak.setAlphaf(alpha * 0.85);
      const tailX = f.x - (f.vx ?? 0) * 0.024;
      const tailY = f.y - (f.vy ?? 0) * 0.024;
      canvas.drawLine(tailX, tailY, f.x, f.y, c.p.sparkStreak);
      canvas.drawCircle(f.x, f.y, 2.8 * (1 - t * 0.5), c.p.spark);
    } else if (f.kind === 'smokePuff') {
      const rad = (f.radius ?? 11) * (0.85 + t * 1.35);
      if (t < 0.42) {
        drawRadialCircle(canvas, f.x, f.y, rad, c.p.hdrLitSmoke, Math.max(0, (1 - t / 0.42) * 0.75));
      }
      if (tornadoSprites.missileSmokePuff) {
        drawCenteredSprite(canvas, tornadoSprites.missileSmokePuff, f.x, f.y, rad * 1.25, (f.x * 13 + t * 45) % 360, 1, Math.max(0, (1 - t) * 0.75), c.p.tornadoSprite);
      } else {
        drawRadialCircle(canvas, f.x, f.y, rad * 1.05, c.p.hdrSmokeCloud, Math.max(0, (1 - t) * 0.62));
      }
    } else if (f.kind === 'fireEmber') {
      const alpha = Math.max(0, 1 - t);
      const r = (f.radius ?? 5) * (1 - t * 0.3);
      drawRadialCircle(canvas, f.x, f.y, r * 2.1, c.p.hdrFireball, alpha * 0.92);
      c.p.spark.setAlphaf(alpha);
      canvas.drawCircle(f.x, f.y, r * 0.38, c.p.spark);
      c.p.spark.setAlphaf(1);
    } else if (f.kind === 'dmgText' && f.text) {
      const alpha = Math.max(0, 1 - (t * t));
      drawCachedLabel(canvas, f.text, f.x, f.y, f.color ?? '#ffffff', true, alpha, c.smallFont, c.p.tornadoSprite);
    } else if (tornadoSprites.explosionBurst) {
      // Photographic mid-air shrapnel explosion burst + HDR glow flash & trailing soot collar
      const isBoom = f.kind === 'boom';
      const big = isBoom ? 1 : 0.68;
      const baseR = isBoom ? 68 : 46;

      drawRadialCircle(canvas, f.x, f.y, (baseR * 2.2 + t * 52) * big, c.p.hdrGlowHalo, Math.max(0, (1 - t * 0.9) * 0.88));
      if (t < 0.22) {
        const flashT = t / 0.22;
        drawRadialCircle(canvas, f.x, f.y, baseR * (1.5 + flashT * 0.9), c.p.hdrFlash, (1 - flashT) * 0.95);
      }
      const burstR = baseR * 0.9 + Math.pow(t, 0.45) * (isBoom ? 120 : 72);
      const burstDeg = (Math.abs(f.x * 17 + f.y * 31) % 360) + t * 24;
      const burstAlpha = Math.max(0, 1 - Math.pow(t, 1.45));
      drawCenteredSprite(canvas, tornadoSprites.explosionBurst, f.x, f.y, burstR, burstDeg, 1, burstAlpha, c.p.tornadoSprite);
      if (tornadoSprites.partShrapnel && t < 0.85) {
        const shrapR = burstR * (0.72 + t * 0.62);
        const shrapA = Math.max(0, (1 - t / 0.85) * 0.92);
        drawCenteredSprite(canvas, tornadoSprites.partShrapnel, f.x, f.y, shrapR, -burstDeg * 0.8, 1, shrapA, c.p.tornadoSprite);
      }

      if (t > 0.3 && tornadoSprites.missileSmokePuff) {
        const sAlpha = Math.max(0, (1 - t) * 0.62);
        drawCenteredSprite(canvas, tornadoSprites.missileSmokePuff, f.x, f.y, (baseR * 0.85 + t * 38) * big, burstDeg * 0.5, -1, sAlpha, c.p.tornadoSprite);
      }
    } else {
      // High-graphics volumetric radial-gradient fireball explosion
      const big = f.kind === 'boom' ? 1 : 0.55;
      const baseR = 30 * big;
      const fireR = baseR * (0.85 + t * 0.65);

      // 1) Wide fiery HDR bloom / atmosphere illumination halo
      drawRadialCircle(canvas, f.x, f.y, (baseR * 3.8 + t * 55) * big, c.p.hdrGlowHalo, Math.max(0, (1 - t * 0.85) * 0.9));

      // 2) Initial blinding plasma flash (0..0.22)
      if (t < 0.22) {
        const flashT = t / 0.22;
        drawRadialCircle(canvas, f.x, f.y, baseR * (2.2 + flashT * 1.4), c.p.hdrFlash, (1 - flashT) * 0.95);
      }

      // 3) Asymmetric billowing fire-lit & dark charcoal smoke collar behind the core
      const smokeR = (baseR * 1.45 + t * 48) * big;
      if (t > 0.08) {
        const smokeAlpha = Math.max(0, (1 - t) * Math.min(1, (t - 0.08) * 6));
        for (let si = 0; si < 4; si++) {
          const sa = (si / 4) * Math.PI * 2 + f.y * 0.08 + t * 0.4;
          const sDist = fireR * 0.42;
          const sx = f.x + Math.cos(sa) * sDist;
          const sy = f.y + Math.sin(sa) * sDist;
          drawRadialCircle(
            canvas,
            sx,
            sy,
            smokeR * (0.72 + (si % 2) * 0.16),
            t < 0.5 ? c.p.hdrLitSmoke : c.p.hdrSmokeCloud,
            smokeAlpha * 0.72,
          );
        }
      }

      // 4) Multi-lobed HDR radial-gradient fire mass (organic billowing shape, zero flat edges)
      const lobeAlpha = Math.max(0, (1 - t * t) * 0.95);
      for (let li = 0; li < 6; li++) {
        const lobeAngle = (li / 6) * Math.PI * 2 + f.x * 0.11;
        const lobeDist = fireR * (0.34 + (li % 2) * 0.1) * (0.65 + t * 0.45);
        const lx = f.x + Math.cos(lobeAngle) * lobeDist;
        const ly = f.y + Math.sin(lobeAngle) * lobeDist;
        const lr = fireR * (0.72 + (li % 3) * 0.14);
        drawRadialCircle(canvas, lx, ly, lr, c.p.hdrFireball, lobeAlpha * 0.86);
      }

      // 5) Central white-hot detonation core
      if (t < 0.58) {
        const coreAlpha = Math.max(0, (1 - t / 0.58) * 0.98);
        drawRadialCircle(canvas, f.x, f.y, fireR * 0.92, c.p.hdrFireball, coreAlpha);
        drawRadialCircle(canvas, f.x, f.y, fireR * 0.52, c.p.hdrFlash, coreAlpha * 0.95);
      }

      // Flying ember sparks radiating outward
      if (t < 0.7) {
        const emberAlpha = Math.max(0, (1 - t / 0.7) * 0.85);
        c.p.boomEmber.setAlphaf(emberAlpha);
        for (let ei = 0; ei < 8; ei++) {
          const eAngle = (ei / 8) * Math.PI * 2 + f.y * 0.05;
          const eDist = (baseR * 0.8 + t * 85) * big;
          const ex2 = f.x + Math.cos(eAngle) * eDist;
          const ey2 = f.y + Math.sin(eAngle) * eDist;
          canvas.drawCircle(ex2, ey2, 2.5 * (1 - t), c.p.boomEmber);
        }
      }

      // Residual dark smoke (lingers longer than fire)
      if (t > 0.3) {
        const smokeAlpha = Math.max(0, (1 - t) * 0.4);
        c.p.fxSmoke.setAlphaf(smokeAlpha);
        canvas.drawCircle(f.x, f.y, (baseR * 1.2 + t * 30) * big, c.p.fxSmoke);
      }
    }
  }

  // World-space reticle hitmarkers ('X') where player's shots land
  for (const hm of fx.hitMarkers) {
    const t = hm.age / hm.life;
    const alpha = Math.max(0, 1 - t);
    const arm = hm.isKill ? 12 + t * 5 : 8 + t * 2;
    const hmPaint = hm.isKill ? c.p.spark : hm.shielded ? c.p.shield : c.p.aimLine;
    hmPaint.setAlphaf(alpha);
    canvas.drawLine(hm.x - arm, hm.y - arm, hm.x - arm * 0.35, hm.y - arm * 0.35, hmPaint);
    canvas.drawLine(hm.x + arm, hm.y - arm, hm.x + arm * 0.35, hm.y - arm * 0.35, hmPaint);
    canvas.drawLine(hm.x - arm, hm.y + arm, hm.x - arm * 0.35, hm.y + arm * 0.35, hmPaint);
    canvas.drawLine(hm.x + arm, hm.y + arm, hm.x + arm * 0.35, hm.y + arm * 0.35, hmPaint);
    hmPaint.setAlphaf(1);
  }

  // Landing & Progressive Rearm / Hull Repair ring around planes parked on the runway
  for (const { p, pose } of rearmingPlanes) {
    const mFrac = Math.min(1, p.missiles / REARM_MISSILES);
    const hFrac = Math.min(1, p.hp / Math.max(1, PLANES[p.type].hp));
    const frac = Math.min(mFrac, hFrac);
    const r = PLANES[p.type].radius + 14;
    // Faint runway defensive armor ring while rearming
    c.p.shield.setAlphaf(0.32);
    canvas.drawCircle(pose.x, pose.y, r + 4, c.p.shield);
    c.p.shield.setAlphaf(0.8);
    const steps = Math.max(1, Math.round(frac * 24));
    for (let i = 0; i < steps; i++) {
      const a0 = -Math.PI / 2 + (i / 24) * Math.PI * 2;
      const a1 = -Math.PI / 2 + ((i + 1) / 24) * Math.PI * 2;
      canvas.drawLine(pose.x + Math.cos(a0) * r, pose.y + Math.sin(a0) * r, pose.x + Math.cos(a1) * r, pose.y + Math.sin(a1) * r, c.p.sparkStreak);
    }
    canvas.drawText(`REARM ${p.missiles}/${REARM_MISSILES} · +HP`, pose.x - 42, pose.y - r - 8, c.p.spark, c.smallFont);
  }

  canvas.restore();

  // ---------- Screen-space overlays ----------
  // Off-screen enemy arrows (clouds hide radar signature)
  const me = w.planes.find((p) => p.id === s.myId);
  for (const p of w.planes) {
    if (p.id === s.myId || !p.alive || p.inCloud) continue;
    if (isTeamMode(w.config.mode) && me && p.team === me.team) continue;
    const pose = s.pose(p);
    const dx = (pose.x - cam.x) * zoom;
    const dy = (pose.y - cam.y) * zoom;
    if (Math.abs(dx) < vw / 2 && Math.abs(dy) < vh / 2) continue;
    const a = Math.atan2(dy, dx);
    const scale = Math.min((vw / 2 - 30) / Math.abs(Math.cos(a) || 1e-6), (vh / 2 - 30) / Math.abs(Math.sin(a) || 1e-6));
    const ax = vw / 2 + Math.cos(a) * scale;
    const ay = vh / 2 + Math.sin(a) * scale;
    canvas.save();
    canvas.translate(ax, ay);
    canvas.rotate((a * 180) / Math.PI, 0, 0);
    canvas.drawPath(c.arrow, fillFor(planeColor(w, p, s.myId)));
    canvas.restore();
  }

  // Incoming Missile Edge Chevrons (⚠ MSL) for missiles chasing or aimed at the player
  if (me && me.alive) {
    for (const mi of w.missiles) {
      if (mi.owner === s.myId) continue;
      if (isTeamMode(w.config.mode) && mi.team === me.team) continue;
      const dToMe = Math.hypot(me.x - mi.x, me.y - mi.y);
      const angToMe = Math.atan2(me.y - mi.y, me.x - mi.x);
      const aimed = Math.abs(Math.atan2(Math.sin(mi.angle - angToMe), Math.cos(mi.angle - angToMe))) < 0.7;
      if (mi.target !== s.myId && !(dToMe < 720 && aimed)) continue;
      const dx = (mi.x - cam.x) * zoom;
      const dy = (mi.y - cam.y) * zoom;
      const a = Math.atan2(dy, dx);
      const scale = Math.min((vw / 2 - 42) / Math.abs(Math.cos(a) || 1e-6), (vh / 2 - 42) / Math.abs(Math.sin(a) || 1e-6));
      const ax = vw / 2 + Math.cos(a) * Math.min(scale, Math.hypot(dx, dy));
      const ay = vh / 2 + Math.sin(a) * Math.min(scale, Math.hypot(dx, dy));
      const pulse = 0.55 + 0.45 * Math.sin(time * 22);
      c.p.lock.setAlphaf(pulse);
      canvas.save();
      canvas.translate(ax, ay);
      canvas.rotate((a * 180) / Math.PI, 0, 0);
      canvas.drawPath(c.arrow, c.p.lock);
      canvas.restore();
      canvas.drawText('⚠ MSL', ax - 18, ay + 20, c.p.lock, c.smallFont);
      c.p.lock.setAlphaf(1);
    }
  }

  // Minimap (top-right)
  const mmW = vw < vh ? 112 : 150;
  const mmH = (mmW * arenaH) / arenaW;
  const mmX = vw - mmW - 12;
  const mmY = 12;
  canvas.drawRect(Skia.XYWHRect(mmX, mmY, mmW, mmH), c.p.miniBg);
  canvas.drawRect(Skia.XYWHRect(mmX, mmY, mmW, mmH), c.p.miniBorder);
  const sx = mmW / arenaW;
  const sy = mmH / arenaH;
  // Runway marker on minimap
  const rwMiniPaint = fillFor('#ffd23f');
  rwMiniPaint.setAlphaf(0.75);
  canvas.save();
  canvas.translate(mmX + rw.x * sx, mmY + rw.y * sy);
  canvas.rotate((rw.angle * 180) / Math.PI, 0, 0);
  canvas.drawRect(Skia.XYWHRect(-(rw.length * sx) / 2, -2, Math.max(8, rw.length * sx), 4), rwMiniPaint);
  canvas.restore();
  rwMiniPaint.setAlphaf(1);
  for (const o of w.obstacles) canvas.drawCircle(mmX + o.x * sx, mmY + o.y * sy, Math.max(2, o.r * sx), mp.rock);
  if (w.structures) {
    for (const st of w.structures) {
      if (st.hp > 0) canvas.drawCircle(mmX + st.x * sx, mmY + st.y * sy, 2.8, fillFor('#f97316'));
    }
  }
  for (const k of w.pickups) canvas.drawCircle(mmX + k.x * sx, mmY + k.y * sy, 2.5, fillFor(COLORS.pickup[k.kind]));
  if (w.crates) {
    for (const cr of w.crates) canvas.drawCircle(mmX + cr.x * sx, mmY + cr.y * sy, 3, c.p.shield);
  }
  for (const f of w.flags) {
    const fx2 = mmX + f.x * sx;
    const fy2 = mmY + f.y * sy;
    canvas.drawRect(Skia.XYWHRect(fx2 - 3, fy2 - 3, 6, 6), fillFor(COLORS.team[f.team]));
    canvas.drawRect(Skia.XYWHRect(fx2 - 3, fy2 - 3, 6, 6), c.p.miniBorder);
  }

  for (const p of w.planes) {
    if (!p.alive) continue;
    if (p.inCloud && p.id !== s.myId && (!me || p.team !== me.team)) continue;
    const pose = s.pose(p);
    if (aceId && p.id === aceId) {
      canvas.drawCircle(mmX + pose.x * sx, mmY + pose.y * sy, 6.5, c.p.spark);
    }
    canvas.drawCircle(mmX + pose.x * sx, mmY + pose.y * sy, p.id === s.myId ? 4.5 : 3.5, fillFor(planeColor(w, p, s.myId)));
  }

  // Directional incoming hit indicators around screen center
  for (const ha of fx.hitArcs) {
    const alpha = Math.max(0, 1 - ha.age / ha.life);
    const dist = Math.min(vw, vh) * 0.28;
    const hx = vw / 2 + Math.cos(ha.angle) * dist;
    const hy = vh / 2 + Math.sin(ha.angle) * dist;
    c.p.lock.setAlphaf(alpha);
    canvas.save();
    canvas.translate(hx, hy);
    canvas.rotate((ha.angle * 180) / Math.PI, 0, 0);
    canvas.drawLine(-8, -12, 8, 0, c.p.lock);
    canvas.drawLine(-8, 12, 8, 0, c.p.lock);
    canvas.restore();
  }
  c.p.lock.setAlphaf(1);

  // Sky Force Low-Health Red Alert Vignette on screen border
  if (me && me.alive && me.hp < PLANES[me.type].hp * 0.35) {
    const pulse = 0.25 + Math.sin(time * 12) * 0.18;
    c.p.alertVignette.setAlphaf(pulse);
    canvas.drawRect(Skia.XYWHRect(4, 4, vw - 8, vh - 8), c.p.alertVignette);
  }

  // Supersonic peripheral speed streaks when boosting / dashing / afterburning
  if (me && me.alive && (me.afterburnerActive || w.time < me.dashUntil || w.time < me.boostUntil || w.time < (me.overdriveUntil ?? 0))) {
    c.p.aimLine.setAlphaf(0.32);
    for (let li = 0; li < 12; li++) {
      const a = (li / 12) * Math.PI * 2 + Math.sin(time * 8 + li) * 0.08;
      const rIn = Math.min(vw, vh) * (0.38 + ((li * 17 + time * 9) % 3) * 0.06);
      const rOut = Math.max(vw, vh) * 0.65;
      canvas.drawLine(vw / 2 + Math.cos(a) * rIn, vh / 2 + Math.sin(a) * rIn, vw / 2 + Math.cos(a) * rOut, vh / 2 + Math.sin(a) * rOut, c.p.aimLine);
    }
    c.p.aimLine.setAlphaf(0.45);
  }

  // Sky Force Tactical Corner Brackets
  canvas.drawLine(14, 14, 38, 14, c.p.techBracket);
  canvas.drawLine(14, 14, 14, 38, c.p.techBracket);
  canvas.drawLine(14, vh - 14, 38, vh - 14, c.p.techBracket);
  canvas.drawLine(14, vh - 14, 14, vh - 38, c.p.techBracket);
}
