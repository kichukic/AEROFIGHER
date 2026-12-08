import { Image as RNImage } from 'react-native';
import {
  BlendMode,
  ClipOp,
  PaintStyle,
  SkCanvas,
  SkFont,
  Skia,
  SkImage,
  SkPaint,
  SkPath,
  SkRect,
  StrokeCap,
  matchFont,
} from '@shopify/react-native-skia';
import { MapPalette } from '../sim/maps';
import { MapId } from '../sim/types';

export interface TerrainField {
  x: number;
  y: number;
  w: number;
  h: number;
  crop: 'wheat' | 'pasture' | 'plowed' | 'canola' | 'fallow';
  furrowDir: 'h' | 'v' | 'none';
}

export interface TerrainRoad {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  width: number;
  kind: 'dirt' | 'paved';
}

export interface TerrainRunway {
  x: number;
  y: number;
  length: number;
  width: number;
  angle: number;
}

export interface TerrainTree {
  x: number;
  y: number;
  r: number;
  shade: number; // 0, 1, 2
  type: 'oak' | 'pine' | 'palm';
}

export interface ShatteredTreeStump {
  x: number;
  y: number;
  r: number;
  type: 'oak' | 'pine' | 'palm';
  angle: number; // radial blast direction away from rocket crater
}

export interface NavalPlatform {
  x: number;
  y: number;
  w: number;
  h: number;
  angle: number;
  label: string;
}

export interface TerrainData {
  fields: TerrainField[];
  roads: TerrainRoad[];
  runway: TerrainRunway | null;
  trees: TerrainTree[];
  platforms: NavalPlatform[];
  shoals: { x: number; y: number; rx: number; ry: number; angle: number }[];
}

function lcg(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Precomputed deterministic terrain and rasterized texture caches for each map. */
const terrainCache: Record<string, TerrainData> = {};
const groundImgCache: Record<string, SkImage | null> = {};
const treesImgCache: Record<string, SkImage | null> = {};
const TREE_UNIT_DST = Skia.XYWHRect(-1, -1, 2, 2);
const UNIT_CIRCLE_PATH = Skia.Path.MakeFromSVGString('M 1 0 A 1 1 0 1 0 -1 0 A 1 1 0 1 0 1 0 Z')!;
interface TreeSprite {
  img: SkImage;
  src: SkRect;
}
interface GroundTiles {
  grass: TreeSprite | null;
  ocean: TreeSprite | null;
  wheat: TreeSprite | null;
  soil: TreeSprite | null;
  asphalt: TreeSprite | null;
  sand: TreeSprite | null;
}

let treeSprites: TreeSprite[] | null = null;
const groundTiles: GroundTiles = { grass: null, ocean: null, wheat: null, soil: null, asphalt: null, sand: null };
let treeSpriteLoading = false;

async function decodeTreeSprite(mod: number): Promise<TreeSprite | null> {
  try {
    const resolved = RNImage.resolveAssetSource(mod);
    if (!resolved?.uri) return null;
    const data = await Skia.Data.fromURI(resolved.uri);
    const img = data ? Skia.Image.MakeImageFromEncoded(data) : null;
    return img ? { img, src: Skia.XYWHRect(0, 0, img.width(), img.height()) } : null;
  } catch {
    return null;
  }
}

export function warmTreeSprite(): void {
  if (treeSpriteLoading) return;
  treeSpriteLoading = true;
  Promise.all([
    decodeTreeSprite(require('../../assets/tree_oak.png')),
    decodeTreeSprite(require('../../assets/tree_olive.png')),
    decodeTreeSprite(require('../../assets/tree_pine.png')),
  ])
    .then((list) => {
      const loaded = list.filter((x): x is TreeSprite => x !== null);
      if (!loaded.length) return;
      treeSprites = loaded;
      // Force re-rasterization of cached terrain tree layer with the loaded PNG sprites
      for (const k of Object.keys(treesImgCache)) delete treesImgCache[k];
    })
    .catch(() => {});

  Promise.all([
    decodeTreeSprite(require('../../assets/ground_grass.jpg')),
    decodeTreeSprite(require('../../assets/ground_ocean.jpg')),
    decodeTreeSprite(require('../../assets/ground_wheat.jpg')),
    decodeTreeSprite(require('../../assets/ground_soil.jpg')),
    decodeTreeSprite(require('../../assets/ground_asphalt.jpg')),
    decodeTreeSprite(require('../../assets/ground_sand.jpg')),
  ])
    .then(([grass, ocean, wheat, soil, asphalt, sand]) => {
      groundTiles.grass = grass;
      groundTiles.ocean = ocean;
      groundTiles.wheat = wheat;
      groundTiles.soil = soil;
      groundTiles.asphalt = asphalt;
      groundTiles.sand = sand;
      if (grass || ocean || wheat || soil || asphalt || sand) {
        for (const k of Object.keys(groundImgCache)) delete groundImgCache[k];
      }
    })
    .catch(() => {});
}

function fillTiledRect(
  canvas: SkCanvas,
  tile: TreeSprite,
  x: number,
  y: number,
  w: number,
  h: number,
  tileSz: number,
  alpha: number,
  paintRef: SkPaint,
  rotDeg = 0,
) {
  canvas.save();
  canvas.clipRect(Skia.XYWHRect(x, y, w, h), ClipOp.Intersect, false);
  paintRef.setAlphaf(alpha);
  const cols = Math.ceil(w / tileSz);
  const rows = Math.ceil(h / tileSz);
  const half = tileSz / 2;
  for (let ty = 0; ty < rows; ty++) {
    for (let tx = 0; tx < cols; tx++) {
      const cx = x + tx * tileSz + half;
      const cy = y + ty * tileSz + half;
      canvas.save();
      canvas.translate(cx, cy);
      if (rotDeg !== 0) canvas.rotate(rotDeg, 0, 0);
      canvas.scale((tx % 2 === 0 ? 1 : -1) * half, (ty % 2 === 0 ? 1 : -1) * half);
      canvas.drawImageRect(tile.img, tile.src, TREE_UNIT_DST, paintRef, true);
      canvas.restore();
    }
  }
  paintRef.setAlphaf(1);
  canvas.restore();
}
const cachedImagePaint = Skia.Paint();
const TERRAIN_RASTER_SCALE = 0.5;

const ALWAYS_VISIBLE = () => true;

function rasterizeToImage(
  width: number,
  height: number,
  scale: number,
  drawFn: (canvas: SkCanvas) => void,
): SkImage | null {
  const surface = Skia.Surface.Make(
    Math.max(1, Math.round(width * scale)),
    Math.max(1, Math.round(height * scale)),
  );
  if (!surface) return null;
  const c = surface.getCanvas();
  c.clear(Skia.Color('transparent'));
  c.save();
  c.scale(scale, scale);
  drawFn(c);
  c.restore();
  surface.flush();
  return surface.makeImageSnapshot();
}

function safeRasterScale(width: number, height: number): number {
  const maxDim = Math.max(width, height, 1);
  return Math.min(TERRAIN_RASTER_SCALE, 3840 / maxDim);
}

/** Pre-rasterize ground & trees for a map before frame 1 so match spawn has zero hitch. */
export function warmTerrainCache(mapId: MapId, arenaW: number, arenaH: number, palette: MapPalette): void {
  warmTreeSprite();
  const key = `${mapId}_${arenaW}_${arenaH}`;
  const scale = safeRasterScale(arenaW, arenaH);
  const terrain = getTerrain(mapId, arenaW, arenaH);
  if (!(key in groundImgCache)) {
    groundImgCache[key] = rasterizeToImage(arenaW, arenaH, scale, (c) =>
      drawGroundTerrain(c, terrain, ALWAYS_VISIBLE, palette, mapId, arenaW, arenaH),
    );
  }
  if (!(key in treesImgCache)) {
    treesImgCache[key] = rasterizeToImage(arenaW, arenaH, scale, (c) =>
      drawTrees(c, terrain.trees, ALWAYS_VISIBLE, mapId),
    );
  }
}

/**
 * Draws the static ground fields, roads, naval platforms, and runways from a
 * pre-rasterized GPU texture (1 draw call), falling back to viewport-culled
 * vector drawing if offscreen surfaces are unavailable.
 */
export function drawCachedGround(
  canvas: SkCanvas,
  mapId: MapId,
  arenaW: number,
  arenaH: number,
  palette: MapPalette,
  visible: (x: number, y: number, pad: number) => boolean,
): void {
  const key = `${mapId}_${arenaW}_${arenaH}`;
  const scale = safeRasterScale(arenaW, arenaH);
  const terrain = getTerrain(mapId, arenaW, arenaH);
  if (!(key in groundImgCache)) {
    groundImgCache[key] = rasterizeToImage(arenaW, arenaH, scale, (c) =>
      drawGroundTerrain(c, terrain, ALWAYS_VISIBLE, palette, mapId, arenaW, arenaH),
    );
  }
  const img = groundImgCache[key];
  if (img) {
    canvas.drawImageRect(
      img,
      Skia.XYWHRect(0, 0, img.width(), img.height()),
      Skia.XYWHRect(0, 0, arenaW, arenaH),
      cachedImagePaint,
      true,
    );
  } else {
    drawGroundTerrain(canvas, terrain, visible, palette, mapId, arenaW, arenaH);
  }
}

/**
 * Draws all trees and foliage shadows from a pre-rasterized GPU texture (1 draw call),
 * falling back to viewport-culled vector drawing if offscreen surfaces are unavailable.
 */
export function drawCachedTrees(
  canvas: SkCanvas,
  mapId: MapId,
  arenaW: number,
  arenaH: number,
  visible: (x: number, y: number, pad: number) => boolean,
  shatteredClipPath?: SkPath | null,
  shatteredIds?: Set<number>,
): void {
  const key = `${mapId}_${arenaW}_${arenaH}`;
  const scale = safeRasterScale(arenaW, arenaH);
  const terrain = getTerrain(mapId, arenaW, arenaH);
  if (!(key in treesImgCache)) {
    treesImgCache[key] = rasterizeToImage(arenaW, arenaH, scale, (c) =>
      drawTrees(c, terrain.trees, ALWAYS_VISIBLE, mapId),
    );
  }
  const img = treesImgCache[key];
  if (img) {
    if (shatteredClipPath) {
      canvas.save();
      canvas.clipPath(shatteredClipPath, ClipOp.Difference, false);
    }
    canvas.drawImageRect(
      img,
      Skia.XYWHRect(0, 0, img.width(), img.height()),
      Skia.XYWHRect(0, 0, arenaW, arenaH),
      cachedImagePaint,
      true,
    );
    if (shatteredClipPath) {
      canvas.restore();
    }
  } else {
    drawTrees(canvas, terrain.trees, visible, mapId, shatteredIds);
  }
}

export function getTerrain(mapId: MapId, arenaW: number, arenaH: number): TerrainData {
  const key = `${mapId}_${arenaW}_${arenaH}`;
  if (terrainCache[key]) return terrainCache[key];

  const rnd = lcg(1337 + arenaW + arenaH);
  const fields: TerrainField[] = [];
  const roads: TerrainRoad[] = [];
  const trees: TerrainTree[] = [];
  const platforms: NavalPlatform[] = [];
  const shoals: { x: number; y: number; rx: number; ry: number; angle: number }[] = [];
  let runway: TerrainRunway | null = null;

  // Ocean: Coastal Reef Shoals (moving CV-88 carrier & rigs are rendered dynamically)
  if (mapId === 'ocean') {
    // Turquoise shallow reef shoals and ocean atoll contours scaled to map area
    const shoalCount = Math.max(9, Math.round((arenaW * arenaH) / 1400000));
    for (let i = 0; i < shoalCount; i++) {
      shoals.push({
        x: 300 + rnd() * (arenaW - 600),
        y: 250 + rnd() * (arenaH - 500),
        rx: 140 + rnd() * 220,
        ry: 80 + rnd() * 140,
        angle: rnd() * Math.PI,
      });
    }
  } else {
    const crops: TerrainField['crop'][] = ['wheat', 'pasture', 'plowed', 'canola', 'fallow'];
    const cellSize = 260;
    const cols = Math.ceil(arenaW / cellSize);
    const rows = Math.ceil(arenaH / cellSize);

    for (let c = 0; c < cols; c++) {
      for (let r = 0; r < rows; r++) {
        const x = c * cellSize;
        const y = r * cellSize;
        const w = Math.min(cellSize, arenaW - x);
        const h = Math.min(cellSize, arenaH - y);
        const crop = crops[Math.floor(rnd() * crops.length)];
        const furrowDir: TerrainField['furrowDir'] = rnd() > 0.4 ? (rnd() > 0.5 ? 'h' : 'v') : 'none';
        fields.push({ x, y, w, h, crop, furrowDir });
      }
    }
  }

  // 2. Airfield Runway (Farmland fixed base; Ocean carrier CV-88 is dynamic)
  if (mapId === 'farmland') {
    runway = {
      x: arenaW * 0.5,
      y: arenaH * 0.65,
      length: 750,
      width: 72,
      angle: 0.05,
    };
  }

  // 3. Roads & Trees (Farmland only; Ocean has open water + reefs)
  if (mapId === 'farmland') {
    const midY = arenaH * 0.42;
    roads.push({ x1: 0, y1: midY, x2: arenaW, y2: midY, width: 18, kind: 'paved' });
    roads.push({ x1: 0, y1: arenaH * 0.78, x2: arenaW, y2: arenaH * 0.78, width: 14, kind: 'paved' });
    const midX = arenaW * 0.52;
    roads.push({ x1: midX, y1: 0, x2: midX, y2: arenaH, width: 14, kind: 'dirt' });
    roads.push({ x1: arenaW * 0.16, y1: 0, x2: arenaW * 0.2, y2: arenaH, width: 10, kind: 'dirt' });
    roads.push({ x1: arenaW * 0.36, y1: 0, x2: arenaW * 0.34, y2: arenaH, width: 10, kind: 'dirt' });
    roads.push({ x1: arenaW * 0.82, y1: 0, x2: arenaW * 0.85, y2: arenaH, width: 10, kind: 'dirt' });

    // Hedgerow trees along vertical roads/borders
    for (let x = 120; x < arenaW - 100; x += 260) {
      for (let y = 80; y < arenaH - 80; y += 45 + Math.floor(rnd() * 25)) {
        if (rnd() > 0.3) {
          trees.push({
            x: x + (rnd() - 0.5) * 16,
            y,
            r: 12 + rnd() * 10,
            shade: Math.floor(rnd() * 3),
            type: 'oak',
          });
        }
      }
    }

    // Clustered forest groves scattered across the countryside
    const numGroves = Math.floor((arenaW * arenaH) / 210000);
    for (let g = 0; g < numGroves; g++) {
      const gx = 200 + rnd() * (arenaW - 400);
      const gy = 200 + rnd() * (arenaH - 400);
      if (runway && Math.hypot(gx - runway.x, gy - runway.y) < 420) continue;

      const groveSize = 6 + Math.floor(rnd() * 9);
      for (let i = 0; i < groveSize; i++) {
        const angle = rnd() * Math.PI * 2;
        const dist = rnd() * 65;
        trees.push({
          x: gx + Math.cos(angle) * dist,
          y: gy + Math.sin(angle) * dist,
          r: 14 + rnd() * 12,
          shade: Math.floor(rnd() * 3),
          type: 'oak',
        });
      }
    }
  }

  const result: TerrainData = { fields, roads, runway, trees, platforms, shoals };
  terrainCache[key] = result;
  return result;
}

// ---------- Skia Paint Caches ----------
function paint(color: string, stroke = 0, alpha = 1): SkPaint {
  const p = Skia.Paint();
  p.setColor(Skia.Color(color));
  p.setAntiAlias(true);
  if (stroke > 0) {
    p.setStyle(PaintStyle.Stroke);
    p.setStrokeWidth(stroke);
    p.setStrokeCap(StrokeCap.Round);
  }
  p.setAlphaf(alpha);
  return p;
}

let fontCache: SkFont | null = null;
function getRunwayFont(): SkFont {
  return (fontCache ??= matchFont({ fontFamily: 'sans-serif', fontSize: 18, fontWeight: 'bold' }));
}

interface TerrainPaints {
  crops: Record<TerrainField['crop'], SkPaint>;
  furrow: SkPaint;
  hedgeBorder: SkPaint;
  roadDirt: SkPaint;
  roadPaved: SkPaint;
  roadLine: SkPaint;
  runwayAsphalt: SkPaint;
  runwayLine: SkPaint;
  runwayBorder: SkPaint;
  shadow: SkPaint;
  shoal: SkPaint;
  shoalInner: SkPaint;
  platformHull: SkPaint;
  platformDeck: SkPaint;
  platformHazard: SkPaint;
  runwayGreen: SkPaint;
  runwayRed: SkPaint;
  treeDark: SkPaint[];
  treeMid: SkPaint[];
  treeLight: SkPaint[];
  treeCore: SkPaint;
  // Enhanced tree paints for lush tropical foliage
  treeTrunk: SkPaint;
  treeTrunkLight: SkPaint;
  treeFrondDark: SkPaint[];
  treeFrondMid: SkPaint[];
  treeFrondLight: SkPaint[];
  treeFrondTip: SkPaint;
  treeCanopyDeep: SkPaint;
  treeShadowSoft: SkPaint;
  treeHighlight: SkPaint;
  treeBark: SkPaint;
  stumpScorch: SkPaint;
  stumpWood: SkPaint;
  stumpSplinter: SkPaint;
  treeSpriteCanopy: SkPaint;
  treeSpriteShadow: SkPaint;
}

let paints: TerrainPaints | null = null;

function getPaints(): TerrainPaints {
  if (paints) return paints;

  const shadow = paint('#000000', 0, 0.28);

  paints = {
    crops: {
      pasture: paint('#589643'), // vibrant lush meadow
      wheat: paint('#d8aa4f'), // warm golden grain
      plowed: paint('#7d5027'), // rich furrowed earth
      canola: paint('#e2bf34'), // bright yellow blooming field
      fallow: paint('#668a44'), // clover / olive fallow
    },
    furrow: paint('#000000', 1.4, 0.12),
    hedgeBorder: paint('#23461a', 2.5, 0.45),
    roadDirt: paint('#947653', 0, 0.95),
    roadPaved: paint('#3b3f46', 0, 0.95),
    roadLine: paint('#ffffff', 1.8, 0.65),
    runwayAsphalt: paint('#26282e'),
    runwayLine: paint('#ffffff', 2.5, 0.9),
    runwayBorder: paint('#191a1e', 3.5),
    shadow,
    shoal: paint('#00e5ff', 0, 0.18),
    shoalInner: paint('#00f5d4', 0, 0.28),
    platformHull: paint('#1e293b'),
    platformDeck: paint('#0f172a'),
    platformHazard: paint('#ffd23f', 2, 0.9),
    runwayGreen: paint('#00f5d4', 4, 0.95),
    runwayRed: paint('#ff2a4a', 4, 0.95),
    // 3 tones of green for varied lush forest canopies
    treeDark: [paint('#1c4217'), paint('#183d21'), paint('#254714')],
    treeMid: [paint('#3c802b'), paint('#32753a'), paint('#4c8a29')],
    treeLight: [paint('#62b047'), paint('#53a85b'), paint('#74bd41')],
    treeCore: paint('#152812', 0, 0.8),
    // Enhanced tropical tree paints
    treeTrunk: paint('#3d2816'),
    treeTrunkLight: paint('#5a3f26'),
    treeFrondDark: [paint('#0e3310'), paint('#153a14'), paint('#1a4518')],
    treeFrondMid: [paint('#2a6b22'), paint('#256b30'), paint('#367a26')],
    treeFrondLight: [paint('#4aad3a'), paint('#3fa848'), paint('#58b836')],
    treeFrondTip: paint('#7dd66a'),
    treeCanopyDeep: paint('#0a2a0c', 0, 0.75),
    treeShadowSoft: paint('#000000', 0, 0.35),
    treeHighlight: paint('#a8e890', 0, 0.65),
    treeBark: paint('#2a1c0e', 0, 0.9),
    stumpScorch: paint('#0c0a09', 0, 0.58),
    stumpWood: paint('#d6b37c', 0, 0.95),
    stumpSplinter: paint('#926c3e', 2, 0.9),
    treeSpriteCanopy: paint('#ffffff'),
    treeSpriteShadow: (() => {
      const sp = paint('#ffffff', 0, 0.34);
      sp.setColorFilter(Skia.ColorFilter.MakeBlend(Skia.Color('#041007'), BlendMode.SrcIn));
      return sp;
    })(),
  };
  return paints;
}

/**
 * Draw 2D ground fields, roads, airstrip runway, and hedgerow dividers.
 * Viewport culled for 60 FPS mobile performance.
 */
export function drawGroundTerrain(
  canvas: SkCanvas,
  terrain: TerrainData,
  visible: (x: number, y: number, pad: number) => boolean,
  palette: MapPalette,
  mapId: MapId,
  arenaW = 3600,
  arenaH = 2200,
) {
  const p = getPaints();

  // Base tiled ground surface (Deep ocean waves on Ocean, lush meadow grass on Farmland)
  const hasGrass = mapId === 'farmland' && groundTiles.grass !== null;
  if (mapId === 'ocean' && groundTiles.ocean) {
    fillTiledRect(canvas, groundTiles.ocean, 0, 0, arenaW, arenaH, 520, 1, p.treeSpriteCanopy);
  } else if (hasGrass && groundTiles.grass) {
    fillTiledRect(canvas, groundTiles.grass, 0, 0, arenaW, arenaH, 420, 1, p.treeSpriteCanopy);
  }

  // 0. Ocean Reef Shoals & Naval Battle Platforms (Sky Force Naval Theater)
  if (terrain.shoals && terrain.shoals.length > 0) {
    for (const sh of terrain.shoals) {
      if (!visible(sh.x, sh.y, Math.max(sh.rx, sh.ry))) continue;
      canvas.save();
      canvas.translate(sh.x, sh.y);
      canvas.rotate((sh.angle * 180) / Math.PI, 0, 0);
      if (groundTiles.sand) {
        canvas.save();
        canvas.scale(sh.rx * 0.72, sh.ry * 0.72);
        canvas.clipPath(UNIT_CIRCLE_PATH, ClipOp.Intersect, true);
        p.treeSpriteCanopy.setAlphaf(0.28);
        canvas.drawImageRect(groundTiles.sand.img, groundTiles.sand.src, TREE_UNIT_DST, p.treeSpriteCanopy, true);
        p.treeSpriteCanopy.setAlphaf(1);
        canvas.restore();
      }
      canvas.drawOval(Skia.XYWHRect(-sh.rx, -sh.ry, sh.rx * 2, sh.ry * 2), p.shoal);
      canvas.drawOval(Skia.XYWHRect(-sh.rx * 0.6, -sh.ry * 0.6, sh.rx * 1.2, sh.ry * 1.2), p.shoalInner);
      canvas.restore();
    }
  }

  if (terrain.platforms && terrain.platforms.length > 0) {
    for (const pl of terrain.platforms) {
      if (!visible(pl.x, pl.y, Math.max(pl.w, pl.h) + 30)) continue;
      canvas.save();
      canvas.translate(pl.x, pl.y);
      canvas.rotate((pl.angle * 180) / Math.PI, 0, 0);
      const halfW = pl.w / 2;
      const halfH = pl.h / 2;
      // Ocean wake / sea foam outline around naval hull
      p.shoalInner.setAlphaf(0.32);
      canvas.drawRect(Skia.XYWHRect(-halfW - 10, -halfH - 6, pl.w + 20, pl.h + 12), p.shoalInner);
      p.shoalInner.setAlphaf(0.28);
      // Hull drop shadow + armored hull + flight deck
      canvas.drawRect(Skia.XYWHRect(-halfW + 6, -halfH + 8, pl.w, pl.h), p.shadow);
      canvas.drawRect(Skia.XYWHRect(-halfW, -halfH, pl.w, pl.h), p.platformHull);
      canvas.drawRect(Skia.XYWHRect(-halfW + 5, -halfH + 5, pl.w - 10, pl.h - 10), p.platformDeck);
      // Deck perimeter hazard markings + angled landing strip
      canvas.drawRect(Skia.XYWHRect(-halfW + 7, -halfH + 7, pl.w - 14, pl.h - 14), p.platformHazard);
      for (let x = -halfW + 24; x < halfW - 55; x += 28) {
        canvas.drawLine(x, 0, x + 16, 0, p.runwayLine);
      }
      // Arresting wires across landing zone
      for (let wIdx = 0; wIdx < 3; wIdx++) {
        const wx = -halfW + 32 + wIdx * 14;
        canvas.drawLine(wx, -halfH + 14, wx, halfH - 14, p.furrow);
      }
      // Carrier control tower / island superstructure + radar mast
      canvas.drawRect(Skia.XYWHRect(-18, -halfH + 10, 48, 22), p.platformHull);
      canvas.drawCircle(6, -halfH + 21, 5, p.runwayGreen);
      // Helipad circle + H insignia
      canvas.drawCircle(halfW - 35, 0, 18, p.platformHazard);
      const f = getRunwayFont();
      canvas.drawText('H', halfW - 42, 6, p.platformHazard, f);
      canvas.restore();
    }
  }

  // 1. Draw patchwork fields (textured with wheat, soil & meadow grass tiles)
  for (const f of terrain.fields) {
    if (!visible(f.x + f.w / 2, f.y + f.h / 2, Math.max(f.w, f.h))) continue;
    const rect = Skia.XYWHRect(f.x, f.y, f.w, f.h);
    const rowRot = f.furrowDir === 'h' ? 90 : 0;

    if ((f.crop === 'wheat' || f.crop === 'canola') && groundTiles.wheat) {
      fillTiledRect(canvas, groundTiles.wheat, f.x, f.y, f.w, f.h, 280, 0.95, p.treeSpriteCanopy, rowRot);
      if (f.crop === 'canola') {
        p.crops.canola.setAlphaf(0.32);
        canvas.drawRect(rect, p.crops.canola);
        p.crops.canola.setAlphaf(1);
      }
    } else if (f.crop === 'plowed' && groundTiles.soil) {
      fillTiledRect(canvas, groundTiles.soil, f.x, f.y, f.w, f.h, 260, 0.96, p.treeSpriteCanopy, rowRot);
    } else {
      const fieldPaint = p.crops[f.crop];
      if (hasGrass) {
        const tintA = f.crop === 'pasture' ? 0.16 : f.crop === 'fallow' ? 0.24 : 0.56;
        fieldPaint.setAlphaf(tintA);
      }
      canvas.drawRect(rect, fieldPaint);
      fieldPaint.setAlphaf(1);
      if (f.furrowDir === 'h') {
        for (let ly = f.y + 12; ly < f.y + f.h; ly += 14) {
          canvas.drawLine(f.x + 4, ly, f.x + f.w - 4, ly, p.furrow);
        }
      } else if (f.furrowDir === 'v') {
        for (let lx = f.x + 12; lx < f.x + f.w; lx += 14) {
          canvas.drawLine(lx, f.y + 4, lx, f.y + f.h - 4, p.furrow);
        }
      }
    }

    // Hedge / boundary line
    canvas.drawRect(rect, p.hedgeBorder);
  }

  // 2. Draw roads (real asphalt highways & dirt/sand lanes)
  for (const rd of terrain.roads) {
    const cx = (rd.x1 + rd.x2) / 2;
    const cy = (rd.y1 + rd.y2) / 2;
    const len = Math.hypot(rd.x2 - rd.x1, rd.y2 - rd.y1);
    if (!visible(cx, cy, len / 2)) continue;

    const roadTex = rd.kind === 'paved' ? groundTiles.asphalt : (groundTiles.sand ?? groundTiles.soil);
    if (roadTex) {
      const angDeg = (Math.atan2(rd.y2 - rd.y1, rd.x2 - rd.x1) * 180) / Math.PI;
      canvas.save();
      canvas.translate(cx, cy);
      canvas.rotate(angDeg, 0, 0);
      fillTiledRect(canvas, roadTex, -len / 2, -rd.width / 2, len, rd.width, 200, 0.95, p.treeSpriteCanopy);
      canvas.restore();
    } else {
      const roadPaint = rd.kind === 'paved' ? p.roadPaved : p.roadDirt;
      roadPaint.setStyle(PaintStyle.Stroke);
      roadPaint.setStrokeWidth(rd.width);
      canvas.drawLine(rd.x1, rd.y1, rd.x2, rd.y2, roadPaint);
    }

    if (rd.kind === 'paved') {
      // Center dashed road marking
      canvas.drawLine(rd.x1, rd.y1, rd.x2, rd.y2, p.roadLine);
    }
  }

  // 3. Draw Military Runway & Tarmac
  if (terrain.runway && visible(terrain.runway.x, terrain.runway.y, terrain.runway.length / 2)) {
    const rw = terrain.runway;
    canvas.save();
    canvas.translate(rw.x, rw.y);
    canvas.rotate((rw.angle * 180) / Math.PI, 0, 0);

    const halfL = rw.length / 2;
    const halfW = rw.width / 2;
    const runRect = Skia.XYWHRect(-halfL, -halfW, rw.length, rw.width);

    // Asphalt surface (photographic worn tarmac when loaded) & dark perimeter
    if (groundTiles.asphalt) {
      fillTiledRect(canvas, groundTiles.asphalt, -halfL, -halfW, rw.length, rw.width, 220, 0.98, p.treeSpriteCanopy);
      fillTiledRect(canvas, groundTiles.asphalt, -130, -halfW - 64, 240, 56, 200, 0.96, p.treeSpriteCanopy);
    } else {
      canvas.drawRect(runRect, p.runwayAsphalt);
      canvas.drawRect(Skia.XYWHRect(-130, -halfW - 64, 240, 56), p.runwayAsphalt);
    }
    canvas.drawRect(runRect, p.runwayBorder);

    // Adjacent tactical tarmac apron markings, hangars & fuel tanks
    canvas.drawLine(-40, -halfW - 8, -40, -halfW, p.runwayLine);
    canvas.drawLine(40, -halfW - 8, 40, -halfW, p.runwayLine);
    // Twin military hangars with shadow & ribbed roof lines
    for (const hx of [-105, 5]) {
      canvas.drawRect(Skia.XYWHRect(hx + 4, -halfW - 54, 72, 40), p.shadow);
      canvas.drawRect(Skia.XYWHRect(hx, -halfW - 58, 72, 40), p.platformHull);
      canvas.drawRect(Skia.XYWHRect(hx + 6, -halfW - 52, 60, 28), p.platformDeck);
      canvas.drawLine(hx + 36, -halfW - 58, hx + 36, -halfW - 18, p.furrow);
    }
    // Fuel depot silos
    for (const fx of [95, 118]) {
      canvas.drawCircle(fx + 3, -halfW - 36, 9, p.shadow);
      canvas.drawCircle(fx, -halfW - 39, 9, p.roadLine);
      canvas.drawCircle(fx, -halfW - 39, 5, p.platformHazard);
    }

    // Threshold piano key stripes at both ends
    for (let side = -1; side <= 1; side += 2) {
      const baseX = side * (halfL - 24);
      for (let k = -halfW + 8; k < halfW - 8; k += 11) {
        canvas.drawLine(baseX, k, baseX + side * 28, k, p.runwayLine);
      }
    }

    // Centerline dashed stripes
    for (let x = -halfL + 65; x < halfL - 65; x += 36) {
      canvas.drawLine(x, 0, x + 20, 0, p.runwayLine);
    }

    // Runway numbers
    const font = getRunwayFont();
    canvas.drawText('24', -halfL + 34, 7, p.runwayLine, font);
    canvas.drawText('06', halfL - 60, 7, p.runwayLine, font);

    canvas.restore();
  }
}

/** Draw the live moving CV-88 Supercarrier on the Ocean map with foaming ocean stern wake. */
export function drawMovingCarrier(
  canvas: SkCanvas,
  rw: { x: number; y: number; length: number; width: number; angle: number },
  time: number,
) {
  const p = getPaints();
  const halfW = rw.length / 2;
  const halfH = rw.width / 2;
  canvas.save();
  canvas.translate(rw.x, rw.y);
  canvas.rotate((rw.angle * 180) / Math.PI, 0, 0);

  // Foaming trailing sea wake behind the stern (-x)
  for (let i = 0; i < 6; i++) {
    const wave = Math.sin(time * 4 + i * 0.9) * 3;
    const dist = halfW + 14 + i * 24;
    p.shoalInner.setAlphaf(Math.max(0.05, 0.34 - i * 0.05));
    canvas.drawOval(Skia.XYWHRect(-dist - 16, -halfH * (0.45 + i * 0.08) + wave, 34, rw.width * (0.45 + i * 0.08)), p.shoalInner);
  }
  p.shoalInner.setAlphaf(0.3);
  canvas.drawRect(Skia.XYWHRect(-halfW - 10, -halfH - 6, rw.length + 20, rw.width + 12), p.shoalInner);
  p.shoalInner.setAlphaf(0.28);

  // Armored hull, drop shadow & dark flight deck
  canvas.drawRect(Skia.XYWHRect(-halfW + 6, -halfH + 8, rw.length, rw.width), p.shadow);
  canvas.drawRect(Skia.XYWHRect(-halfW, -halfH, rw.length, rw.width), p.platformHull);
  canvas.drawRect(Skia.XYWHRect(-halfW + 5, -halfH + 5, rw.length - 10, rw.width - 10), p.platformDeck);
  canvas.drawRect(Skia.XYWHRect(-halfW + 7, -halfH + 7, rw.length - 14, rw.width - 14), p.platformHazard);

  // Angled flight deck centerline & arresting wires
  for (let x = -halfW + 24; x < halfW - 55; x += 28) {
    canvas.drawLine(x, 0, x + 16, 0, p.runwayLine);
  }
  for (let wIdx = 0; wIdx < 3; wIdx++) {
    const wx = -halfW + 32 + wIdx * 14;
    canvas.drawLine(wx, -halfH + 14, wx, halfH - 14, p.furrow);
  }

  // Carrier island control tower + spinning radar mast + CV-88 marking
  canvas.drawRect(Skia.XYWHRect(-18, -halfH + 10, 50, 22), p.platformHull);
  canvas.drawCircle(6, -halfH + 21, 5, p.runwayGreen);
  canvas.drawCircle(halfW - 35, 0, 18, p.platformHazard);
  const f = getRunwayFont();
  canvas.drawText('CV-88', -halfW + 20, halfH - 14, p.platformHazard, f);
  canvas.restore();
}

/**
 * Draw lush, detailed top-down trees with layered foliage, trunk detail,
 * palm fronds (tropical maps), drop shadows, and sunlit highlights.
 * Inspired by Sky Force Reloaded's island terrain vegetation.
 */
export function drawTrees(
  canvas: SkCanvas,
  trees: TerrainTree[],
  visible: (x: number, y: number, pad: number) => boolean,
  _mapId: MapId,
  shatteredIds?: Set<number>,
) {
  if (!treeSpriteLoading) warmTreeSprite();
  const p = getPaints();

  // Render mixed photographic top-down oak, golden-olive & pine tree sprites + cast shadows
  if (treeSprites && treeSprites.length > 0) {
    const nSprites = treeSprites.length;
    for (let i = 0; i < trees.length; i++) {
      if (shatteredIds?.has(i)) continue;
      const t = trees[i];
      if (!visible(t.x, t.y, t.r + 35)) continue;
      const { img, src } = treeSprites[(i + t.shade) % nSprites];
      const rot = (i * 137.5) % 360;
      const flipX = i % 2 === 0 ? 1 : -1;
      const sr = t.r * 1.18;
      canvas.save();
      canvas.translate(t.x + t.r * 0.3, t.y + t.r * 0.42);
      canvas.rotate(rot, 0, 0);
      canvas.scale(sr * flipX, sr);
      canvas.drawImageRect(img, src, TREE_UNIT_DST, p.treeSpriteShadow, true);
      canvas.restore();
    }
    for (let i = 0; i < trees.length; i++) {
      if (shatteredIds?.has(i)) continue;
      const t = trees[i];
      if (!visible(t.x, t.y, t.r + 35)) continue;
      const { img, src } = treeSprites[(i + t.shade) % nSprites];
      const rot = (i * 137.5) % 360;
      const flipX = i % 2 === 0 ? 1 : -1;
      const cr = t.r * 1.28;
      canvas.save();
      canvas.translate(t.x, t.y);
      canvas.rotate(rot, 0, 0);
      canvas.scale(cr * flipX, cr);
      canvas.drawImageRect(img, src, TREE_UNIT_DST, p.treeSpriteCanopy, true);
      canvas.restore();
    }
    return;
  }

  const isPalm = false;
  const isPine = false;

  // Step 1: Deep ground shadows for all trees (drawn first so canopies overlap them)
  for (let i = 0; i < trees.length; i++) {
    if (shatteredIds?.has(i)) continue;
    const t = trees[i];
    if (!visible(t.x, t.y, t.r + 35)) continue;
    // Large, soft elliptical shadow offset to bottom-right (sun from upper-left)
    p.treeShadowSoft.setAlphaf(0.32);
    canvas.drawOval(
      Skia.XYWHRect(
        t.x + t.r * 0.3 - t.r * 1.1,
        t.y + t.r * 0.5 - t.r * 0.7,
        t.r * 2.2,
        t.r * 1.4,
      ),
      p.treeShadowSoft,
    );
  }

  // Step 2: Tree canopies with rich detail
  for (let i = 0; i < trees.length; i++) {
    if (shatteredIds?.has(i)) continue;
    const t = trees[i];
    if (!visible(t.x, t.y, t.r + 35)) continue;
    const s = t.shade % 3;

    if (isPalm) {
      // --- Tropical Palm Tree ---
      // Trunk: visible diagonal woody trunk
      canvas.save();
      canvas.translate(t.x, t.y);
      // Thick trunk base
      const trunkAngle = (s * 0.4 - 0.2);
      canvas.drawLine(
        trunkAngle * t.r * 0.3, t.r * 0.4,
        -trunkAngle * t.r * 0.15, -t.r * 0.15,
        p.treeBark,
      );
      p.treeTrunk.setStrokeWidth(t.r * 0.22);
      p.treeTrunk.setStyle(PaintStyle.Stroke);
      p.treeTrunk.setStrokeCap(StrokeCap.Round);
      canvas.drawLine(
        trunkAngle * t.r * 0.25, t.r * 0.35,
        -trunkAngle * t.r * 0.1, -t.r * 0.1,
        p.treeTrunk,
      );
      p.treeTrunkLight.setStrokeWidth(t.r * 0.08);
      p.treeTrunkLight.setStyle(PaintStyle.Stroke);
      p.treeTrunkLight.setStrokeCap(StrokeCap.Round);
      canvas.drawLine(
        trunkAngle * t.r * 0.22, t.r * 0.3,
        -trunkAngle * t.r * 0.08, -t.r * 0.05,
        p.treeTrunkLight,
      );

      // Palm fronds: 6-8 elongated leaf blades radiating from crown center
      const numFronds = 6 + (s % 3);
      const crownX = -trunkAngle * t.r * 0.1;
      const crownY = -t.r * 0.15;
      for (let fi = 0; fi < numFronds; fi++) {
        const frondAngle = (fi / numFronds) * Math.PI * 2 + s * 0.3;
        const frondLen = t.r * (0.9 + (fi % 3) * 0.15);
        const tipX = crownX + Math.cos(frondAngle) * frondLen;
        const tipY = crownY + Math.sin(frondAngle) * frondLen;
        const midX = crownX + Math.cos(frondAngle) * frondLen * 0.55;
        const midY = crownY + Math.sin(frondAngle) * frondLen * 0.55;

        // Dark frond base
        p.treeFrondDark[s].setStrokeWidth(t.r * 0.28);
        p.treeFrondDark[s].setStyle(PaintStyle.Stroke);
        p.treeFrondDark[s].setStrokeCap(StrokeCap.Round);
        canvas.drawLine(crownX, crownY, midX, midY, p.treeFrondDark[s]);

        // Mid green frond
        p.treeFrondMid[s].setStrokeWidth(t.r * 0.2);
        p.treeFrondMid[s].setStyle(PaintStyle.Stroke);
        p.treeFrondMid[s].setStrokeCap(StrokeCap.Round);
        canvas.drawLine(midX, midY, tipX, tipY, p.treeFrondMid[s]);

        // Bright frond tip
        const tipEndX = crownX + Math.cos(frondAngle) * frondLen * 0.85;
        const tipEndY = crownY + Math.sin(frondAngle) * frondLen * 0.85;
        p.treeFrondLight[s].setStrokeWidth(t.r * 0.12);
        p.treeFrondLight[s].setStyle(PaintStyle.Stroke);
        p.treeFrondLight[s].setStrokeCap(StrokeCap.Round);
        canvas.drawLine(tipEndX, tipEndY, tipX, tipY, p.treeFrondLight[s]);
      }

      // Crown center tuft
      canvas.drawCircle(crownX, crownY, t.r * 0.18, p.treeFrondDark[s]);
      canvas.drawCircle(crownX, crownY, t.r * 0.1, p.treeFrondMid[s]);

      canvas.restore();
    } else if (isPine) {
      // --- Conifer / Pine ---
      // Pointed triangular silhouette with layered dark-to-light tiers
      const tiers = 3;
      for (let ti = 0; ti < tiers; ti++) {
        const tierFrac = ti / tiers;
        const tierR = t.r * (1.0 - tierFrac * 0.25);
        const tierY = t.y - tierFrac * t.r * 0.3;

        // Dark outer tier
        canvas.drawOval(
          Skia.XYWHRect(t.x - tierR, tierY - tierR * 0.7, tierR * 2, tierR * 1.4),
          p.treeDark[s],
        );
        // Mid tier
        canvas.drawOval(
          Skia.XYWHRect(t.x - tierR * 0.75, tierY - tierR * 0.5, tierR * 1.5, tierR * 1.0),
          p.treeMid[s],
        );
      }
      // Snow-capped or sunlit tip
      canvas.drawCircle(t.x - t.r * 0.15, t.y - t.r * 0.3, t.r * 0.3, p.treeLight[s]);
      // Trunk dot
      canvas.drawCircle(t.x, t.y + t.r * 0.3, t.r * 0.12, p.treeCore);
    } else {
      // --- Deciduous Oak / Broadleaf (lush tropical-style) ---
      // Deep shadow underlayer for 3D depth
      p.treeCanopyDeep.setAlphaf(0.7);
      canvas.drawCircle(t.x + t.r * 0.08, t.y + t.r * 0.1, t.r * 1.05, p.treeCanopyDeep);

      // Outer dark foliage mass with organic irregular edge (overlapping lobes)
      canvas.drawCircle(t.x, t.y, t.r, p.treeDark[s]);

      // 5 organic sub-canopy lobes for fluffy layered silhouette
      const numLobes = 5;
      for (let li = 0; li < numLobes; li++) {
        const lobeAngle = (li / numLobes) * Math.PI * 2 + s * 0.5;
        const lobeDist = t.r * 0.4;
        const lobeR = t.r * (0.52 + (li % 3) * 0.06);
        const lx = t.x + Math.cos(lobeAngle) * lobeDist;
        const ly = t.y + Math.sin(lobeAngle) * lobeDist;

        // Dark outer lobe
        canvas.drawCircle(lx, ly, lobeR, p.treeDark[s]);
        // Mid green inner lobe
        canvas.drawCircle(lx, ly, lobeR * 0.78, p.treeMid[s]);
      }

      // Inner vibrant leaf canopy (main mass)
      canvas.drawCircle(t.x, t.y, t.r * 0.78, p.treeMid[s]);

      // Secondary inner lobes for depth
      for (let li = 0; li < 3; li++) {
        const a2 = (li / 3) * Math.PI * 2 + s * 0.8 + 0.5;
        const d2 = t.r * 0.25;
        canvas.drawCircle(
          t.x + Math.cos(a2) * d2,
          t.y + Math.sin(a2) * d2,
          t.r * 0.45,
          p.treeMid[s],
        );
      }

      // Sunlit highlight crescent (upper-left, strong)
      canvas.drawCircle(t.x - t.r * 0.22, t.y - t.r * 0.22, t.r * 0.5, p.treeLight[s]);
      // Bright leaf tip highlights (smaller scattered)
      canvas.drawCircle(t.x - t.r * 0.35, t.y - t.r * 0.1, t.r * 0.22, p.treeHighlight);
      canvas.drawCircle(t.x - t.r * 0.1, t.y - t.r * 0.38, t.r * 0.18, p.treeHighlight);

      // Bright frond-like tips at the edge (simulate visible leaf clusters)
      for (let ti = 0; ti < 4; ti++) {
        const tipAngle = (ti / 4) * Math.PI * 2 + s * 0.7 + 0.3;
        const tipDist = t.r * 0.75;
        const tipR = t.r * 0.18;
        canvas.drawCircle(
          t.x + Math.cos(tipAngle) * tipDist,
          t.y + Math.sin(tipAngle) * tipDist,
          tipR,
          p.treeFrondLight[s],
        );
      }

      // Center trunk / core dark spot
      canvas.drawCircle(t.x, t.y, t.r * 0.14, p.treeCore);
    }
  }
}

/** Draw charred splintered tree stumps and toppled broken logs where rockets shattered trees. */
export function drawShatteredStumps(
  canvas: SkCanvas,
  stumps: ShatteredTreeStump[],
  visible: (x: number, y: number, pad: number) => boolean,
) {
  if (stumps.length === 0) return;
  const p = getPaints();
  for (const st of stumps) {
    if (!visible(st.x, st.y, st.r * 2)) continue;
    const stumpR = Math.max(4, st.r * 0.34);

    // 1) Uprooted dark soil & scorch ring
    canvas.drawCircle(st.x, st.y, st.r * 0.78, p.stumpScorch);

    // 2) Toppled broken log trunk knocked outward along the blast shockwave
    const cosA = Math.cos(st.angle);
    const sinA = Math.sin(st.angle);
    const logX = st.x + cosA * (st.r * 0.72);
    const logY = st.y + sinA * (st.r * 0.72);
    const logEndX = logX + cosA * (st.r * 0.85);
    const logEndY = logY + sinA * (st.r * 0.85);
    p.treeBark.setStrokeWidth(stumpR * 1.15);
    p.treeBark.setStyle(PaintStyle.Stroke);
    p.treeBark.setStrokeCap(StrokeCap.Round);
    canvas.drawLine(logX, logY, logEndX, logEndY, p.treeBark);
    p.treeBark.setStyle(PaintStyle.Fill);
    canvas.drawCircle(logX, logY, stumpR * 0.45, p.stumpWood);
    canvas.drawCircle(logEndX, logEndY, stumpR * 0.35, p.stumpWood);

    // 3) Jagged snapped trunk base & radiating splinters
    for (let k = 0; k < 5; k++) {
      const a = st.angle + (k / 5) * Math.PI * 2;
      canvas.drawLine(
        st.x,
        st.y,
        st.x + Math.cos(a) * stumpR * 1.55,
        st.y + Math.sin(a) * stumpR * 1.55,
        p.stumpSplinter,
      );
    }
    canvas.drawCircle(st.x, st.y, stumpR, p.treeBark);
    canvas.drawCircle(st.x, st.y, stumpR * 0.65, p.stumpWood);
    canvas.drawCircle(st.x, st.y, stumpR * 0.25, p.stumpScorch);
  }
}
