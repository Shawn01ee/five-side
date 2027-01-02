import { describe, expect, it } from 'vitest';
import { DefaultHomeTeam } from '../src/application/DefaultRosters';
import { TeamCatalogue } from '../src/application/ClubRosters';
import { createMatch } from '../src/application/MatchFactory';
import { SeasonTeams } from '../src/application/SeasonTeams';
import { SideTactics } from '../src/application/SideTactics';
import { CORE_TACTICS, type CoreTacticId } from '../src/domain/models/CoreTactic';
import type { TeamSide } from '../src/domain/models/Types';
import { TacticTuning } from '../src/simulation/ai/TacticTuning';
import { DT } from './support/TestHarness';

/** What a side does with its idea, in numbers. */
interface Look {
  passes: number;
  /** Runs past his man by whoever has just given the ball. */
  returns: number;
  /** Share of its time on the ball out on the wing. */
  wing: number;
  /** How far up the pitch its four stand without the ball (m from the middle). */
  height: number;
}

/** The same team twice, one of them with a core tactic; everything that differs comes from it. */
const play = (tactic: CoreTacticId, seeds: number): readonly [mine: Look, plain: Look] => {
  const sum = (): Look & { own: number; off: number } => ({ passes: 0, returns: 0, wing: 0, height: 0, own: 0, off: 0 });
  const looks = [sum(), sum()] as const;
  for (let seed = 1; seed <= seeds; seed++) {
    const mine: TeamSide = seed % 2 ? 'home' : 'away';
    const { coordinator: c, world: w } = createMatch({ home: DefaultHomeTeam, away: DefaultHomeTeam, seed, halfDurationSeconds: 60, tactics: { [mine]: TacticTuning[tactic] } });
    const of = (side: TeamSide) => looks[side === mine ? 0 : 1];
    const { tactics } = (c as unknown as { sys: { tactics: Record<TeamSide, { runOf(id: number): string | null }> } }).sys;
    const going = new Set<number>();
    for (let i = 0; i < 60 / DT; i++) {
      c.step(DT);
      for (const p of w.players) {
        if (tactics[p.side].runOf(p.id) !== 'giveGo') going.delete(p.id);
        else if (!going.has(p.id)) {
          going.add(p.id);
          of(p.side).returns++;
        }
      }
      const has = w.possession.teamInPossession;
      if (i % 24 !== 0 || c.match.phase !== 'inPlay' || !has) continue;
      for (const side of ['home', 'away'] as const) {
        const look = of(side);
        if (side === has) {
          look.own++;
          if (Math.abs(w.ball.position.z) > 6) look.wing++;
        } else {
          const up = w.team(side).getPlayers().filter((p) => !p.isGoalkeeper).map((p) => p.position.x * w.attackDirection(side));
          look.off++;
          look.height += up.reduce((a, b) => a + b, 0) / up.length;
        }
      }
    }
    for (const side of ['home', 'away'] as const) of(side).passes += c.stats[side].passes;
  }
  return looks.map((l) => ({ ...l, wing: l.wing / l.own, height: l.height / l.off })) as unknown as readonly [Look, Look];
};

describe('A core tactic is seen on the pitch', () => {
  it('tiki-taka: a good deal more passes', () => {
    const [mine, plain] = play('tikiTaka', 5);
    expect(mine.passes).toBeGreaterThan(plain.passes * 1.15);
  });

  it('wings: out there much more often', () => {
    const [mine, plain] = play('wings', 5);
    expect(mine.wing).toBeGreaterThan(plain.wing * 1.25);
  });

  it('press: further up the pitch without the ball', () => {
    const [mine, plain] = play('press', 5);
    expect(mine.height).toBeGreaterThan(plain.height + 0.8);
  });

  it('counter: everybody waits further back', () => {
    const [mine, plain] = play('counter', 6);
    expect(mine.height).toBeLessThan(plain.height - 0.5);
  });

  it('one-twos: whoever gives the ball goes for the return far more often', () => {
    const [mine, plain] = play('oneTwo', 5);
    expect(mine.returns).toBeGreaterThan(plain.returns * 1.3);
  });
});

describe('Who plays how', () => {
  it('every side a run can bring has its idea, and all five are about', () => {
    const sides = [...TeamCatalogue.map((t) => t.abbreviation), ...SeasonTeams.map((t) => t.id)];
    expect([...SideTactics.keys()].sort()).toEqual([...sides].sort());
    for (const id of CORE_TACTICS) expect([...SideTactics.values()].filter((t) => t === id).length, id).toBeGreaterThanOrEqual(4);
  });

  it('without one a team plays exactly as before', () => {
    const score = (tactics?: object): string => {
      const { coordinator: c, world: w } = createMatch({ home: DefaultHomeTeam, away: DefaultHomeTeam, seed: 7, halfDurationSeconds: 60, ...(tactics ? { tactics } : {}) });
      for (let i = 0; i < 20 / DT; i++) c.step(DT);
      return w.players.map((p) => `${p.position.x.toFixed(4)},${p.position.z.toFixed(4)}`).join(' ');
    };
    expect(score({ home: {}, away: {} })).toBe(score());
    expect(score({ home: TacticTuning.press })).not.toBe(score());
  });
});
