import { PlaneType, SpecialKind } from './types';

export interface PlaneStats {
  label: string;
  description: string;
  minSpeed: number; // px/s
  maxSpeed: number;
  accel: number; // px/s^2
  turnRate: number; // rad/s
  hp: number;
  radius: number;
  fireInterval: number; // s
  bulletSpeed: number;
  bulletDamage: number;
  bulletLife: number; // s
  missiles: number;
}

export const PLANES: Record<PlaneType, PlaneStats> = {
  interceptor: {
    label: 'Interceptor',
    description: 'Fast and agile, light armor',
    minSpeed: 125,
    maxSpeed: 280,
    accel: 220,
    turnRate: 3.4,
    hp: 70,
    radius: 16,
    fireInterval: 0.085,
    bulletSpeed: 590,
    bulletDamage: 6,
    bulletLife: 1.25,
    missiles: 4,
  },
  fighter: {
    label: 'Fighter',
    description: 'Balanced all-rounder',
    minSpeed: 105,
    maxSpeed: 240,
    accel: 180,
    turnRate: 2.9,
    hp: 100,
    radius: 18,
    fireInterval: 0.11,
    bulletSpeed: 540,
    bulletDamage: 8,
    bulletLife: 1.35,
    missiles: 6,
  },
  bomber: {
    label: 'Bomber',
    description: 'Slow tank, heavy guns',
    minSpeed: 90,
    maxSpeed: 195,
    accel: 130,
    turnRate: 2.2,
    hp: 160,
    radius: 22,
    fireInterval: 0.18,
    bulletSpeed: 480,
    bulletDamage: 15,
    bulletLife: 1.55,
    missiles: 8,
  },
  stealth: {
    label: 'Stealth',
    description: 'High velocity sniper, thermal cloak',
    minSpeed: 115,
    maxSpeed: 265,
    accel: 200,
    turnRate: 3.1,
    hp: 85,
    radius: 17,
    fireInterval: 0.12,
    bulletSpeed: 620,
    bulletDamage: 11,
    bulletLife: 1.35,
    missiles: 4,
  },
  gunship: {
    label: 'Gunship',
    description: 'Heavy armor, 30mm rotary gatling stream',
    minSpeed: 95,
    maxSpeed: 215,
    accel: 155,
    turnRate: 2.5,
    hp: 135,
    radius: 20,
    fireInterval: 0.065,
    bulletSpeed: 510,
    bulletDamage: 7,
    bulletLife: 1.4,
    missiles: 8,
  },
  striker: {
    label: 'Striker',
    description: 'Shark-nose assault jet with heavy wing ordnance & autocannon',
    minSpeed: 120,
    maxSpeed: 270,
    accel: 210,
    turnRate: 3.15,
    hp: 110,
    radius: 18,
    fireInterval: 0.095,
    bulletSpeed: 580,
    bulletDamage: 10,
    bulletLife: 1.35,
    missiles: 6,
  },
  phantom: {
    label: 'Phantom',
    description: 'Long-range twin-engine sniper with stealth cloak',
    minSpeed: 120,
    maxSpeed: 285,
    accel: 215,
    turnRate: 3.25,
    hp: 95,
    radius: 18,
    fireInterval: 0.11,
    bulletSpeed: 650,
    bulletDamage: 12,
    bulletLife: 1.45,
    missiles: 8,
  },
  valkyrie: {
    label: 'Valkyrie',
    description: 'Apex tri-wing superfighter with 10-missile rack',
    minSpeed: 130,
    maxSpeed: 295,
    accel: 235,
    turnRate: 3.45,
    hp: 125,
    radius: 19,
    fireInterval: 0.075,
    bulletSpeed: 620,
    bulletDamage: 9,
    bulletLife: 1.45,
    missiles: 10,
  },
};

export const PLANE_TYPES: PlaneType[] = [
  'fighter',
  'interceptor',
  'bomber',
  'stealth',
  'gunship',
  'striker',
  'phantom',
  'valkyrie',
];

export interface SpecialDef {
  kind: SpecialKind;
  label: string;
  description: string;
  cooldown: number; // seconds
}

/** Each plane has one special ability on its own button. */
export const SPECIALS: Record<PlaneType, SpecialDef> = {
  interceptor: { kind: 'dash', label: 'DASH', description: 'Afterburner burst of speed', cooldown: 7 },
  fighter: { kind: 'flare', label: 'FLARE', description: 'Shake off all missiles locked on you', cooldown: 10 },
  bomber: { kind: 'flak', label: 'FLAK', description: 'Blast bullets in every direction', cooldown: 9 },
  stealth: { kind: 'cloak', label: 'CLOAK', description: 'Thermal camo: breaks all locks & grants 3.5s shield', cooldown: 11 },
  gunship: { kind: 'overdrive', label: 'OVERDRIVE', description: 'Gatling surge: maximum fire-rate & boost for 4s', cooldown: 10 },
  striker: { kind: 'dash', label: 'DASH', description: 'Twin-afterburner supersonic surge', cooldown: 6.5 },
  phantom: { kind: 'cloak', label: 'CLOAK', description: 'Active stealth shroud & missile lock break', cooldown: 10 },
  valkyrie: { kind: 'overdrive', label: 'OVERDRIVE', description: 'Apex overdrive: hyper fire-rate & boost', cooldown: 9 },
};
