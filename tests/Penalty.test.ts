import { describe, expect, it } from 'vitest';
import { GameplayConfig } from '../src/config/GameplayConfig';
import type { GameEventMap } from '../src/domain/events/GameEvents';
import { acrossSign, penaltySpread, PenaltyTuning } from '../src/simulation/Penalty';
import { cpuMatch, DT, humanMatch, type HumanMatch } from './support/TestHarness';

/** A penalty for this side, one step before it can be taken. */
const penalty = (side: 'home' | 'away', seed = 9): HumanMatch => {
  const m = humanMatch(seed);
  const c = m.runtime.coordinator;
  const x = side === 'home' ? 14 : -14;
  c.stageBall(x, 0, null);
  c.match.awardRestart('penalty', side, x, 0);
  for (let i = 0; i < 300 && !c.penaltyView; i++) m.run(DT);
  return m;
};
const until = (m: HumanMatch, seconds: number, done: () => boolean): void => {
  for (let i = 0; i < seconds / DT && !done(); i++) m.run(DT);
};

describe('taking a penalty', () => {
  it('gives the user the taker, the view from behind him, and an aim that follows the screen', () => {
    const m = penalty('home');
    const c = m.runtime.coordinator;
    expect(c.penaltyView).toMatchObject({ role: 'taker', goalSign: 1, ballX: 14, struck: false });
    m.run(0.05);
    expect(c.snapshot.controlledPlayerId).toBe(c.snapshot.restart.takerId);
    expect(c.penaltyView!.spot).toEqual({ z: 0, y: PenaltyTuning.startHeight });
    m.input.hold('right', 'up');
    m.run(0.2);
    // Looking along +x, right on the screen is +z.
    expect(c.penaltyView!.spot!.z).toBeGreaterThan(0.3);
    expect(c.penaltyView!.spot!.y).toBeGreaterThan(PenaltyTuning.startHeight + 0.2);
    m.run(3);
    const { goalWidth, goalHeight } = GameplayConfig.pitch;
    expect(c.penaltyView!.spot!.z).toBeCloseTo(goalWidth / 2 - PenaltyTuning.aimMargin, 5);
    expect(c.penaltyView!.spot!.y).toBeCloseTo(goalHeight - PenaltyTuning.aimMargin, 5);
  });

  it('runs up when D is let go, and the ball goes where the aim was', () => {
    let near = 0;
    for (const seed of [9, 16, 23, 30, 37, 44]) {
      const m = penalty('home', seed);
      const { coordinator: c, world } = m.runtime;
      const kicks: GameEventMap['BallKicked'][] = [];
      c.events.on('BallKicked', (e) => kicks.push(e));
      m.input.hold('left');
      until(m, 2, () => (c.penaltyView?.spot?.z ?? 0) <= -1);
      m.input.release('left');
      m.input.hold('shoot');
      m.run(0.5);
      expect(c.penaltyView!.charge).toBeCloseTo(0.5, 1);
      m.input.release('shoot');
      const from = world.player(c.snapshot.controlledPlayerId!).position.x;
      m.run(0.2);
      expect(kicks).toHaveLength(0);
      expect(world.player(c.snapshot.controlledPlayerId!).position.x).toBeGreaterThan(from + 0.1);
      until(m, 1, () => kicks.length > 0);
      expect(c.penaltyView!.struck).toBe(true);
      const { velocity: v, position: p } = world.ball;
      if (Math.abs(p.z + (v.z / v.x) * (20 - p.x) + 1) < 0.35) near++;
    }
    expect(near).toBeGreaterThanOrEqual(5);
  });

  it('strays further the harder and the higher it is struck', () => {
    const { hardFrom } = PenaltyTuning;
    expect(penaltySpread(0.3, 0.3, 2)).toBe(penaltySpread(hardFrom, 0.3, 2));
    expect(penaltySpread(1, 0.3, 2)).toBeGreaterThan(penaltySpread(hardFrom, 0.3, 2) * 3);
    expect(penaltySpread(hardFrom, 1.8, 2)).toBeGreaterThan(penaltySpread(hardFrom, 0.3, 2) * 1.3);
  });

  it('goes back to the match soon after it is over', () => {
    const m = penalty('home');
    const c = m.runtime.coordinator;
    m.input.hold('shoot');
    m.run(0.5);
    m.input.release('shoot');
    until(m, 2, () => c.penaltyView!.struck);
    until(m, 3, () => !c.penaltyView);
    expect(c.penaltyView).toBeNull();
  });
});

describe('facing a penalty', () => {
  /** The taker's body on the run-up, `after` seconds into it, then a dive that way (or the other). */
  const face = (seed: number, dive: 'with' | 'against' | 'never', after = 0.45): 'goal' | 'saved' | 'other' => {
    const m = penalty('away', seed);
    const c = m.runtime.coordinator;
    let result: 'goal' | 'saved' | 'other' = 'other';
    c.events.on('GoalScored', () => (result = 'goal'));
    c.events.on('ShotSaved', () => (result = 'saved'));
    let ran = -1;
    for (let i = 0; i < 6 / DT && result === 'other'; i++) {
      const s = c.snapshot;
      const taker = s.restart.takerId !== null ? s.players[s.restart.takerId] : undefined;
      if (taker && s.phase === 'penalty') {
        if (ran < 0 && taker.speed > 0.5) ran = i * DT;
        if (dive !== 'never' && ran >= 0 && i * DT - ran > after) m.input.hold(Math.sin(taker.facing) > 0 === (dive === 'with') ? 'right' : 'left', 'shoot');
      }
      m.run(DT);
    }
    return result;
  };

  it('gives the user his keeper, on the line, seen from behind', () => {
    const m = penalty('away');
    const c = m.runtime.coordinator;
    expect(c.penaltyView).toMatchObject({ role: 'keeper', goalSign: -1, ballX: -14, spot: null });
    m.run(0.05);
    expect(c.snapshot.players[c.snapshot.controlledPlayerId!]!.isGoalkeeper).toBe(true);
    // Looking out along +x, right on the screen is +z; the taker sees it the other way round.
    expect(acrossSign('keeper', -1)).toBe(1);
    expect(acrossSign('taker', -1)).toBe(-1);
    m.input.hold('right', 'shoot');
    m.run(0.3);
    const keeper = m.runtime.world.home.getGoalkeeper()!;
    expect(keeper.action.kind).toBe('dive');
    expect(keeper.position.z).toBeGreaterThan(0.3);
  });

  it('ignores a dive that was already held down when it began', () => {
    const m = humanMatch(9);
    const c = m.runtime.coordinator;
    m.input.hold('right', 'shoot');
    c.stageBall(-14, 0, null);
    c.match.awardRestart('penalty', 'away', -14, 0);
    until(m, 3, () => c.penaltyView !== null);
    m.run(0.3);
    const keeper = m.runtime.world.home.getGoalkeeper()!;
    expect(keeper.action.kind).toBe('none');
    m.input.release('shoot');
    m.run(0.02);
    m.input.hold('shoot');
    m.run(0.02);
    expect(keeper.action.kind).toBe('dive');
  });

  it('pays to read his body: far more saves than going the other way or standing still', () => {
    const seeds = Array.from({ length: 24 }, (_, i) => i * 7 + 3);
    const saves = (dive: 'with' | 'against' | 'never'): number => seeds.filter((s) => face(s, dive) === 'saved').length;
    const [read, wrong, still] = [saves('with'), saves('against'), saves('never')];
    expect(read).toBeGreaterThanOrEqual(10);
    expect(read).toBeGreaterThan(wrong + 5);
    expect(read).toBeGreaterThan(still + 5);
  });
});

describe('CPU penalties', () => {
  it('wait, run up and are struck; without a user there is no penalty view', () => {
    const { coordinator: c } = cpuMatch(29);
    c.stageBall(14, 0, null);
    c.match.awardRestart('penalty', 'home', 14, 0);
    const kicks: GameEventMap['BallKicked'][] = [];
    c.events.on('BallKicked', (e) => kicks.push(e));
    let steps = 0;
    for (; steps < 6 / DT && kicks.length === 0; steps++) {
      c.step(DT);
      expect(c.penaltyView).toBeNull();
    }
    expect(kicks[0]).toMatchObject({ kind: 'shot' });
    expect(steps * DT).toBeGreaterThan(PenaltyTuning.wait);
  });
});
