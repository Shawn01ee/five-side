import { describe, expect, it } from 'vitest';
import { humanMatch, DT } from './support/TestHarness';

/** A (with the ball) and B alone upfield of him, both standing still; everyone else is out of the way. */
const scene = (bx: number, bz: number, seed = 23) => {
  const m = humanMatch(seed);
  m.input.hold('shortPass');
  m.run(0.02);
  m.input.release('shortPass');
  m.run(0.4);
  const w = m.runtime.world;
  const c = m.runtime.coordinator;
  const [a, b] = w.team('home').getPlayers().filter((p) => !p.isGoalkeeper) as [ReturnType<typeof w.player>, ReturnType<typeof w.player>];
  for (const p of w.players) if (p !== a && p !== b) p.placeAt(-18, -8 + p.id * 1.5, 0);
  w.team('away').getGoalkeeper()?.placeAt(19.5, 0, Math.PI);
  a.placeAt(-6, 0, 0);
  b.placeAt(bx, bz, 0);
  c.stageBall(-5.65, 0, a.id);
  (c as unknown as { sys: { switcher: { switchTo(id: number): void } } }).sys.switcher.switchTo(a.id);
  m.run(DT);
  return { m, a, b, c };
};

describe('Through pass', () => {
  it('the receiver goes on to it at once and takes it in the space ahead, whichever way he was moving', () => {
    let sprinted = 0;
    for (const seed of [23, 24, 25, 26, 27, 28]) {
      const { m, b, c } = scene(3, 1, seed);
      const from = b.position.x;
      let kicked = false;
      c.events.on('BallKicked', () => (kicked = true));
      m.input.hold('right', 'throughPass');
      m.run(0.05);
      m.input.release('right', 'throughPass');
      for (let i = 0; i < 0.5 / DT && !kicked; i++) m.run(DT);
      expect(c.snapshot.possession.intendedReceiverId).toBe(b.id);
      expect(c.snapshot.possession.passInto!.x, `seed ${seed}`).toBeGreaterThan(from + 1.5);
      let top = 0;
      let taken = -1;
      for (let i = 0; i < 2.5 / DT && taken < 0; i++) {
        m.run(DT);
        top = Math.max(top, Math.hypot(b.velocity.x, b.velocity.z));
        if (c.snapshot.possession.ownerId === b.id) taken = b.position.x;
      }
      if (top > 5) sprinted++;
      expect(taken, `seed ${seed}`).toBeGreaterThan(from + 1.2);
    }
    // A short ball right in front of him needs no sprint; the others do.
    expect(sprinted).toBeGreaterThanOrEqual(4);
  });

  it('a ball played into space for nobody in particular still has somebody running for it', () => {
    // The arrow points away from the only teammate, so no receiver fits it.
    const { m, a, c } = scene(-9, 7);
    m.input.hold('right', 'throughPass');
    m.run(0.05);
    m.input.release('right', 'throughPass');
    let kicked = false;
    c.events.on('BallKicked', () => (kicked = true));
    for (let i = 0; i < 0.5 / DT && !kicked; i++) m.run(DT);
    const receiver = c.snapshot.possession.intendedReceiverId;
    expect(receiver).not.toBeNull();
    expect(receiver).not.toBe(a.id);
    expect(m.runtime.world.player(receiver!).side).toBe('home');
    m.run(0.6);
    expect(c.snapshot.players[receiver!]!.speed).toBeGreaterThan(3);

  });
});
