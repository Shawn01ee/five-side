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

describe('Tricks (X key)', () => {
  it('X + side is an elastico: out one way, then the ball snaps across to the chosen side', () => {
    const { m, me, techniques } = scene();
    const w = m.runtime.world;
    let minSide = Infinity;
    press(m, 'up', 'trick'); // screen up = -z = his left
    for (let i = 0; i < Math.round(0.5 / DT); i++) {
      m.run(DT);
      minSide = Math.min(minSide, w.ball.position.z - me.position.z);
      expect(w.possession.ownerId).toBe(me.id);
    }
    expect(techniques).toContain('elastico');
    // First pushed out to his right (+z), it ends up on his left, and he has gone that way.
    const lateral = w.ball.position.z - me.position.z;
    expect(me.position.z).toBeLessThan(-0.8);
    expect(lateral).toBeLessThan(0.3);
    expect(minSide).toBeLessThan(0.2);
  });

  it('the elastico first pushes the ball the other way', () => {
    const { m, me } = scene();
    const w = m.runtime.world;
    press(m, 'up', 'trick');
    let maxOut = -Infinity;
    for (let i = 0; i < Math.round(0.15 / DT); i++) {
      m.run(DT);
      maxOut = Math.max(maxOut, w.ball.position.z - me.position.z);
    }
    expect(maxOut).toBeGreaterThan(0.08);
  });

  it('X + back is a roulette: a full turn over the ball, keeping it at his feet', () => {
    const { m, me, techniques } = scene();
    const w = m.runtime.world;
    let turned = 0;
    let last = me.facing;
    let maxDist = 0;
    press(m, 'left', 'trick');
    for (let i = 0; i < Math.round(0.7 / DT); i++) {
      m.run(DT);
      let d = me.facing - last;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      turned += d;
      last = me.facing;
      maxDist = Math.max(maxDist, Math.hypot(w.ball.position.x - me.position.x, w.ball.position.z - me.position.z));
      expect(w.possession.ownerId).toBe(me.id);
    }
    expect(techniques).toContain('roulette');
    expect(Math.abs(turned)).toBeGreaterThan(Math.PI * 1.8);
    expect(maxDist).toBeLessThan(0.55);
  });

  it('X tapped alone is a body feint, on release; it does not touch the ball', () => {
    const { m, me, techniques } = scene();
    const w = m.runtime.world;
    m.input.hold('trick');
    m.run(0.08);
    expect(techniques).not.toContain('bodyFeint');
    const ball = { x: w.ball.position.x, z: w.ball.position.z };
    m.input.release('trick');
    m.run(DT * 2);
    expect(techniques).toContain('bodyFeint');
    m.run(0.25);
    expect(Math.hypot(w.ball.position.x - ball.x, w.ball.position.z - ball.z)).toBeLessThan(0.25);
    expect(w.possession.ownerId).toBe(me.id);
  });

  it('X + forward is a rainbow flick: over his head, landing well ahead, and he runs on to it', () => {
    const { m, me, techniques } = scene();
    const w = m.runtime.world;
    let peak = 0;
    let peakX = 0;
    press(m, 'right', 'trick');
    for (let i = 0; i < Math.round(1.8 / DT); i++) {
      m.run(DT);
      if (w.ball.position.y > peak) {
        peak = w.ball.position.y;
        peakX = w.ball.position.x;
      }
    }
    expect(techniques).toContain('rainbow');
    expect(peak).toBeGreaterThan(1.0);
    expect(peakX).toBeGreaterThan(-3.4);
    expect(w.possession.ownerId).toBe(me.id);
    expect(me.position.x).toBeGreaterThan(-0.5);
    expect(Math.hypot(w.ball.position.x - me.position.x, w.ball.position.z - me.position.z)).toBeLessThan(1.2);
  });

  it('with a defender close in front, X + forward lifts it over his head (sombrero) and he collects it behind him', () => {
    const { m, me, defender, techniques } = scene(7, 1.9);
    const w = m.runtime.world;
    let overHead = Infinity;
    press(m, 'right', 'trick');
    for (let i = 0; i < Math.round(2 / DT); i++) {
      m.run(DT);
      const dx = Math.abs(w.ball.position.x - defender!.position.x);
      if (dx < 0.3) overHead = Math.min(overHead, w.ball.position.y);
    }
    expect(techniques).toContain('sombrero');
    expect(overHead).toBeGreaterThan(1.9);
    expect(w.possession.ownerId).toBe(me.id);
    expect(me.position.x).toBeGreaterThan(defender!.position.x);
  });

  it('with a defender tight in front, Shift + forward is a nutmeg: the ball goes at his feet, not past him', () => {
    const { m, defender, techniques } = scene(7, 1.35);
    const w = m.runtime.world;
    press(m, 'right', 'skill');
    m.run(DT);
    expect(techniques).toContain('nutmeg');
    expect(techniques).not.toContain('burst');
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

  it('X + D is a rabona shot: the slower wrap-round wind-up, then the shot', () => {
    const { m, me, techniques, kicks } = scene();
    m.input.hold('trick', 'shoot');
    m.run(0.2);
    m.input.release('shoot', 'trick');
    m.run(DT * 2);
    expect(techniques).toContain('rabona');
    expect(techniques).not.toContain('bodyFeint');
    expect(me.action.skillMove).toBe('rabona');
    m.run(0.1);
    expect(kicks).toHaveLength(0); // still wrapping the leg round (0.2 s against 0.12 s)
    m.run(0.15);
    expect(kicks.some((k) => k.kind === 'shot' && k.playerId === me.id)).toBe(true);
  });

  it('X + S is a rabona pass', () => {
    const { m, techniques } = scene();
    m.input.hold('trick');
    m.run(DT);
    press(m, 'shortPass');
    m.input.release('trick');
    m.run(0.4);
    expect(techniques).toContain('rabona');
    expect(techniques).not.toContain('bodyFeint');
  });
});
