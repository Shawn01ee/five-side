import { describe, expect, it } from 'vitest';
import { IdleController } from '../src/application/Tutorial';
import type { Technique } from '../src/domain/events/GameEvents';
import type { Player } from '../src/domain/entities/Player';
import { DT, humanMatch, type HumanMatch } from './support/TestHarness';

interface Scene {
  m: HumanMatch;
  me: Player;
  techniques: Technique[];
  kicks: Array<{ kind: string; playerId: number }>;
}

/**
 * The user's pivot on the ball at (-4, 0) facing +x (screen right), everyone else parked
 * far away and standing still; optionally one opponent `ahead` metres in front of him.
 */
const scene = (seed = 7, ahead: number | null = null): Scene & { defender: Player | null } => {
  const m = humanMatch(seed);
  m.input.hold('shortPass');
  m.run(0.02);
  m.input.release('shortPass');
  m.run(0.4);
  const w = m.runtime.world;
  const c = m.runtime.coordinator;
  const me = w.team('home').getPlayers().find((p) => p.identity.role === 'PIV')!;
  for (const p of w.players) {
    if (p === me) continue;
    p.assignController(new IdleController());
    p.placeAt(p.side === 'away' ? -19 : -18, -9 + p.id, 0);
  }
  me.placeAt(-4, 0, 0);
  c.stageBall(-3.7, 0, me.id);
  (c as unknown as { sys: { switcher: { switchTo(id: number): void } } }).sys.switcher.switchTo(me.id);
  let defender: Player | null = null;
  if (ahead !== null) {
    defender = w.team('away').getOutfieldPlayers()[0]!;
    defender.placeAt(-4 + ahead, 0, Math.PI);
  }
  m.run(0.15);
  const techniques: Technique[] = [];
  const kicks: Array<{ kind: string; playerId: number }> = [];
  c.events.on('TechniqueUsed', (e) => techniques.push(e.technique));
  c.events.on('BallKicked', (e) => kicks.push({ kind: e.kind, playerId: e.playerId }));
  return { m, me, defender, techniques, kicks };
};

const press = (m: HumanMatch, ...keys: Parameters<HumanMatch['input']['hold']>): void => {
  m.input.hold(...keys);
  m.run(DT);
  m.input.release(...keys);
};

/** Shift held throughout: a first direction, released, then a second one `gap` s later. */
const follow = (m: HumanMatch, first: 'up' | 'down' | 'left' | 'right', second: 'up' | 'down' | 'left' | 'right', gap = 0.1): void => {
  m.input.hold('skill', first);
  m.run(gap);
  m.input.release(first);
  m.run(DT);
  m.input.hold(second);
  m.run(DT);
  m.input.release(second, 'skill');
};

describe('Tricks on Shift: follow-ups that grow out of the basic moves', () => {
  it('side-step, then the other side, is an elastico: the ball is snapped back across and he goes that way', () => {
    const { m, me, techniques } = scene();
    const w = m.runtime.world;
    follow(m, 'up', 'down'); // his left first (screen up = -z), then his right
    m.run(0.45);
    expect(techniques).toEqual(['sideStep', 'elastico']);
    expect(w.possession.ownerId).toBe(me.id);
    expect(me.position.z).toBeGreaterThan(0.2);
    expect(w.ball.position.z).toBeGreaterThan(0.2);
  });

  it('a follow-up too late is not an elastico (it is a new Shift move of its own)', () => {
    const { m, techniques } = scene();
    follow(m, 'up', 'down', 0.45);
    m.run(0.3);
    expect(techniques[0]).toBe('sideStep');
    expect(techniques).not.toContain('elastico');
  });

  it('drag-back, then a side, is a roulette: a full turn over the ball toward that side, keeping it at his feet', () => {
    const { m, me, techniques } = scene();
    const w = m.runtime.world;
    follow(m, 'left', 'up', 0.08);
    const start = me.position.z;
    let turned = 0;
    let last = me.facing;
    let maxDist = 0;
    for (let i = 0; i < Math.round(0.7 / DT); i++) {
      m.run(DT);
      let d = me.facing - last;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      turned += d;
      last = me.facing;
      maxDist = Math.max(maxDist, Math.hypot(w.ball.position.x - me.position.x, w.ball.position.z - me.position.z));
      expect(w.possession.ownerId).toBe(me.id);
    }
    expect(techniques).toEqual(['dragBack', 'roulette']);
    expect(Math.abs(turned)).toBeGreaterThan(Math.PI * 1.8);
    expect(maxDist).toBeLessThan(0.6);
    expect(me.position.z).toBeLessThan(start - 0.5); // slid toward screen up
  });

  it('Shift twice is a body feint; once is a step-over', () => {
    const once = scene();
    once.m.input.hold('skill');
    once.m.run(DT);
    once.m.input.release('skill');
    once.m.run(0.5);
    expect(once.techniques).toEqual(['stepOver']);

    const twice = scene();
    const w = twice.m.runtime.world;
    twice.m.input.hold('skill');
    twice.m.run(DT);
    twice.m.input.release('skill');
    twice.m.run(0.1);
    const ball = { x: w.ball.position.x, z: w.ball.position.z };
    twice.m.input.hold('skill');
    twice.m.run(DT);
    twice.m.input.release('skill');
    twice.m.run(0.3);
    expect(twice.techniques).toEqual(['stepOver', 'bodyFeint']);
    expect(Math.hypot(w.ball.position.x - ball.x, w.ball.position.z - ball.z)).toBeLessThan(0.3);
    expect(w.possession.ownerId).toBe(twice.me.id);
  });

  it('drag-back, then forward, is a rainbow flick: over his head, well ahead, and he runs on to it', () => {
    const { m, me, techniques } = scene();
    const w = m.runtime.world;
    follow(m, 'left', 'right', 0.06);
    let peak = 0;
    let peakX = -Infinity;
    for (let i = 0; i < Math.round(1.9 / DT); i++) {
      m.run(DT);
      if (w.ball.position.y > peak) {
        peak = w.ball.position.y;
        peakX = w.ball.position.x;
      }
    }
    expect(techniques).toEqual(['dragBack', 'rainbow']);
    expect(peak).toBeGreaterThan(1.0);
    expect(peakX).toBeGreaterThan(-3.4);
    expect(w.possession.ownerId).toBe(me.id);
    expect(me.position.x).toBeGreaterThan(-1);
    expect(Math.hypot(w.ball.position.x - me.position.x, w.ball.position.z - me.position.z)).toBeLessThan(1.2);
  });

  it('the same with a defender close in front lifts it over his head (sombrero) and he collects it behind him', () => {
    const { m, me, defender, techniques } = scene(7, 1.9);
    const w = m.runtime.world;
    follow(m, 'left', 'right', 0.06);
    // The ball's height when it is most nearly straight above him.
    let nearest = Infinity;
    let overHead = 0;
    for (let i = 0; i < Math.round(2.1 / DT); i++) {
      m.run(DT);
      const flat = Math.hypot(w.ball.position.x - defender!.position.x, w.ball.position.z - defender!.position.z);
      if (w.ball.position.y > 0.5 && flat < nearest) {
        nearest = flat;
        overHead = w.ball.position.y;
      }
    }
    expect(nearest).toBeLessThan(0.25);
    expect(techniques).toEqual(['dragBack', 'sombrero']);
    expect(overHead).toBeGreaterThan(1.9);
    expect(w.possession.ownerId).toBe(me.id);
    expect(me.position.x).toBeGreaterThan(defender!.position.x);
  });

  it('with a defender tight in front, Shift + forward is a nutmeg: the ball goes at his feet, not past him', () => {
    const { m, defender, techniques } = scene(7, 1.35);
    const w = m.runtime.world;
    press(m, 'right', 'skill');
    m.run(DT);
    expect(techniques).toEqual(['nutmeg']);
    const v = w.ball.velocity;
    const toX = defender!.position.x - w.ball.position.x;
    const toZ = defender!.position.z - w.ball.position.z;
    expect((v.x * toX + v.z * toZ) / (Math.hypot(v.x, v.z) * Math.hypot(toX, toZ))).toBeGreaterThan(0.95);
    expect(Math.hypot(v.x, v.z)).toBeGreaterThan(6);
  });

  it('a nutmeg comes off often enough against a defender standing still', () => {
    let through = 0;
    for (let seed = 1; seed <= 10; seed++) {
      const { m, me, defender } = scene(seed, 1.35);
      press(m, 'right', 'skill');
      m.run(1.4);
      if (m.runtime.world.possession.ownerId === me.id && me.position.x > defender!.position.x) through++;
    }
    // Default pivot vs default defender: the odds are about one in two.
    expect(through).toBeGreaterThanOrEqual(3);
    expect(through).toBeLessThanOrEqual(9);
  });

  it('Shift + D is a rabona shot: the step-over the Shift press began gives way to the slower wrap-round wind-up', () => {
    const { m, me, techniques, kicks } = scene();
    m.input.hold('skill', 'shoot');
    m.run(0.2);
    m.input.release('shoot', 'skill');
    m.run(DT * 2);
    expect(techniques).toContain('rabona');
    expect(me.action.kind).toBe('kick');
    expect(me.action.skillMove).toBe('rabona');
    m.run(0.1);
    expect(kicks).toHaveLength(0); // still wrapping the leg round (0.2 s against 0.12 s)
    m.run(0.15);
    expect(kicks.some((k) => k.kind === 'shot' && k.playerId === me.id)).toBe(true);
  });

  it('Shift + S is a rabona pass', () => {
    const { m, me, techniques, kicks } = scene();
    m.input.hold('skill');
    m.run(DT);
    press(m, 'shortPass');
    m.input.release('skill');
    m.run(0.4);
    expect(techniques).toContain('rabona');
    expect(kicks.some((k) => k.kind === 'pass' && k.playerId === me.id)).toBe(true);
  });
});
