import { angleDiff, clamp, dist2 } from './math';
import { PLANES } from './planes';
import { Input, Plane, World } from './types';

const FEAT_DIM = 8;
const HIDDEN_DIM = 12;
const OUT_DIM = 4;
// Total weights: (8 * 12) + 12 + (12 * 4) + 4 = 160
const TOTAL_WEIGHTS = FEAT_DIM * HIDDEN_DIM + HIDDEN_DIM + HIDDEN_DIM * OUT_DIM + OUT_DIM;
const MAX_MATCH_SAMPLES = 180;

export interface PilotProfile {
  version: number;
  matchesLearned: number;
  samplesRecorded: number;
  /** Preferred break-turn direction when head-on / close pass (-1 left .. +1 right). */
  breakBias: number;
  /** Average throttle used while dogfighting inside close range (0.25..0.95). */
  dogfightThrottle: number;
  /** How aggressively player triggers afterburner in combat (0..1). */
  afterburnFreq: number;
  /** Ratio of max lock range at which player usually fires missiles (0.55..1.05). */
  missileRangeBias: number;
  /** Incoming missile distance triggering barrel roll / flare evasion (150..360). */
  evadeThreshold: number;
  /** Tendency to dive into clouds when hurt / locked (0..1). */
  cloudStealthBias: number;
  /** Compact 8 -> 12 -> 4 MLP weights imitating player stick, throttle, boost & fire timing. */
  weights: number[];
}

export interface CombatSample {
  feat: number[];
  target: [number, number, number, number]; // [turnOffsetNorm, throttle, afterburn, fire]
}

function defaultWeights(): number[] {
  // Deterministic small orthogonal-ish seed weights so untrained clone behaves smoothly until data arrives.
  const w: number[] = [];
  let s = 0x9e3779b9;
  for (let i = 0; i < TOTAL_WEIGHTS; i++) {
    s = (s * 1664525 + 1013904223) >>> 0;
    const u = (s & 0xffff) / 0xffff;
    w.push((u - 0.5) * 0.16);
  }
  return w;
}

export function createDefaultPilotProfile(): PilotProfile {
  return {
    version: 1,
    matchesLearned: 0,
    samplesRecorded: 0,
    breakBias: 0.65,
    dogfightThrottle: 0.52,
    afterburnFreq: 0.45,
    missileRangeBias: 0.86,
    evadeThreshold: 230,
    cloudStealthBias: 0.35,
    weights: defaultWeights(),
  };
}

export function sanitizePilotProfile(raw: unknown): PilotProfile {
  const base = createDefaultPilotProfile();
  if (!raw || typeof raw !== 'object') return base;
  const r = raw as Partial<PilotProfile>;
  const validWeights =
    Array.isArray(r.weights) &&
    r.weights.length === TOTAL_WEIGHTS &&
    r.weights.every((v) => typeof v === 'number' && Number.isFinite(v));
  return {
    version: 1,
    matchesLearned: typeof r.matchesLearned === 'number' && r.matchesLearned >= 0 ? Math.floor(r.matchesLearned) : 0,
    samplesRecorded: typeof r.samplesRecorded === 'number' && r.samplesRecorded >= 0 ? Math.floor(r.samplesRecorded) : 0,
    breakBias: typeof r.breakBias === 'number' ? clamp(r.breakBias, -1, 1) : base.breakBias,
    dogfightThrottle: typeof r.dogfightThrottle === 'number' ? clamp(r.dogfightThrottle, 0.25, 0.95) : base.dogfightThrottle,
    afterburnFreq: typeof r.afterburnFreq === 'number' ? clamp(r.afterburnFreq, 0, 1) : base.afterburnFreq,
    missileRangeBias: typeof r.missileRangeBias === 'number' ? clamp(r.missileRangeBias, 0.55, 1.05) : base.missileRangeBias,
    evadeThreshold: typeof r.evadeThreshold === 'number' ? clamp(r.evadeThreshold, 150, 360) : base.evadeThreshold,
    cloudStealthBias: typeof r.cloudStealthBias === 'number' ? clamp(r.cloudStealthBias, 0, 1) : base.cloudStealthBias,
    weights: validWeights ? (r.weights as number[]).map((v) => clamp(v, -6, 6)) : base.weights,
  };
}

function sigmoid(x: number): number {
  if (x >= 18) return 1;
  if (x <= -18) return 0;
  return 1 / (1 + Math.exp(-x));
}

export function extractCombatFeatures(w: World, me: Plane, target: Plane): number[] {
  const stats = PLANES[me.type];
  const dx = target.x - me.x;
  const dy = target.y - me.y;
  const dist = Math.hypot(dx, dy);
  const bearingToEnemy = Math.atan2(dy, dx);
  const relBearing = angleDiff(me.angle, bearingToEnemy);
  const bearingToMe = bearingToEnemy + Math.PI;
  const targetClosing = angleDiff(target.angle, bearingToMe);

  let minMissileDist = 450;
  for (const m of w.missiles) {
    if (m.target !== me.id) continue;
    const md = Math.hypot(m.x - me.x, m.y - me.y);
    if (md < minMissileDist) minMissileDist = md;
  }

  return [
    clamp(dist / 900, 0, 1) * 2 - 1,
    Math.sin(relBearing),
    Math.cos(relBearing),
    Math.sin(targetClosing),
    clamp(me.hp / Math.max(1, stats.hp), 0, 1) * 2 - 1,
    clamp((me.afterburner ?? 100) / 100, 0, 1) * 2 - 1,
    clamp(1 - minMissileDist / 450, 0, 1),
    clamp((me.speed - stats.minSpeed) / Math.max(1, stats.maxSpeed - stats.minSpeed), 0, 1) * 2 - 1,
  ];
}

export interface MlpPrediction {
  turnOffsetNorm: number; // -1..1 steering offset relative to enemy bearing
  throttle: number; // 0..1
  afterburn: number; // 0..1
  fireUrgency: number; // 0..1
}

export function predictPilotMlp(profile: PilotProfile, feat: number[]): MlpPrediction {
  const w = profile.weights;
  if (w.length !== TOTAL_WEIGHTS) {
    return { turnOffsetNorm: 0, throttle: profile.dogfightThrottle, afterburn: profile.afterburnFreq, fireUrgency: 0.7 };
  }
  const b1Off = FEAT_DIM * HIDDEN_DIM;
  const w2Off = b1Off + HIDDEN_DIM;
  const b2Off = w2Off + HIDDEN_DIM * OUT_DIM;

  const h = new Array<number>(HIDDEN_DIM);
  for (let j = 0; j < HIDDEN_DIM; j++) {
    let sum = w[b1Off + j];
    const rowOff = j * FEAT_DIM;
    for (let i = 0; i < FEAT_DIM; i++) sum += w[rowOff + i] * feat[i];
    h[j] = Math.tanh(sum);
  }

  const raw = new Array<number>(OUT_DIM);
  for (let k = 0; k < OUT_DIM; k++) {
    let sum = w[b2Off + k];
    const rowOff = w2Off + k * HIDDEN_DIM;
    for (let j = 0; j < HIDDEN_DIM; j++) sum += w[rowOff + j] * h[j];
    raw[k] = sum;
  }

  return {
    turnOffsetNorm: Math.tanh(raw[0]),
    throttle: sigmoid(raw[1]),
    afterburn: sigmoid(raw[2]),
    fireUrgency: sigmoid(raw[3]),
  };
}

/** Trains the lightweight MLP on combat samples recorded from the human pilot. */
export function trainPilotProfile(prev: PilotProfile, samples: CombatSample[], epochs = 24): PilotProfile {
  const next: PilotProfile = {
    ...prev,
    weights: [...prev.weights],
    matchesLearned: prev.matchesLearned + 1,
    samplesRecorded: prev.samplesRecorded + samples.length,
  };
  if (samples.length < 8) return next;

  const w = next.weights;
  const lr = 0.025;
  const b1Off = FEAT_DIM * HIDDEN_DIM;
  const w2Off = b1Off + HIDDEN_DIM;
  const b2Off = w2Off + HIDDEN_DIM * OUT_DIM;

  const h = new Array<number>(HIDDEN_DIM);
  const dh = new Array<number>(HIDDEN_DIM);
  const out = new Array<number>(OUT_DIM);
  const dRaw = new Array<number>(OUT_DIM);

  for (let ep = 0; ep < epochs; ep++) {
    for (let sIdx = 0; sIdx < samples.length; sIdx++) {
      const { feat, target } = samples[sIdx];
      for (let j = 0; j < HIDDEN_DIM; j++) {
        let sum = w[b1Off + j];
        const rowOff = j * FEAT_DIM;
        for (let i = 0; i < FEAT_DIM; i++) sum += w[rowOff + i] * feat[i];
        h[j] = Math.tanh(sum);
      }

      for (let k = 0; k < OUT_DIM; k++) {
        let sum = w[b2Off + k];
        const rowOff = w2Off + k * HIDDEN_DIM;
        for (let j = 0; j < HIDDEN_DIM; j++) sum += w[rowOff + j] * h[j];
        out[k] = k === 0 ? Math.tanh(sum) : sigmoid(sum);
      }

      // MSE loss derivatives wrt pre-activation logits
      dRaw[0] = (out[0] - target[0]) * (1 - out[0] * out[0]);
      for (let k = 1; k < OUT_DIM; k++) {
        dRaw[k] = (out[k] - target[k]) * out[k] * (1 - out[k]);
      }

      for (let j = 0; j < HIDDEN_DIM; j++) dh[j] = 0;
      for (let k = 0; k < OUT_DIM; k++) {
        const g = clamp(dRaw[k], -2, 2);
        w[b2Off + k] = clamp(w[b2Off + k] - lr * g, -6, 6);
        const rowOff = w2Off + k * HIDDEN_DIM;
        for (let j = 0; j < HIDDEN_DIM; j++) {
          dh[j] += g * w[rowOff + j];
          w[rowOff + j] = clamp(w[rowOff + j] - lr * g * h[j], -6, 6);
        }
      }

      for (let j = 0; j < HIDDEN_DIM; j++) {
        const g1 = clamp(dh[j] * (1 - h[j] * h[j]), -2, 2);
        w[b1Off + j] = clamp(w[b1Off + j] - lr * g1, -6, 6);
        const rowOff = j * FEAT_DIM;
        for (let i = 0; i < FEAT_DIM; i++) {
          w[rowOff + i] = clamp(w[rowOff + i] - lr * g1 * feat[i], -6, 6);
        }
      }
    }
  }
  return next;
}

/** Observes a human player live during a match to learn Pilot DNA + combat samples. */
export class PilotRecorder {
  private profile: PilotProfile;
  private samples: CombatSample[] = [];
  private prevMissiles = -1;
  private lastSampleTick = -10;
  private seenTotal = 0;

  constructor(initial: PilotProfile) {
    this.profile = { ...initial, weights: [...initial.weights] };
  }

  recordTick(w: World, me: Plane | undefined, input: Input): void {
    if (!me || !me.alive || me.landing) return;
    const stats = PLANES[me.type];

    // Detect missile fire timing preference
    if (this.prevMissiles > me.missiles) {
      let nearestEnemyD = 900;
      for (const o of w.planes) {
        if (o === me || !o.alive || (me.team !== -1 && o.team === me.team)) continue;
        const d = Math.hypot(o.x - me.x, o.y - me.y);
        if (d < nearestEnemyD) nearestEnemyD = d;
      }
      const ratio = clamp(nearestEnemyD / 900, 0.55, 1.05);
      this.profile.missileRangeBias += (ratio - this.profile.missileRangeBias) * 0.18;
    }
    this.prevMissiles = me.missiles;

    // Detect defensive evasion timing (barrel roll / flare) on incoming missiles
    if (input.roll || input.special) {
      let closestMissile = 999;
      for (const m of w.missiles) {
        if (m.target !== me.id) continue;
        const md = Math.hypot(m.x - me.x, m.y - me.y);
        if (md < closestMissile) closestMissile = md;
      }
      if (closestMissile < 400) {
        this.profile.evadeThreshold += (clamp(closestMissile, 150, 360) - this.profile.evadeThreshold) * 0.22;
      }
    }

    // Sample tactical dogfighting every 3 ticks (10 Hz)
    if (w.tick - this.lastSampleTick < 3) return;
    this.lastSampleTick = w.tick;

    let nearest: Plane | null = null;
    let bestD2 = 950 * 950;
    for (const o of w.planes) {
      if (o === me || !o.alive) continue;
      if (me.team !== -1 && o.team === me.team) continue;
      const d2 = dist2(me.x, me.y, o.x, o.y);
      if (d2 < bestD2) {
        bestD2 = d2;
        nearest = o;
      }
    }
    if (!nearest) return;

    const dist = Math.sqrt(bestD2);
    const bearingToEnemy = Math.atan2(nearest.y - me.y, nearest.x - me.x);
    const aimDelta = input.aim !== null ? angleDiff(bearingToEnemy, input.aim) : angleDiff(bearingToEnemy, me.angle);

    // Update Pilot DNA style tendencies
    if (dist < 240 && Math.abs(aimDelta) > 0.25) {
      const sign = aimDelta >= 0 ? 1 : -1;
      this.profile.breakBias = clamp(this.profile.breakBias + (sign - this.profile.breakBias) * 0.1, -1, 1);
    }
    if (dist < 440) {
      this.profile.dogfightThrottle += (clamp(input.throttle, 0.25, 0.95) - this.profile.dogfightThrottle) * 0.06;
    }
    this.profile.afterburnFreq += ((input.afterburner ? 1 : 0) - this.profile.afterburnFreq) * 0.04;
    if (me.hp < stats.hp * 0.6) {
      this.profile.cloudStealthBias += ((me.inCloud ? 1 : 0) - this.profile.cloudStealthBias) * 0.05;
    }

    const feat = extractCombatFeatures(w, me, nearest);
    const turnOffsetNorm = clamp(aimDelta / (Math.PI * 0.65), -1, 1);
    const sample: CombatSample = {
      feat,
      target: [turnOffsetNorm, clamp(input.throttle, 0, 1), input.afterburner ? 1 : 0, input.fire ? 1 : 0],
    };

    // Bounded reservoir sampling keeps match training O(1) memory & <5ms CPU
    this.seenTotal++;
    if (this.samples.length < MAX_MATCH_SAMPLES) {
      this.samples.push(sample);
    } else {
      const idx = (w.tick * 73 + this.seenTotal * 19) % this.seenTotal;
      if (idx < MAX_MATCH_SAMPLES) this.samples[idx] = sample;
    }
  }

  sampleCount(): number {
    return this.samples.length;
  }

  finalize(): PilotProfile {
    return trainPilotProfile(this.profile, this.samples);
  }
}
