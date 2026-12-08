import { PLANES, SPECIALS } from './planes';
import { MAPS } from './maps';
import { angleDiff, clamp, dist2, rand, turnTowards, wrapAngle } from './math';
import {
  AirDropPerk,
  Bird,
  Bullet,
  Cloud,
  Flag,
  IDLE_INPUT,
  Input,
  isTeamMode,
  MapId,
  MapStructure,
  MatchConfig,
  Missile,
  Obstacle,
  Pickup,
  PickupKind,
  Plane,
  PlayerSlot,
  RunwayDef,
  StructureKind,
  SupplyCrate,
  Weapon,
  World,
} from './types';

export const TICK_RATE = 30;
export const DT = 1 / TICK_RATE;

export const RESPAWN_DELAY = 3;
export const SPAWN_PROTECTION = 2;
export const ZONE_MARGIN = 350; // how far past the arena edge a plane may stray (hard clamp)
export const ZONE_DPS = 14; // damage per second while outside the arena
export const MISSILE_SPEED = 480; // fast rocket cruise after booster ignition; still evadable via hard breaks or flares
export const MISSILE_TURN = 3.8; // fluid proportional seeker turn rate
export const MISSILE_LIFE = 3.5;
export const MISSILE_DAMAGE = 22;
export const MISSILE_COOLDOWN = 0.5;
export const MISSILE_LOCK_CONE = Math.PI * 0.70;
export const MISSILE_LOCK_RANGE = 1000;
export const SEEKER_MAX_OFF_BORESIGHT = 1.05; // ~60° max seeker gimbal angle; exceeding breaks lock
export const PICKUP_RADIUS = 24;
export const PICKUP_INTERVAL = 6;
export const MAX_PICKUPS = 8;
export const CRATE_INTERVAL = 25;
export const SHIELD_TIME = 6;
export const BOOST_TIME = 5;
export const BOOST_MULT = 1.35;
export const AFTERBURNER_MULT = 1.28;
export const AFTERBURNER_DRAIN = 28; // fuel/s while burning (~3.5s)
export const AFTERBURNER_REGEN = 16; // fuel/s while idle (~6.2s)
export const ROLL_DURATION = 0.38;
export const ROLL_COOLDOWN = 4.0;
export const REARM_DURATION = 5.0;
export const REARM_MISSILES = 10;
export const REARM_STEP = 0.5; // +1 missile every 0.5s (= 2 missiles per 1s)
export const REARM_HEAL_RATE = 0.1; // +10% max HP per second while landed on runway (slower energy/hull refill)
export const REARM_DAMAGE_MULT = 0.15; // 85% damage reduction while landed & refilling missiles on runway
export const DASH_TIME = 1.2;
export const DASH_MULT = 1.75;
export const FLARE_TIME = 1.5;
export const OVERDRIVE_TIME = 4;
export const OVERDRIVE_FIRE_MULT = 0.55; // gunship OVERDRIVE: ~1.8x fire rate
export const FLAK_COUNT = 18;
export const FLAK_SPEED = 470;
export const FLAK_DAMAGE = 12;
export const FLAK_LIFE = 0.7;
export const CRASH_DAMAGE = 20;
export const FLAG_RADIUS = 42;
export const FLAG_RETURN_TIME = 15;
export const FLAG_BASE_INSET = 230;
export const CARRIER_SPEED_MULT = 0.9;
export const MAX_WEAPON_LEVEL = 4;

export const DEFAULT_CONFIG: MatchConfig = configFor('ffa', 'farmland');

/** Build a match config for a mode + map, with sensible defaults. */
export function configFor(mode: MatchConfig['mode'], map: MapId, overrides: Partial<MatchConfig> = {}): MatchConfig {
  const m = MAPS[map];
  return { mode, map, timeLimit: 300, killLimit: 20, captureLimit: 3, botDifficulty: 'medium', ...overrides, arenaW: m.w, arenaH: m.h };
}

function rnd(w: World): number {
  const [v, s] = rand(w.seed);
  w.seed = s;
  return v;
}

function isEnemy(w: World, ownerId: string, team: number, b: Plane): boolean {
  if (ownerId === b.id) return false;
  if (isTeamMode(w.config.mode)) return team !== b.team;
  return true;
}

export function getRunway(config: MatchConfig, time = 0): RunwayDef {
  if (config.map === 'ocean') {
    const cx = config.arenaW * 0.48;
    const cy = config.arenaH * 0.48;
    const rx = config.arenaW * 0.13;
    const ry = config.arenaH * 0.12;
    const omega = 0.026;
    const theta = time * omega;
    const vx = -Math.sin(theta) * rx * omega;
    const vy = Math.cos(theta) * ry * omega;
    return {
      x: cx + Math.cos(theta) * rx,
      y: cy + Math.sin(theta) * ry,
      length: 340,
      width: 112,
      angle: Math.atan2(vy, vx),
    };
  }
  return {
    x: config.arenaW * 0.5,
    y: config.arenaH * 0.65,
    length: 750,
    width: 72,
    angle: 0.05,
  };
}

export function getCarrierVelocity(config: MatchConfig, time = 0): { vx: number; vy: number } {
  if (config.map !== 'ocean') return { vx: 0, vy: 0 };
  const rx = config.arenaW * 0.13;
  const ry = config.arenaH * 0.12;
  const omega = 0.026;
  const theta = time * omega;
  return {
    vx: -Math.sin(theta) * rx * omega,
    vy: Math.cos(theta) * ry * omega,
  };
}

export interface MapHazard {
  id: number;
  kind: 'thunderstorm' | 'cyclone';
  x: number;
  y: number;
  r: number;
  innerR: number;
  vx: number;
  vy: number;
  charge: number; // 0..1 lightning build-up
  striking: boolean;
}

/** Deterministic unique weather & wind zones per map (Farmland thunderstorms, Ocean cyclones). */
export function getMapHazards(config: MatchConfig, time: number): MapHazard[] {
  const { arenaW: W, arenaH: H, map } = config;
  if (map === 'farmland') {
    const t1 = time * 0.11;
    const t2 = time * 0.09 + 2.4;
    const tc = time * 0.065;
    const x1 = W * 0.34 + Math.cos(t1) * (W * 0.13);
    const y1 = H * 0.34 + Math.sin(t1 * 1.3) * (H * 0.12);
    const x2 = W * 0.68 + Math.sin(t2) * (W * 0.13);
    const y2 = H * 0.62 + Math.cos(t2 * 1.2) * (H * 0.12);
    const c1 = (time % 4.2) / 4.2;
    const c2 = ((time + 2.1) % 4.2) / 4.2;
    return [
      { id: 1, kind: 'thunderstorm', x: x1, y: y1, r: 195, innerR: 62, vx: -Math.sin(t1) * 70, vy: Math.cos(t1 * 1.3) * 48, charge: c1, striking: c1 > 0.93 },
      { id: 2, kind: 'thunderstorm', x: x2, y: y2, r: 195, innerR: 62, vx: Math.cos(t2) * 58, vy: -Math.sin(t2 * 1.2) * 44, charge: c2, striking: c2 > 0.93 },
      // Roaming Farmland Dusty Super-Tornado sweeping the central valleys (clear of runways)
      { id: 3, kind: 'cyclone', x: W * 0.5 + Math.cos(tc) * (W * 0.13), y: H * 0.5 + Math.sin(tc * 1.55) * (H * 0.11), r: 175, innerR: 42, vx: 1, vy: 0, charge: (time * 0.35) % 1, striking: false },
    ];
  }
  // Compact Ocean Supercell Waterspout Tornadoes sweeping sea lanes
  const c1 = time * 0.075;
  const c2 = time * 0.068 + 3.1;
  return [
    { id: 1, kind: 'cyclone', x: W * 0.34 + Math.cos(c1) * (W * 0.11), y: H * 0.32 + Math.sin(c1) * (H * 0.10), r: 185, innerR: 44, vx: 1, vy: 0, charge: (time * 0.4) % 1, striking: false },
    { id: 2, kind: 'cyclone', x: W * 0.66 + Math.sin(c2) * (W * 0.11), y: H * 0.68 + Math.cos(c2) * (H * 0.10), r: 185, innerR: 44, vx: -1, vy: 0, charge: ((time + 1.2) * 0.4) % 1, striking: false },
  ];
}

function createStructures(config: MatchConfig): MapStructure[] {
  const { arenaW: W, arenaH: H, map } = config;
  if (map === 'farmland') {
    return [
      { id: 1, kind: 'aa_bunker', x: W * 0.2, y: H * 0.26, r: 28, hp: 70, maxHp: 70, fireCd: 1.8, respawnAt: 0 },
      { id: 2, kind: 'aa_bunker', x: W * 0.8, y: H * 0.26, r: 28, hp: 70, maxHp: 70, fireCd: 2.4, respawnAt: 0 },
      { id: 3, kind: 'fuel_silo', x: W * 0.22, y: H * 0.74, r: 26, hp: 55, maxHp: 55, fireCd: 0, respawnAt: 0 },
      { id: 4, kind: 'fuel_silo', x: W * 0.78, y: H * 0.74, r: 26, hp: 55, maxHp: 55, fireCd: 0, respawnAt: 0 },
      { id: 5, kind: 'radar_tower', x: W * 0.5, y: H * 0.2, r: 28, hp: 65, maxHp: 65, fireCd: 0, respawnAt: 0 },
      { id: 6, kind: 'aa_bunker', x: W * 0.5, y: H * 0.84, r: 28, hp: 70, maxHp: 70, fireCd: 3.0, respawnAt: 0 },
      { id: 7, kind: 'fuel_silo', x: W * 0.36, y: H * 0.46, r: 26, hp: 55, maxHp: 55, fireCd: 0, respawnAt: 0 },
    ];
  }
  return [
    { id: 1, kind: 'oil_rig', x: W * 0.16, y: H * 0.26, r: 38, hp: 90, maxHp: 90, fireCd: 0, respawnAt: 0 },
    { id: 2, kind: 'oil_rig', x: W * 0.84, y: H * 0.74, r: 38, hp: 90, maxHp: 90, fireCd: 0, respawnAt: 0 },
    { id: 3, kind: 'cruiser_sam', x: W * 0.22, y: H * 0.78, r: 34, hp: 85, maxHp: 85, fireCd: 2.2, respawnAt: 0, vx: 28, vy: 0, angle: 0 },
    { id: 4, kind: 'cruiser_sam', x: W * 0.78, y: H * 0.22, r: 34, hp: 85, maxHp: 85, fireCd: 2.8, respawnAt: 0, vx: -28, vy: 0, angle: Math.PI },
    { id: 5, kind: 'oil_rig', x: W * 0.5, y: H * 0.18, r: 38, hp: 90, maxHp: 90, fireCd: 0, respawnAt: 0 },
    { id: 6, kind: 'cruiser_sam', x: W * 0.5, y: H * 0.82, r: 34, hp: 85, maxHp: 85, fireCd: 3.1, respawnAt: 0, vx: 24, vy: 0, angle: 0 },
  ];
}

export function isOnRunway(pt: { x: number; y: number }, rw: RunwayDef, pad = 0): boolean {
  const dx = pt.x - rw.x;
  const dy = pt.y - rw.y;
  const cosA = Math.cos(-rw.angle);
  const sinA = Math.sin(-rw.angle);
  const lx = dx * cosA - dy * sinA;
  const ly = dx * sinA + dy * cosA;
  return Math.abs(lx) <= rw.length * 0.5 + pad && Math.abs(ly) <= rw.width * 0.5 + pad;
}

function newPlane(w: World, s: PlayerSlot): Plane {
  const stats = PLANES[s.type];
  return {
    id: s.id, name: s.name, team: isTeamMode(w.config.mode) ? s.team : -1, type: s.type, isBot: s.isBot,
    x: 0, y: 0, angle: 0, speed: stats.minSpeed, hp: stats.hp, alive: true, respawnAt: 0,
    vx: 0, vy: 0, bank: 0, hitFlashUntil: 0,
    fireCd: 0, missileCd: 0, missiles: stats.missiles, specialCd: 0, shieldUntil: 0, boostUntil: 0,
    dashUntil: 0, flareUntil: 0, spawnProtectUntil: 0, outOfBoundsTime: 0, inCloud: false, heat: 0, stunUntil: 0, railgunUntil: 0,
    kills: 0, deaths: 0, caps: 0, streak: 0, lastKillTime: 0, multiKills: 0, weaponLevel: 1, flares: (s.type === 'fighter' || s.type === 'stealth') ? 2 : 0,
    afterburner: 100, afterburnerActive: false, rollUntil: 0, rollCd: 0, rollDir: 1,
    rearmProgress: 0, landing: false,
    ...(s.nemesis ? { nemesis: true } : {}),
  };
}

export function createClouds(config: MatchConfig): Cloud[] {
  const out: Cloud[] = [];
  let s = 1337;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const density = MAPS[config.map]?.cloudDensity ?? 0.05;
  // Restrained cloud count (2 to 8 max) so even the extended sky stays open and tactical
  const rawN = Math.round(((config.arenaW * config.arenaH) / 100000) * density);
  const n = Math.max(2, Math.min(8, rawN));
  for (let i = 0; i < n; i++) {
    out.push({
      x: 350 + rnd() * (config.arenaW - 700),
      y: 350 + rnd() * (config.arenaH - 700),
      r: 55 + rnd() * 60,
    });
  }
  return out;
}

function createBirds(config: MatchConfig, seed: number): Bird[] {
  let s = (seed ^ 0x51f29a) >>> 0;
  const count = Math.max(14, Math.min(36, Math.round((config.arenaW * config.arenaH) / 1000000)));
  const birds: Bird[] = [];
  for (let i = 0; i < count; i++) {
    const [r1, s1] = rand(s);
    const [r2, s2] = rand(s1);
    const [r3, s3] = rand(s2);
    const [r4, s4] = rand(s3);
    const [r5, s5] = rand(s4);
    const [r6, s6] = rand(s5);
    s = s6;
    const angle = r1 * Math.PI * 2;
    const spd = 55 + r2 * 35;
    birds.push({
      id: i + 1,
      x: 80 + r3 * Math.max(200, config.arenaW - 160),
      y: 80 + r4 * Math.max(200, config.arenaH - 160),
      vx: Math.cos(angle) * spd,
      vy: Math.sin(angle) * spd,
      flapPhase: r5 * Math.PI * 2,
      size: 11 + r6 * 5,
    });
  }
  return birds;
}

export function createWorld(config: MatchConfig, slots: PlayerSlot[], seed = 12345): World {
  const map = MAPS[config.map] ?? MAPS.ocean;
  const rw = getRunway(config);
  const w: World = {
    tick: 0,
    time: 0,
    config,
    planes: [],
    bullets: [],
    missiles: [],
    pickups: [],
    crates: [],
    flags: [],
    obstacles: map.obstacles
      .filter((o: Obstacle) => !isOnRunway(o, rw, o.r + 36))
      .map((o: Obstacle, i: number) => ({ ...o, hp: 60, maxHp: 60, vx: (i % 3 === 0) ? 25 : 0, vy: (i % 3 === 1) ? 20 : 0 })),
    structures: createStructures(config),
    clouds: createClouds(config),
    birds: createBirds(config, seed),
    nextId: 1,
    vipId: null,
    nextPickupAt: 2,
    nextCrateAt: 14,
    seed,
    ended: false,
    winner: null,
    winnerTeam: null,
    teamScores: [0, 0],
    events: [],
    shakeUntil: 0,
    shakeMag: 0,
  };
  if (config.mode === 'ctf') {
    const y = config.arenaH / 2;
    w.flags = [0, 1].map((team) => {
      const x = team === 0 ? FLAG_BASE_INSET : config.arenaW - FLAG_BASE_INSET;
      return { team, x, y, homeX: x, homeY: y, carrier: null, droppedAt: null };
    });
  }
  for (const s of slots) {
    const p = newPlane(w, s);
    w.planes.push(p);
    spawnPlane(w, p);
  }
  assignNemesisBots(w);
  if (config.mode === 'escort') {
    const vip = w.planes.find((pp) => pp.team === 0) ?? w.planes[0];
    if (vip) { vip.vip = true; vip.hp *= 3; w.vipId = vip.id; }
  }
  return w;
}

function assignNemesisBots(w: World): void {
  if (w.planes.some((p) => p.nemesis)) return;
  const allBots = w.planes.filter((p) => p.isBot);
  if (!allBots.length) return;
  const firstHuman = w.planes.find((p) => !p.isBot);
  const hostileBots =
    isTeamMode(w.config.mode) && firstHuman
      ? allBots.filter((b) => b.team !== firstHuman.team)
      : allBots;
  const pool = hostileBots.length > 0 ? hostileBots : allBots;
  // Promote 1 Nemesis clone for 1-3 bots, 2 Nemesis clones for 4+ bots (never all bots when >1)
  const count = pool.length >= 4 ? 2 : 1;
  pool[0].nemesis = true;
  if (count === 2) {
    pool[Math.floor(pool.length / 2)].nemesis = true;
  }
}

export function addPlane(w: World, s: PlayerSlot): void {
  if (w.planes.some((p) => p.id === s.id)) return;
  const p = newPlane(w, s);
  w.planes.push(p);
  spawnPlane(w, p);
}

export function removePlane(w: World, id: string): void {
  for (const f of w.flags) if (f.carrier === id) dropFlag(w, f);
  w.planes = w.planes.filter((p) => p.id !== id);
}

export function insideObstacle(obstacles: Obstacle[], x: number, y: number, pad: number): boolean {
  for (const o of obstacles) if (dist2(x, y, o.x, o.y) < (o.r + pad) ** 2) return true;
  return false;
}

function spawnPlane(w: World, p: Plane): void {
  const { arenaW, arenaH, mode } = w.config;
  const stats = PLANES[p.type];
  let best = { x: arenaW / 2, y: arenaH / 2, score: -1 };
  for (let i = 0; i < 16; i++) {
    let x = 200 + rnd(w) * (arenaW - 400);
    const y = 200 + rnd(w) * (arenaH - 400);
    if (isTeamMode(mode)) {
      // Team 0 spawns on the left third, team 1 on the right third.
      const third = arenaW / 3;
      x = (p.team === 0 ? 150 : arenaW - third + 150) + rnd(w) * (third - 300);
    }
    if (insideObstacle(w.obstacles, x, y, 80)) continue;
    let nearest = Infinity;
    for (const o of w.planes) {
      if (o === p || !o.alive || !isEnemy(w, p.id, p.team, o)) continue;
      nearest = Math.min(nearest, dist2(x, y, o.x, o.y));
    }
    if (nearest > best.score) best = { x, y, score: nearest };
  }
  p.x = best.x;
  p.y = best.y;
  // Face the arena center.
  p.angle = Math.atan2(arenaH / 2 - p.y, arenaW / 2 - p.x);
  p.speed = (stats.minSpeed + stats.maxSpeed) / 2;
  p.vx = Math.cos(p.angle) * p.speed;
  p.vy = Math.sin(p.angle) * p.speed;
  p.bank = 0;
  p.hitFlashUntil = 0;
  p.hp = stats.hp;
  p.alive = true;
  p.missiles = stats.missiles;
  p.fireCd = 0;
  p.missileCd = 0;
  p.shieldUntil = 0;
  p.boostUntil = 0;
  p.dashUntil = 0;
  p.flareUntil = 0;
  p.overdriveUntil = 0;
  p.weaponLevel = 1;
  p.flares = (p.type === 'fighter' || p.type === 'stealth') ? 2 : 0;
  p.outOfBoundsTime = 0;
  p.spawnProtectUntil = w.time + SPAWN_PROTECTION;
  p.heat = 0;
  p.critTurnUntil = 0;
  p.critSpeedUntil = 0;
  p.stunUntil = 0;
  p.railgunUntil = 0;
  p.afterburner = 100;
  p.afterburnerActive = false;
  p.rollUntil = 0;
  p.rollCd = 0;
  p.rollDir = 1;
  p.rearmProgress = 0;
  p.landing = false;
}

function triggerBarrelRoll(w: World, p: Plane): void {
  const dir = (p.bank ?? 0) >= 0 ? 1 : -1;
  p.rollUntil = w.time + ROLL_DURATION;
  p.rollCd = ROLL_COOLDOWN;
  p.rollDir = dir;
  p.vx = (p.vx ?? Math.cos(p.angle) * p.speed) + -Math.sin(p.angle) * dir * 135;
  p.vy = (p.vy ?? Math.sin(p.angle) * p.speed) + Math.cos(p.angle) * dir * 135;
  for (const m of w.missiles) {
    if (m.target === p.id) {
      m.target = null;
      m.lostLock = true;
      m.lostLockUntil = w.time + 0.7;
    }
  }
  w.events.push({ t: 'special', id: p.id, kind: 'dash', x: p.x, y: p.y });
}

function damage(w: World, victim: Plane, amount: number, killerId: string | null, weapon: Weapon): number {
  if (!victim.alive) return 0;
  if (weapon !== 'zone' && (w.time < victim.shieldUntil || w.time < victim.spawnProtectUntil)) return 0;
  const applied = victim.landing && weapon !== 'zone' ? amount * REARM_DAMAGE_MULT : amount;
  victim.hp -= applied;
  victim.hitFlashUntil = w.time + 0.12;
  if (victim.hp > 0) {
    // Auto evasive barrel roll when taking enemy weapon fire (breaks locks & dodges follow-up burst)
    if (!victim.landing && (weapon === 'gun' || weapon === 'missile' || weapon === 'flak') && (victim.rollCd ?? 0) <= 0 && w.time >= (victim.stunUntil ?? 0)) {
      triggerBarrelRoll(w, victim);
    }
    return applied;
  }
  victim.hp = 0;
  victim.alive = false;
  victim.deaths++;
  victim.respawnAt = w.time + RESPAWN_DELAY;
  w.events.push({ t: 'explode', x: victim.x, y: victim.y, big: true });
  for (const f of w.flags) if (f.carrier === victim.id) dropFlag(w, f);
  const killer = killerId ? w.planes.find((p) => p.id === killerId) : undefined;
  if (killer && killer !== victim) {
    killer.kills++;
    if (w.config.mode === 'tdm' && killer.team >= 0) w.teamScores[killer.team as 0 | 1]++;

    // Killstreak & Multikill tracking
    killer.streak = (killer.streak || 0) + 1;
    if (w.time - (killer.lastKillTime || 0) < 4.2) {
      killer.multiKills = (killer.multiKills || 1) + 1;
    } else {
      killer.multiKills = 1;
    }
    killer.lastKillTime = w.time;

    // Was the victim the match leader / Squadron Ace?
    const wasAce = w.planes.every((other) => other.id === victim.id || victim.kills >= other.kills) && victim.kills >= 3;
    if (wasAce) {
      w.events.push({
        t: 'accolade',
        id: killer.id,
        title: 'ACE DETHRONED! 👑',
        subtitle: `Shot down Squadron Ace ${victim.name}`,
        color: '#00f5d4',
        sound: 'ace',
      });
    } else if ((victim.streak || 0) >= 3) {
      w.events.push({
        t: 'accolade',
        id: killer.id,
        title: 'SHUTDOWN! 🛑',
        subtitle: `Ended ${victim.name}'s ${victim.streak} streak (+100 PTS)`,
        color: '#ffd23f',
        sound: 'shutdown',
      });
    }

    // Accolade announcements for multikills & streaks
    if (killer.multiKills === 2) {
      w.events.push({ t: 'accolade', id: killer.id, title: 'DOUBLE KILL! 🔥', color: '#ffd23f', sound: 'streak' });
    } else if (killer.multiKills === 3) {
      w.events.push({ t: 'accolade', id: killer.id, title: 'TRIPLE KILL! ⚡', color: '#ff4d4d', sound: 'streak' });
    } else if (killer.multiKills >= 4) {
      w.events.push({ t: 'accolade', id: killer.id, title: 'ACE IN A DAY! 🏆', color: '#00f5d4', sound: 'streak' });
    } else if (killer.streak === 3) {
      w.events.push({ t: 'accolade', id: killer.id, title: 'KILLING SPREE 🎯', color: '#ffd23f', sound: 'streak' });
    } else if (killer.streak === 5) {
      w.events.push({ t: 'accolade', id: killer.id, title: 'RAMPAGE! 🔥', color: '#ff3b3b', sound: 'streak' });
    } else if (killer.streak === 7) {
      w.events.push({ t: 'accolade', id: killer.id, title: 'UNSTOPPABLE! ⚡', color: '#c77dff', sound: 'streak' });
    } else if (killer.streak === 10) {
      w.events.push({ t: 'accolade', id: killer.id, title: 'GODLIKE! 👑', color: '#ffd23f', sound: 'streak' });
    }
  }

  // Reset victim's streaks, perks & weapon upgrades; drop weapon upgrade pickup
  victim.streak = 0;
  victim.multiKills = 0;
  victim.perk = undefined;
  victim.weaponLevel = 1;
  if (killer && killer !== victim && w.pickups.length < MAX_PICKUPS + 3) {
    w.pickups.push({ id: w.nextId++, kind: 'weapon', x: victim.x, y: victim.y });
  }

  w.events.push({ t: 'kill', killer: killer && killer !== victim ? killer.id : null, victim: victim.id, weapon });
  return applied;
}

/** Speed multiplier from boost / dash / flag carrying / weather tailwinds & cyclones. */
export function speedMult(w: World, p: Plane): number {
  let m = 1;
  if (p.afterburnerActive) m *= AFTERBURNER_MULT;
  if (w.time < p.boostUntil) m *= BOOST_MULT;
  if (w.time < p.dashUntil) m *= DASH_MULT;
  if ((p.perk?.kind === 'overdrive' && w.time < p.perk.until) || w.time < (p.overdriveUntil ?? 0)) m *= 1.35;
  if (w.flags.some((f) => f.carrier === p.id)) m *= CARRIER_SPEED_MULT;
  if (w.time < (p.birdSlowUntil ?? 0)) m *= 0.58;
  if (w.time < (p.critSpeedUntil ?? 0)) m *= 0.7;
  // Weather speed zones (thunderstorm tailwinds on farmland, typhoon slingshots on ocean)
  for (const h of getMapHazards(w.config, w.time)) {
    if (dist2(p.x, p.y, h.x, h.y) <= h.r * h.r) {
      m *= h.kind === 'cyclone' ? 1.34 : 1.26;
      break;
    }
  }
  if (w.time < (p.stunUntil ?? 0)) m = 0;
  return m;
}

/** Pure flight model: steering, throttle, aerodynamic grip and momentum drift. Shared with client-side prediction. */
export function movePlane(p: Plane, input: Input, dt: number, mult: number, now: number = 0): void {
  const stats = PLANES[p.type];
  if (input.aim !== null && Number.isFinite(input.aim)) {
    // Smooth angular velocity: instead of snapping to max turn rate instantly,
    // the effective turn rate ramps up over time (like real aircraft inertia).
    // This makes steering feel smooth and weighty rather than twitchy.
    const diff = angleDiff(p.angle, input.aim);
    const absDiff = Math.abs(diff);

    // Scale down turn rate when the angle difference is small (fine-tuning control)
    // and ramp up smoothly as the stick is pushed further from current heading
    const steerFrac = Math.min(1, absDiff / 1.2); // 0..1 based on how far the target is
    let turnMult = 1;
    if (now > 0 && now < (p.critTurnUntil ?? 0)) turnMult = 0.45;
    // Corner-speed aerodynamics: optimal corner speed gives 100% turn authority; full afterburner widens turn arc
    const speedSpan = Math.max(1, stats.maxSpeed - stats.minSpeed);
    const speedRatio = clamp((p.speed - stats.minSpeed) / speedSpan, 0, 1.4);
    const cornerMult = clamp(1.0 - 0.25 * Math.max(0, speedRatio - 0.55), 0.78, 1.0);
    const smoothedRate = stats.turnRate * (0.3 + 0.7 * steerFrac) * turnMult * cornerMult; // min 30% turn rate for responsiveness

    const targetAngle = turnTowards(p.angle, input.aim, smoothedRate * dt);
    const angleMoved = angleDiff(p.angle, targetAngle);
    const targetBank = clamp(angleMoved / (stats.turnRate * dt || 1e-4), -1, 1);
    if (now > 0 && now < (p.rollUntil ?? 0)) {
      // Visual 360-deg snap roll during evasive barrel roll
      const rem = ((p.rollUntil ?? 0) - now) / ROLL_DURATION;
      p.bank = (p.rollDir ?? 1) * Math.sin(rem * Math.PI * 2);
    } else {
      // Slower bank transition for smoother visual roll
      p.bank = (p.bank ?? 0) + (targetBank - (p.bank ?? 0)) * Math.min(1, dt * 8);
    }
    p.angle = targetAngle;
  } else if (now > 0 && now < (p.rollUntil ?? 0)) {
    const rem = ((p.rollUntil ?? 0) - now) / ROLL_DURATION;
    p.bank = (p.rollDir ?? 1) * Math.sin(rem * Math.PI * 2);
  } else {
    // Smoother bank recovery when stick is released
    p.bank = (p.bank ?? 0) * Math.max(0, 1 - dt * 4);
  }
  const minS = stats.minSpeed * Math.min(1, mult);
  const maxS = stats.maxSpeed * mult;
  // While dashing or afterburning we push throttle to max
  const th = p.afterburnerActive || mult >= DASH_MULT * 0.95 ? 1 : clamp(input.throttle, 0, 1);
  const target = minS + th * (maxS - minS);
  const ds = target - p.speed;
  const step = stats.accel * dt * (mult > BOOST_MULT || p.afterburnerActive ? 2.4 : 1);
  p.speed += Math.abs(ds) < step ? ds : Math.sign(ds) * step;

  // Aerodynamic momentum & drift:
  // Forward vector driven by current heading
  const fX = Math.cos(p.angle) * p.speed;
  const fY = Math.sin(p.angle) * p.speed;
  // Wing grip smoothly aligns velocity vector to heading while allowing visible momentum drift
  const grip = Math.min(1, dt * 14);
  p.vx = (p.vx ?? fX) + (fX - (p.vx ?? fX)) * grip;
  p.vy = (p.vy ?? fY) + (fY - (p.vy ?? fY)) * grip;
  p.x += p.vx * dt;
  p.y += p.vy * dt;
}

/**
 * Push a plane out of any obstacle it overlaps and bounce it off.
 * Returns true if a collision happened. Shared with client-side prediction.
 */
export function collideObstacles(p: Plane, obstacles: Obstacle[]): boolean {
  const pr = PLANES[p.type].radius;
  let hit = false;
  for (const o of obstacles) {
    const dx = p.x - o.x;
    const dy = p.y - o.y;
    const d = Math.hypot(dx, dy);
    const min = o.r + pr;
    if (d >= min) continue;
    hit = true;
    const nx = d > 0.001 ? dx / d : 1;
    const ny = d > 0.001 ? dy / d : 0;
    p.x = o.x + nx * min;
    p.y = o.y + ny * min;
    // Reflect heading about the surface normal.
    const vx = Math.cos(p.angle);
    const vy = Math.sin(p.angle);
    const dot = vx * nx + vy * ny;
    if (dot < 0) {
      p.angle = Math.atan2(vy - 2 * dot * ny, vx - 2 * dot * nx);
      p.speed *= 0.6;
      p.vx = Math.cos(p.angle) * p.speed;
      p.vy = Math.sin(p.angle) * p.speed;
    }
  }
  return hit;
}

function activateSpecial(w: World, p: Plane): void {
  const sp = SPECIALS[p.type];
  p.specialCd = sp.cooldown;
  w.events.push({ t: 'special', id: p.id, kind: sp.kind, x: p.x, y: p.y });
  switch (sp.kind) {
    case 'dash':
      p.dashUntil = w.time + DASH_TIME;
      break;
    case 'flare':
      if ((p.flares ?? 0) <= 0) { p.specialCd = 0; return; }
      p.flares = (p.flares ?? 0) - 1;
      p.flareUntil = w.time + FLARE_TIME;
      for (const m of w.missiles) if (m.target === p.id) m.target = null;
      break;
    case 'flak':
      for (let i = 0; i < FLAK_COUNT; i++) {
        const a = (i / FLAK_COUNT) * Math.PI * 2 + p.angle;
        w.bullets.push({
          id: w.nextId++, owner: p.id, team: p.team, x: p.x, y: p.y,
          vx: Math.cos(a) * FLAK_SPEED + Math.cos(p.angle) * p.speed * 0.5,
          vy: Math.sin(a) * FLAK_SPEED + Math.sin(p.angle) * p.speed * 0.5,
          life: FLAK_LIFE, dmg: FLAK_DAMAGE, flak: true,
        });
      }
      break;
    case 'cloak':
      p.shieldUntil = w.time + 3.5;
      p.flareUntil = w.time + 3.5;
      for (const m of w.missiles) if (m.target === p.id) m.target = null;
      break;
    case 'overdrive':
      // Separate timer so an active air-drop perk is not thrown away.
      p.overdriveUntil = w.time + OVERDRIVE_TIME;
      p.boostUntil = w.time + 2.5;
      break;
  }
}

function stepPlane(w: World, p: Plane, input: Input, dt: number): void {
  const stats = PLANES[p.type];
  if (!p.alive) {
    if (!w.ended && w.time >= p.respawnAt) spawnPlane(w, p);
    return;
  }

  // Rechargeable Automatic Afterburner (ignites at high throttle >= 0.90 or explicit flag)
  const fuel = p.afterburner ?? 100;
  const canStunFly = w.time >= (p.stunUntil ?? 0);
  const wantsAb = (Boolean(input.afterburner) || input.throttle >= 0.9) && canStunFly && (p.afterburnerActive ? fuel > 0 : fuel >= 12);
  p.afterburnerActive = wantsAb;
  if (wantsAb) {
    p.afterburner = Math.max(0, fuel - AFTERBURNER_DRAIN * dt);
    if (p.afterburner <= 0) p.afterburnerActive = false;
  } else {
    p.afterburner = Math.min(100, fuel + AFTERBURNER_REGEN * dt);
  }

  // Evasive Barrel Roll cooldown & auto-evade on imminent enemy missile proximity
  p.rollCd = Math.max(0, (p.rollCd ?? 0) - dt);
  const closeMissile = p.rollCd <= 0 && w.missiles.some((m) => m.owner !== p.id && (!isTeamMode(w.config.mode) || m.team !== p.team) && dist2(m.x, m.y, p.x, p.y) < 95 * 95);
  if ((input.roll || closeMissile) && p.rollCd <= 0 && canStunFly) {
    triggerBarrelRoll(w, p);
  }

  // Landing Track Rearm & Repair mechanic: fly onto the runway and release stick (or hold throttle < 0.55).
  // Grants +2 missiles per second (+1 every 0.5s up to 10) AND revives HP smoothly (+20%/s), kept immediately if you take off early.
  // You remain shootable by enemies (at reduced REARM_DAMAGE_MULT damage) and can still fire back; pushing stick >= 0.55 aborts immediately.
  const rw = getRunway(w.config, w.time);
  const onTrack = isOnRunway(p, rw, 12);
  const wantsLand = input.aim === null || input.throttle < 0.55;
  const needsService = p.missiles < REARM_MISSILES || p.hp < stats.hp;
  if (onTrack && wantsLand && needsService && canStunFly && !p.isBot) {
    const carrierVel = getCarrierVelocity(w.config, w.time);
    p.landing = true;
    p.afterburnerActive = false;
    p.speed = Math.max(12, p.speed - stats.accel * 2.5 * dt);
    const cosR = Math.cos(p.angle);
    const sinR = Math.sin(p.angle);
    p.vx = cosR * p.speed + carrierVel.vx;
    p.vy = sinR * p.speed + carrierVel.vy;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.bank = (p.bank ?? 0) * Math.max(0, 1 - dt * 10);

    const prevProg = p.rearmProgress ?? 0;
    const nextProg = prevProg + dt;
    p.rearmProgress = nextProg;

    // Progressive missile refill: +1 missile every 0.5s (1s -> 2, 2s -> 4 ... 5s -> 10)
    const prevTicks = Math.floor((prevProg + 1e-6) / REARM_STEP);
    const nextTicks = Math.floor((nextProg + 1e-6) / REARM_STEP);
    if (nextTicks > prevTicks && p.missiles < REARM_MISSILES) {
      p.missiles = Math.min(REARM_MISSILES, p.missiles + (nextTicks - prevTicks));
      w.events.push({ t: 'pickup', id: p.id, kind: 'missiles' });
    }

    // Revive health progressively while landed on the strip
    if (p.hp < stats.hp) {
      p.hp = Math.min(stats.hp, p.hp + stats.hp * REARM_HEAL_RATE * dt);
    }

    if (p.missiles >= REARM_MISSILES && p.hp >= stats.hp) {
      p.rearmProgress = 0;
      p.landing = false;
      p.speed = Math.max(stats.minSpeed * 1.15, 130);
      p.vx = Math.cos(p.angle) * p.speed;
      p.vy = Math.sin(p.angle) * p.speed;
      w.events.push({
        t: 'accolade',
        id: p.id,
        title: 'REARMED & REPAIRED!',
        subtitle: `${REARM_MISSILES} Missiles · Full Hull`,
        color: '#ffd23f',
      });
    }
  } else {
    p.landing = false;
    p.rearmProgress = 0;
    movePlane(p, input, dt, speedMult(w, p), w.time);
  }
  if (collideObstacles(p, w.obstacles)) {
    damage(w, p, CRASH_DAMAGE, null, 'crash');
    w.events.push({ t: 'hit', x: p.x, y: p.y, dmg: CRASH_DAMAGE });
    if (!p.alive) return;
  }

  // Cloud concealment: breaks locks and hides plane
  p.inCloud = false;
  for (const c of w.clouds) {
    if (dist2(p.x, p.y, c.x, c.y) <= (c.r + 15) ** 2) {
      p.inCloud = true;
      break;
    }
  }
  if (p.inCloud) {
    for (const m of w.missiles) if (m.target === p.id) m.target = null;
  }

  // Combat zone: outside the arena you take damage; hard clamp further out.
  const { arenaW, arenaH } = w.config;
  const outside = p.x < 0 || p.y < 0 || p.x > arenaW || p.y > arenaH;
  if (outside) {
    p.outOfBoundsTime += dt;
    damage(w, p, ZONE_DPS * dt, null, 'zone');
  } else {
    p.outOfBoundsTime = 0;
  }
  p.x = clamp(p.x, -ZONE_MARGIN, arenaW + ZONE_MARGIN);
  p.y = clamp(p.y, -ZONE_MARGIN, arenaH + ZONE_MARGIN);
  if (!p.alive) return;

  // Guns (with stackable in-match weaponLevel 1..4)
  p.fireCd -= dt;
  // Gun heat: accumulates while firing, cools while idle; overheats block firing.
  p.heat = Math.max(0, (p.heat ?? 0) - dt * 0.35);
  const overheated = (p.heat ?? 0) >= 1;
  if (overheated) p.fireCd = Math.max(p.fireCd, 0.4);
  if (input.fire && p.fireCd <= 0 && !overheated && w.time >= (p.stunUntil ?? 0)) {
    const isTwin = p.perk?.kind === 'twin_vulcan' && w.time < p.perk.until;
    const overdrive = w.time < (p.overdriveUntil ?? 0) || (p.perk?.kind === 'overdrive' && w.time < p.perk.until);
    const wpnLv = Math.max(1, Math.min(MAX_WEAPON_LEVEL, (p.weaponLevel ?? 1) + (isTwin ? 1 : 0)));
    p.fireCd = stats.fireInterval * (isTwin ? 0.65 : 1) * (overdrive ? OVERDRIVE_FIRE_MULT : 1) * (wpnLv >= 3 ? 0.88 : 1);
    const nose = stats.radius + 4;
    const spread = (rnd(w) - 0.5) * 0.04;
    const baseAngle = p.angle + spread;
    const perpX = -Math.sin(p.angle);
    const perpY = Math.cos(p.angle);
    const dmgScale = wpnLv >= 4 ? 1.15 : isTwin ? 0.9 : 1;
    const spdScale = wpnLv >= 4 ? 1.12 : 1;
    const spawnShot = (latOff: number, angOff: number, dmgFactor = 1) => {
      const a = baseAngle + angOff;
      const b: Bullet = {
        id: w.nextId++,
        owner: p.id,
        team: p.team,
        x: p.x + Math.cos(p.angle) * nose + perpX * latOff,
        y: p.y + Math.sin(p.angle) * nose + perpY * latOff,
        vx: Math.cos(a) * stats.bulletSpeed * spdScale + Math.cos(p.angle) * p.speed,
        vy: Math.sin(a) * stats.bulletSpeed * spdScale + Math.sin(p.angle) * p.speed,
        life: stats.bulletLife,
        dmg: Math.max(1, Math.round(stats.bulletDamage * dmgScale * dmgFactor)),
      };
      w.bullets.push(b);
    };

    if (wpnLv === 1) {
      spawnShot(0, 0);
    } else {
      // Cap at two parallel rails; higher levels boost damage/speed/rate instead.
      const off = wpnLv >= 4 ? stats.radius * 0.72 : stats.radius * 0.58;
      const ang = wpnLv >= 3 ? 0.06 : 0;
      const factor = wpnLv >= 4 ? 0.9 : 0.85;
      spawnShot(-off, -ang, factor);
      spawnShot(off, ang, factor);
    }
    p.heat = (p.heat ?? 0) + 0.09;
  }

  // Missiles
  p.missileCd -= dt;
  if (input.missile && p.missileCd <= 0 && p.missiles > 0 && w.time >= (p.stunUntil ?? 0)) {
    const isCluster = p.perk?.kind === 'cluster_missile' && w.time < p.perk.until;
    p.missileCd = isCluster ? 0.28 : MISSILE_COOLDOWN;
    p.missiles--;
    const lockTarget = findLockTarget(w, p);
    const pylonSide = p.missiles % 2 === 0 ? 1 : -1;
    const perpX = -Math.sin(p.angle) * pylonSide * stats.radius * 0.45;
    const perpY = Math.cos(p.angle) * pylonSide * stats.radius * 0.45;
    const m: Missile = {
      id: w.nextId++,
      owner: p.id,
      team: p.team,
      x: p.x + Math.cos(p.angle) * (stats.radius + 4) + perpX,
      y: p.y + Math.sin(p.angle) * (stats.radius + 4) + perpY,
      angle: p.angle,
      speed: Math.max(250, p.speed * 0.95),
      target: lockTarget,
      life: MISSILE_LIFE,
    };
    w.missiles.push(m);
  }

  // Special ability
  p.specialCd = Math.max(0, p.specialCd - dt);
  if (input.special && p.specialCd <= 0 && w.time >= (p.stunUntil ?? 0)) activateSpecial(w, p);
}

/** Nearest enemy inside the plane's forward lock cone. Planes with active flares or inside clouds can't be locked. */
export function findLockTarget(w: World, p: Plane): string | null {
  let best: string | null = null;
  let bestScore = Infinity;
  for (const o of w.planes) {
    if (!o.alive || !isEnemy(w, p.id, p.team, o) || w.time < o.flareUntil || o.inCloud) continue;
    const d = dist2(p.x, p.y, o.x, o.y);
    if (d > MISSILE_LOCK_RANGE * MISSILE_LOCK_RANGE) continue;
    const a = Math.atan2(o.y - p.y, o.x - p.x);
    const angleOff = Math.abs(angleDiff(p.angle, a));
    if (angleOff > MISSILE_LOCK_CONE / 2) continue;
    // Score balances distance with angular alignment to favor targets directly ahead
    const score = Math.sqrt(d) * (1 + angleOff * 1.25);
    if (score < bestScore) {
      best = o.id;
      bestScore = score;
    }
  }
  return best;
}

/** Checks if a straight line between (x1, y1) and (x2, y2) intersects any map obstacle. */
export function lineBlockedByObstacle(obstacles: Obstacle[], x1: number, y1: number, x2: number, y2: number): boolean {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return false;
  for (const o of obstacles) {
    const t = Math.max(0, Math.min(1, ((o.x - x1) * dx + (o.y - y1) * dy) / len2));
    const px = x1 + t * dx;
    const py = y1 + t * dy;
    if ((o.x - px) ** 2 + (o.y - py) ** 2 < (o.r - 8) ** 2) return true;
  }
  return false;
}

export interface AutoFireTarget {
  target: Plane;
  dist: number;
  inSights: boolean;
  leadX: number;
  leadY: number;
}

/**
 * Searches for the best enemy target in front of the aircraft for auto-firing.
 * Calculates ballistic intercept lead and checks whether the predicted impact
 * point is within the plane's forward firing cone and effective bullet range.
 */
export function findAutoFireTarget(w: World, p: Plane): AutoFireTarget | null {
  if (!p.alive) return null;
  const stats = PLANES[p.type];
  const maxRange = stats.bulletSpeed * stats.bulletLife;
  let best: AutoFireTarget | null = null;
  let bestScore = Infinity;

  for (const o of w.planes) {
    if (!o.alive || !isEnemy(w, p.id, p.team, o) || o.inCloud) continue;
    const dx = o.x - p.x;
    const dy = o.y - p.y;
    const dist = Math.hypot(dx, dy);
    if (dist > maxRange || dist < 1) continue;

    // Ballistic intercept lead prediction based on relative velocity
    const tFlight = dist / stats.bulletSpeed;
    const oVx = o.vx ?? (Math.cos(o.angle) * o.speed);
    const oVy = o.vy ?? (Math.sin(o.angle) * o.speed);
    const leadX = o.x + oVx * tFlight;
    const leadY = o.y + oVy * tFlight;

    // Check if flight path of bullets is blocked by an obstacle
    if (lineBlockedByObstacle(w.obstacles, p.x, p.y, leadX, leadY)) continue;

    const angleToLead = Math.atan2(leadY - p.y, leadX - p.x);
    const leadOff = Math.abs(angleDiff(p.angle, angleToLead));

    const angleToDirect = Math.atan2(dy, dx);
    const directOff = Math.abs(angleDiff(p.angle, angleToDirect));

    // Tolerance is wider at close range (0.22 rad ≈ 12.6°) and tighter at long range (0.13 rad ≈ 7.4°)
    const tolerance = Math.max(0.13, 0.22 - (dist / maxRange) * 0.09);
    const inSights = leadOff < tolerance || (dist < 280 && directOff < tolerance * 1.2);

    // Score combines angular offset and distance to pick the most immediate threat
    const score = Math.min(leadOff, directOff) * 1.4 + (dist / maxRange);

    if (inSights || score < bestScore) {
      if (!best || (inSights && !best.inSights) || (inSights === best.inSights && score < bestScore)) {
        best = { target: o, dist, inSights, leadX, leadY };
        bestScore = score;
      }
    }
  }

  return best;
}

function stepKingOfHill(w: World, dt: number): void {
  if (w.config.mode !== 'kh') return;
  const { arenaW, arenaH } = w.config;
  const cx = arenaW / 2, cy = arenaH / 2, r = 260;
  for (const p of w.planes) {
    if (!p.alive) continue;
    if (Math.hypot(p.x - cx, p.y - cy) > r) continue;
    // alone in zone?
    const contested = w.planes.some((o) => o.id !== p.id && o.alive && Math.hypot(o.x - cx, o.y - cy) <= r);
    if (!contested) {
      p.caps += dt * 0.5;
    }
  }
}

function stepEscort(w: World, dt: number): void {
  if (w.config.mode !== 'escort' || !w.vipId) return;
  const vip = w.planes.find((p) => p.id === w.vipId);
  if (!vip) return;
  // VIP death handled by checkEnd

}
function stepObstacles(w: World, dt: number): void {
  const { arenaW, arenaH } = w.config;
  for (const o of w.obstacles) {
    if (o.vx || o.vy) {
      o.x += (o.vx ?? 0) * dt;
      o.y += (o.vy ?? 0) * dt;
      if (o.x < o.r || o.x > arenaW - o.r) { o.vx = -(o.vx ?? 0); o.x = clamp(o.x, o.r, arenaW - o.r); }
      if (o.y < o.r || o.y > arenaH - o.r) { o.vy = -(o.vy ?? 0); o.y = clamp(o.y, o.r, arenaH - o.r); }
    }
  }
}

function stepRamming(w: World, dt: number): void {
  const planes = w.planes;
  for (let i = 0; i < planes.length; i++) {
    const a = planes[i];
    if (!a.alive) continue;
    for (let j = i + 1; j < planes.length; j++) {
      const b = planes[j];
      if (!b.alive) continue;
      if (a.team >= 0 && a.team === b.team) continue; // no friendly ramming
      const sa = PLANES[a.type].radius;
      const sb = PLANES[b.type].radius;
      const minD = sa + sb;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = Math.hypot(dx, dy);
      if (d > minD || d < 1) continue;
      // Damage both
      const dmg = 12;
      damage(w, a, dmg, b.id, 'crash');
      damage(w, b, dmg, a.id, 'crash');
      // Knockback
      const nx = dx / d;
      const ny = dy / d;
      const impulse = 180;
      a.vx = (a.vx ?? 0) - nx * impulse;
      a.vy = (a.vy ?? 0) - ny * impulse;
      b.vx = (b.vx ?? 0) + nx * impulse;
      b.vy = (b.vy ?? 0) + ny * impulse;
      a.hitFlashUntil = w.time + 0.15;
      b.hitFlashUntil = w.time + 0.15;
      w.events.push({ t: 'explode', x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, big: false });
      // Separate
      const overlap = minD - d;
      a.x -= nx * overlap * 0.5;
      a.y -= ny * overlap * 0.5;
      b.x += nx * overlap * 0.5;
      b.y += ny * overlap * 0.5;
    }
  }
}

function stepProjectiles(w: World, dt: number): void {
  const planes = w.planes;
  // Bullets
  const keptB: Bullet[] = [];
  for (const b of w.bullets) {
    b.life -= dt;
    b.x += b.vx * dt;
    b.y += b.vy * dt;
    if (b.life <= 0) continue;
    const hitObs = w.obstacles.find((o) => Math.hypot(o.x - b.x, o.y - b.y) <= o.r);
    if (hitObs) {
      if (hitObs.hp !== undefined) {
        hitObs.hp -= b.dmg;
        if (hitObs.hp <= 0) {
          w.obstacles = w.obstacles.filter((o) => o !== hitObs);
          w.events.push({ t: 'explode', x: hitObs.x, y: hitObs.y, big: false });
        } else {
          w.events.push({ t: 'hit', x: b.x, y: b.y });
        }
      } else {
        w.events.push({ t: 'hit', x: b.x, y: b.y });
      }
      continue;
    }
    let hit = false;
    for (const p of planes) {
      if (!p.alive || !isEnemy(w, b.owner, b.team, p)) continue;
      if (w.time < (p.rollUntil ?? 0) - 0.08) continue; // barrel roll evades gunfire cleanly
      if (b.hitIds && b.hitIds.includes(p.id as any)) continue;
      const r = PLANES[p.type].radius;
      if (dist2(b.x, b.y, p.x, p.y) <= r * r) {
        const isShielded = w.time < p.shieldUntil || w.time < p.spawnProtectUntil;
        const appliedDmg = damage(w, p, b.dmg, b.owner, b.flak ? 'flak' : 'gun');
        // Critical hit chance: impair turning or speed briefly (skipped while landed)
        if (!p.landing && rnd(w) < 0.22) {
          if (rnd(w) < 0.5) p.critSpeedUntil = w.time + 2.2;
          else p.critTurnUntil = w.time + 2.2;
        }
        // Kinetic micro-impulse from projectile impact
        const bSpd = Math.hypot(b.vx, b.vy) || 1;
        if (!p.landing) {
          p.vx = (p.vx ?? 0) + (b.vx / bSpd) * 16;
          p.vy = (p.vy ?? 0) + (b.vy / bSpd) * 16;
        }
        w.events.push({ t: 'hit', x: b.x, y: b.y, dmg: appliedDmg, victim: p.id, attacker: b.owner, shielded: isShielded, dirX: b.vx / bSpd, dirY: b.vy / bSpd });
        (b.hitIds ??= []).push(p.id as any);
        const ownerPlane = planes.find((pp) => pp.id === b.owner);
        const railgun = !!ownerPlane && w.time < (ownerPlane.railgunUntil ?? 0);
        if (railgun && (b.hitIds.length < 3)) {
          // pierce through, keep bullet alive
          continue;
        }
        hit = true;
        break;
      }
    }
    // Player/bot shots hitting destructible map installations (bunkers, silos, radar, rigs, cruisers)
    if (!hit && b.owner !== 'env' && w.structures?.length) {
      for (const st of w.structures) {
        if (st.hp <= 0) continue;
        if (dist2(b.x, b.y, st.x, st.y) <= (st.r + 4) * (st.r + 4)) {
          st.hp -= b.dmg;
          w.events.push({ t: 'hit', x: b.x, y: b.y, dmg: b.dmg, attacker: b.owner });
          if (st.hp <= 0) destroyStructure(w, st, b.owner);
          hit = true;
          break;
        }
      }
    }
    if (!hit && w.birds?.length) {
      for (const bird of w.birds) {
        const r = bird.size * 0.6;
        if (dist2(b.x, b.y, bird.x, bird.y) <= r * r) {
          w.events.push({ t: 'explode', x: bird.x, y: bird.y, big: false });
          w.events.push({ t: 'hit', x: b.x, y: b.y, dmg: b.dmg });
          respawnBird(w, bird);
          hit = true;
          break;
        }
      }
    }
    if (!hit) keptB.push(b);
  }
  w.bullets = keptB;

  // Missiles
  const keptM: Missile[] = [];
  for (const m of w.missiles) {
    m.life -= dt;
    let target = m.target ? planes.find((p) => p.id === m.target && p.alive) : undefined;
    if (target && (w.time < target.flareUntil || target.inCloud)) {
      m.target = null;
      m.lostLock = true;
      m.lostLockUntil = w.time + 0.7;
      target = undefined;
    }

    // In-flight seeker head: re-acquire after the breathing window elapses
    const canSeek = !target && (!m.lostLock || (m.lostLockUntil !== undefined && w.time >= m.lostLockUntil));
    if (canSeek) {
      let bestDist = 850 * 850;
      let bestPlane: Plane | undefined = undefined;
      for (const p of planes) {
        if (!p.alive || !isEnemy(w, m.owner, m.team, p) || w.time < p.flareUntil || p.inCloud) continue;
        const d = dist2(m.x, m.y, p.x, p.y);
        if (d > bestDist) continue;
        const a = Math.atan2(p.y - m.y, p.x - m.x);
        if (Math.abs(angleDiff(m.angle, a)) > (Math.PI * 0.7) / 2) continue;
        bestPlane = p;
        bestDist = d;
      }
      if (bestPlane) {
        m.target = bestPlane.id;
        target = bestPlane;
        m.lostLock = false;
        m.lostLockUntil = undefined;
      }
    }

    if (target) {
      const dx = target.x - m.x;
      const dy = target.y - m.y;
      const dist = Math.hypot(dx, dy);
      const angleToTarget = Math.atan2(dy, dx);
      const offBoresight = Math.abs(angleDiff(m.angle, angleToTarget));

      // Seeker gimbal limit check:
      // If the target banks away or pulls a sharp jiggle maneuver where angle exceeds ~60° (SEEKER_MAX_OFF_BORESIGHT)
      // OR target flashes closely past the missile (dist < 85 && offBoresight > 0.8),
      // the seeker head LOSES TRACK and flies dumbfire straight!
      if (offBoresight > SEEKER_MAX_OFF_BORESIGHT || (dist < 85 && offBoresight > 0.82)) {
        m.target = null; // LOST LOCK! breathing room before re-acquire
        m.lostLock = true;
        m.lostLockUntil = w.time + 0.7;
      } else {
        // Smooth proportional lead pursuit (blends seamlessly at close range with zero angle snap)
        const leadBlend = clamp((dist - 55) / 170, 0, 1);
        const tLead = Math.min(0.36, dist / Math.max(1, m.speed)) * leadBlend;
        const targetVx = target.vx ?? (Math.cos(target.angle) * target.speed);
        const targetVy = target.vy ?? (Math.sin(target.angle) * target.speed);
        const leadX = target.x + targetVx * tLead;
        const leadY = target.y + targetVy * tLead;
        const desired = Math.atan2(leadY - m.y, leadX - m.x);

        // Smooth turn-rate ramp right after leaving the wing pylon
        const age = Math.max(0, MISSILE_LIFE - m.life);
        const railRamp = clamp(0.35 + (age / 0.14) * 0.65, 0.35, 1);
        m.angle = turnTowards(m.angle, desired, MISSILE_TURN * railRamp * dt);
      }
    }

    // Rocket motor booster acceleration up to cruise speed (480 px/s)
    if (m.speed < MISSILE_SPEED) {
      m.speed = Math.min(MISSILE_SPEED, m.speed + dt * 680);
    } else if (m.speed > MISSILE_SPEED) {
      m.speed = Math.max(MISSILE_SPEED, m.speed - dt * 60);
    }

    m.x += Math.cos(m.angle) * m.speed * dt;
    m.y += Math.sin(m.angle) * m.speed * dt;
    if (m.life <= 0 || insideObstacle(w.obstacles, m.x, m.y, 0)) {
      w.events.push({ t: 'explode', x: m.x, y: m.y, big: true, ground: true });
      continue;
    }
    let hit = false;
    for (const p of planes) {
      if (!p.alive || !isEnemy(w, m.owner, m.team, p)) continue;
      const r = PLANES[p.type].radius + 6;
      if (dist2(m.x, m.y, p.x, p.y) <= r * r) {
        const dmg = MISSILE_DAMAGE;
        const isShielded = w.time < p.shieldUntil || w.time < p.spawnProtectUntil;
        const appliedDmg = damage(w, p, dmg, m.owner, 'missile');
        if (!p.landing) {
          // Critical hit: missile impact impairs speed
          p.critSpeedUntil = w.time + 3.0;
          p.speed *= 0.88; // shockwave impact slows victim momentarily
          // Heavy kinetic knockback impulse pushing along missile velocity vector
          const pushImpulse = 140;
          p.vx = (p.vx ?? 0) + Math.cos(m.angle) * pushImpulse;
          p.vy = (p.vy ?? 0) + Math.sin(m.angle) * pushImpulse;
          // Explosive blast jolt rocks the aircraft wings
          const joltDir = Math.sin(m.angle - p.angle) >= 0 ? 0.75 : -0.75;
          p.bank = clamp((p.bank ?? 0) + joltDir, -1, 1);
        }
        w.events.push({ t: 'hit', x: m.x, y: m.y, dmg: appliedDmg, victim: p.id, attacker: m.owner, shielded: isShielded, dirX: Math.cos(m.angle), dirY: Math.sin(m.angle) });
        if (p.alive) w.events.push({ t: 'explode', x: m.x, y: m.y, big: false });
        hit = true;
        break;
      }
    }
    // Guided rockets slamming into map installations (bunkers, silos, rigs, cruisers)
    if (!hit && m.owner !== 'env' && w.structures?.length) {
      for (const st of w.structures) {
        if (st.hp <= 0) continue;
        if (dist2(m.x, m.y, st.x, st.y) <= (st.r + 8) * (st.r + 8)) {
          st.hp -= MISSILE_DAMAGE * 1.4;
          w.events.push({ t: 'hit', x: m.x, y: m.y, dmg: Math.round(MISSILE_DAMAGE * 1.4), attacker: m.owner });
          w.events.push({ t: 'explode', x: m.x, y: m.y, big: true, ground: true });
          if (st.hp <= 0) destroyStructure(w, st, m.owner);
          hit = true;
          break;
        }
      }
    }
    if (!hit) keptM.push(m);
  }
  w.missiles = keptM;
}

const PICKUP_KINDS: PickupKind[] = ['repair', 'shield', 'missiles', 'boost', 'weapon'];

function stepPickups(w: World): void {
  if (w.time >= w.nextPickupAt) {
    w.nextPickupAt = w.time + PICKUP_INTERVAL;
    if (w.pickups.length < MAX_PICKUPS) {
      const kind = PICKUP_KINDS[Math.floor(rnd(w) * PICKUP_KINDS.length)];
      for (let tries = 0; tries < 8; tries++) {
        const x = 200 + rnd(w) * (w.config.arenaW - 400);
        const y = 200 + rnd(w) * (w.config.arenaH - 400);
        if (insideObstacle(w.obstacles, x, y, 50)) continue;
        const pk: Pickup = { id: w.nextId++, kind, x, y };
        w.pickups.push(pk);
        break;
      }
    }
  }
  w.pickups = w.pickups.filter((pk) => {
    for (const p of w.planes) {
      if (!p.alive) continue;
      const r = PLANES[p.type].radius + PICKUP_RADIUS;
      if (dist2(pk.x, pk.y, p.x, p.y) > r * r) continue;
      const stats = PLANES[p.type];
      switch (pk.kind) {
        case 'repair':
          p.hp = Math.min(stats.hp, p.hp + stats.hp * 0.5);
          break;
        case 'shield':
          p.shieldUntil = w.time + SHIELD_TIME;
          break;
        case 'missiles':
          p.missiles = Math.min(stats.missiles + 3, p.missiles + 2);
          break;
        case 'boost':
          p.boostUntil = w.time + BOOST_TIME;
          break;
        case 'weapon': {
          const prev = p.weaponLevel ?? 1;
          p.weaponLevel = Math.min(MAX_WEAPON_LEVEL, prev + 1);
          w.events.push({
            t: 'accolade',
            id: p.id,
            title: p.weaponLevel > prev ? `CANNON LV ${p.weaponLevel}!` : 'MAX FIREPOWER!',
            subtitle: p.weaponLevel >= MAX_WEAPON_LEVEL ? 'Quad supersonic barrage active' : 'Weapons upgraded',
            color: '#ff6b1a',
            sound: 'streak',
          });
          break;
        }
      }
      w.events.push({ t: 'pickup', id: p.id, kind: pk.kind });
      return false;
    }
    return true;
  });
}

const CRATE_PERKS: AirDropPerk[] = ['twin_vulcan', 'energy_shield', 'cluster_missile', 'overdrive', 'emp', 'cluster_bomb', 'railgun'];

function stepCrates(w: World, dt: number): void {
  w.crates = w.crates ?? [];
  if (w.time >= w.nextCrateAt && w.crates.length < 3) {
    w.nextCrateAt = w.time + CRATE_INTERVAL + rnd(w) * 10;
    const perk = CRATE_PERKS[Math.floor(rnd(w) * CRATE_PERKS.length)];
    const x = 300 + rnd(w) * (w.config.arenaW - 600);
    const y = 300 + rnd(w) * (w.config.arenaH - 600);
    w.crates.push({
      id: w.nextId++,
      x,
      y,
      perk,
      descentY: -130,
      landed: false,
      beaconPhase: 0,
      life: 40,
    });
  }

  const keptC: SupplyCrate[] = [];
  for (const c of w.crates) {
    c.life -= dt;
    c.beaconPhase = (c.beaconPhase + dt * 3) % (Math.PI * 2);
    if (!c.landed) {
      c.descentY += 130 * dt;
      if (c.descentY >= 0) {
        c.descentY = 0;
        c.landed = true;
      }
    }
    if (c.life <= 0) continue;

    let picked = false;
    for (const p of w.planes) {
      if (!p.alive) continue;
      const r = PLANES[p.type].radius + 24;
      if (dist2(c.x, c.y, p.x, p.y) <= r * r) {
        picked = true;
        p.perk = { kind: c.perk, until: w.time + 12 };
        if (c.perk === 'twin_vulcan') p.weaponLevel = Math.min(MAX_WEAPON_LEVEL, (p.weaponLevel ?? 1) + 1);
        if (c.perk === 'energy_shield') p.shieldUntil = Math.max(p.shieldUntil, w.time + 12);
        if (c.perk === 'cluster_missile') p.missiles = Math.min(PLANES[p.type].missiles + 4, p.missiles + 4);
        if (c.perk === 'overdrive') p.boostUntil = Math.max(p.boostUntil, w.time + 10);
        if (c.perk === 'emp') {
          for (const o of w.planes) {
            if (o.id === p.id || !o.alive) continue;
            if (isEnemy(w, p.id, p.team, o)) o.stunUntil = Math.max(o.stunUntil ?? 0, w.time + 3.5);
          }
        }
        if (c.perk === 'cluster_bomb') {
          for (const o of w.planes) {
            if (o.id === p.id || !o.alive) continue;
            if (!isEnemy(w, p.id, p.team, o)) continue;
            const d = Math.hypot(o.x - p.x, o.y - p.y);
            if (d <= 420) {
              damage(w, o, 28, p.id, 'crash');
              w.events.push({ t: 'explode', x: o.x, y: o.y, big: false });
            }
          }
          w.events.push({ t: 'explode', x: p.x, y: p.y, big: true });
        }
        if (c.perk === 'railgun') {
          p.railgunUntil = Math.max(p.railgunUntil ?? 0, w.time + 12);
        }

        const titles: Record<AirDropPerk, string> = {
          twin_vulcan: 'TWIN VULCAN! 💥',
          energy_shield: 'ENERGY SHIELD! 🛡️',
          cluster_missile: 'CLUSTER MISSILES! 🚀',
          overdrive: 'HYPER OVERDRIVE! ⚡',
          emp: 'EMP BLAST! ⚡',
          cluster_bomb: 'CLUSTER BOMB! 💣',
          railgun: 'RAILGUN! ⚡',
        };
        const subtitles: Record<AirDropPerk, string> = {
          twin_vulcan: 'Dual high-velocity tracer rounds',
          energy_shield: 'Invulnerable forcefield active (12s)',
          cluster_missile: '+4 rapid tracking missiles loaded',
          overdrive: 'Maximum speed & afterburner boost',
          emp: 'Disables nearby enemies for 3.5s',
          cluster_bomb: 'Area blast damages all nearby enemies',
          railgun: 'Piercing shots for 12s',
        };
        const colors: Record<AirDropPerk, string> = {
          twin_vulcan: '#ff4d4d',
          energy_shield: '#00f5d4',
          cluster_missile: '#ffd23f',
          overdrive: '#c77dff',
          emp: '#a855f7',
          cluster_bomb: '#ff8800',
          railgun: '#00ffff',
        };

        w.events.push({ t: 'pickup_crate', id: p.id, perk: c.perk, x: c.x, y: c.y });
        w.events.push({
          t: 'accolade',
          id: p.id,
          title: titles[c.perk],
          subtitle: subtitles[c.perk],
          color: colors[c.perk],
          sound: 'streak',
        });
        break;
      }
    }
    if (!picked) keptC.push(c);
  }
  w.crates = keptC;
}

// ---------------- Capture the Flag ----------------

export function flagAtHome(f: Flag): boolean {
  return f.carrier === null && f.droppedAt === null;
}

function returnFlag(w: World, f: Flag, by: string | null): void {
  f.carrier = null;
  f.droppedAt = null;
  f.x = f.homeX;
  f.y = f.homeY;
  w.events.push({ t: 'flag', team: f.team, action: 'return', by });
}

function dropFlag(w: World, f: Flag): void {
  const carrier = w.planes.find((p) => p.id === f.carrier);
  if (carrier) {
    f.x = carrier.x;
    f.y = carrier.y;
  }
  // A flag dropped inside a rock or outside the arena goes straight home.
  const { arenaW, arenaH } = w.config;
  const by = f.carrier;
  f.carrier = null;
  if (insideObstacle(w.obstacles, f.x, f.y, 10) || f.x < 0 || f.y < 0 || f.x > arenaW || f.y > arenaH) {
    returnFlag(w, f, null);
    return;
  }
  f.droppedAt = w.time;
  w.events.push({ t: 'flag', team: f.team, action: 'drop', by });
}

function stepFlags(w: World): void {
  if (w.config.mode !== 'ctf') return;
  for (const f of w.flags) {
    if (f.carrier) {
      const c = w.planes.find((p) => p.id === f.carrier);
      if (!c || !c.alive) {
        dropFlag(w, f);
        continue;
      }
      f.x = c.x;
      f.y = c.y;
      // Capture: carrier reaches their own base while their own flag is home.
      const own = w.flags.find((g) => g.team === c.team)!;
      if (flagAtHome(own) && dist2(c.x, c.y, own.homeX, own.homeY) < (FLAG_RADIUS + 20) ** 2) {
        c.caps++;
        w.teamScores[c.team as 0 | 1]++;
        w.events.push({ t: 'flag', team: f.team, action: 'capture', by: c.id });
        f.carrier = null;
        f.droppedAt = null;
        f.x = f.homeX;
        f.y = f.homeY;
      }
      continue;
    }
    if (f.droppedAt !== null && w.time - f.droppedAt > FLAG_RETURN_TIME) {
      returnFlag(w, f, null);
      continue;
    }
    for (const p of w.planes) {
      if (!p.alive) continue;
      const r = FLAG_RADIUS + PLANES[p.type].radius;
      if (dist2(p.x, p.y, f.x, f.y) > r * r) continue;
      if (p.team !== f.team) {
        // Don't let one plane carry both flags.
        if (w.flags.some((g) => g.carrier === p.id)) continue;
        f.carrier = p.id;
        f.droppedAt = null;
        w.events.push({ t: 'flag', team: f.team, action: 'take', by: p.id });
        break;
      } else if (f.droppedAt !== null) {
        returnFlag(w, f, p.id);
        break;
      }
    }
  }
}

function checkEnd(w: World): void {
  if (w.ended) return;
  const { mode, killLimit, captureLimit, timeLimit } = w.config;
  let over = w.time >= timeLimit;
  if (mode === 'tdm') {
    if (w.teamScores[0] >= killLimit || w.teamScores[1] >= killLimit) over = true;
  } else if (mode === 'ctf') {
    if (w.teamScores[0] >= captureLimit || w.teamScores[1] >= captureLimit) over = true;
  } else if (mode === 'kh') {
    if (w.planes.some((p) => p.caps >= captureLimit)) over = true;
  } else if (mode === 'escort') {
    const vip = w.planes.find((p) => p.id === w.vipId);
    if (!vip || !vip.alive) over = true;
    else if (w.time >= timeLimit) { over = true; w.winnerTeam = 0; }
  } else if (w.planes.some((p) => p.kills >= killLimit)) {
    over = true;
  }
  if (!over) return;
  w.ended = true;
  if (mode === 'escort') {
    const vip = w.planes.find((p) => p.id === w.vipId);
    w.winnerTeam = (!vip || !vip.alive) ? 1 : 0;
  } else if (isTeamMode(mode)) {
    const [a, b] = w.teamScores;
    w.winnerTeam = a === b ? null : a > b ? 0 : 1;
  } else {
    const sorted = standings(w);
    const top = sorted[0];
    const tie = mode === 'kh'
      ? (sorted[1] && Math.abs(sorted[1].caps - (top?.caps ?? 0)) < 0.01)
      : (sorted[1] && sorted[1].kills === top?.kills && sorted[1].deaths === top.deaths);
    w.winner = top && !tie ? top.id : null;
  }
  w.events.push({ t: 'end', winner: w.winner, winnerTeam: w.winnerTeam });
}

/** Respawns a bird at a new random edge/location after being shot down or colliding. */
function respawnBird(w: World, b: Bird): void {
  const { arenaW, arenaH } = w.config;
  const edge = rnd(w);
  const angle = rnd(w) * Math.PI * 2;
  const spd = 55 + rnd(w) * 35;
  b.x = edge < 0.5 ? (edge < 0.25 ? 80 : arenaW - 80) : 80 + rnd(w) * Math.max(200, arenaW - 160);
  b.y = edge >= 0.5 ? (edge < 0.75 ? 80 : arenaH - 80) : 80 + rnd(w) * Math.max(200, arenaH - 160);
  b.vx = Math.cos(angle) * spd;
  b.vy = Math.sin(angle) * spd;
}

function stepBirds(w: World, dt: number): void {
  if (!w.birds?.length) return;
  const { arenaW, arenaH } = w.config;
  for (const b of w.birds) {
    // Gentle skyward gliding curve
    const sway = Math.sin(w.time * 1.4 + b.flapPhase) * 0.35 * dt;
    const c = Math.cos(sway);
    const s = Math.sin(sway);
    const nvx = b.vx * c - b.vy * s;
    const nvy = b.vx * s + b.vy * c;
    b.vx = nvx;
    b.vy = nvy;
    b.x += b.vx * dt;
    b.y += b.vy * dt;

    if (b.x < 60) { b.x = 60; b.vx = Math.abs(b.vx); }
    else if (b.x > arenaW - 60) { b.x = arenaW - 60; b.vx = -Math.abs(b.vx); }
    if (b.y < 60) { b.y = 60; b.vy = Math.abs(b.vy); }
    else if (b.y > arenaH - 60) { b.y = arenaH - 60; b.vy = -Math.abs(b.vy); }

    for (const p of w.planes) {
      if (!p.alive || p.landing || isOnRunway(p, getRunway(w.config, w.time), 24)) continue;
      const st = PLANES[p.type];
      const hitR = st.radius + b.size * 0.65;
      if (dist2(p.x, p.y, b.x, b.y) <= hitR * hitR) {
        // Blast a fire + slow down the plane
        w.events.push({ t: 'explode', x: b.x, y: b.y, big: false });
        w.events.push({ t: 'hit', x: b.x, y: b.y, dmg: 8, victim: p.id });
        p.birdSlowUntil = w.time + 2.2;
        p.speed = Math.max(st.minSpeed * 0.52, p.speed * 0.55);
        p.hitFlashUntil = w.time + 0.18;
        if (w.time >= p.shieldUntil) {
          damage(w, p, 8, null, 'crash');
        }
        // Respawn bird elsewhere in the sky
        respawnBird(w, b);
        break;
      }
    }
  }
}

function destroyStructure(w: World, st: MapStructure, attackerId: string | null): void {
  st.hp = 0;
  st.respawnAt = w.time + 32;
  w.events.push({ t: 'explode', x: st.x, y: st.y, big: true, ground: true });

  const lootMap: Record<StructureKind, PickupKind> = {
    aa_bunker: 'repair',
    fuel_silo: 'boost',
    radar_tower: 'shield',
    oil_rig: 'weapon',
    cruiser_sam: 'missiles',
  };
  if (w.pickups.length < MAX_PICKUPS + 4) {
    w.pickups.push({ id: w.nextId++, kind: lootMap[st.kind], x: st.x, y: st.y });
  }

  const attacker = attackerId ? w.planes.find((p) => p.id === attackerId) : undefined;
  const coinReward = st.kind === 'oil_rig' || st.kind === 'cruiser_sam' ? 5 : st.kind === 'aa_bunker' ? 3 : 4;
  const titleMap: Record<StructureKind, string> = {
    aa_bunker: 'BUNKER BUSTED!',
    fuel_silo: 'SILO CHAIN BLAST!',
    radar_tower: 'RADAR KNOCKED OUT!',
    oil_rig: 'OIL RIG DESTROYED!',
    cruiser_sam: 'CRUISER SUNK!',
  };
  if (attacker) {
    attacker.structureBonus = (attacker.structureBonus ?? 0) + coinReward;
    w.events.push({
      t: 'accolade',
      id: attacker.id,
      title: titleMap[st.kind],
      subtitle: `+${coinReward} Coins · ${lootMap[st.kind].toUpperCase()} Drop`,
      color: '#ffd23f',
    });
  }

  // Chain-reaction blast for fuel silos and oil rigs
  if (st.kind === 'fuel_silo' || st.kind === 'oil_rig') {
    const blastR = st.kind === 'fuel_silo' ? 230 : 210;
    for (const p of w.planes) {
      if (!p.alive) continue;
      if (dist2(p.x, p.y, st.x, st.y) <= blastR * blastR) {
        damage(w, p, 24, attackerId, 'crash');
        w.events.push({ t: 'hit', x: p.x, y: p.y, dmg: 24, victim: p.id, attacker: attackerId ?? undefined });
      }
    }
    if (w.structures) {
      for (const other of w.structures) {
        if (other !== st && other.hp > 0 && dist2(other.x, other.y, st.x, st.y) <= blastR * blastR) {
          other.hp -= 60;
          if (other.hp <= 0) destroyStructure(w, other, attackerId);
        }
      }
    }
  } else if (st.kind === 'radar_tower') {
    // Radar tower collapse emits a localized EMP shockwave
    for (const p of w.planes) {
      if (!p.alive || p.id === attackerId) continue;
      if (dist2(p.x, p.y, st.x, st.y) <= 260 * 260) {
        p.stunUntil = Math.max(p.stunUntil ?? 0, w.time + 1.3);
      }
    }
  }
}

function stepStructures(w: World, dt: number): void {
  if (!w.structures?.length) return;
  const { arenaW } = w.config;
  for (const st of w.structures) {
    if (st.hp <= 0) {
      if (w.time >= st.respawnAt) {
        st.hp = st.maxHp;
        st.fireCd = 2.0;
      }
      continue;
    }

    // Patrol cruising for warships
    if (st.vx || st.vy) {
      st.x += (st.vx ?? 0) * dt;
      st.y += (st.vy ?? 0) * dt;
      if (st.x < arenaW * 0.14) { st.x = arenaW * 0.14; st.vx = Math.abs(st.vx ?? 28); }
      else if (st.x > arenaW * 0.86) { st.x = arenaW * 0.86; st.vx = -Math.abs(st.vx ?? 28); }
      st.angle = Math.atan2(st.vy ?? 0, st.vx ?? 1);
    }

    // AA Bunker & Cruiser defense fire (dodgeable slow flak / warning SAM)
    if (st.kind === 'aa_bunker' || st.kind === 'cruiser_sam') {
      st.fireCd -= dt;
      if (st.fireCd <= 0) {
        let nearest: Plane | null = null;
        let bestD2 = st.kind === 'cruiser_sam' ? 620 * 620 : 600 * 600;
        for (const p of w.planes) {
          if (!p.alive || p.inCloud || w.time < p.flareUntil || w.time < p.spawnProtectUntil) continue;
          const d2 = dist2(p.x, p.y, st.x, st.y);
          if (d2 < bestD2) {
            bestD2 = d2;
            nearest = p;
          }
        }
        if (nearest) {
          const aim = Math.atan2(nearest.y - st.y, nearest.x - st.x);
          st.angle = aim;
          if (st.kind === 'cruiser_sam') {
            st.fireCd = 3.6;
            w.missiles.push({
              id: w.nextId++,
              owner: 'env',
              team: -2,
              x: st.x + Math.cos(aim) * (st.r + 6),
              y: st.y + Math.sin(aim) * (st.r + 6),
              angle: aim,
              speed: 300,
              target: nearest.id,
              life: 2.2,
            });
          } else {
            st.fireCd = 2.6;
            for (const off of [-0.08, 0.08]) {
              const a = aim + off;
              w.bullets.push({
                id: w.nextId++,
                owner: 'env',
                team: -2,
                x: st.x + Math.cos(a) * (st.r + 4),
                y: st.y + Math.sin(a) * (st.r + 4),
                vx: Math.cos(a) * 310,
                vy: Math.sin(a) * 310,
                life: 1.6,
                dmg: 6,
                flak: true,
              });
            }
          }
        } else {
          st.fireCd = 0.6;
        }
      }
    }
  }
}

/**
 * Rankine-Burgers vortex wind vector at (x, y) inside a cyclone/tornado hazard.
 * Tangential swirl peaks sharply near the eyewall (innerR * 1.15) and blends smoothly to zero at h.r;
 * outer bands pull inward while the tight core eye gently buffers against center singularity.
 */
export function cycloneWindAt(h: MapHazard, x: number, y: number): { vx: number; vy: number; factor: number } {
  const dx = x - h.x;
  const dy = y - h.y;
  const d2 = dx * dx + dy * dy;
  if (d2 >= h.r * h.r) return { vx: 0, vy: 0, factor: 0 };
  const d = Math.max(1, Math.sqrt(d2));
  const eyeR = Math.max(1, h.innerR * 1.15);
  const swirlDir = h.vx >= 0 ? 1 : -1;
  const rx = dx / d;
  const ry = dy / d;
  const tx = -ry * swirlDir;
  const ty = rx * swirlDir;

  let factor: number;
  if (d < eyeR) {
    factor = d / eyeR;
  } else {
    const outerDecay = Math.max(0, 1 - (d - eyeR) / Math.max(1, h.r - eyeR));
    factor = Math.min(1, (eyeR / d) * 0.55 + outerDecay * 0.45);
  }
  const edgeSmooth = Math.min(1, (h.r - d) / Math.max(1, h.r * 0.18));
  factor *= edgeSmooth;

  const tanSpd = 295 * factor;
  const coreWallR = h.innerR * 0.85;
  const radSpd = d >= coreWallR ? -88 * factor : 58 * (1 - d / coreWallR);

  return {
    vx: tx * tanSpd + rx * radSpd,
    vy: ty * tanSpd + ry * radSpd,
    factor,
  };
}

function stepHazards(w: World, dt: number): void {
  const hazards = getMapHazards(w.config, w.time);
  for (const h of hazards) {
    if (h.kind === 'cyclone') {
      for (const p of w.planes) {
        if (!p.alive || p.landing) continue;
        const wind = cycloneWindAt(h, p.x, p.y);
        if (wind.factor <= 0) continue;

        p.x += wind.vx * dt;
        p.y += wind.vy * dt;

        // Crosswind nose shear gently twists aircraft heading into the swirling flow
        const windAng = Math.atan2(wind.vy, wind.vx);
        const crossAngle = angleDiff(p.angle, windAng);
        const turnRate = PLANES[p.type].turnRate;
        const shearTorque = Math.sin(crossAngle) * wind.factor * Math.max(0.35, 1.12 - turnRate * 0.08);
        p.angle = wrapAngle(p.angle + shearTorque * dt);

        // Tailwind slingshot momentum & eyewall wing buffet turbulence
        const tailAlign = Math.cos(crossAngle);
        const stats = PLANES[p.type];
        const maxCap = stats.maxSpeed * Math.max(1.48, speedMult(w, p) * 1.12);
        p.speed = clamp(p.speed + tailAlign * wind.factor * 78 * dt, stats.minSpeed * 0.85, maxCap);
        const turb = Math.sin(w.time * 18 + (p.id.charCodeAt(0) || 1) * 1.7) * 0.28 * wind.factor;
        p.bank = clamp((p.bank ?? 0) + turb * dt * 8, -1, 1);
      }

      // Curve bullets & missiles flying through the tornado vortex
      for (const b of w.bullets) {
        const wind = cycloneWindAt(h, b.x, b.y);
        if (wind.factor <= 0) continue;
        b.vx += wind.vx * 1.85 * dt;
        b.vy += wind.vy * 1.85 * dt;
      }
      for (const m of w.missiles) {
        const wind = cycloneWindAt(h, m.x, m.y);
        if (wind.factor <= 0) continue;
        m.x += wind.vx * 0.65 * dt;
        m.y += wind.vy * 0.65 * dt;
        const windAng = Math.atan2(wind.vy, wind.vx);
        m.angle = wrapAngle(m.angle + Math.sin(angleDiff(m.angle, windAng)) * wind.factor * 1.15 * dt);
      }
      continue;
    }

    // Farmland thunderstorm tailwind & inner lightning strike
    for (const p of w.planes) {
      if (!p.alive || p.landing) continue;
      const dx = p.x - h.x;
      const dy = p.y - h.y;
      const d2 = dx * dx + dy * dy;
      if (d2 > h.r * h.r) continue;
      const d = Math.max(1, Math.sqrt(d2));
      p.x += h.vx * 0.45 * dt;
      p.y += h.vy * 0.45 * dt;
      if (h.striking && d <= h.innerR && w.time >= p.shieldUntil && w.time >= p.spawnProtectUntil && (w.tick % 6 === 0)) {
        damage(w, p, 5, null, 'zone');
        p.stunUntil = Math.max(p.stunUntil ?? 0, w.time + 0.55);
        w.events.push({ t: 'hit', x: p.x, y: p.y, dmg: 5, victim: p.id });
      }
    }
  }
}

/** Advance the world by one fixed tick. Mutates `w` in place. */
export function step(w: World, inputs: Record<string, Input | undefined>, dt = DT): void {
  if (w.ended) return;
  w.tick++;
  w.time += dt;
  for (const p of w.planes) stepPlane(w, p, inputs[p.id] ?? IDLE_INPUT, dt);
  stepHazards(w, dt);
  stepObstacles(w, dt);
  stepStructures(w, dt);
  stepKingOfHill(w, dt);
  stepEscort(w, dt);
  stepRamming(w, dt);
  stepProjectiles(w, dt);
  stepPickups(w);
  stepCrates(w, dt);
  stepBirds(w, dt);
  stepFlags(w);
  checkEnd(w);
  // Screen shake on explosions
  if (w.events.some((e) => e.t === 'explode')) {
    const big = w.events.some((e) => e.t === 'explode' && (e as any).big);
    w.shakeUntil = w.time + (big ? 0.35 : 0.18);
    w.shakeMag = big ? 12 : 6;
  }
}

/** Returns planes ordered for a scoreboard. */
export function standings(w: World): Plane[] {
  return [...w.planes].sort((a, b) => b.caps - a.caps || b.kills - a.kills || a.deaths - b.deaths);
}

export { wrapAngle };
