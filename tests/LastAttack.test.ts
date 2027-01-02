import { describe, expect, it } from 'vitest';
import { GameplayConfig } from '../src/config/GameplayConfig';
import { cpuMatch, DT } from './support/TestHarness';

const LASTS = GameplayConfig.match.lastAttack;
type Rt = ReturnType<typeof cpuMatch>;

/** A short first half, up to the moment its time is up. */
const toTheEnd = (seed: number, half = 12): Rt => {
  const rt = cpuMatch(seed, half);
  for (let i = 0; i < 90 / DT && rt.coordinator.match.clockSeconds < half - DT * 1.5; i++) rt.coordinator.step(DT);
  return rt;
};
/** The ball to the home pivot, this far into the other half, and everybody else out of the way. */
const giveBall = (rt: Rt, upfield: number): void => {
  const { world, coordinator } = rt;
  const dir = world.attackDirection('home');
  const me = world.team('home').getPlayers().find((p) => p.identity.role === 'PIV')!;
  for (const p of world.players) if (p !== me) p.placeAt(-dir * 18, -9 + p.id * 2, 0);
  me.placeAt(dir * upfield, 0, dir === 1 ? 0 : Math.PI);
  world.ball.placeAt(dir * (upfield + 0.3), 0);
  world.possession.gainControl(me.id, 'home', coordinator.simulationTime);
};
/** Seconds played on after the time is up. */
const playedOn = (rt: Rt, each?: (t: number) => void): number => {
  let t = 0;
  while (rt.coordinator.match.phase !== 'halfTime' && t < 30) {
    rt.coordinator.step(DT);
    t += DT;
    each?.(t);
  }
  return t;
};
const inPlay = (from = 1): Rt => {
  for (let seed = from; seed < from + 40; seed++) {
    const rt = toTheEnd(seed);
    if (rt.coordinator.match.phase === 'inPlay') return rt;
  }
  throw new Error('no half ends in open play');
};

describe('The end of a half', () => {
  it('a team on the attack may finish it', () => {
    const rt = inPlay();
    giveBall(rt, 4);
    const told: string[] = [];
    rt.coordinator.events.on('LastAttack', ({ side }) => told.push(side));
    expect(playedOn(rt)).toBeGreaterThan(0.5);
    expect(told).toEqual(['home']);
  });

  it('in his own half it is over at once', () => {
    const rt = inPlay();
    giveBall(rt, -9);
    expect(playedOn(rt)).toBeLessThan(0.1);
  });

  it('it is over when they lose the ball', () => {
    const rt = inPlay();
    giveBall(rt, 1.5);
    const { world, coordinator } = rt;
    let lost = false;
    const t = playedOn(rt, (at) => {
      if (at < 0.3 || lost) return;
      lost = true;
      const thief = world.team('away').getPlayers()[2]!;
      thief.placeAt(world.ball.position.x + 0.3, world.ball.position.z, 0);
      world.possession.loseControl();
      world.possession.gainControl(thief.id, 'away', coordinator.simulationTime);
    });
    expect(t).toBeGreaterThan(0.29);
    expect(t).toBeLessThan(0.4);
  });

  it('never for longer than a minute on the clock, but for a shot on its way; and no half is cut off in the middle of an attack', () => {
    let on = 0;
    for (let seed = 1; seed <= 24; seed++) {
      const rt = toTheEnd(seed);
      const { events } = rt.coordinator;
      let now = 0;
      let by: string | null = null;
      let over = -1;
      events.on('LastAttack', ({ side }) => (by = side));
      events.on('PossessionChanged', ({ side }) => side !== null && side !== by && (over = now));
      events.on('BallOutOfPlay', () => (over = now));
      events.on('GoalScored', () => (over = now));
      const t = playedOn(rt, (at) => (now = at));
      if (t > 0.1) on++;
      // Before the minute is up, only because they lost it, it went out, or it went in.
      if (by !== null && t < LASTS) expect(over, `seed ${seed}, ${t.toFixed(2)} s`).toBeGreaterThan(-1);
      // A goal is still celebrated, a penalty still taken.
      expect(t).toBeLessThan(LASTS + 14);
    }
    expect(on).toBeGreaterThan(5);
  });
});
