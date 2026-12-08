export type PlaneType = 'interceptor' | 'fighter' | 'bomber' | 'stealth' | 'gunship' | 'striker' | 'phantom' | 'valkyrie';
export type GameMode = 'ffa' | 'tdm' | 'ctf' | 'kh' | 'escort';
export type PickupKind = 'repair' | 'shield' | 'missiles' | 'boost' | 'weapon';
export type MapId = 'farmland' | 'ocean';
export type StructureKind = 'aa_bunker' | 'fuel_silo' | 'radar_tower' | 'oil_rig' | 'cruiser_sam';
export type SpecialKind = 'dash' | 'flare' | 'flak' | 'cloak' | 'overdrive';
export type Weapon = 'gun' | 'missile' | 'zone' | 'crash' | 'flak';

/** Player intent for one tick. `aim` is the desired heading in radians, or null to keep flying straight. */
export interface Input {
  aim: number | null;
  throttle: number; // 0..1 (0 = min speed, 1 = max speed)
  fire: boolean;
  missile: boolean;
  special: boolean;
  afterburner?: boolean;
  roll?: boolean;
}

export const IDLE_INPUT: Input = { aim: null, throttle: 0.5, fire: false, missile: false, special: false };

export interface Plane {
  id: string;
  name: string;
  team: number; // 0 or 1 in team modes, -1 in FFA
  type: PlaneType;
  isBot: boolean;
  x: number;
  y: number;
  angle: number;
  speed: number;
  vx: number;
  vy: number;
  bank: number;
  hp: number;
  alive: boolean;
  respawnAt: number; // world time when the plane respawns (if dead)
  fireCd: number;
  missileCd: number;
  missiles: number;
  specialCd: number;
  shieldUntil: number;
  boostUntil: number;
  dashUntil: number;
  flareUntil: number;
  spawnProtectUntil: number;
  hitFlashUntil: number;
  outOfBoundsTime: number;
  inCloud: boolean;
  kills: number;
  deaths: number;
  caps: number; // flag captures (CTF)
  /** Escort VIP flag. */
  vip?: boolean;
  streak: number; // current killstreak without dying
  lastKillTime: number; // world time of last kill (for multi-kills)
  multiKills: number; // rapid kills count within window
  perk?: { kind: AirDropPerk; until: number };
  /** Gunship OVERDRIVE special (independent of air-drop perks). */
  overdriveUntil?: number;
  /** In-match stackable cannon upgrade level (1..4). Resets on death. */
  weaponLevel?: number;
  /** World time until bird-strike engine slowdown expires. */
  birdSlowUntil?: number;
  /** EMP stun expiry. */
  stunUntil?: number;
  /** Railgun piercing shots expiry. */
  railgunUntil?: number;
  /** Flare charges (consumable). */
  flares?: number;
  /** Gun heat (0..1). Overheats at 1, must cool to fire. */
  heat?: number;
  /** Critical hit: turning impaired until this time. */
  critTurnUntil?: number;
  /** Critical hit: speed impaired until this time. */
  critSpeedUntil?: number;
  /** Rechargeable afterburner fuel (0..100). */
  afterburner?: number;
  afterburnerActive?: boolean;
  /** Evasive barrel roll state & cooldown. */
  rollUntil?: number;
  rollCd?: number;
  rollDir?: number;
  /** Bonus coins earned from destroying map structures during this match. */
  structureBonus?: number;
  /** Landing track rearm progress (seconds) and whether actively landing. */
  rearmProgress?: number;
  landing?: boolean;
  /** Adaptive AI clone / Nemesis flag (1-2 elite bots per match that learn the player's style). */
  nemesis?: boolean;
}

export interface RunwayDef {
  x: number;
  y: number;
  length: number;
  width: number;
  angle: number;
}

export type AirDropPerk = 'twin_vulcan' | 'energy_shield' | 'cluster_missile' | 'overdrive' | 'emp' | 'cluster_bomb' | 'railgun';

export interface SupplyCrate {
  id: number;
  x: number;
  y: number;
  perk: AirDropPerk;
  descentY: number;
  landed: boolean;
  beaconPhase: number;
  life: number;
}

export interface Bullet {
  id: number;
  owner: string;
  team: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  dmg: number;
  flak?: boolean;
  pierce?: number;
  hitIds?: number[];
}

export interface Missile {
  id: number;
  owner: string;
  team: number;
  x: number;
  y: number;
  angle: number;
  speed: number;
  target: string | null;
  life: number;
  lostLock?: boolean;
  /** Time until which a lost lock cannot be re-acquired (breathing room after an evade). */
  lostLockUntil?: number;
  /** True once the missile has performed its single return pass after a miss. */
  returned?: boolean;
}

export interface Pickup {
  id: number;
  kind: PickupKind;
  x: number;
  y: number;
}

export interface MapStructure {
  id: number;
  kind: StructureKind;
  x: number;
  y: number;
  r: number;
  hp: number;
  maxHp: number;
  fireCd: number;
  respawnAt: number;
  vx?: number;
  vy?: number;
  angle?: number;
}

export interface Obstacle {
  x: number;
  y: number;
  r: number;
  hp?: number;
  maxHp?: number;
  vx?: number;
  vy?: number;
}

export interface Cloud {
  x: number;
  y: number;
  r: number;
}

export interface Bird {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  flapPhase: number;
  size: number;
}

export interface Flag {
  team: number;
  x: number;
  y: number;
  homeX: number;
  homeY: number;
  carrier: string | null;
  droppedAt: number | null; // world time it was dropped, null if home or carried
}

export type FlagAction = 'take' | 'drop' | 'return' | 'capture';

export type GameEvent =
  | { t: 'kill'; killer: string | null; victim: string; weapon: Weapon }
  | { t: 'explode'; x: number; y: number; big: boolean; ground?: boolean }
  | { t: 'hit'; x: number; y: number; dmg?: number; victim?: string; attacker?: string; shielded?: boolean; dirX?: number; dirY?: number }
  | { t: 'pickup'; id: string; kind: PickupKind }
  | { t: 'special'; id: string; kind: SpecialKind; x: number; y: number }
  | { t: 'flag'; team: number; action: FlagAction; by: string | null }
  | { t: 'accolade'; id: string; title: string; subtitle?: string; color?: string; sound?: 'streak' | 'ace' | 'shutdown' }
  | { t: 'pickup_crate'; id: string; perk: AirDropPerk; x: number; y: number }
  | { t: 'end'; winner: string | null; winnerTeam: number | null };

export type BotDifficulty = 'easy' | 'medium' | 'hard' | 'elite';

export interface MatchConfig {
  mode: GameMode;
  map: MapId;
  timeLimit: number; // seconds
  killLimit: number;
  captureLimit: number;
  arenaW: number;
  arenaH: number;
  botDifficulty?: BotDifficulty;
}

export interface World {
  tick: number;
  time: number;
  config: MatchConfig;
  planes: Plane[];
  bullets: Bullet[];
  missiles: Missile[];
  pickups: Pickup[];
  crates: SupplyCrate[];
  flags: Flag[];
  obstacles: Obstacle[];
  structures?: MapStructure[];
  clouds: Cloud[];
  birds: Bird[];
  nextId: number;
  vipId: string | null;
  nextPickupAt: number;
  nextCrateAt: number;
  seed: number;
  ended: boolean;
  winner: string | null;
  winnerTeam: number | null;
  teamScores: [number, number];
  /** Events produced during the most recent step(s); consumers drain this. */
  events: GameEvent[];
  /** Screen-shake expiry time (visual). */
  shakeUntil?: number;
  shakeMag?: number;
}

export interface PlayerSlot {
  id: string;
  name: string;
  team: number;
  type: PlaneType;
  isBot: boolean;
  nemesis?: boolean;
}

export const isTeamMode = (m: GameMode) => m === 'tdm' || m === 'ctf' || m === 'escort';
