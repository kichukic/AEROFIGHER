import {
  BlendMode, ClipOp, PaintStyle, Skia, SkCanvas, SkImage, SkPaint, SkPath, SkRect, StrokeCap, StrokeJoin, TileMode,
} from '@shopify/react-native-skia';
import { Image as RNImage } from 'react-native';
import { PlaneType } from '../sim/types';

/**
 * Cartoon military aircraft, top-down, in the style of the reference sheet:
 * thick dark outlines, shaded metal / camo paint, coloured stripe bands,
 * glass canopies, spinning propellers and engine glow.
 *
 * Everything is drawn in unit space (nose along +x) and scaled by the plane size.
 * The player's colour (team / FFA colour) is used for the accent bands, nose,
 * spinner and roundels; the base paint scheme belongs to the plane type.
 */

type Pt = [number, number];

interface Scheme {
  base: string; // main body paint
  wing: string; // wing paint
  dark: string; // camo blotches / shading
  light: string; // highlights / second camo colour
}

interface Design {
  body: SkPath;
  wings: SkPath;
  tail: SkPath;
  extras: SkPath | null; // engine nacelles, intakes
  silhouette: SkPath;
  camo: { x: number; y: number; r: number; light?: boolean }[];
  bands: SkRect[]; // accent bands (clipped to wings)
  noseBand: SkRect; // accent area on the nose (clipped to body)
  tailBand: SkRect; // accent area on the tail (clipped to tail)
  roundels: Pt[];
  panelLines: [number, number, number, number][];
  canopy: SkRect;
  turret: Pt | null;
  props: Pt[]; // propeller hubs (x, y); empty = jet
  propSpan: number;
  jets: Pt[]; // jet nozzles
  scheme: Scheme;
}

const P = (d: string) => Skia.Path.MakeFromSVGString(d)!;
const poly = (pts: Pt[]) => 'M ' + pts.map(([x, y]) => `${x} ${y}`).join(' L ') + ' Z';
/** Mirror half-outline points (y >= 0, nose to tail) into a symmetric closed outline. */
const mirror = (pts: Pt[]) => poly([...pts, ...[...pts].reverse().map(([x, y]) => [x, -y] as Pt)]);
const pair = (pts: Pt[]) => poly(pts) + ' ' + poly(pts.map(([x, y]) => [x, -y]));
const rrect = (x: number, y: number, w: number, h: number) => {
  const r = Math.min(w, h) / 2;
  return `M ${x + r} ${y} L ${x + w - r} ${y} Q ${x + w} ${y} ${x + w} ${y + r} L ${x + w} ${y + h - r} Q ${x + w} ${y + h} ${x + w - r} ${y + h} L ${x + r} ${y + h} Q ${x} ${y + h} ${x} ${y + h - r} L ${x} ${y + r} Q ${x} ${y} ${x + r} ${y} Z`;
};
const R = (x: number, y: number, w: number, h: number) => Skia.XYWHRect(x, y, w, h);

function design(type: PlaneType): Design {
  if (type === 'interceptor') {
    // Sky Force "Swift Justice": Sleek supersonic forward-swept delta interceptor with twin plasma thrusters.
    const body = mirror([[1.62, 0], [1.35, 0.06], [0.95, 0.13], [0.35, 0.18], [-0.7, 0.19], [-1.02, 0.14], [-1.08, 0.09]]);
    const wings = pair([[0.5, 0.16], [-0.25, 1.05], [-0.55, 1.08], [-0.62, 0.18]]);
    const tail = pair([[-0.65, 0.16], [-0.96, 0.54], [-1.12, 0.54], [-1.05, 0.14]]);
    const intakes = rrect(0.08, 0.16, 0.44, 0.12) + ' ' + rrect(0.08, -0.28, 0.44, 0.12);
    return {
      body: P(body), wings: P(wings), tail: P(tail), extras: P(intakes),
      silhouette: P([body, wings, tail, intakes].join(' ')),
      camo: [
        { x: 0.5, y: 0.05, r: 0.15 }, { x: -0.2, y: -0.1, r: 0.16 }, { x: -0.35, y: 0.65, r: 0.18 },
        { x: -0.45, y: -0.75, r: 0.18 }, { x: 0.1, y: 0.4, r: 0.12, light: true }, { x: -0.1, y: -0.4, r: 0.14, light: true },
      ],
      bands: [R(-0.7, 0.75, 1.2, 0.12), R(-0.7, -0.87, 1.2, 0.12)],
      noseBand: R(1.25, -0.3, 0.5, 0.6),
      tailBand: R(-1.22, -0.6, 0.22, 1.2),
      roundels: [[-0.28, 0.6], [-0.28, -0.6]],
      panelLines: [[0.6, -0.14, 0.6, 0.14], [-0.25, -0.18, -0.25, 0.18], [-0.1, 0.3, -0.48, 0.92], [-0.1, -0.3, -0.48, -0.92]],
      canopy: R(0.68, -0.08, 0.48, 0.16),
      turret: null,
      props: [],
      propSpan: 0,
      jets: [[-1.06, -0.06], [-1.06, 0.06]],
      scheme: { base: '#b91c1c', wing: '#991b1b', dark: '#450a0a', light: '#eab308' },
    };
  }
  if (type === 'bomber') {
    // Sky Force "Iron Clad": Heavy armored stealth battlecruiser with quad plasma thrusters.
    const body = mirror([[1.45, 0], [1.32, 0.12], [0.95, 0.22], [0.35, 0.25], [-0.75, 0.2], [-1.15, 0.12], [-1.22, 0.06]]);
    const wings = pair([[0.42, 0.22], [0.22, 1.42], [0.02, 1.5], [-0.22, 1.44], [-0.35, 0.22]]);
    const tail = pair([[-0.78, 0.15], [-0.94, 0.66], [-1.14, 0.68], [-1.22, 0.6], [-1.18, 0.1]]);
    const nacelles = [0.55, 1.02, -0.55, -1.02].map((y) => rrect(0.08, y - 0.09, 0.65, 0.18)).join(' ');
    return {
      body: P(body), wings: P(wings), tail: P(tail), extras: P(nacelles),
      silhouette: P([body, wings, tail, nacelles].join(' ')),
      camo: [
        { x: 0.1, y: 0.85, r: 0.22 }, { x: -0.1, y: -1.15, r: 0.2 }, { x: 0.5, y: -0.05, r: 0.16 },
        { x: -0.5, y: 0.08, r: 0.18 }, { x: -1.0, y: -0.45, r: 0.14 },
      ],
      bands: [R(-0.4, 0.65, 0.9, 0.1), R(-0.4, -0.75, 0.9, 0.1)],
      noseBand: R(1.12, -0.3, 0.4, 0.6),
      tailBand: R(-1.28, -0.7, 0.25, 1.4),
      roundels: [[-0.02, 1.24], [-0.02, -1.24]],
      panelLines: [[0.7, -0.22, 0.7, 0.22], [0.0, -0.24, 0.0, 0.24], [-0.5, -0.2, -0.5, 0.2], [0.3, 0.35, 0.18, 1.35], [0.3, -0.35, 0.18, -1.35]],
      canopy: R(0.92, -0.11, 0.32, 0.22),
      turret: [0.42, 0],
      props: [],
      propSpan: 0,
      jets: [[-1.2, -0.15], [-1.2, -0.05], [-1.2, 0.05], [-1.2, 0.15]],
      scheme: { base: '#b69766', wing: '#9c7e4e', dark: '#5c4628', light: '#dfd0b4' },
    };
  }
  if (type === 'stealth') {
    // Sky Force "Shadow-X": Tactical stealth infiltrator with faceted diamond fuselage, canted V-tails and violet jet glow.
    const body = mirror([[1.65, 0], [1.25, 0.1], [0.7, 0.22], [0.1, 0.24], [-0.55, 0.22], [-0.95, 0.15], [-1.08, 0.05]]);
    const wings = pair([[0.48, 0.2], [-0.1, 1.3], [-0.42, 1.32], [-0.62, 0.85], [-0.52, 0.2]]);
    const tail = pair([[-0.68, 0.14], [-0.98, 0.52], [-1.18, 0.46], [-1.05, 0.1]]);
    const intakes = rrect(0.04, 0.14, 0.42, 0.11) + ' ' + rrect(0.04, -0.25, 0.42, 0.11);
    return {
      body: P(body), wings: P(wings), tail: P(tail), extras: P(intakes),
      silhouette: P([body, wings, tail, intakes].join(' ')),
      camo: [
        { x: 0.4, y: 0.04, r: 0.14 }, { x: -0.2, y: -0.06, r: 0.15 }, { x: -0.25, y: 0.72, r: 0.16 },
        { x: -0.3, y: -0.72, r: 0.16 }, { x: 0.05, y: -0.35, r: 0.12, light: true },
      ],
      bands: [R(-0.45, 0.72, 0.85, 0.12), R(-0.45, -0.84, 0.85, 0.12)],
      noseBand: R(1.2, -0.25, 0.45, 0.5),
      tailBand: R(-1.15, -0.55, 0.2, 1.1),
      roundels: [[-0.2, 0.65], [-0.2, -0.65]],
      panelLines: [[0.7, 0, 0.2, 0.22], [0.7, 0, 0.2, -0.22], [-0.2, -0.2, -0.2, 0.2], [0.15, 0.35, -0.35, 1.05], [0.15, -0.35, -0.35, -1.05]],
      canopy: R(0.62, -0.075, 0.46, 0.15),
      turret: null,
      props: [],
      propSpan: 0,
      jets: [[-1.06, -0.07], [-1.06, 0.07]],
      scheme: { base: '#1f2937', wing: '#111827', dark: '#09090b', light: '#f97316' },
    };
  }
  if (type === 'gunship') {
    // Sky Force "Warthog-30": Rugged close air support titan with titanium armored bathtub nose, 30mm rotary cannon tip & twin turbofans.
    const body = mirror([[1.68, 0], [1.68, 0.035], [1.5, 0.04], [1.42, 0.16], [0.82, 0.24], [0.22, 0.25], [-0.62, 0.22], [-1.12, 0.15], [-1.22, 0.07]]);
    const wings = pair([[0.32, 0.22], [0.18, 1.48], [-0.04, 1.52], [-0.26, 1.48], [-0.34, 0.22]]);
    const tail = pair([[-0.82, 0.16], [-0.94, 0.76], [-1.22, 0.78], [-1.22, 0.62], [-1.12, 0.12]]);
    const engines = rrect(-0.62, 0.24, 0.58, 0.22) + ' ' + rrect(-0.62, -0.46, 0.58, 0.22);
    return {
      body: P(body), wings: P(wings), tail: P(tail), extras: P(engines),
      silhouette: P([body, wings, tail, engines].join(' ')),
      camo: [
        { x: 0.1, y: 0.9, r: 0.22 }, { x: -0.1, y: -0.9, r: 0.22 }, { x: 0.5, y: -0.06, r: 0.17 },
        { x: -0.4, y: 0.08, r: 0.18 }, { x: -0.85, y: -0.5, r: 0.15 },
      ],
      bands: [R(-0.35, 0.75, 0.85, 0.13), R(-0.35, -0.88, 0.85, 0.13)],
      noseBand: R(1.15, -0.28, 0.35, 0.56),
      tailBand: R(-1.26, -0.8, 0.24, 1.6),
      roundels: [[-0.05, 1.15], [-0.05, -1.15]],
      panelLines: [[0.75, -0.22, 0.75, 0.22], [0.1, -0.24, 0.1, 0.24], [-0.45, -0.2, -0.45, 0.2], [0.22, 0.35, 0.12, 1.4], [0.22, -0.35, 0.12, -1.4]],
      canopy: R(0.82, -0.11, 0.38, 0.22),
      turret: null,
      props: [],
      propSpan: 0,
      jets: [[-0.64, -0.35], [-0.64, 0.35]],
      scheme: { base: '#2f5a38', wing: '#23452a', dark: '#172b1c', light: '#eab308' },
    };
  }
  if (type === 'striker') {
    // Twin-boom assault jet with forward canards and swept main wings.
    const body = mirror([[1.58, 0], [1.3, 0.08], [0.88, 0.16], [0.28, 0.19], [-0.72, 0.16], [-1.08, 0.11], [-1.14, 0.05]]);
    const wings = pair([[0.38, 0.18], [-0.08, 1.24], [-0.38, 1.28], [-0.48, 0.2]]);
    const tail = pair([[0.82, 0.14], [0.62, 0.44], [0.46, 0.42], [0.54, 0.16]]) + ' ' + pair([[-0.76, 0.14], [-1.02, 0.56], [-1.18, 0.52], [-1.1, 0.1]]);
    const intakes = rrect(-0.1, 0.18, 0.48, 0.11) + ' ' + rrect(-0.1, -0.29, 0.48, 0.11);
    return {
      body: P(body), wings: P(wings), tail: P(tail), extras: P(intakes),
      silhouette: P([body, wings, tail, intakes].join(' ')),
      camo: [
        { x: 0.4, y: 0.05, r: 0.15 }, { x: -0.18, y: -0.07, r: 0.15 }, { x: -0.22, y: 0.7, r: 0.16 },
        { x: -0.24, y: -0.7, r: 0.16 }, { x: 0.12, y: 0.42, r: 0.12, light: true },
      ],
      bands: [R(-0.42, 0.78, 0.9, 0.12), R(-0.42, -0.9, 0.9, 0.12)],
      noseBand: R(1.18, -0.28, 0.42, 0.56),
      tailBand: R(-1.22, -0.58, 0.22, 1.16),
      roundels: [[-0.18, 0.76], [-0.18, -0.76]],
      panelLines: [[0.6, -0.15, 0.6, 0.15], [-0.2, -0.18, -0.2, 0.18], [0.2, 0.28, -0.22, 1.14], [0.2, -0.28, -0.22, -1.14]],
      canopy: R(0.62, -0.085, 0.46, 0.17),
      turret: null,
      props: [],
      propSpan: 0,
      jets: [[-1.12, -0.07], [-1.12, 0.07]],
      scheme: { base: '#4b5d33', wing: '#3a4a27', dark: '#232e17', light: '#f59e0b' },
    };
  }
  if (type === 'phantom') {
    // Long-range twin-engine reconnaissance jet with needle nose and cranked arrow wings.
    const body = mirror([[1.7, 0], [1.4, 0.05], [0.95, 0.13], [0.2, 0.18], [-0.8, 0.17], [-1.14, 0.11], [-1.18, 0.05]]);
    const wings = pair([[0.52, 0.16], [0.05, 0.88], [-0.25, 1.32], [-0.52, 1.28], [-0.58, 0.18]]);
    const tail = pair([[-0.76, 0.15], [-1.06, 0.58], [-1.22, 0.54], [-1.12, 0.1]]);
    const intakes = rrect(0.06, 0.15, 0.48, 0.1) + ' ' + rrect(0.06, -0.25, 0.48, 0.1);
    return {
      body: P(body), wings: P(wings), tail: P(tail), extras: P(intakes),
      silhouette: P([body, wings, tail, intakes].join(' ')),
      camo: [
        { x: 0.45, y: 0.04, r: 0.14 }, { x: -0.2, y: -0.08, r: 0.15 }, { x: -0.32, y: 0.78, r: 0.17 },
        { x: -0.32, y: -0.78, r: 0.17 }, { x: 0.08, y: -0.45, r: 0.12, light: true },
      ],
      bands: [R(-0.52, 0.8, 0.95, 0.11), R(-0.52, -0.91, 0.95, 0.11)],
      noseBand: R(1.3, -0.24, 0.42, 0.48),
      tailBand: R(-1.26, -0.6, 0.22, 1.2),
      roundels: [[-0.25, 0.85], [-0.25, -0.85]],
      panelLines: [[0.65, -0.14, 0.65, 0.14], [-0.3, -0.16, -0.3, 0.16], [0.22, 0.26, -0.36, 1.18], [0.22, -0.26, -0.36, -1.18]],
      canopy: R(0.68, -0.075, 0.5, 0.15),
      turret: null,
      props: [],
      propSpan: 0,
      jets: [[-1.16, -0.07], [-1.16, 0.07]],
      scheme: { base: '#7e22ce', wing: '#94a3b8', dark: '#3b0764', light: '#c084fc' },
    };
  }
  if (type === 'valkyrie') {
    // Apex tri-wing superfighter with forward-swept main wings, canards, and triple afterburners.
    const body = mirror([[1.68, 0], [1.38, 0.07], [0.92, 0.16], [0.3, 0.21], [-0.7, 0.2], [-1.12, 0.14], [-1.18, 0.06]]);
    const wings = pair([[0.32, 0.2], [0.12, 1.38], [-0.18, 1.42], [-0.46, 0.9], [-0.48, 0.2]]);
    const tail = pair([[0.9, 0.13], [0.7, 0.52], [0.52, 0.48], [0.58, 0.16]]) + ' ' + pair([[-0.76, 0.15], [-1.04, 0.64], [-1.24, 0.58], [-1.14, 0.12]]);
    const intakes = rrect(0.0, 0.19, 0.52, 0.12) + ' ' + rrect(0.0, -0.31, 0.52, 0.12);
    return {
      body: P(body), wings: P(wings), tail: P(tail), extras: P(intakes),
      silhouette: P([body, wings, tail, intakes].join(' ')),
      camo: [
        { x: 0.42, y: 0.05, r: 0.15 }, { x: -0.18, y: -0.07, r: 0.16 }, { x: -0.18, y: 0.82, r: 0.18 },
        { x: -0.18, y: -0.82, r: 0.18 }, { x: 0.08, y: 0.45, r: 0.13, light: true },
      ],
      bands: [R(-0.42, 0.86, 0.95, 0.12), R(-0.42, -0.98, 0.95, 0.12)],
      noseBand: R(1.24, -0.28, 0.44, 0.56),
      tailBand: R(-1.28, -0.66, 0.24, 1.32),
      roundels: [[-0.12, 0.92], [-0.12, -0.92]],
      panelLines: [[0.65, -0.16, 0.65, 0.16], [-0.25, -0.19, -0.25, 0.19], [0.22, 0.3, -0.1, 1.28], [0.22, -0.3, -0.1, -1.28]],
      canopy: R(0.66, -0.085, 0.48, 0.17),
      turret: null,
      props: [],
      propSpan: 0,
      jets: [[-1.16, -0.09], [-1.18, 0], [-1.16, 0.09]],
      scheme: { base: '#e2e8f0', wing: '#cbd5e1', dark: '#334155', light: '#22d3ee' },
    };
  }
  // Fighter: Sky Force "Gladius" — high-performance twin-plasma strike fighter with swept wings.
  const body = mirror([[1.42, 0], [1.25, 0.1], [0.85, 0.17], [0.3, 0.19], [-0.65, 0.16], [-1.04, 0.1], [-1.1, 0.04]]);
  const wings = pair([[0.42, 0.18], [0.15, 1.18], [-0.08, 1.25], [-0.28, 1.16], [-0.34, 0.18]]);
  const tail = pair([[-0.72, 0.12], [-0.88, 0.52], [-1.05, 0.56], [-1.12, 0.48], [-1.08, 0.08]]);
  const intakes = rrect(0.02, 0.16, 0.38, 0.1) + ' ' + rrect(0.02, -0.26, 0.38, 0.1);
  return {
    body: P(body), wings: P(wings), tail: P(tail), extras: P(intakes),
    silhouette: P([body, wings, tail, intakes].join(' ')),
    camo: [
      { x: 0.3, y: 0.04, r: 0.14 }, { x: -0.2, y: -0.08, r: 0.15 }, { x: -0.1, y: 0.7, r: 0.16 },
      { x: -0.15, y: -0.7, r: 0.16 }, { x: 0.1, y: -0.4, r: 0.12, light: true },
    ],
    bands: [R(-0.4, 0.78, 0.9, 0.12), R(-0.4, -0.9, 0.9, 0.12)],
    noseBand: R(1.05, -0.3, 0.45, 0.6),
    tailBand: R(-1.18, -0.6, 0.22, 1.2),
    roundels: [[-0.05, 0.7], [-0.05, -0.7]],
    panelLines: [[0.58, -0.15, 0.58, 0.15], [-0.2, -0.17, -0.2, 0.17], [0.25, 0.25, 0.1, 1.05], [0.25, -0.25, 0.1, -1.05]],
    canopy: R(0.48, -0.09, 0.42, 0.18),
    turret: null,
    props: [],
    propSpan: 0,
    jets: [[-1.08, -0.08], [-1.08, 0.08]],
    scheme: { base: '#1d4ed8', wing: '#3b82f6', dark: '#0f172a', light: '#e2e8f0' },
  };
}

// ---------- colour helpers ----------
function parseHex(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}
/** amount > 0 lightens towards white, < 0 darkens towards black. */
export function shade(hex: string, amount: number): string {
  const rgb = parseHex(hex);
  const t = amount < 0 ? 0 : 255;
  const k = Math.abs(amount);
  const c = (v: number) => Math.max(0, Math.min(255, Math.round(v + (t - v) * k))).toString(16).padStart(2, '0');
  return `#${c(rgb[0])}${c(rgb[1])}${c(rgb[2])}`;
}

function fill(color: string, alpha = 1): SkPaint {
  const p = Skia.Paint();
  p.setAntiAlias(true);
  p.setColor(Skia.Color(color));
  p.setAlphaf(alpha);
  return p;
}
function stroke(color: string, width: number, alpha = 1): SkPaint {
  const p = fill(color, alpha);
  p.setStyle(PaintStyle.Stroke);
  p.setStrokeWidth(width);
  p.setStrokeJoin(StrokeJoin.Round);
  p.setStrokeCap(StrokeCap.Round);
  return p;
}
function linear(x0: number, y0: number, x1: number, y1: number, colors: string[], pos: number[]): SkPaint {
  const p = Skia.Paint();
  p.setAntiAlias(true);
  p.setShader(Skia.Shader.MakeLinearGradient({ x: x0, y: y0 }, { x: x1, y: y1 }, colors.map((c) => Skia.Color(c)), pos, TileMode.Clamp));
  return p;
}

interface TypePaints {
  d: Design;
  body: SkPaint;
  wing: SkPaint;
  tail: SkPaint;
  extras: SkPaint;
  camoDark: SkPaint;
  camoLight: SkPaint;
}

const cache: Partial<Record<PlaneType, TypePaints>> = {};
function paintsFor(type: PlaneType): TypePaints {
  const hit = cache[type];
  if (hit) return hit;
  const d = design(type);
  const s = d.scheme;
  const made: TypePaints = {
    d,
    // Rounded fuselage: dark edges, bright highlight just off-centre.
    body: linear(0, -0.24, 0, 0.24, [shade(s.base, -0.35), shade(s.base, 0.35), s.base, shade(s.base, -0.45)], [0, 0.38, 0.62, 1]),
    // Wings: bright leading edge fading to a darker trailing edge.
    wing: linear(0.4, 0, -0.35, 0, [shade(s.wing, 0.3), s.wing, shade(s.wing, -0.3)], [0, 0.45, 1]),
    tail: linear(-0.7, 0, -1.1, 0, [shade(s.wing, 0.2), shade(s.wing, -0.3)], [0, 1]),
    extras: linear(0, -0.1, 0, 0.1, [shade(s.base, -0.2), shade(s.base, 0.3), shade(s.base, -0.4)], [0, 0.45, 1]),
    camoDark: fill(s.dark, 0.85),
    camoLight: fill(s.light, 0.8),
  };
  cache[type] = made;
  return made;
}

const accentCache: Record<string, { fill: SkPaint; dark: SkPaint }> = {};
function accentFor(color: string) {
  return (accentCache[color] ??= {
    fill: linear(0, -0.3, 0, 0.3, [shade(color, 0.25), color, shade(color, -0.3)], [0, 0.5, 1]),
    dark: fill(shade(color, -0.45)),
  });
}

interface CommonPaints {
  outline: SkPaint;
  innerLine: SkPaint;
  panel: SkPaint;
  shadow: SkPaint;
  glass: SkPaint;
  frame: SkPaint;
  glint: SkPaint;
  white: SkPaint;
  propDisc: SkPaint;
  blade: SkPaint;
  flameOuter: SkPaint;
  flameInner: SkPaint;
  strobeCyan: SkPaint;
  strobeRed: SkPaint;
  nozzle: SkPaint;
  hitFlash: SkPaint;
  flameOuterPath: SkPath;
  flameInnerPath: SkPath;
  crackDark: SkPaint;
  crackMetal: SkPaint;
  scorchFill: SkPaint;
  holeFill: SkPaint;
  cavityFill: SkPaint;
  sparLine: SkPaint;
  amberCrack: SkPaint;
  arcCyan: SkPaint;
  arcYellow: SkPaint;
  canopyCrack: SkPaint;
  wingNotchPath: SkPath;
  tailNotchPath: SkPath;
  looseFlapPath: SkPath;
}
let common: CommonPaints | null = null;

function getCommon(): CommonPaints {
  if (common) return common;
  const shadow = fill('#000000', 0.28);
  common = {
    outline: stroke('#0a0e14', 0.11),
    innerLine: stroke('#0a0e14', 0.045, 0.9),
    panel: stroke('#00e5ff', 0.022, 0.4),
    shadow,
    glass: linear(0, -0.12, 0, 0.12, ['#00e5ff', '#0284c7', '#082f49'], [0, 0.45, 1]),
    frame: stroke('#0a0e14', 0.04),
    glint: fill('#ffffff', 0.9),
    white: fill('#f8fafc'),
    propDisc: fill('#d8d8d8', 0.28),
    blade: stroke('#2a2622', 0.05),
    flameOuter: fill('#00d4ff', 0.9), // Sky Force supersonic cyan plasma thruster
    flameInner: fill('#ffffff', 0.98), // Blazing white-hot fusion core
    strobeCyan: fill('#00f5d4', 0.95),
    strobeRed: fill('#ff2a4a', 0.95),
    nozzle: fill('#1e293b'),
    hitFlash: fill('#ffffff', 0.85),
    flameOuterPath: P('M 0 -0.11 Q -0.6 -0.08 -1 0 Q -0.6 0.08 0 0.11 Z'),
    flameInnerPath: P('M 0 -0.06 L -0.55 0 L 0 0.06 Z'),
    crackDark: stroke('#090d16', 0.042, 0.92),
    crackMetal: stroke('#cbd5e1', 0.022, 0.78),
    scorchFill: fill('#0b0e14', 0.56),
    holeFill: fill('#05070b', 0.92),
    cavityFill: fill('#070a10', 0.94),
    sparLine: stroke('#94a3b8', 0.028, 0.9),
    amberCrack: stroke('#ff6b00', 0.036, 0.9),
    arcCyan: stroke('#38bdf8', 0.032, 0.95),
    arcYellow: stroke('#fde047', 0.026, 0.95),
    canopyCrack: stroke('#e0f2fe', 0.022, 0.85),
    wingNotchPath: P(poly([[0.18, 0.72], [0.02, 1.18], [-0.36, 1.16], [-0.46, 0.74], [-0.26, 0.68], [-0.14, 0.84], [0.02, 0.66]])),
    tailNotchPath: P(poly([[-0.76, 0.34], [-0.98, 0.62], [-1.18, 0.58], [-1.08, 0.32], [-0.94, 0.41]])),
    looseFlapPath: P(poly([[0, 0], [-0.36, -0.04], [-0.4, 0.16], [-0.06, 0.14]])),
  };
  return common;
}

export function planeScheme(type: PlaneType): Scheme {
  return paintsFor(type).d.scheme;
}

const SPRITE_PX = 144;
const SPRITE_HALF_UNITS = 1.5;
const SPRITE_SRC_RECT = Skia.XYWHRect(0, 0, SPRITE_PX, SPRITE_PX);
const SPRITE_DST_RECT = Skia.XYWHRect(-SPRITE_HALF_UNITS, -SPRITE_HALF_UNITS, SPRITE_HALF_UNITS * 2, SPRITE_HALF_UNITS * 2);
const spritePaint = Skia.Paint();
let spriteShadowPaint: SkPaint | null = null;
let spriteHitPaint: SkPaint | null = null;
const planeSpriteCache: Record<string, SkImage | null> = {};

const PNG_PLANE_MODULES: Record<PlaneType, number> = {
  interceptor: require('../../assets/plane_interceptor.png'),
  fighter: require('../../assets/plane_fighter.png'),
  stealth: require('../../assets/plane_stealth.png'),
  bomber: require('../../assets/plane_bomber.png'),
  gunship: require('../../assets/plane_gunship.png'),
  valkyrie: require('../../assets/plane_valkyrie.png'),
  phantom: require('../../assets/plane_phantom.png'),
  striker: require('../../assets/plane_striker.png'),
};

const PNG_JETS: Record<PlaneType, Pt[]> = {
  interceptor: [[-1.26, -0.14], [-1.26, 0.14]],
  fighter: [[-1.20, -0.16], [-1.20, 0.16]],
  stealth: [[-1.22, -0.14], [-1.22, 0.14]],
  bomber: [[-1.24, -0.15], [-1.24, 0.15]],
  gunship: [[-0.58, -0.19], [-0.58, 0.19]],
  valkyrie: [[-1.12, -0.13], [-1.12, 0.13]],
  phantom: [[-1.28, -0.14], [-1.28, 0.14]],
  striker: [[-1.24, -0.14], [-1.24, 0.14]],
};

const PNG_SRC_RECT = Skia.XYWHRect(0, 0, 256, 256);
interface PngPlaneEntry {
  img: SkImage;
  src: SkRect;
  shadowImg: SkImage | null;
  shadowSrc: SkRect;
  hitImg: SkImage | null;
}
let pngSpritesLoading = false;
let pngSpritesPromise: Promise<void> | null = null;
const pngPlaneSprites: Partial<Record<PlaneType, PngPlaneEntry>> = {};
const damageDecalCache: Record<string, SkImage | null> = {};

function bakeTintedPng(img: SkImage, src: SkRect, paint: SkPaint, targetPx: number): SkImage | null {
  const surface = Skia.Surface.Make(targetPx, targetPx);
  if (!surface) return null;
  const sc = surface.getCanvas();
  sc.clear(Skia.Color('transparent'));
  sc.drawImageRect(img, src, Skia.XYWHRect(0, 0, targetPx, targetPx), paint, true);
  surface.flush();
  return surface.makeImageSnapshot();
}

async function decodePlanePng(type: PlaneType): Promise<void> {
  try {
    const resolved = RNImage.resolveAssetSource(PNG_PLANE_MODULES[type]);
    if (!resolved?.uri) return;
    const data = await Skia.Data.fromURI(resolved.uri);
    const img = data ? Skia.Image.MakeImageFromEncoded(data) : null;
    if (img) {
      const w = img.width();
      const h = img.height();
      const src = w === 256 && h === 256 ? PNG_SRC_RECT : Skia.XYWHRect(0, 0, w, h);
      const shadowPx = Math.max(64, Math.round(w * 0.5));
      const shadowImg = bakeTintedPng(img, src, getSpriteShadowPaint(), shadowPx);
      pngPlaneSprites[type] = {
        img,
        src,
        shadowImg,
        shadowSrc: shadowImg ? Skia.XYWHRect(0, 0, shadowImg.width(), shadowImg.height()) : src,
        hitImg: bakeTintedPng(img, src, getSpriteHitPaint(), w),
      };
    }
  } catch {
    // Fallback vector airframe remains active
  }
}

export function warmPlaneSprites(): Promise<void> {
  if (!pngSpritesPromise) {
    pngSpritesLoading = true;
    pngSpritesPromise = Promise.all(
      (Object.keys(PNG_PLANE_MODULES) as PlaneType[]).map((t) => decodePlanePng(t)),
    ).then(() => {});
  }
  return pngSpritesPromise;
}

function getSpriteShadowPaint(): SkPaint {
  if (!spriteShadowPaint) {
    spriteShadowPaint = Skia.Paint();
    spriteShadowPaint.setAntiAlias(true);
    spriteShadowPaint.setColorFilter(Skia.ColorFilter.MakeBlend(Skia.Color('#000000'), BlendMode.SrcIn));
    spriteShadowPaint.setAlphaf(0.32);
  }
  return spriteShadowPaint;
}

function getSpriteHitPaint(): SkPaint {
  if (!spriteHitPaint) {
    spriteHitPaint = Skia.Paint();
    spriteHitPaint.setAntiAlias(true);
    spriteHitPaint.setColorFilter(Skia.ColorFilter.MakeBlend(Skia.Color('#ffffffb8'), BlendMode.SrcATop));
  }
  return spriteHitPaint;
}

/** Soft drop shadow (draw before all planes so shadows sit underneath). */
export function drawPlaneShadow(canvas: SkCanvas, type: PlaneType, x: number, y: number, angle: number, scale: number, bank: number = 0) {
  if (!pngSpritesLoading) warmPlaneSprites();
  const entry = pngPlaneSprites[type];
  canvas.save();
  canvas.translate(x + scale * 0.7, y + scale * 1.0);
  canvas.rotate((angle * 180) / Math.PI, 0, 0);
  const bankFactor = 1 - Math.abs(bank) * 0.22;
  if (entry) {
    canvas.scale(scale * 0.96, scale * 0.96 * bankFactor);
    if (entry.shadowImg) {
      canvas.drawImageRect(entry.shadowImg, entry.shadowSrc, SPRITE_DST_RECT, spritePaint, true);
    } else {
      canvas.drawImageRect(entry.img, entry.src, SPRITE_DST_RECT, getSpriteShadowPaint(), true);
    }
  } else {
    const t = paintsFor(type);
    canvas.scale(scale * 0.95, scale * 0.95 * bankFactor);
    canvas.drawPath(t.d.silhouette, getCommon().shadow);
  }
  canvas.restore();
}

function drawStaticAirframe(canvas: SkCanvas, type: PlaneType, color: string): void {
  const t = paintsFor(type);
  const d = t.d;
  const c = getCommon();
  const acc = accentFor(color);

  // 1) Thick cartoon outline around the whole silhouette.
  canvas.drawPath(d.silhouette, c.outline);

  // 2) Base paint, back to front.
  canvas.drawPath(d.tail, t.tail);
  canvas.drawPath(d.wings, t.wing);
  if (d.extras) canvas.drawPath(d.extras, t.extras);
  canvas.drawPath(d.body, t.body);

  // 3) Camo blotches, clipped to the airframe.
  if (d.camo.length) {
    canvas.save();
    canvas.clipPath(d.silhouette, ClipOp.Intersect, true);
    for (const b of d.camo) canvas.drawOval(R(b.x - b.r * 1.3, b.y - b.r, b.r * 2.6, b.r * 2), b.light ? t.camoLight : t.camoDark);
    canvas.restore();
  }

  // 4) Accent colour: wing bands, nose and tail tips.
  canvas.save();
  canvas.clipPath(d.wings, ClipOp.Intersect, true);
  for (const band of d.bands) canvas.drawRect(band, acc.fill);
  canvas.restore();
  canvas.save();
  canvas.clipPath(d.body, ClipOp.Intersect, true);
  canvas.drawRect(d.noseBand, acc.fill);
  canvas.restore();
  canvas.save();
  canvas.clipPath(d.tail, ClipOp.Intersect, true);
  canvas.drawRect(d.tailBand, acc.fill);
  canvas.restore();

  // 5) Panel lines and part separation lines.
  for (const [ax, ay, bx, by] of d.panelLines) canvas.drawLine(ax, ay, bx, by, c.panel);
  canvas.drawPath(d.wings, c.innerLine);
  if (d.extras) canvas.drawPath(d.extras, c.innerLine);
  canvas.drawPath(d.body, c.innerLine);

  // 6) Roundels: white ring with the player colour inside.
  for (const [rx, ry] of d.roundels) {
    canvas.drawCircle(rx, ry, 0.13, c.white);
    canvas.drawCircle(rx, ry, 0.085, acc.dark);
    canvas.drawCircle(rx, ry, 0.13, c.panel);
  }

  // 7) Canopy (and bomber turret).
  canvas.drawOval(d.canopy, c.glass);
  canvas.drawOval(d.canopy, c.frame);
  const cr = d.canopy;
  canvas.drawOval(R(cr.x + cr.width * 0.5, cr.y + cr.height * 0.18, cr.width * 0.3, cr.height * 0.25), c.glint);
  if (d.turret) {
    canvas.drawCircle(d.turret[0], d.turret[1], 0.12, c.glass);
    canvas.drawCircle(d.turret[0], d.turret[1], 0.12, c.frame);
    canvas.drawCircle(d.turret[0] + 0.03, d.turret[1] - 0.04, 0.035, c.glint);
  }

  // 8) Jet nozzles.
  for (const [jx, jy] of d.jets) canvas.drawOval(R(jx - 0.06, jy - 0.1, 0.1, 0.2), c.nozzle);
}

function getPlaneSprite(type: PlaneType, color: string): SkImage | null {
  const key = `${type}_${color}`;
  if (!(key in planeSpriteCache)) {
    const surface = Skia.Surface.Make(SPRITE_PX, SPRITE_PX);
    if (!surface) {
      planeSpriteCache[key] = null;
    } else {
      const sc = surface.getCanvas();
      sc.clear(Skia.Color('transparent'));
      const pxPerUnit = SPRITE_PX / (SPRITE_HALF_UNITS * 2);
      sc.save();
      sc.translate(SPRITE_PX / 2, SPRITE_PX / 2);
      sc.scale(pxPerUnit, pxPerUnit);
      drawStaticAirframe(sc, type, color);
      sc.restore();
      surface.flush();
      planeSpriteCache[key] = surface.makeImageSnapshot();
    }
  }
  return planeSpriteCache[key];
}

/** Pre-render a plane airframe sprite before frame 1 to avoid first-frame rasterization hitches. */
export function warmPlaneSprite(type: PlaneType, color: string): void {
  warmPlaneSprites();
  getPlaneSprite(type, color);
}

/** Render static cracks, bullet holes, soot, canopy web & wing/tail notches into an offscreen cache. */
function renderStaticDamageDecals(canvas: SkCanvas, d: Design, c: CommonPaints, tier: 1 | 2 | 3, side: 1 | -1) {
  const altSide = -side;

  // 1) Airframe-clipped cracks, soot streaks, bullet holes & burning fractures
  canvas.save();
  canvas.clipPath(d.silhouette, ClipOp.Intersect, true);

  // Primary jagged fuselage/wing root cracks (< 88% HP)
  const crackBranches: [number, number, number, number][] = [
    [0.32, 0.06 * side, 0.08, 0.24 * side],
    [0.08, 0.24 * side, -0.14, 0.19 * side],
    [-0.14, 0.19 * side, -0.32, 0.46 * side],
    [0.14, 0.18 * side, 0.26, 0.48 * side],
  ];
  for (const [ax, ay, bx, by] of crackBranches) {
    canvas.drawLine(ax + 0.02, ay + 0.015 * side, bx + 0.02, by + 0.015 * side, c.crackMetal);
    canvas.drawLine(ax, ay, bx, by, c.crackDark);
  }

  // Chipped leading wing edge nicks & soot trail
  canvas.drawCircle(0.18, 0.56 * side, 0.075, c.scorchFill);
  canvas.drawOval(R(-0.28, 0.52 * side - 0.04, 0.36, 0.09), c.scorchFill);

  if (tier >= 2) {
    // Bullet impact perforations with trailing black soot streaks & bright metal rims
    const holes: [number, number, number][] = [
      [0.44, -0.09 * side, 0.036],
      [-0.08, 0.38 * side, 0.042],
      [-0.42, -0.18 * side, 0.038],
      [-0.68, 0.14 * side, 0.04],
    ];
    for (const [hx, hy, hr] of holes) {
      canvas.drawOval(R(hx - 0.28, hy - hr * 0.9, 0.3, hr * 1.8), c.scorchFill);
      canvas.drawCircle(hx, hy, hr + 0.014, c.crackMetal);
      canvas.drawCircle(hx, hy, hr, c.holeFill);
    }

    // Opposite wing spiderweb crack lines
    canvas.drawLine(0.05, 0.32 * altSide, -0.18, 0.62 * altSide, c.crackMetal);
    canvas.drawLine(0.05, 0.32 * altSide, -0.18, 0.62 * altSide, c.crackDark);
    canvas.drawLine(-0.08, 0.48 * altSide, -0.34, 0.42 * altSide, c.crackDark);
  }

  if (tier >= 3) {
    // Deep split fuselage spine fracture with glowing ember core
    const spine: [number, number, number, number][] = [
      [0.62, -0.05 * side, 0.28, 0.1 * side],
      [0.28, 0.1 * side, -0.06, -0.08 * side],
      [-0.06, -0.08 * side, -0.45, 0.12 * side],
      [-0.45, 0.12 * side, -0.84, -0.04 * side],
    ];
    for (const [ax, ay, bx, by] of spine) {
      canvas.drawLine(ax, ay, bx, by, c.amberCrack);
      canvas.drawLine(ax + 0.01, ay + 0.01, bx + 0.01, by + 0.01, c.crackDark);
    }
    // Scorched ruptured engine zone
    canvas.drawCircle(-0.78, 0.08 * side, 0.2, c.scorchFill);
  }
  canvas.restore();

  // 2) Cracked canopy glass web (< 65% HP)
  if (tier >= 2) {
    const cr = d.canopy;
    const cx = cr.x + cr.width * 0.45;
    const cy = cr.y + cr.height * (0.5 + 0.14 * side);
    canvas.drawLine(cx - 0.11, cy - 0.05, cx + 0.12, cy + 0.04, c.canopyCrack);
    canvas.drawLine(cx - 0.03, cy + 0.06, cx + 0.09, cy - 0.06, c.canopyCrack);
  }

  // 3) Torn missing wing chunk + exposed metallic internal ribs/spars (< 62% HP)
  if (tier >= 2) {
    canvas.save();
    canvas.scale(1, side);
    canvas.drawPath(c.wingNotchPath, c.cavityFill);
    canvas.drawLine(-0.08, 0.72, -0.05, 1.06, c.sparLine);
    canvas.drawLine(-0.26, 0.72, -0.22, 1.04, c.sparLine);
    canvas.drawLine(-0.34, 0.85, 0.02, 0.9, c.crackMetal);
    canvas.drawPath(c.wingNotchPath, c.crackDark);
    canvas.restore();
  }

  // 4) Sheared tail stabilizer tip (< 42% HP)
  if (tier >= 3) {
    canvas.save();
    canvas.scale(1, altSide);
    canvas.drawPath(c.tailNotchPath, c.cavityFill);
    canvas.drawLine(-0.88, 0.38, -1.04, 0.56, c.sparLine);
    canvas.drawPath(c.tailNotchPath, c.crackDark);
    canvas.restore();
  }
}

function getDamageDecalSprite(type: PlaneType, d: Design, c: CommonPaints, tier: 1 | 2 | 3, side: 1 | -1): SkImage | null {
  const key = `${type}_${tier}_${side}`;
  if (!(key in damageDecalCache)) {
    const surface = Skia.Surface.Make(SPRITE_PX, SPRITE_PX);
    if (!surface) {
      damageDecalCache[key] = null;
    } else {
      const sc = surface.getCanvas();
      sc.clear(Skia.Color('transparent'));
      const pxPerUnit = SPRITE_PX / (SPRITE_HALF_UNITS * 2);
      sc.save();
      sc.translate(SPRITE_PX / 2, SPRITE_PX / 2);
      sc.scale(pxPerUnit, pxPerUnit);
      renderStaticDamageDecals(sc, d, c, tier, side);
      sc.restore();
      surface.flush();
      damageDecalCache[key] = surface.makeImageSnapshot();
    }
  }
  return damageDecalCache[key];
}

/** Draw multi-stage structural cracks, chipped wing/tail sections, exposed spars, loose flaps & sparks. */
function drawAirframeDamage(
  canvas: SkCanvas, type: PlaneType, d: Design, t: TypePaints, c: CommonPaints, color: string,
  hpRatio: number, time: number, x: number, damageSeed: number,
) {
  const side: 1 | -1 = (damageSeed & 1) === 0 ? 1 : -1;
  const tier: 1 | 2 | 3 = hpRatio < 0.42 ? 3 : hpRatio < 0.65 ? 2 : 1;

  const decal = getDamageDecalSprite(type, d, c, tier, side);
  if (decal) {
    canvas.drawImageRect(decal, SPRITE_SRC_RECT, SPRITE_DST_RECT, spritePaint, true);
  } else {
    renderStaticDamageDecals(canvas, d, c, tier, side);
  }

  // Fluttering cracked wing flap & short-circuit sparks remain live-animated (< 42% HP)
  if (tier >= 3) {
    const acc = accentFor(color);
    const flutter = Math.sin(time * 42 + x * 0.3 + damageSeed) * 18;
    canvas.save();
    canvas.translate(-0.22, 0.62 * side);
    canvas.rotate(flutter + side * 14, 0, 0);
    canvas.drawPath(c.looseFlapPath, t.wing);
    canvas.drawPath(c.looseFlapPath, acc.dark);
    canvas.drawPath(c.looseFlapPath, c.crackDark);
    canvas.restore();

    const pulse = Math.sin(time * 36 + damageSeed * 2.1);
    if (pulse > 0.25) {
      const zapX = -0.35 + (pulse - 0.25) * 0.15;
      const zapY = 0.68 * side;
      canvas.drawLine(zapX, zapY, zapX - 0.14, zapY + 0.16 * side, c.arcCyan);
      canvas.drawLine(zapX - 0.14, zapY + 0.16 * side, zapX - 0.26, zapY + 0.04 * side, c.arcYellow);
    }
  }
}

/** Draw a plane. `throttle` (0..1) drives the jet flame; `time` animates propellers and flicker. */
export function drawPlane(
  canvas: SkCanvas, type: PlaneType, x: number, y: number, angle: number, scale: number,
  color: string, throttle: number, time: number, bank: number = 0, isHit: boolean = false,
  hpRatio: number = 1, damageSeed: number = 0,
) {
  if (!pngSpritesLoading) warmPlaneSprites();
  const entry = pngPlaneSprites[type];
  const t = paintsFor(type);
  const d = t.d;
  const c = getCommon();

  canvas.save();
  canvas.translate(x, y);
  canvas.rotate((angle * 180) / Math.PI, 0, 0);
  const bankFactor = 1 - Math.abs(bank) * 0.28;
  canvas.scale(scale, scale * bankFactor);

  // Jet flame behind everything (aligned to PNG nozzles when PNG sprite is active)
  const jets = entry ? PNG_JETS[type] : d.jets;
  const flicker = 0.85 + Math.sin(time * 45 + x) * 0.15;
  for (const [jx, jy] of jets) {
    const len = (0.3 + throttle * 0.6) * flicker;
    canvas.save();
    canvas.translate(jx, jy);
    canvas.scale(len, 1);
    canvas.drawPath(c.flameOuterPath, c.flameOuter);
    canvas.drawPath(c.flameInnerPath, c.flameInner);
    canvas.restore();
  }

  // Primary PNG jet sprite (falls back to offscreen vector sprite until async decode completes)
  if (entry) {
    canvas.drawImageRect(entry.img, entry.src, SPRITE_DST_RECT, spritePaint, true);
  } else {
    const sprite = getPlaneSprite(type, color);
    if (sprite) {
      canvas.drawImageRect(sprite, SPRITE_SRC_RECT, SPRITE_DST_RECT, spritePaint, true);
    } else {
      drawStaticAirframe(canvas, type, color);
    }
  }

  // Progressive battle damage overlay (cached static cracks/holes/notches + live sparks/flaps)
  if (hpRatio < 0.88) {
    drawAirframeDamage(canvas, type, d, t, c, color, hpRatio, time, x, damageSeed);
  }

  // 9) Sky Force Wingtip Navigation Strobes (Cyan on starboard, Red on port)
  const strobe = Math.floor(time * 5) % 2 === 0;
  if (strobe) {
    const wy = entry ? 0.94 : 1.05;
    canvas.drawCircle(-0.32, wy, 0.055, c.strobeCyan);
    canvas.drawCircle(-0.32, -wy, 0.055, c.strobeRed);
  }

  // 9) Propellers (only when vector fallback uses props)
  if (!entry) {
    const acc = accentFor(color);
    for (const [px, py] of d.props) {
      const span = d.propSpan;
      canvas.drawOval(R(px - 0.03, py - span, 0.07, span * 2), c.propDisc);
      for (let k = 0; k < 2; k++) {
        const l = Math.cos(time * 55 + k * Math.PI / 2 + px * 7 + py * 3) * span;
        canvas.drawLine(px + 0.01, py - l, px + 0.01, py + l, c.blade);
      }
      canvas.drawCircle(px, py, type === 'bomber' ? 0.06 : 0.085, acc.fill);
      canvas.drawCircle(px, py, type === 'bomber' ? 0.06 : 0.085, c.frame);
    }
  }

  // 10) Damage hit flash (uses pre-baked white silhouette when available)
  if (isHit) {
    if (entry?.hitImg) {
      canvas.drawImageRect(entry.hitImg, entry.src, SPRITE_DST_RECT, spritePaint, true);
    } else if (entry) {
      canvas.drawImageRect(entry.img, entry.src, SPRITE_DST_RECT, getSpriteHitPaint(), true);
    } else {
      canvas.drawPath(d.silhouette, c.hitFlash);
    }
  }

  canvas.restore();
}
