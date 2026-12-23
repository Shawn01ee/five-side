import { describe, expect, it } from 'vitest';
import { DefaultHomeTeam } from '../src/application/DefaultRosters';
import { createMatch, type TacticsOverride } from '../src/application/MatchFactory';
import { passLaneRisk } from '../src/simulation/physics/SpatialQueries';
import type { TeamSide } from '../src/domain/models/Types';
import { DT } from './support/TestHarness';

/**
 * Self-play for tuning the CPU's positioning: a candidate tactics override plays the unchanged
 * CPU on both sides of the same seeds, and the totals say whether it is better.
 *
 *   SELFPLAY='{"support":{"lane":1.8}}' SEEDS=12 FIRST=1 OUT=/tmp/cand.json npx vitest run tests/SelfPlay.test.ts
 *
 * Without SELFPLAY set the tool only runs a one-match plumbing check. Goal difference is
 * noisy (about 0.4 goals of standard error over 48 matches), so read shots and pass options
 * too, and confirm any change on a second set of seeds (FIRST=100, 200, ...).
 */
interface Env {
  readonly process?: { readonly env: Record<string, string | undefined> };
}
const env = (globalThis as unknown as Env).process?.env ?? {};

const playMatch = (seed: number, side: TeamSide, override: TacticsOverride) => {
  const rt = createMatch({ home: DefaultHomeTeam, away: DefaultHomeTeam, seed, halfDurationSeconds: 180, tactics: { [side]: override } });
  const c = rt.coordinator;
  const other: TeamSide = side === 'home' ? 'away' : 'home';
  let options = 0;
  let samples = 0;
  for (let i = 0; i < 360 / DT && c.match.phase !== 'fullTime'; i++) {
    c.step(DT);
    if (i % 30 !== 0) continue;
    const snap = c.snapshot;
    const poss = snap.possession;
    if (snap.phase !== 'inPlay' || poss.state !== 'controlled' || poss.teamInPossession !== side || poss.ownerId === null) continue;
    const me = snap.players[poss.ownerId]!;
    const theirs = snap.players.filter((p) => p.side !== side && !p.sentOff);
    for (const m of snap.players) {
      if (m.side !== side || m.id === me.id || m.isGoalkeeper || m.sentOff) continue;
      const d = Math.hypot(m.x - me.x, m.z - me.z);
      if (d >= 3 && d <= 18 && passLaneRisk({ x: me.x, z: me.z }, { x: m.x, z: m.z }, 11, theirs, false) < 0.35) options++;
    }
    samples++;
  }
  const st = c.stats;
  return {
    goalDiff: c.match.score[side] - c.match.score[other],
    shotDiff: st[side].shots - st[other].shots,
    onTargetDiff: st[side].shotsOnTarget - st[other].shotsOnTarget,
    options,
    samples,
  };
};

describe('self-play tuning tool', () => {
  it('an empty override is the baseline: both sides play the same match', () => {
    const a = playMatch(5, 'home', {});
    const b = playMatch(5, 'home', { support: { lane: 1.3 } });
    expect(b).toEqual(a);
  });

  it('a different weight really changes how the team plays', () => {
    const a = playMatch(5, 'home', {});
    const b = playMatch(5, 'home', { support: { lane: 4, crowd: 3 }, offBall: { shiftEvery: 0.5 } });
    expect(b).not.toEqual(a);
  });

  const candidate = env.SELFPLAY;
  it.skipIf(!candidate)('candidate against the baseline (set SELFPLAY, SEEDS, FIRST, OUT)', async () => {
    const override = JSON.parse(candidate!) as TacticsOverride;
    const seeds = Number(env.SEEDS ?? 12);
    const first = Number(env.FIRST ?? 1);
    const total = { matches: 0, goalDiff: 0, shotDiff: 0, onTargetDiff: 0, options: 0, samples: 0 };
    for (let seed = first; seed < first + seeds; seed++) {
      for (const side of ['home', 'away'] as const) {
        const r = playMatch(seed, side, override);
        total.matches++;
        total.goalDiff += r.goalDiff;
        total.shotDiff += r.shotDiff;
        total.onTargetDiff += r.onTargetDiff;
        total.options += r.options;
        total.samples += r.samples;
      }
    }
    const fs = (await import('node:fs' as string)) as { writeFileSync(path: string, data: string): void };
    fs.writeFileSync(env.OUT ?? 'selfplay.json', JSON.stringify({ override, ...total }));
  }, 3_000_000);
});
