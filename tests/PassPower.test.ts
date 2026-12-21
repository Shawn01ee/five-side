import { describe, expect, it } from 'vitest';
import { IdleController } from '../src/application/Tutorial';
import type { Technique } from '../src/domain/events/GameEvents';
import type { Player } from '../src/domain/entities/Player';
import { DT, humanMatch, type HumanMatch } from './support/TestHarness';

interface Scene {
  m: HumanMatch;
  a: Player;
  b: Player;
  kicks: Array<{ kind: string; speed: number }>;
  techniques: Technique[];
}

/** The user's A on the ball at (-2, 0), teammate B 10 m up the pitch, everyone else parked and still. */
const scene = (seed = 23): Scene => {
  const m = humanMatch(seed);
  m.input.hold('shortPass');
  m.run(0.02);
  m.input.release('shortPass');
  m.run(0.4);
  const w = m.runtime.world;
  const c = m.runtime.coordinator;
  const home = w.team('home').getPlayers().filter((p) => !p.isGoalkeeper);
  const [a, b] = [home[0]!, home[1]!];
  for (const p of w.players) {
    if (p === a) continue;
    p.assignController(new IdleController());
    if (p !== b) p.placeAt(p.side === 'away' ? -19 : -16, -8 + p.id * 1.5, 0);
  }
  a.placeAt(-2, 0, 0);
  b.placeAt(8, 0, Math.PI);
  c.stageBall(-1.65, 0, a.id);
  (c as unknown as { sys: { switcher: { switchTo(id: number): void } } }).sys.switcher.switchTo(a.id);
  m.run(0.1);
  const kicks: Array<{ kind: string; speed: number }> = [];
  const techniques: Technique[] = [];
  c.events.on('BallKicked', (e) => kicks.push({ kind: e.kind, speed: e.speed }));
  c.events.on('TechniqueUsed', (e) => techniques.push(e.technique));
  return { m, a, b, kicks, techniques };
};

/** The key held for `seconds`, then let go (no arrow: he faces B and stands still, so both passes cover the same ground). */
const passHeld = (s: Scene, key: 'shortPass' | 'loftedPass' | 'throughPass', seconds: number): void => {
  s.m.input.hold(key);
  s.m.run(seconds);
  s.m.input.release(key);
  s.m.run(0.2);
};

describe('Pass power', () => {
  it('a tap is the assisted pass; holding strikes it harder, up to about 1.9x', () => {
    const tap = scene();
    passHeld(tap, 'shortPass', DT);
    const held = scene();
    passHeld(held, 'shortPass', 0.95);
    expect(tap.kicks).toHaveLength(1);
    expect(held.kicks).toHaveLength(1);
    expect(held.kicks[0]!.speed).toBeGreaterThan(tap.kicks[0]!.speed * 1.6);
    expect(held.kicks[0]!.speed).toBeLessThan(tap.kicks[0]!.speed * 2);
  });

  it('nothing is struck while the key is still down: the pass goes on release', () => {
    const s = scene();
    s.m.input.hold('right', 'shortPass');
    s.m.run(0.5);
    expect(s.kicks).toHaveLength(0);
    s.m.input.release('shortPass', 'right');
    s.m.run(0.2);
    expect(s.kicks).toHaveLength(1);
  });

  it('a lofted pass held longer carries further than the tapped one (overhit)', () => {
    const landing = (seconds: number): number => {
      const s = scene();
      const w = s.m.runtime.world;
      passHeld(s, 'loftedPass', seconds);
      let wasHigh = false;
      for (let i = 0; i < Math.round(3 / DT); i++) {
        s.m.run(DT);
        if (w.ball.position.y > 0.5) wasHigh = true;
        if (wasHigh && w.ball.position.y < 0.2) return w.ball.position.x;
      }
      return w.ball.position.x;
    };
    const tapped = landing(DT);
    const held = landing(0.9);
    expect(held).toBeGreaterThan(tapped + 3);
  });

  it('the power bar fills only past a tap, and empties once the pass is played', () => {
    const s = scene();
    const human = s.m.runtime.human!;
    s.m.input.hold('right', 'shortPass');
    s.m.run(0.1);
    expect(human.shotCharge).toBe(0);
    s.m.run(0.4);
    expect(human.shotCharge).toBeGreaterThan(0.3);
    s.m.input.release('shortPass', 'right');
    s.m.run(DT * 2);
    expect(human.shotCharge).toBe(0);
  });

  it('Z counts if it was down at any moment of the press (pressed late, let go a step early)', () => {
    const s = scene();
    s.m.input.hold('right', 'shortPass');
    s.m.run(DT * 3);
    s.m.input.hold('modifier');
    s.m.run(DT * 3);
    s.m.input.release('modifier');
    s.m.run(DT);
    s.m.input.release('shortPass', 'right');
    s.m.run(0.2);
    expect(s.techniques).toContain('driven');
  });

  it('Z + D: a finesse shot even if Z goes down after D and comes up before it', () => {
    const s = scene();
    s.m.input.hold('shoot');
    s.m.run(DT * 4);
    s.m.input.hold('modifier');
    s.m.run(DT * 4);
    s.m.input.release('modifier');
    s.m.run(DT);
    s.m.input.release('shoot');
    s.m.run(0.2);
    expect(s.techniques).toContain('finesse');
  });
});
