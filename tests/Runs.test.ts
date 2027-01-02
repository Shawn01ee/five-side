import { describe, expect, it } from 'vitest';
import { DefaultAwayTeam, DefaultHomeTeam } from '../src/application/DefaultRosters';
import { createMatch } from '../src/application/MatchFactory';
import { createMatchSnapshot, type MatchSnapshot, type MatchSnapshotState } from '../src/domain/models/MatchSnapshot';
import { PitchGeometry } from '../src/domain/models/PitchGeometry';
import type { PlayerRole } from '../src/domain/models/Types';
import { StyleTraits, type PlayStyleId } from '../src/domain/rules/PlayStyleTraits';
import type { RunKind } from '../src/simulation/ai/MovementStyles';
import type { TeamTactics } from '../src/simulation/ai/TeamTactics';
import { evaluatePassOptions } from '../src/simulation/actions/PassingSystem';
import { DT, humanMatch } from './support/TestHarness';

const pitch = new PitchGeometry();
const ROLES: PlayerRole[] = ['GK', 'FIX', 'ALA_L', 'ALA_R', 'PIV'];
const PIV = 4;

/** Home (ids 0-4) attack +x; the left ala has the ball on the wing in midfield, their back line is in front of him. */
const scene = (carrier = 2): MatchSnapshotState => {
  const s = createMatchSnapshot(10);
  s.phase = 'inPlay';
  s.attackDirection.home = 1;
  s.attackDirection.away = -1;
  const at = [[-19, 0], [-6, 0], [-1, -5.5], [1, 6], [6, 0], [19, 0], [3, -4], [9, -2.5], [9, 3.5], [8, 1]] as const;
  at.forEach(([x, z], i) => {
    const p = s.players[i]!;
    p.id = i;
    p.side = i < 5 ? 'home' : 'away';
    p.role = ROLES[i % 5]!;
    p.isGoalkeeper = i % 5 === 0;
    p.x = x;
    p.z = z;
  });
  s.possession.state = 'controlled';
  s.possession.ownerId = carrier;
  s.possession.ownerSide = 'home';
  s.possession.teamInPossession = 'home';
  s.players[carrier]!.hasBall = true;
  s.ball.x = s.players[carrier]!.x;
  s.ball.z = s.players[carrier]!.z;
  return s;
};

/** Plays CPU football with the home side in `styles` (by squad place) and reports every step of open play. */
const watch = (styles: Partial<Record<number, PlayStyleId>>, seconds: number, seed: number, each: (s: MatchSnapshot, t: TeamTactics) => void): void => {
  const home = { ...DefaultHomeTeam, players: DefaultHomeTeam.players.map((p, i) => (styles[i] ? { ...p, playStyle: styles[i]! } : p)) };
  const rt = createMatch({ home, away: DefaultAwayTeam, seed });
  const { tactics } = (rt.coordinator as unknown as { sys: { tactics: { home: TeamTactics } } }).sys;
  for (let i = 0; i < seconds / DT; i++) {
    rt.coordinator.step(DT);
    if (rt.coordinator.snapshot.phase === 'inPlay') each(rt.coordinator.snapshot, tactics.home);
  }
};

/** What the man in `role` does off the ball over a few minutes, by kind of run. */
const runsOf = (style: PlayStyleId, role: PlayerRole = 'PIV'): Map<RunKind, number> => {
  const seen = new Map<RunKind, number>();
  const place = DefaultHomeTeam.players.findIndex((p) => p.role === role);
  for (const seed of [1, 2, 3]) {
    let was: RunKind | null = null;
    watch({ [place]: style }, 100, seed, (_s, t) => {
      const run = t.runOf(place);
      if (run && run !== was) seen.set(run, (seen.get(run) ?? 0) + 1);
      was = run;
    });
  }
  return seen;
};
const share = (runs: Map<RunKind, number>, ...kinds: RunKind[]): number =>
  kinds.reduce((n, k) => n + (runs.get(k) ?? 0), 0) / Math.max(1, [...runs.values()].reduce((a, b) => a + b, 0));

describe('Off-ball runs by play style', () => {
  const runs = new Map(([['speedster', 'ALA_L'], ['playmaker', 'ALA_L'], ['dribbler', 'ALA_L'], ['finisher', 'PIV']] as const).map(([id, role]) => [id, runsOf(id, role)] as const));
  const of = (id: 'speedster' | 'playmaker' | 'finisher' | 'dribbler', ...kinds: RunKind[]): number => share(runs.get(id)!, ...kinds);

  it('each style has its own game: long runs, the pocket, or across and round the marker', () => {
    expect(of('speedster', 'behind')).toBeGreaterThan(2 * of('playmaker', 'behind'));
    expect(of('playmaker', 'pocket')).toBeGreaterThan(2 * of('speedster', 'pocket'));
    expect(of('finisher', 'diagonal', 'checkSpin')).toBeGreaterThan(2 * of('playmaker', 'diagonal', 'checkSpin'));
  });

  it.each(['speedster', 'playmaker', 'dribbler', 'finisher'] as const)(
    'and in his usual position the %s does not do one thing only',
    (id) => {
      const seen = runs.get(id)!;
      expect(seen.size).toBeGreaterThanOrEqual(3);
      expect(Math.max(...seen.values()) / [...seen.values()].reduce((a, b) => a + b, 0)).toBeLessThan(0.8);
    },
  );

  it('two at most are away at once, never the man on the ball, and somebody fills in for the fixo', () => {
    let covered = 0;
    let fixoAway = 0;
    const fixo = DefaultHomeTeam.players.findIndex((p) => p.role === 'FIX');
    for (const seed of [4, 5, 6, 7]) {
      watch({ [fixo]: 'defender' }, 120, seed, (s, t) => {
        const away = s.players.filter((p) => p.side === 'home' && t.runOf(p.id));
        expect(away.length).toBeLessThanOrEqual(2);
        if (s.possession.state === 'controlled' && s.possession.ownerSide === 'home' && s.possession.teamInPossession === 'home' && t.runOf(fixo)) {
          fixoAway++;
          if (s.players.some((p) => p.side === 'home' && t.assignment(p.id).kind === 'cover')) covered++;
        }
      });
    }
    expect(fixoAway).toBeGreaterThan(40);
    expect(covered / fixoAway).toBeGreaterThan(0.8);
  });

  it('keeps a man up front: he comes short only while somebody else goes long', () => {
    let short = 0;
    for (const seed of [9, 10, 11, 12]) {
      const was = new Map<number, RunKind | null>();
      watch({}, 100, seed, (s, t) => {
        const dir = s.attackDirection.home;
        const mates = s.players.filter((p) => p.side === 'home' && !p.isGoalkeeper && p.id !== s.possession.ownerId);
        const first = mates.reduce((a, b) => (b.x * dir > a.x * dir ? b : a));
        for (const p of mates) {
          const run = t.runOf(p.id);
          if (run === 'pocket' && was.get(p.id) !== 'pocket') {
            short++;
            if (p.id === first.id) expect(mates.some((m) => m.id !== p.id && t.runOf(m.id) !== null)).toBe(true);
          }
          was.set(p.id, run);
        }
      });
    }
    expect(short).toBeGreaterThan(5);
  });

  it('with the ball near their goal somebody goes into the area for it', () => {
    let arrived = 0;
    for (const seed of [11, 12, 13, 14, 15, 16, 17, 18]) {
      let was = false;
      watch({}, 100, seed, (s, t) => {
        const runner = s.players.find((p) => p.side === 'home' && t.runOf(p.id) === 'arrive');
        if (runner && !was) {
          arrived++;
          const to = t.assignment(runner.id);
          expect(pitch.halfLength - to.x * s.attackDirection.home).toBeLessThan(6);
          expect(Math.abs(to.z)).toBeLessThan(3);
        }
        was = runner !== undefined;
      });
    }
    expect(arrived).toBeGreaterThan(3);
  });

  it('gives and goes: having passed, he runs on ahead, and now and then he is the pass back', () => {
    let went = 0;
    let offered = 0;
    for (const seed of [6, 7, 8]) {
      const was = new Set<number>();
      watch({}, 240, seed, (s, t) => {
        for (const p of s.players) {
          if (p.side !== 'home') continue;
          const going = t.runOf(p.id) === 'giveGo';
          if (going && !was.has(p.id)) {
            went++;
            was.add(p.id);
            expect((t.assignment(p.id).x - p.x) * s.attackDirection.home).toBeGreaterThan(2);
          } else if (!going) was.delete(p.id);
          if (going && s.possession.ownerId !== null && t.patternPass(s.possession.ownerId)?.receiverId === p.id) offered++;
        }
      });
      if (went > 5 && offered > 0) break; // seen enough
    }
    expect(went).toBeGreaterThan(5);
    expect(offered).toBeGreaterThan(0);
  });

  it('is off for the player the user controls', () => {
    const m = humanMatch(9);
    const { tactics } = (m.runtime.coordinator as unknown as { sys: { tactics: { home: TeamTactics } } }).sys;
    let since = 0;
    let who = -1;
    for (let i = 0; i < 60 / DT; i++) {
      if (i % 90 === 0) m.input.hold('shortPass');
      if (i % 90 === 12) m.input.release('shortPass');
      m.run(DT);
      const mine = m.runtime.coordinator.snapshot.players.find((p) => p.isHumanControlled);
      since = mine && mine.id === who ? since + DT : 0;
      who = mine?.id ?? -1;
      // (The plan is refreshed ten times a second, so a run is dropped a moment after he takes over.)
      if (mine && since > 0.15) expect(tactics.home.runOf(mine.id)).toBeNull();
    }
  });

  it('every style tells the team editor how it moves', () => {
    for (const [id, trait] of Object.entries(StyleTraits)) if (id !== 'goalkeeper') expect(trait.movement.length, id).toBeGreaterThan(5);
  });
});

describe('Around the runs', () => {
  it('a through ball for a man drifting sideways or back still goes into the space ahead of him', () => {
    for (const [vx, vz] of [[0, 3], [-0.4, -3], [2, 4], [4, 0]] as const) {
      const s = scene();
      s.players[PIV]!.vx = vx;
      s.players[PIV]!.vz = vz;
      const plan = evaluatePassOptions({ snapshot: s, passer: s.players[2]!, aim: null, style: 'through', attackDirection: 1, halfLength: pitch.halfLength, halfWidth: pitch.halfWidth, onlyId: PIV })!;
      expect(plan.targetX, `${vx},${vz}`).toBeGreaterThan(s.players[PIV]!.x + 1.5);
    }
  });

  it('nobody is pushed through the boards to make room for a kick-in', () => {
    const rt = createMatch({ home: DefaultHomeTeam, away: DefaultHomeTeam, seed: 3 });
    const c = rt.coordinator;
    for (let i = 0; i < 40 / DT && c.snapshot.phase !== 'inPlay'; i++) c.step(DT);
    const { match, restarts } = (c as unknown as { sys: { match: { awardRestart(t: string, side: string, x: number, z: number): boolean }; restarts: { beginSetPiece(): void } } }).sys;
    const z = pitch.halfWidth;
    expect(match.awardRestart('kickIn', 'home', 4, z)).toBe(true);
    restarts.beginSetPiece();
    // Defenders who ran off the court over the line stand between the ball and the boards.
    const spots = [[4.2, z + 0.9], [3.5, z + 1.2], [4, z + 1]] as const;
    rt.world.away.getOutfieldPlayers().slice(0, 3).forEach((p, i) => p.placeAt(spots[i]![0], spots[i]![1], 0));
    for (let i = 0; i < 1 / DT; i++) {
      c.step(DT);
      for (const p of rt.world.players) {
        expect(Math.abs(p.position.z)).toBeLessThanOrEqual(pitch.boardsHalfWidth);
        expect(Math.abs(p.position.x)).toBeLessThanOrEqual(pitch.boardsHalfLength);
      }
    }
  });
});
