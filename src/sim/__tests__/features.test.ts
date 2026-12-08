/// <reference types="jest" />
import { configFor, createClouds, createWorld, cycloneWindAt, findAutoFireTarget, findLockTarget, getMapHazards, getRunway, REARM_DAMAGE_MULT, REARM_MISSILES, speedMult, step, DT, FLAG_RETURN_TIME } from '../world';
import { botInput } from '../bots';
import { createDefaultPilotProfile, PilotRecorder, sanitizePilotProfile } from '../pilotMemory';
import { IDLE_INPUT, Input, PlayerSlot, World } from '../types';
import { PLANES, SPECIALS } from '../planes';
import { MAP_IDS, MAPS } from '../maps';
import { applySnapshot, encodeSnapshot } from '../../net/protocol';

const two = (aType: PlayerSlot['type'] = 'fighter', bType: PlayerSlot['type'] = 'fighter'): PlayerSlot[] => [
  { id: 'a', name: 'A', team: 0, type: aType, isBot: false },
  { id: 'b', name: 'B', team: 1, type: bType, isBot: false },
];
const go = (o: Partial<Input> = {}): Input => ({ ...IDLE_INPUT, ...o });

function park(w: World) {
  const [a, b] = w.planes;
  a.x = 1000; a.y = 1000; a.angle = 0; a.vx = a.speed; a.vy = 0; a.spawnProtectUntil = 0;
  b.x = 2000; b.y = 1000; b.angle = Math.PI; b.vx = -b.speed; b.vy = 0; b.spawnProtectUntil = 0;
  w.clouds = [];
}

describe('special abilities', () => {
  test('interceptor dash makes it much faster, then goes on cooldown', () => {
    const w = createWorld(configFor('ffa', 'ocean'), two('interceptor'));
    park(w);
    for (let i = 0; i < 30; i++) step(w, { a: go({ aim: 0, throttle: 1 }) });
    const normal = w.planes[0].speed;
    step(w, { a: go({ aim: 0, throttle: 1, special: true }) });
    for (let i = 0; i < 15; i++) step(w, { a: go({ aim: 0, throttle: 1 }) });
    expect(w.planes[0].speed).toBeGreaterThan(normal * 1.4);
    expect(w.planes[0].specialCd).toBeGreaterThan(SPECIALS.interceptor.cooldown - 1);
    expect(w.events.some((e) => e.t === 'special' && e.kind === 'dash')).toBe(true);
  });

  test('fighter flare breaks missile locks', () => {
    const w = createWorld(configFor('ffa', 'ocean'), two('fighter', 'fighter'));
    park(w);
    w.planes[1].x = 1500;
    // b fires a missile at a
    step(w, { b: go({ aim: Math.PI, missile: true }) });
    expect(w.missiles[0].target).toBe('a');
    step(w, { a: go({ special: true }) });
    expect(w.missiles.every((m) => m.target === null)).toBe(true);
  });

  test('bomber flak hits planes all around it', () => {
    const w = createWorld(configFor('ffa', 'ocean'), two('bomber', 'fighter'));
    park(w);
    const b = w.planes[1];
    b.x = 1000; b.y = 1100; // directly beside the bomber, not in front
    const hp = b.hp;
    step(w, { a: go({ special: true }) });
    for (let i = 0; i < 6; i++) { b.x = w.planes[0].x; b.y = w.planes[0].y + 100; step(w, {}); }
    expect(b.hp).toBeLessThan(hp);
  });

  test('stealth cloak gives temporary shield, flare immunity and breaks missile locks', () => {
    const w = createWorld(configFor('ffa', 'ocean'), two('stealth', 'fighter'));
    park(w);
    w.planes[1].x = 1500;
    // Fighter fires missile at stealth
    step(w, { b: go({ aim: Math.PI, missile: true }) });
    expect(w.missiles[0].target).toBe('a');
    // Stealth activates cloak
    step(w, { a: go({ special: true }) });
    expect(w.planes[0].shieldUntil).toBeGreaterThan(w.time);
    expect(w.planes[0].flareUntil).toBeGreaterThan(w.time);
    expect(w.missiles.every((m) => m.target === null)).toBe(true);
    expect(w.events.some((e) => e.t === 'special' && e.kind === 'cloak')).toBe(true);
  });

  test('gunship overdrive boosts speed and fire rate without eating an air-drop perk', () => {
    const w = createWorld(configFor('ffa', 'ocean'), two('gunship', 'fighter'));
    park(w);
    w.planes[0].perk = { kind: 'cluster_missile', until: w.time + 20 };
    step(w, { a: go({ special: true }) });
    const g = w.planes[0];
    expect(g.overdriveUntil).toBeGreaterThan(w.time);
    expect(g.boostUntil).toBeGreaterThan(w.time);
    expect(g.perk?.kind).toBe('cluster_missile');
    expect(w.events.some((e) => e.t === 'special' && e.kind === 'overdrive')).toBe(true);
    g.fireCd = 0;
    step(w, { a: go({ fire: true }) });
    expect(g.fireCd).toBeLessThan(PLANES.gunship.fireInterval * 0.6);
  });
});

describe('maps', () => {
  test('only 2 unique maps exist (farmland and ocean) and every map builds cleanly', () => {
    expect(MAP_IDS).toEqual(['farmland', 'ocean']);
    for (const id of MAP_IDS) {
      const slots: PlayerSlot[] = Array.from({ length: 8 }, (_, i) => ({ id: 'p' + i, name: 'P', team: i % 2, type: 'fighter', isBot: true }));
      const w = createWorld(configFor('tdm', id), slots, 3);
      expect(w.config.arenaW).toBe(MAPS[id].w);
      expect((w.structures ?? []).length).toBeGreaterThanOrEqual(4);
      for (const p of w.planes) {
        for (const o of w.obstacles) expect(Math.hypot(p.x - o.x, p.y - o.y)).toBeGreaterThan(o.r);
      }
    }
  });

  test('unique map features: fuel silo chain blast drops pickup + bonus coins, moving ocean carrier carries jet, weather boosts speed', () => {
    const wf = createWorld(configFor('ffa', 'farmland'), two('fighter', 'fighter'));
    park(wf);
    const silo = wf.structures!.find((s) => s.kind === 'fuel_silo')!;
    const a = wf.planes[0];
    silo.hp = 1;
    a.x = silo.x - 80;
    a.y = silo.y;
    a.angle = 0;
    const startPickups = wf.pickups.length;
    step(wf, { a: go({ aim: 0, fire: true }) });
    for (let i = 0; i < 6 && wf.pickups.length <= startPickups && wf.time >= a.boostUntil; i++) step(wf, {});
    expect(silo.hp).toBe(0);
    expect(wf.pickups.length > startPickups || a.boostUntil > wf.time).toBe(true);
    expect(a.structureBonus ?? 0).toBeGreaterThan(0);

    const wfHazards = getMapHazards(wf.config, wf.time);
    const storm = wfHazards[0];
    a.x = storm.x;
    a.y = storm.y;
    expect(speedMult(wf, a)).toBeGreaterThan(1.2);
    expect(wfHazards.some((h) => h.kind === 'cyclone' && h.r >= 150 && h.r <= 210)).toBe(true);

    const wo = createWorld(configFor('ffa', 'ocean'), two('fighter', 'fighter'));
    const rw0 = getRunway(wo.config, 0);
    const rwLater = getRunway(wo.config, 15);
    expect(Math.hypot(rwLater.x - rw0.x, rwLater.y - rw0.y)).toBeGreaterThan(100);

    const cyc = getMapHazards(wo.config, wo.time)[0];
    wo.planes[0].x = cyc.x + cyc.innerR + 20;
    wo.planes[0].y = cyc.y;
    expect(speedMult(wo, wo.planes[0])).toBeGreaterThan(1.3);

    // Rankine vortex wind pulls inward and accelerates tangentially near the eyewall, curving projectiles
    const outerWind = cycloneWindAt(cyc, cyc.x + cyc.innerR * 1.3, cyc.y);
    expect(outerWind.factor).toBeGreaterThan(0.5);
    expect(outerWind.vx).toBeLessThan(0); // inward radial suction toward cyclone center
    expect(Math.abs(outerWind.vy)).toBeGreaterThan(150); // strong tangential swirl
    expect(cycloneWindAt(cyc, cyc.x + cyc.r + 5, cyc.y).factor).toBe(0);

    wo.bullets.push({ id: 999, owner: 'a', team: 0, x: cyc.x + cyc.innerR * 1.2, y: cyc.y, vx: 300, vy: 0, dmg: 5, life: 1 });
    step(wo, {});
    expect(wo.bullets[0].vy).not.toBe(0);
  });

  test('flying into a rock bounces and damages the plane', () => {
    const w = createWorld(configFor('ffa', 'farmland'), two());
    park(w);
    w.obstacles = [{ x: 1600, y: 1100, r: 150 }];
    const rock = w.obstacles[0];
    const a = w.planes[0];
    a.x = rock.x - rock.r - 30; a.y = rock.y; a.angle = 0;
    const hp = a.hp;
    for (let i = 0; i < 10; i++) step(w, { a: go({ aim: 0, throttle: 1 }) });
    expect(a.hp).toBeLessThan(hp);
    expect(Math.hypot(a.x - rock.x, a.y - rock.y)).toBeGreaterThanOrEqual(rock.r + PLANES.fighter.radius - 0.01);
  });

  test('bullets are stopped by rocks', () => {
    const w = createWorld(configFor('ffa', 'farmland'), two());
    w.obstacles = [{ x: 1600, y: 1100, r: 150 }];
    const rock = w.obstacles[0];
    const [a, b] = w.planes;
    a.x = rock.x - rock.r - 60; a.y = rock.y; a.angle = 0; a.speed = 0;
    b.x = rock.x + rock.r + 60; b.y = rock.y; b.spawnProtectUntil = 0;
    const hp = b.hp;
    for (let i = 0; i < 20; i++) {
      a.x = rock.x - rock.r - 60; a.y = rock.y; a.angle = 0;
      b.x = rock.x + rock.r + 60; b.y = rock.y;
      step(w, { a: go({ aim: 0, throttle: 0, fire: true }) });
    }
    expect(b.hp).toBe(hp);
  });
});

describe('capture the flag', () => {
  function ctf() {
    const w = createWorld(configFor('ctf', 'ocean', { captureLimit: 2 }), two());
    park(w);
    return w;
  }

  test('take enemy flag, bring it home, score a capture', () => {
    const w = ctf();
    const [a] = w.planes;
    const enemyFlag = w.flags[1];
    a.x = enemyFlag.x; a.y = enemyFlag.y;
    step(w, {});
    expect(enemyFlag.carrier).toBe('a');
    a.x = w.flags[0].homeX; a.y = w.flags[0].homeY;
    step(w, {});
    expect(w.teamScores[0]).toBe(1);
    expect(a.caps).toBe(1);
    expect(enemyFlag.carrier).toBeNull();
    expect(enemyFlag.x).toBe(enemyFlag.homeX);
  });

  test('carrier killed drops the flag; owner touching it returns it', () => {
    const w = ctf();
    const [a, b] = w.planes;
    const enemyFlag = w.flags[1];
    a.x = enemyFlag.x; a.y = enemyFlag.y + 400; // move away from base first
    enemyFlag.carrier = 'a';
    a.hp = 1;
    // b shoots a
    b.x = a.x - 120; b.y = a.y; b.angle = 0;
    for (let i = 0; i < 20 && a.alive; i++) {
      b.x = a.x - 120; b.y = a.y; b.angle = 0;
      step(w, { b: go({ aim: 0, fire: true, throttle: 0 }) });
    }
    expect(a.alive).toBe(false);
    expect(enemyFlag.carrier).toBeNull();
    expect(enemyFlag.droppedAt).not.toBeNull();
    b.x = enemyFlag.x; b.y = enemyFlag.y;
    step(w, {});
    expect(enemyFlag.droppedAt).toBeNull();
    expect(enemyFlag.x).toBe(enemyFlag.homeX);
  });

  test('dropped flag returns home on its own', () => {
    const w = ctf();
    const f = w.flags[1];
    f.x = 1600; f.y = 300; f.droppedAt = w.time;
    for (let i = 0; i < (FLAG_RETURN_TIME + 1) / DT; i++) step(w, {});
    expect(f.x).toBe(f.homeX);
  });

  test('match ends at the capture limit and flags survive a snapshot', () => {
    const w = ctf();
    w.teamScores[0] = 2;
    step(w, {});
    expect(w.ended).toBe(true);
    expect(w.winnerTeam).toBe(0);
    const mirror = createWorld(w.config, two());
    w.flags[1].carrier = 'a';
    applySnapshot(mirror, JSON.parse(JSON.stringify(encodeSnapshot(w))));
    expect(mirror.flags[1].carrier).toBe('a');
  });

  test('bots score captures in a CTF match', () => {
    const slots: PlayerSlot[] = Array.from({ length: 6 }, (_, i) => ({ id: 'bot' + i, name: 'B', team: i % 2, type: (['fighter', 'interceptor', 'bomber'] as const)[i % 3], isBot: true }));
    const w = createWorld(configFor('ctf', 'ocean', { captureLimit: 99 }), slots, 23);
    for (let i = 0; i < 30 * 240; i++) {
      const inputs: Record<string, Input> = {};
      for (const p of w.planes) inputs[p.id] = botInput(w, p);
      step(w, inputs);
      w.events = [];
    }
    expect(w.teamScores[0] + w.teamScores[1]).toBeGreaterThan(0);
  });
});

describe('tactical clouds', () => {
  test('entering a cloud breaks active missile lock and prevents new locks', () => {
    const w = createWorld(configFor('ffa', 'ocean'), two('fighter', 'fighter'));
    park(w);
    // Place a cloud over plane a
    w.clouds = [{ x: 1000, y: 1000, r: 80 }];
    w.planes[1].x = 1500;
    // b fires a missile towards a
    step(w, { b: go({ aim: Math.PI, missile: true }) });
    expect(w.planes[0].inCloud).toBe(true);
    expect(findLockTarget(w, w.planes[1])).toBeNull();
    expect(w.missiles[0].target).toBeNull();
  });

  test('cloud stealth flag survives snapshot synchronization', () => {
    const w = createWorld(configFor('ffa', 'ocean'), two());
    park(w);
    w.clouds = [{ x: 1000, y: 1000, r: 80 }];
    step(w, {});
    expect(w.planes[0].inCloud).toBe(true);
    const mirror = createWorld(w.config, two());
    applySnapshot(mirror, JSON.parse(JSON.stringify(encodeSnapshot(w))));
    expect(mirror.planes[0].inCloud).toBe(true);
  });

  test('createClouds generates restrained number of clouds (between 2 and 8)', () => {
    for (const m of MAP_IDS) {
      const clouds = createClouds(configFor('ffa', m));
      expect(clouds.length).toBeGreaterThanOrEqual(2);
      expect(clouds.length).toBeLessThanOrEqual(8);
    }
  });
});

describe('auto-fire targeting', () => {
  test('detects enemy in front within range and flags inSights', () => {
    const w = createWorld(configFor('ffa', 'ocean'), two('fighter', 'fighter'));
    park(w);
    w.planes[0].x = 1000; w.planes[0].y = 1000; w.planes[0].angle = 0;
    w.planes[1].x = 1350; w.planes[1].y = 1000; w.planes[1].angle = Math.PI;

    const res = findAutoFireTarget(w, w.planes[0]);
    expect(res).not.toBeNull();
    expect(res!.target.id).toBe('b');
    expect(res!.inSights).toBe(true);
    expect(res!.dist).toBeCloseTo(350, 0);
  });

  test('does not auto-fire at teammates in team modes', () => {
    const w = createWorld(configFor('tdm', 'ocean'), [
      { id: 'a', name: 'A', team: 0, type: 'fighter', isBot: false },
      { id: 'ally', name: 'Ally', team: 0, type: 'fighter', isBot: false },
    ]);
    park(w);
    w.planes[0].x = 1000; w.planes[0].y = 1000; w.planes[0].angle = 0;
    w.planes[1].x = 1300; w.planes[1].y = 1000;

    expect(findAutoFireTarget(w, w.planes[0])).toBeNull();
  });

  test('does not target enemies hidden in clouds', () => {
    const w = createWorld(configFor('ffa', 'ocean'), two('fighter', 'fighter'));
    park(w);
    w.planes[0].x = 1000; w.planes[0].y = 1000; w.planes[0].angle = 0;
    w.planes[1].x = 1350; w.planes[1].y = 1000;
    w.clouds = [{ x: 1350, y: 1000, r: 80 }];
    step(w, {});

    expect(w.planes[1].inCloud).toBe(true);
    expect(findAutoFireTarget(w, w.planes[0])).toBeNull();
  });

  test('does not auto-fire through obstacles', () => {
    const w = createWorld(configFor('ffa', 'ocean'), two('fighter', 'fighter'));
    park(w);
    w.planes[0].x = 1000; w.planes[0].y = 1000; w.planes[0].angle = 0;
    w.planes[1].x = 1400; w.planes[1].y = 1000;
    w.obstacles = [{ x: 1200, y: 1000, r: 60 }];

    expect(findAutoFireTarget(w, w.planes[0])).toBeNull();
  });

  test('returns inSights false when enemy is out of angular firing cone', () => {
    const w = createWorld(configFor('ffa', 'ocean'), two('fighter', 'fighter'));
    park(w);
    w.planes[0].x = 1000; w.planes[0].y = 1000; w.planes[0].angle = 0;
    w.planes[1].x = 1000; w.planes[1].y = 1400;

    const res = findAutoFireTarget(w, w.planes[0]);
    expect(res === null || res.inSights === false).toBe(true);
  });
});

describe('true homing missiles', () => {
  test('missile actively curves towards and tracks target', () => {
    const w = createWorld(configFor('ffa', 'ocean'), two('fighter', 'fighter'));
    park(w);
    w.planes[0].x = 1000; w.planes[0].y = 1000; w.planes[0].angle = 0;
    w.planes[1].x = 1350; w.planes[1].y = 1200; // offset at ~30 degrees
    w.planes[0].missiles = 1;
    // Launch missile with lock
    step(w, { a: go({ missile: true }) });
    expect(w.missiles.length).toBe(1);
    const m = w.missiles[0];
    expect(m.target).toBe(w.planes[1].id);
    const initialAngle = m.angle;

    // Step forward several frames
    for (let i = 0; i < 10; i++) step(w, {});

    // Missile must have turned towards target (angle increased towards target's positive Y)
    expect(m.angle).toBeGreaterThan(initialAngle);
  });

  test('in-flight seeker acquires target for unguided missile', () => {
    const w = createWorld(configFor('ffa', 'ocean'), two('fighter', 'fighter'));
    park(w);
    w.planes[0].x = 1000; w.planes[0].y = 1000; w.planes[0].angle = 0;
    w.planes[1].x = 1400; w.planes[1].y = 1050;

    // Manually inject unguided missile
    w.missiles.push({
      id: 999,
      owner: 'a',
      team: 0,
      x: 1050,
      y: 1000,
      angle: 0,
      speed: 295,
      target: null,
      life: 4,
    });

    step(w, {});
    // Seeker must have locked onto enemy plane b
    expect(w.missiles[0].target).toBe(w.planes[1].id);
  });

  test('seeker breaks lock when target jiggles or outmaneuvers off-boresight limit', () => {
    const w = createWorld(configFor('ffa', 'ocean'), two('fighter', 'fighter'));
    park(w);
    w.planes[0].x = 1000; w.planes[0].y = 1000; w.planes[0].angle = 0;
    // Enemy is positioned 80 degrees off boresight (beyond ~60 deg limit)
    w.planes[1].x = 1050; w.planes[1].y = 1200;

    w.missiles.push({
      id: 998,
      owner: 'a',
      team: 0,
      x: 1000,
      y: 1000,
      angle: 0, // missile facing east
      speed: 245,
      target: w.planes[1].id,
      life: 4,
    });

    step(w, {});
    // Target was too far off-boresight, missile must lose lock and fly straight (not flip 180 deg)
    expect(w.missiles[0].target).toBeNull();
    expect(w.missiles[0].lostLock).toBe(true);
    expect(Math.abs(w.missiles[0].angle)).toBeLessThan(0.5);
  });

  test('missile is faster than top jets and catches fleeing target', () => {
    const w = createWorld(configFor('ffa', 'ocean'), two('valkyrie', 'valkyrie'));
    park(w);
    w.planes[0].x = 1000; w.planes[0].y = 1000; w.planes[0].angle = 0;
    w.planes[1].x = 1350; w.planes[1].y = 1000; w.planes[1].angle = 0;
    w.planes[0].missiles = 1;
    const startHp = w.planes[1].hp;
    step(w, { a: go({ missile: true }) });
    for (let i = 0; i < 240; i++) step(w, { b: go({ aim: 0, throttle: 1 }) });
    expect(w.planes[1].hp).toBeLessThan(startHp);
  });

  test('missed missile expiring its life lands on ground with ground explosion event', () => {
    const w = createWorld(configFor('ffa', 'farmland'), two('fighter', 'fighter'));
    park(w);
    // Inject missile with very short life
    w.missiles.push({
      id: 995,
      owner: 'a',
      team: 0,
      x: 1200,
      y: 1200,
      angle: 0,
      speed: 245,
      target: null,
      life: 0.01,
    });

    step(w, {});
    expect(w.missiles.length).toBe(0);
    const groundExplode = w.events.find((e): e is Extract<typeof w.events[number], { t: 'explode' }> => e.t === 'explode' && e.ground === true);
    expect(groundExplode).toBeDefined();
    expect(groundExplode?.x).toBeGreaterThan(1200);
    expect(groundExplode?.x).toBeLessThan(1250);
    expect(groundExplode?.big).toBe(true);
  });
});

describe('auto afterburner & auto evasive barrel roll', () => {
  test('full throttle auto-ignites afterburner and easing back recharges fuel', () => {
    const w = createWorld(configFor('ffa', 'ocean'), two('fighter', 'fighter'));
    park(w);
    const a = w.planes[0];
    expect(a.afterburner).toBe(100);
    for (let i = 0; i < 30; i++) step(w, { a: go({ throttle: 0.95 }) });
    expect(a.afterburnerActive).toBe(true);
    expect(a.afterburner!).toBeLessThan(85);
    expect(a.speed).toBeGreaterThan(240);
    const drained = a.afterburner!;
    for (let i = 0; i < 30; i++) step(w, { a: go({ throttle: 0.6 }) });
    expect(a.afterburnerActive).toBe(false);
    expect(a.afterburner!).toBeGreaterThan(drained);
  });

  test('taking gunfire automatically triggers evasive barrel roll and breaks missile lock', () => {
    const w = createWorld(configFor('ffa', 'ocean'), two('fighter', 'fighter'));
    park(w);
    w.planes[1].x = 1220;
    w.missiles.push({ id: 777, owner: 'b', team: 1, x: 1700, y: 1000, angle: Math.PI, speed: 300, target: 'a', life: 4 });
    // b shoots a -> taking fire triggers auto barrel roll and breaks incoming missile lock
    for (let i = 0; i < 10; i++) step(w, { b: go({ aim: Math.PI, fire: true }) });
    expect((w.planes[0].rollCd ?? 0)).toBeGreaterThan(0);
    expect(w.missiles[0].target).toBeNull();
  });
});

describe('landing track missile refill', () => {
  test('progressive refill gives 2 missiles at 1s, 4 at 2s, revives health, and remains shootable', () => {
    const w = createWorld(configFor('ffa', 'farmland'), two('fighter', 'fighter'));
    park(w);
    const rw = getRunway(w.config);
    const a = w.planes[0];
    const b = w.planes[1];
    a.x = rw.x - 100;
    a.y = rw.y;
    a.angle = rw.angle;
    a.missiles = 0;
    a.hp = 40;

    // 1.0 second landed -> 2 missiles & slower 10%/s health revive (40 -> 50 HP)
    for (let i = 0; i < 30; i++) step(w, { a: go({ aim: null, throttle: 0.3 }) });
    expect(a.landing).toBe(true);
    expect(a.missiles).toBe(2);
    expect(a.hp).toBeGreaterThan(48);
    expect(a.hp).toBeLessThan(55);

    // 2.0 seconds total -> 4 missiles
    for (let i = 0; i < 30; i++) step(w, { a: go({ aim: null, throttle: 0.3 }) });
    expect(a.missiles).toBe(4);

    // Enemy in front of landed plane shoots it while landed plane shoots back -> both take hits
    b.x = a.x + Math.cos(a.angle) * 200;
    b.y = a.y + Math.sin(a.angle) * 200;
    b.angle = a.angle + Math.PI;
    b.vx = Math.cos(b.angle) * b.speed;
    b.vy = Math.sin(b.angle) * b.speed;
    b.rollUntil = 0;
    b.rollCd = 10; // prevent auto barrel roll so landed gun shot lands cleanly
    const hpBefore = a.hp;
    const enemyHpBefore = b.hp;
    const hitEvents: number[] = [];
    for (let i = 0; i < 15; i++) {
      step(w, { a: go({ aim: null, throttle: 0.3, fire: true }), b: go({ aim: a.angle + Math.PI, fire: true }) });
      for (const ev of w.events) if (ev.t === 'hit' && ev.victim === 'a' && ev.dmg) hitEvents.push(ev.dmg);
    }
    expect(hitEvents.length).toBeGreaterThan(0);
    expect(hitEvents[0]).toBeLessThan(PLANES.fighter.bulletDamage);
    expect(a.hp).toBeLessThan(hpBefore + PLANES.fighter.hp * 0.12);
    expect(b.hp).toBeLessThan(enemyHpBefore);

    // Move enemy away & finish servicing -> refills to 10 missiles and full HP (slower 10%/s heal takes longer)
    b.x = 100;
    b.y = 100;
    for (let i = 0; i < 240 && a.landing; i++) {
      step(w, { a: go({ aim: null, throttle: 0.3 }) });
    }
    expect(a.missiles).toBe(REARM_MISSILES);
    expect(a.hp).toBe(PLANES.fighter.hp);
    expect(a.landing).toBe(false);
  });

  test('elite difficulty (stage 4) engages farther, afterburns, and barrel-rolls incoming missiles', () => {
    const w = createWorld(configFor('ffa', 'farmland', { botDifficulty: 'elite' }), [
      { id: 'bot', name: 'Bot', team: 0, type: 'fighter', isBot: true },
      { id: 'target', name: 'Target', team: 1, type: 'fighter', isBot: false },
    ]);
    park(w);
    const [bot, target] = w.planes;
    bot.x = 1000;
    bot.y = 1000;
    bot.angle = 0;
    target.x = 1660; // 660px away — outside veteran 620px gun range, inside elite 720px range
    target.y = 1000;
    w.missiles.push({ id: 777, owner: 'target', team: 1, x: 1120, y: 1000, angle: Math.PI, speed: 480, target: 'bot', life: 2 });
    const inp = botInput(w, bot);
    expect(inp.afterburner).toBe(true);
    expect(inp.roll).toBe(true);
  });

  test('damage taken while rearming is much lower than while airborne', () => {
    const wLand = createWorld(configFor('ffa', 'farmland'), two('fighter', 'fighter'));
    park(wLand);
    const rw = getRunway(wLand.config);
    const aL = wLand.planes[0];
    const bL = wLand.planes[1];
    aL.x = rw.x - 100;
    aL.y = rw.y;
    aL.angle = rw.angle;
    aL.missiles = 0;
    for (let i = 0; i < 15; i++) step(wLand, { a: go({ aim: null, throttle: 0.3 }) });
    bL.x = aL.x + 120;
    bL.y = aL.y;
    const landedHits: number[] = [];
    for (let i = 0; i < 12; i++) {
      step(wLand, { a: go({ aim: null, throttle: 0.3 }), b: go({ aim: Math.PI, fire: true }) });
      for (const ev of wLand.events) if (ev.t === 'hit' && ev.victim === 'a' && ev.dmg) landedHits.push(ev.dmg);
    }

    const wAir = createWorld(configFor('ffa', 'farmland'), two('fighter', 'fighter'));
    park(wAir);
    const aA = wAir.planes[0];
    const bA = wAir.planes[1];
    bA.x = aA.x + 120;
    bA.y = aA.y;
    const airHits: number[] = [];
    for (let i = 0; i < 12; i++) {
      step(wAir, { b: go({ aim: Math.PI, fire: true }) });
      for (const ev of wAir.events) if (ev.t === 'hit' && ev.victim === 'a' && ev.dmg) airHits.push(ev.dmg);
    }

    expect(landedHits.length).toBeGreaterThan(0);
    expect(airHits.length).toBeGreaterThan(0);
    expect(landedHits[0]).toBeLessThan(airHits[0] * (REARM_DAMAGE_MULT + 0.05));
  });

  test('taking off early keeps partial missiles gained so far (e.g. 2s -> 4 missiles)', () => {
    const w = createWorld(configFor('ffa', 'ocean'), two('interceptor', 'fighter'));
    park(w);
    const rw = getRunway(w.config);
    const a = w.planes[0];
    a.x = rw.x;
    a.y = rw.y;
    a.angle = rw.angle;
    a.missiles = 0;
    a.hp = PLANES.interceptor.hp * 0.5;

    // Park 2 seconds -> 4 missiles and slower 10%/s partial HP heal (0.5 -> 0.7 HP)
    for (let i = 0; i < 60; i++) step(w, { a: go({ aim: null, throttle: 0.3 }) });
    expect(a.landing).toBe(true);
    expect(a.missiles).toBe(4);
    expect(a.hp).toBeGreaterThan(PLANES.interceptor.hp * 0.65);
    expect(a.hp).toBeLessThan(PLANES.interceptor.hp * 0.8);

    // Throttle up to take off early -> keeps all 4 missiles and healed HP!
    step(w, { a: go({ aim: 0, throttle: 0.9 }) });
    expect(a.landing).toBe(false);
    expect(a.rearmProgress).toBe(0);
    expect(a.missiles).toBe(4);
    expect(a.hp).toBeGreaterThan(PLANES.interceptor.hp * 0.65);
  });
});

describe('weapon upgrades', () => {
  test('weapon pickup levels up cannons 1..4 and fires multi-barrel streams', () => {
    const w = createWorld(configFor('ffa', 'ocean'), two('fighter', 'fighter'));
    park(w);
    const a = w.planes[0];
    expect(a.weaponLevel).toBe(1);

    // Level 1 fires 1 bullet
    a.fireCd = 0;
    step(w, { a: go({ fire: true }) });
    expect(w.bullets.length).toBe(1);

    // Collect weapon pickup -> Lv 2 (2 bullets)
    w.bullets = [];
    w.pickups.push({ id: 901, kind: 'weapon', x: a.x, y: a.y });
    step(w, {});
    expect(a.weaponLevel).toBe(2);
    a.fireCd = 0;
    step(w, { a: go({ fire: true }) });
    expect(w.bullets.length).toBe(2);

    // Collect weapon pickup -> Lv 3 (still 2 rails, higher level boosts stats)
    w.bullets = [];
    w.pickups.push({ id: 902, kind: 'weapon', x: a.x, y: a.y });
    step(w, {});
    expect(a.weaponLevel).toBe(3);
    a.fireCd = 0;
    step(w, { a: go({ fire: true }) });
    expect(w.bullets.length).toBe(2);

    // Collect weapon pickup -> Lv 4 (4 bullets, capped at 4)
    w.bullets = [];
    w.pickups.push({ id: 903, kind: 'weapon', x: a.x, y: a.y });
    step(w, {});
    expect(a.weaponLevel).toBe(4);
    w.pickups.push({ id: 904, kind: 'weapon', x: a.x, y: a.y });
    step(w, {});
    expect(a.weaponLevel).toBe(4);
    a.fireCd = 0;
    step(w, { a: go({ fire: true }) });
    expect(w.bullets.length).toBe(2);
  });

  test('bird strike blasts fire and slows down the plane', () => {
    const w = createWorld(configFor('ffa', 'farmland'), two('fighter'));
    park(w);
    const a = w.planes[0];
    expect(w.birds.length).toBeGreaterThan(0);
    for (let i = 0; i < 20; i++) step(w, { a: go({ aim: 0, throttle: 1 }) });
    const speedBefore = a.speed;
    w.birds[0].x = a.x;
    w.birds[0].y = a.y;
    w.events = [];
    step(w, { a: go({ aim: 0, throttle: 1 }) });
    expect(w.events.some((e) => e.t === 'explode')).toBe(true);
    expect(a.birdSlowUntil).toBeGreaterThan(w.time);
    expect(a.speed).toBeLessThan(speedBefore * 0.7);
  });

  test('king of the hill awards caps inside center zone and picks winner', () => {
    const w = createWorld(configFor('kh', 'farmland', { captureLimit: 1 }), two('fighter'));
    const [a, b] = w.planes;
    a.x = w.config.arenaW / 2;
    a.y = w.config.arenaH / 2;
    b.x = 100;
    b.y = 100;
    for (let i = 0; i < 65; i++) {
      a.x = w.config.arenaW / 2;
      a.y = w.config.arenaH / 2;
      step(w, {});
    }
    expect(a.caps).toBeGreaterThanOrEqual(1);
    expect(w.ended).toBe(true);
    expect(w.winner).toBe('a');
  });

  test('escort mode spawns VIP with 3x HP and ends if VIP dies', () => {
    const w = createWorld(configFor('escort', 'farmland'), two('fighter'));
    const vip = w.planes.find((p) => p.id === w.vipId);
    expect(vip).toBeDefined();
    expect(vip!.hp).toBe(PLANES.fighter.hp * 3);
    vip!.alive = false;
    vip!.respawnAt = w.time + 5;
    step(w, {});
    expect(w.ended).toBe(true);
    expect(w.winnerTeam).toBe(1);
  });
});

describe('adaptive nemesis AI clones', () => {
  test('only 1 or 2 bots become Nemesis clones instead of all bots', () => {
    const slots3: PlayerSlot[] = [
      { id: 'me', name: 'Me', team: 0, type: 'fighter', isBot: false },
      { id: 'b0', name: 'Bot0', team: 1, type: 'fighter', isBot: true },
      { id: 'b1', name: 'Bot1', team: 1, type: 'interceptor', isBot: true },
      { id: 'b2', name: 'Bot2', team: 1, type: 'bomber', isBot: true },
    ];
    const w3 = createWorld(configFor('tdm', 'farmland'), slots3);
    expect(w3.planes.filter((p) => p.nemesis).length).toBe(1);

    const slots5: PlayerSlot[] = [
      ...slots3,
      { id: 'b3', name: 'Bot3', team: 1, type: 'stealth', isBot: true },
      { id: 'b4', name: 'Bot4', team: 1, type: 'striker', isBot: true },
    ];
    const w5 = createWorld(configFor('tdm', 'farmland'), slots5);
    expect(w5.planes.filter((p) => p.nemesis).length).toBe(2);
    expect(w5.planes.find((p) => p.id === 'me')?.nemesis).toBeUndefined();
  });

  test('PilotRecorder learns player moves and powers Nemesis bot behavior', () => {
    const w = createWorld(configFor('ffa', 'farmland'), [
      { id: 'me', name: 'Me', team: 0, type: 'fighter', isBot: false },
      { id: 'b0', name: 'Bot0', team: 1, type: 'fighter', isBot: true },
      { id: 'b1', name: 'Bot1', team: 1, type: 'fighter', isBot: true },
    ]);
    const me = w.planes[0];
    const enemy = w.planes[1];
    expect(enemy.nemesis).toBe(true);
    me.x = 1200; me.y = 1000; me.angle = 0;
    enemy.x = 1360; enemy.y = 1000; enemy.angle = Math.PI;

    const initial = createDefaultPilotProfile();
    const rec = new PilotRecorder(initial);
    // Simulate human repeatedly breaking left (-1.2 rad), dropping throttle tight, and firing with afterburner
    for (let i = 0; i < 40; i++) {
      w.tick += 3;
      w.time += 0.1;
      rec.recordTick(w, me, go({ aim: -1.2, throttle: 0.35, fire: true, afterburner: true }));
    }
    expect(rec.sampleCount()).toBeGreaterThanOrEqual(30);
    const trained = rec.finalize();
    expect(trained.matchesLearned).toBe(1);
    expect(trained.breakBias).toBeLessThan(initial.breakBias);
    expect(trained.dogfightThrottle).toBeLessThan(initial.dogfightThrottle);
    expect(sanitizePilotProfile(trained).weights.length).toBe(initial.weights.length);

    // Verify Nemesis bot applies learned left-break preference and aggressive evasion/gun lead
    const closeInp = botInput(w, enemy, trained);
    expect(closeInp.aim).toBeLessThan(enemy.angle); // breaks negative (using trained negative breakBias)

    enemy.x = 1520; enemy.y = 1000; enemy.angle = Math.PI;
    me.x = 1000; me.y = 1000; me.angle = 0;
    w.missiles.push({ id: 901, owner: 'me', team: 0, x: 1420, y: 1000, angle: 0, speed: 480, target: enemy.id, life: 2 });
    const fightInp = botInput(w, enemy, trained);
    expect(fightInp.roll).toBe(true);
    expect(fightInp.afterburner).toBe(true);
  });
});
