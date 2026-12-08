import { PLANES, SPECIALS } from './planes';
import { angleDiff, clamp, dist2 } from './math';
import { BotDifficulty, Cloud, Input, isTeamMode, Plane, World } from './types';
import { findLockTarget, flagAtHome } from './world';
import { createDefaultPilotProfile, extractCombatFeatures, PilotProfile, predictPilotMlp } from './pilotMemory';

const NONE: Input = { aim: null, throttle: 0.5, fire: false, missile: false, special: false };

const BOT_SKILL: Record<BotDifficulty, {
  wobble: number;
  engageDist: number;
  burstDur: number;
  burstPeriod: number;
  missileCadence: number;
  maxMissileDist: number;
  fireAngle: number;
  evadeRoll: boolean;
  afterburnChase: boolean;
}> = {
  easy: { wobble: 0.22, engageDist: 460, burstDur: 0.45, burstPeriod: 1.6, missileCadence: 220, maxMissileDist: 620, fireAngle: 0.16, evadeRoll: false, afterburnChase: false },
  medium: { wobble: 0.11, engageDist: 540, burstDur: 0.65, burstPeriod: 1.4, missileCadence: 150, maxMissileDist: 720, fireAngle: 0.16, evadeRoll: false, afterburnChase: false },
  hard: { wobble: 0.05, engageDist: 620, burstDur: 0.85, burstPeriod: 1.2, missileCadence: 90, maxMissileDist: 800, fireAngle: 0.17, evadeRoll: true, afterburnChase: false },
  elite: { wobble: 0.015, engageDist: 720, burstDur: 1.05, burstPeriod: 1.1, missileCadence: 48, maxMissileDist: 920, fireAngle: 0.2, evadeRoll: true, afterburnChase: true },
};

/** Deterministic per-bot number in [0,1) so bots differ from each other. */
function trait(me: Plane): number {
  let h = 0;
  for (let i = 0; i < me.id.length; i++) h = (h * 31 + me.id.charCodeAt(i)) >>> 0;
  return (h % 1000) / 1000;
}

/** If a rock is ahead, return a heading that steers around it; otherwise null. */
function avoidObstacles(w: World, me: Plane, desired: number): number | null {
  const look = 140 + me.speed * 0.6;
  const pr = PLANES[me.type].radius;
  for (const o of w.obstacles) {
    const dx = o.x - me.x;
    const dy = o.y - me.y;
    const d = Math.hypot(dx, dy);
    if (d - o.r > look) continue;
    const toObs = Math.atan2(dy, dx);
    const off = angleDiff(me.angle, toObs);
    // Is the obstacle in our flight path?
    const lateral = Math.abs(Math.sin(off) * d);
    if (Math.abs(off) < Math.PI / 2 && lateral < o.r + pr + 30) {
      // Turn to whichever side the desired heading is on (or away from the center).
      const side = angleDiff(toObs, desired) >= 0 ? 1 : -1;
      return toObs + side * (Math.PI / 2 + 0.2);
    }
  }
  return null;
}

/** Fly towards a point, firing at any enemy that happens to be lined up. */
function goTo(w: World, me: Plane, x: number, y: number, throttle: number): Input {
  const aim = Math.atan2(y - me.y, x - me.x);
  return { ...NONE, aim, throttle, fire: enemyInSights(w, me) };
}

function enemyInSights(w: World, me: Plane): boolean {
  const range = 500;
  for (const o of w.planes) {
    if (o === me || !o.alive || o.inCloud) continue;
    if (isTeamMode(w.config.mode) && o.team === me.team) continue;
    const d2 = dist2(me.x, me.y, o.x, o.y);
    if (d2 > range * range) continue;
    const a = Math.atan2(o.y - me.y, o.x - me.x);
    if (Math.abs(angleDiff(me.angle, a)) < 0.12) return true;
  }
  return false;
}

function nearestEnemy(w: World, me: Plane): { target: Plane | null; d2: number } {
  let target: Plane | null = null;
  let td = Infinity;
  for (const o of w.planes) {
    if (o === me || !o.alive) continue;
    if (isTeamMode(w.config.mode) && o.team === me.team) continue;
    const d = dist2(me.x, me.y, o.x, o.y);
    if (d < td) {
      td = d;
      target = o;
    }
  }
  return { target, d2: td };
}

const DEFAULT_PROFILE = createDefaultPilotProfile();

function nemesisDogfight(w: World, me: Plane, target: Plane, d2: number, profile: PilotProfile): Input {
  const stats = PLANES[me.type];
  const dist = Math.sqrt(d2);

  // Sharp predatory break pass at close range using player's learned break-direction preference
  if (dist < 165) {
    const dir = profile.breakBias >= 0 ? 1 : -1;
    return {
      ...NONE,
      aim: me.angle + dir * 1.15,
      throttle: 0.92,
      afterburner: (me.afterburner ?? 100) > 20,
      fire: false,
      missile: false,
    };
  }

  // Two-pass predictive lead calculation (tighter than Legend, surgical gun aim)
  const tvx = target.vx ?? Math.cos(target.angle) * target.speed;
  const tvy = target.vy ?? Math.sin(target.angle) * target.speed;
  let tFlight = dist / stats.bulletSpeed;
  let lx = target.x + tvx * tFlight;
  let ly = target.y + tvy * tFlight;
  tFlight = Math.hypot(lx - me.x, ly - me.y) / stats.bulletSpeed;
  lx = target.x + tvx * tFlight;
  ly = target.y + tvy * tFlight;

  const pred = predictPilotMlp(profile, extractCombatFeatures(w, me, target));
  const learnBlend = Math.min(0.32, profile.samplesRecorded / 600);
  const directAim = Math.atan2(ly - me.y, lx - me.x);
  const rawOff = Math.abs(angleDiff(me.angle, directAim));
  // Blend learned turning approach outside firing cone, lock dead-center once inside firing arc
  const styleOffset = rawOff > 0.24 ? pred.turnOffsetNorm * 0.42 * learnBlend : 0;
  const wobble = Math.sin(w.time * 3.1 + trait(me) * 8) * 0.008;
  const aim = directAim + styleOffset + wobble;
  const off = Math.abs(angleDiff(me.angle, aim));

  // Near-continuous lethal bursts with micro heat-management pauses
  const inBurst = (w.time * 1.4 + trait(me) * 3) % 1.45 < 1.32;
  const fire = dist < 780 && off < 0.22 && inBurst;

  // Smart ambush missiles: respect target active flares, strike fast using learned range habit
  const maxMslDist = 960 * clamp(profile.missileRangeBias, 0.72, 1.05);
  const missile =
    me.missiles > 0 &&
    dist < maxMslDist &&
    off < 0.34 &&
    w.time >= target.flareUntil &&
    findLockTarget(w, me) === target.id &&
    (w.tick + me.id.length * 7) % 34 === 0;

  // Energy fighter throttle: bleed speed to cut inside turns, slam afterburner when nose aligns
  const cutThrottle = clamp(0.32 + profile.dogfightThrottle * 0.22, 0.28, 0.56);
  const learnedThrottle = cutThrottle * (1 - learnBlend) + pred.throttle * learnBlend;
  const throttle = off > 0.45 && dist < 380 ? learnedThrottle : dist > 620 ? 1 : 0.85;
  const abUrge = profile.afterburnFreq * (1 - learnBlend) + pred.afterburn * learnBlend;
  const afterburner =
    (me.afterburner ?? 100) > 15 &&
    ((dist > 440 && off < 0.38) || (off < 0.22 && dist > 260 && abUrge > 0.28));

  return { ...NONE, aim, throttle, fire, missile, afterburner };
}

function dogfight(w: World, me: Plane, target: Plane, d2: number, profile: PilotProfile): Input {
  if (me.nemesis) return nemesisDogfight(w, me, target, d2, profile);
  const stats = PLANES[me.type];
  const dist = Math.sqrt(d2);
  const diff = w.config.botDifficulty ?? 'medium';

  // Fly-by / break-off maneuver when too close to avoid awkward point-blank ramming
  if (dist < 170) {
    const breakDir = trait(me) > 0.5 ? 0.9 : -0.9;
    return {
      ...NONE,
      aim: me.angle + breakDir,
      throttle: 0.9,
      fire: false,
      missile: false,
    };
  }

  // Difficulty-scaled aiming, combat parameters & tactical afterburner
  const skill = BOT_SKILL[diff];

  // Ballistic intercept lead prediction with difficulty-scaled aiming imperfection
  const tFlight = dist / stats.bulletSpeed;
  const tvx = target.vx ?? Math.cos(target.angle) * target.speed;
  const tvy = target.vy ?? Math.sin(target.angle) * target.speed;
  const lx = target.x + tvx * tFlight;
  const ly = target.y + tvy * tFlight;

  // Aim wobble: periodic slight oscillation mimicking human stick adjustment
  const aimWobble = Math.sin(w.time * 2.8 + trait(me) * 8) * skill.wobble;
  const aim = Math.atan2(ly - me.y, lx - me.x) + aimWobble;

  const off = Math.abs(angleDiff(me.angle, aim));

  // Burst fire cycle: fire in short bursts with pauses between bursts
  const burstPhase = (w.time * 1.5 + trait(me) * 5) % skill.burstPeriod;
  const inBurst = burstPhase < skill.burstDur;

  const fire = dist < skill.engageDist && off < skill.fireAngle && inBurst;

  // Missile launch with measured cadence & lock check
  const missile =
    me.missiles > 0 &&
    dist < skill.maxMissileDist &&
    off < 0.28 &&
    findLockTarget(w, me) === target.id &&
    (w.tick + me.id.length * 13) % skill.missileCadence === 0;

  // Smart throttle & high-tier tactical afterburner surge
  const throttle = dist < 260 ? 0.38 : dist > 800 ? 1 : 0.72;
  const afterburner = skill.afterburnChase && dist > 480 && off < 0.35 && (me.afterburner ?? 100) > 25;

  return { ...NONE, aim, throttle, fire, missile, afterburner };
}

function wantSpecial(w: World, me: Plane, target: Plane | null, d2: number, chasing: boolean): boolean {
  if (me.specialCd > 0) return false;
  switch (SPECIALS[me.type].kind) {
    case 'dash':
      // Close the gap on a far target, run home with a flag, or escape when hurt.
      return chasing || (target !== null && d2 > 750 * 750) || (me.hp < PLANES[me.type].hp * 0.3 && d2 < 300 * 300);
    case 'flare':
      return w.missiles.some((m) => m.target === me.id && dist2(m.x, m.y, me.x, me.y) < 380 * 380);
    case 'flak':
      return target !== null && d2 < 170 * 170;
    case 'cloak':
      return w.missiles.some((m) => m.target === me.id && dist2(m.x, m.y, me.x, me.y) < 400 * 400) || (me.hp < PLANES[me.type].hp * 0.35);
    case 'overdrive':
      return target !== null && d2 < 450 * 450;
  }
}

/**
 * Simple stateless AI: dogfights the nearest enemy, plays the objective in CTF,
 * grabs repairs when hurt, uses its special ability and avoids rocks and the zone edge.
 */
export function botInput(w: World, me: Plane, pilotProfile: PilotProfile = DEFAULT_PROFILE): Input {
  if (!me.alive) return NONE;
  const stats = PLANES[me.type];
  const { arenaW, arenaH, mode } = w.config;
  const { target, d2 } = nearestEnemy(w, me);
  let out: Input | null = null;
  let objective = false;
  const isNemesis = Boolean(me.nemesis);

  // Stay inside the arena.
  const edge = 220;
  if (me.x < edge || me.y < edge || me.x > arenaW - edge || me.y > arenaH - edge) {
    out = { ...NONE, aim: Math.atan2(arenaH / 2 - me.y, arenaW / 2 - me.x), throttle: 0.85 };
  }

  // Dive into a cloud if targeted by a missile and no flare is available (weighted by Nemesis stealth style).
  const targetedByMissile = w.missiles.some((m) => m.target === me.id);
  const hurtCloudHide = isNemesis && me.hp < stats.hp * (0.28 + pilotProfile.cloudStealthBias * 0.25) && targetedByMissile;
  if (!out && ((targetedByMissile && (SPECIALS[me.type].kind !== 'flare' || me.specialCd > 0)) || hurtCloudHide)) {
    let bestC: Cloud | null = null;
    let bestD = 850 * 850;
    for (const c of w.clouds) {
      const d = dist2(me.x, me.y, c.x, c.y);
      if (d < bestD) {
        bestD = d;
        bestC = c;
      }
    }
    if (bestC) out = goTo(w, me, bestC.x, bestC.y, 1);
  }

  // Capture the Flag objectives.
  if (!out && mode === 'ctf' && w.flags.length === 2) {
    const own = w.flags[me.team];
    const enemy = w.flags[1 - me.team];
    if (enemy.carrier === me.id) {
      // Carrying: head home.
      out = goTo(w, me, own.homeX, own.homeY, 1);
      objective = true;
    } else if (own.carrier) {
      // Our flag is stolen: hunt the carrier.
      const thief = w.planes.find((p) => p.id === own.carrier);
      if (thief) {
        out = dogfight(w, me, thief, dist2(me.x, me.y, thief.x, thief.y), pilotProfile);
        objective = true;
      }
    } else if (own.droppedAt !== null && trait(me) < 0.6) {
      out = goTo(w, me, own.x, own.y, 1);
      objective = true;
    } else if (!enemy.carrier && trait(me) > 0.35 && (!target || d2 > 350 * 350)) {
      // Attackers go for the enemy flag unless someone is right on them.
      out = goTo(w, me, enemy.x, enemy.y, 0.9);
      objective = true;
    } else if (enemy.carrier && flagAtHome(own) && trait(me) <= 0.35) {
      // Defenders hang around home.
      if (!target || dist2(own.homeX, own.homeY, target.x, target.y) > 900 * 900) {
        out = goTo(w, me, own.homeX + Math.cos(w.time + trait(me) * 6) * 300, own.homeY + Math.sin(w.time) * 300, 0.5);
      }
    }
  }

  // Go for pickups: normal bots grab repair/shield <40% HP; Nemesis hunts powerups/repairs proactively.
  const wantHeal = me.hp < stats.hp * (isNemesis ? 0.65 : 0.4);
  if (!out && (wantHeal || (isNemesis && d2 > 500 * 500))) {
    let best: { x: number; y: number } | null = null;
    let bestD = (isNemesis ? 680 : 700) ** 2;
    for (const pk of w.pickups) {
      if (!isNemesis && pk.kind !== 'repair' && pk.kind !== 'shield') continue;
      if (isNemesis && !wantHeal && pk.kind !== 'weapon' && pk.kind !== 'shield' && pk.kind !== 'boost') continue;
      const d = dist2(me.x, me.y, pk.x, pk.y);
      if (d < bestD) {
        bestD = d;
        best = pk;
      }
    }
    if (best) out = goTo(w, me, best.x, best.y, 1);
  }

  if (!out) {
    out = target ? dogfight(w, me, target, d2, pilotProfile) : { ...NONE, aim: me.angle + 0.6, throttle: 0.5 };
  }

  // Steer around rocks.
  const avoid = avoidObstacles(w, me, out.aim ?? me.angle);
  if (avoid !== null) out = { ...out, aim: avoid, throttle: Math.min(out.throttle, 0.6) };

  out.special = wantSpecial(w, me, target, d2, objective && SPECIALS[me.type].kind === 'dash');
  // Veteran, Legend & Nemesis bots trigger evasive barrel rolls on close missile threats
  const skill = BOT_SKILL[w.config.botDifficulty ?? 'medium'];
  if ((isNemesis || skill.evadeRoll) && (me.rollCd ?? 0) <= 0) {
    const evadeR = isNemesis ? Math.max(210, pilotProfile.evadeThreshold) : 220;
    const closeThreat = w.missiles.some((m) => m.target === me.id && dist2(m.x, m.y, me.x, me.y) < evadeR * evadeR);
    if (closeThreat) out.roll = true;
  }
  return out;
}
