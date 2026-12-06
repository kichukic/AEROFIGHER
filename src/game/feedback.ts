import { Vibration } from 'react-native';
import { angleDiff } from '../sim/math';
import { PLANES } from '../sim/planes';
import { GameEvent, Input, PlaneType } from '../sim/types';
import { findLockTarget } from '../sim/world';
import { playSfx, setBgmVolume, Sfx } from './audio';
import { GameSession } from './session';

function gunSfxFor(type: PlaneType): Sfx {
  if (type === 'interceptor' || type === 'stealth' || type === 'phantom') return 'shoot_laser';
  if (type === 'bomber' || type === 'gunship' || type === 'striker') return 'shoot_heavy';
  return 'shoot';
}

export interface FeedbackSettings {
  sound: boolean;
  vibration: boolean;
}

const HEAR_RANGE = 1100;

/** Turns game state + events into sounds and vibration for the local player. */
export class Feedback {
  private lastHp = -1;
  private lastMissiles = -1;
  private lastLockTarget: string | null = null;
  private shootCd = 0;
  private warnCd = 0;
  private vibCd = 0;
  private chatterCd = 8;
  private passbyCd = 0;

  constructor(private session: GameSession, private settings: FeedbackSettings) {}

  private vib(ms: number) {
    if (!this.settings.vibration || this.vibCd > 0) return;
    this.vibCd = 0.12;
    Vibration.vibrate(ms);
  }

  private sfx(name: Parameters<typeof playSfx>[0], vol = 1) {
    if (this.settings.sound) playSfx(name, vol);
  }

  update(dt: number, events: GameEvent[], input: Input, cam: { x: number; y: number }) {
    const w = this.session.world;
    const myId = this.session.myId;
    const me = w.planes.find((p) => p.id === myId);
    this.shootCd -= dt;
    this.warnCd -= dt;
    this.vibCd -= dt;
    this.chatterCd -= dt;
    this.passbyCd -= dt;
    const fade = (x: number, y: number) => Math.max(0, 1 - Math.hypot(x - cam.x, y - cam.y) / HEAR_RANGE);

    for (const e of events) {
      switch (e.t) {
        case 'explode':
          this.sfx('explode', (e.big ? 1 : 0.6) * fade(e.x, e.y));
          if (e.ground) {
            const pFade = fade(e.x, e.y);
            if (pFade > 0.2) this.vib(Math.round(85 * pFade));
          }
          break;
        case 'hit':
          if (me && Math.hypot(e.x - me.x, e.y - me.y) < 60) {
            this.sfx('hit', 0.8);
          } else if (e.attacker === myId && e.victim && e.victim !== myId) {
            this.sfx('hit', 0.42);
          }
          break;
        case 'pickup':
          if (e.id === myId) this.sfx('pickup', 0.8);
          break;
        case 'pickup_crate':
          if (e.id === myId) {
            this.sfx('pickup', 1.0);
            this.vib(160);
          }
          break;
        case 'accolade':
          if (e.id === myId) {
            this.sfx('special', 0.9);
            this.vib(120);
          }
          break;
        case 'special':
          this.sfx('special', e.id === myId ? 0.8 : 0.6 * fade(e.x, e.y));
          break;
        case 'flag':
          this.sfx(e.action === 'capture' ? 'capture' : 'flag', 0.9);
          if (e.by === myId && (e.action === 'take' || e.action === 'capture')) this.vib(e.action === 'capture' ? 300 : 120);
          break;
        case 'kill':
          if (e.victim === myId) {
            this.vibCd = 0;
            this.vib(450);
          } else if (e.killer === myId) {
            this.sfx('kill', 0.9);
            this.vib(75);
          }
          break;
      }
    }

    if (!me || !me.alive) {
      this.lastHp = -1;
      this.lastMissiles = -1;
      this.lastLockTarget = null;
      return;
    }

    // Took damage → short buzz.
    if (this.lastHp >= 0 && me.hp < this.lastHp - 0.5) this.vib(35);
    this.lastHp = me.hp;

    // Missile launched by me.
    if (this.lastMissiles >= 0 && me.missiles < this.lastMissiles) this.sfx('missile', 0.85);
    this.lastMissiles = me.missiles;

    // Radar missile lock acquired chime.
    const lockId = me.missiles > 0 ? findLockTarget(w, me) : null;
    if (lockId && lockId !== this.lastLockTarget) {
      this.sfx('lock', 0.55);
    }
    this.lastLockTarget = lockId;

    // Own gunfire (manual or auto-fire), scaled to aircraft fire interval & weapon type.
    const isFiring = input.fire || this.session.getInput().fire;
    if (isFiring && this.shootCd <= 0) {
      this.shootCd = Math.max(0.08, PLANES[me.type].fireInterval);
      this.sfx(gunSfxFor(me.type), 0.34);
    }

    // Incoming missile warning: escalating urgent chirp cadence as enemy missile closes in.
    if (this.warnCd <= 0) {
      let closestThreat = Infinity;
      for (const m of w.missiles) {
        if (m.owner === myId) continue;
        const d = Math.hypot(m.x - me.x, m.y - me.y);
        if (d > 700 || d < 1) continue;
        const toMe = Math.atan2(me.y - m.y, me.x - m.x);
        if (m.target === myId || Math.abs(angleDiff(m.angle, toMe)) < 0.65) {
          if (d < closestThreat) closestThreat = d;
        }
      }
      if (closestThreat < Infinity) {
        const proximity = 1 - Math.min(1, closestThreat / 700);
        this.sfx('warn', 0.5 + 0.4 * proximity);
        this.warnCd = Math.max(0.16, 0.48 - 0.32 * proximity);
      }
    }

    // Occasional radio chatter
    if (this.chatterCd <= 0 && this.settings.sound) {
      const chatterSounds: Sfx[] = ['lock', 'special', 'pickup'];
      const snd = chatterSounds[Math.floor(Math.random() * chatterSounds.length)];
      this.sfx(snd, 0.18);
      this.chatterCd = 12 + Math.random() * 10;
    }

    // Doppler pass-by: enemy missile sweeping past the player
    if (this.passbyCd <= 0 && this.settings.sound) {
      for (const m of w.missiles) {
        if (m.owner === myId) continue;
        const plane = w.planes.find((pp) => pp.id === m.owner);
        if (plane && (me.team >= 0 && plane.team === me.team)) continue;
        const d = Math.hypot(m.x - me.x, m.y - me.y);
        if (d > 260 || d < 40) continue;
        const toMe = Math.atan2(me.y - m.y, me.x - m.x);
        const perp = Math.abs(Math.abs(angleDiff(m.angle, toMe)) - Math.PI / 2);
        if (perp < 0.5) {
          const vol = Math.max(0.25, 1 - d / 260);
          this.sfx('missile', vol * 0.55);
          this.passbyCd = 0.6;
          break;
        }
      }
    }

    // Dynamic BGM intensity based on nearby combat
    if (this.settings.sound) {
      const enemies = w.planes.filter((o) => o.alive && o.id !== myId && (me.team < 0 || o.team !== me.team));
      let nearest = Infinity;
      for (const o of enemies) nearest = Math.min(nearest, Math.hypot(o.x - me.x, o.y - me.y));
      const proximity = nearest === Infinity ? 0 : Math.max(0, 1 - nearest / 900);
      const vol = 0.18 + 0.28 * proximity + (isFiring ? 0.08 : 0);
      setBgmVolume(vol);
    }
  }
}
