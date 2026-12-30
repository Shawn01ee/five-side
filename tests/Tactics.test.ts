import { describe, expect, it } from 'vitest';
import { DefaultAwayTeam, DefaultHomeTeam } from '../src/application/DefaultRosters';
import { createMatch } from '../src/application/MatchFactory';
import { SeededRandom } from '../src/domain/math/SeededRandom';
import { FormationList, Formations, formationById, isInside } from '../src/domain/models/Formation';
import { createMatchSnapshot, type MatchSnapshotState } from '../src/domain/models/MatchSnapshot';
import { PitchGeometry } from '../src/domain/models/PitchGeometry';
import type { PlayerRole, TacticalPhase, TeamSide } from '../src/domain/models/Types';
import { checkTeam, repairTeam, ROLES } from '../src/domain/rules/RosterRules';
import { FormationSystem } from '../src/simulation/ai/FormationSystem';
import { TeamTactics } from '../src/simulation/ai/TeamTactics';
import { cpuMatch, runSteps } from './support/TestHarness';

const pitch = new PitchGeometry();
const L = pitch.halfLength;

/** Home players are ids 0-4 (GK, FIX, ALA_L, ALA_R, PIV), attacking +x; away are 5-9, attacking -x. */
const HOME_ROLES: PlayerRole[] = ['GK', 'FIX', 'ALA_L', 'ALA_R', 'PIV'];

interface Spot {
  x: number;
  z: number;
}

const world = (home: Spot[], away: Spot[], ball: Spot, owner: number | null, phase: MatchSnapshotState['phase'] = 'inPlay'): MatchSnapshotState => {
  const s = createMatchSnapshot(10);
  s.phase = phase;
  s.attackDirection.home = 1;
  s.attackDirection.away = -1;
  [...home, ...away].forEach((at, i) => {
    const p = s.players[i]!;
    p.id = i;
    p.side = i < 5 ? 'home' : 'away';
    p.role = HOME_ROLES[i % 5]!;
    p.isGoalkeeper = i % 5 === 0;
    p.x = at.x;
    p.z = at.z;
  });
  s.ball.x = ball.x;
  s.ball.z = ball.z;
  if (owner !== null) {
    s.players[owner]!.hasBall = true;
    s.possession.state = 'controlled';
    s.possession.ownerId = owner;
    s.possession.ownerSide = owner < 5 ? 'home' : 'away';
    s.possession.teamInPossession = s.possession.ownerSide;
    s.ball.x = s.players[owner]!.x;
    s.ball.z = s.players[owner]!.z;
  } else {
    s.possession.state = 'free';
  }
  return s;
};

const tacticsFor = (side: TeamSide, formationId = '1-2-1'): TeamTactics =>
  new TeamTactics(side, new FormationSystem(formationById(formationId), pitch), pitch, new SeededRandom(3));

/** A home attack with the carrier (the fixo, id 1) at `ballX`, everyone else in reasonable places. */
const homeAttack = (ballX: number, ballZ = 0): MatchSnapshotState =>
  world(
    [{ x: -L + 1, z: 0 }, { x: ballX, z: ballZ }, { x: ballX + 3, z: -6 }, { x: ballX + 3, z: 6 }, { x: ballX + 7, z: 0 }],
    [{ x: L - 1, z: 0 }, { x: ballX + 10, z: -3 }, { x: ballX + 10, z: 3 }, { x: ballX + 13, z: -6 }, { x: ballX + 13, z: 6 }],
    { x: ballX, z: ballZ },
    1,
  );

/**
 * Home attack +x, away attack -x. Away's outfield players pressed deep into our half
 * (low x): with the ball won at x = -4 only one of them (id 9) is still between it and
 * their own goal, so it is a counter. `owner` 6 = they have it, 1 = we have it.
 */
const counterScene = (owner: 1 | 6, backTwo = false): MatchSnapshotState =>
  world(
    [{ x: -L + 1, z: 0 }, { x: -4, z: 0 }, { x: -2, z: -6 }, { x: -2, z: 6 }, { x: 2, z: 0 }],
    [{ x: L - 1, z: 0 }, { x: -9, z: -2 }, { x: backTwo ? 3 : -8, z: 3 }, { x: -7, z: 0 }, { x: 4, z: 5 }],
    { x: owner === 1 ? -4 : -9, z: owner === 1 ? 0 : -2 },
    owner,
  );

const phaseOf = (t: TeamTactics, s: MatchSnapshotState, time: number): TacticalPhase => {
  t.update(s, time);
  return t.phase;
};

describe('Formations', () => {
  it('are registered in the editor order and every one has a slot for every role', () => {
    expect(FormationList.map((f) => f.id)).toEqual(['1-2-1', '2-2', '4-0', '1-3', '2-1-1', '1-1-2', '3-0-1']);
    for (const f of FormationList) {
      expect(Formations[f.id]).toBe(f);
      expect(f.slots.map((s) => s.role).sort()).toEqual([...ROLES].sort());
      expect(f.description.length).toBeGreaterThan(5);
      for (const role of [...f.lines.flat(), ...f.key]) expect(ROLES).toContain(role);
      for (const slot of f.slots) {
        for (const spot of [slot.attack, slot.defend, slot.kickOff]) {
          expect(Math.abs(spot.x)).toBeLessThanOrEqual(1);
          expect(Math.abs(spot.z)).toBeLessThanOrEqual(1);
        }
      }
    }
    expect(formationById('nope').id).toBe('1-2-1');
  });

  it('the anchors stay on the pitch and keep the kick-off in the team\'s own half', () => {
    for (const f of FormationList) {
      const shape = new FormationSystem(f, pitch);
      const out = { x: 0, z: 0 };
      for (const role of ROLES) {
        for (const mode of ['attack', 'defend', 'kickOff'] as const) {
          for (const ball of [{ x: -L, z: 0 }, { x: 0, z: 9 }, { x: L, z: -9 }]) {
            for (const dir of [1, -1] as const) {
              shape.anchor(role, mode, dir, ball.x, ball.z, out);
              expect(Math.abs(out.x)).toBeLessThanOrEqual(L);
              expect(Math.abs(out.z)).toBeLessThanOrEqual(pitch.halfWidth);
            }
          }
        }
        if (role !== 'GK') {
          shape.anchor(role, 'kickOff', 1, 0, 0, out);
          expect(out.x).toBeLessThanOrEqual(0.5);
        }
      }
    }
  });

  it('a saved team with a formation that does not exist is repaired, and every real one is accepted', () => {
    const bad = { ...JSON.parse(JSON.stringify(DefaultHomeTeam)), formationId: 'nope' };
    expect(repairTeam(bad, DefaultHomeTeam).team.formationId).toBe('1-2-1');
    for (const f of FormationList) {
      const t = { ...DefaultHomeTeam, formationId: f.id };
      expect(repairTeam(JSON.parse(JSON.stringify(t)), DefaultHomeTeam).team.formationId).toBe(f.id);
      expect(checkTeam(t, '').filter((i) => i.level === 'error')).toEqual([]);
    }
  });
});

describe('Team phase of play', () => {
  it('in possession: build-up deep, progression in the middle, final third high up (with hysteresis)', () => {
    const t = tacticsFor('home');
    expect(phaseOf(t, homeAttack(-L * 0.7), 1)).toBe('buildUp');
    expect(phaseOf(t, homeAttack(0), 2)).toBe('progression');
    expect(phaseOf(t, homeAttack(L * 0.6), 3)).toBe('finalThird');
    // Just back over the entry line it is still the final third; well back it is not.
    expect(phaseOf(t, homeAttack(L * 0.3), 4)).toBe('finalThird');
    expect(phaseOf(t, homeAttack(L * 0.1), 5)).toBe('progression');
  });

  it('just won the ball with them caught upfield is a counter-attack, and it fades', () => {
    const t = tacticsFor('home');
    t.update(counterScene(6), 1); // they have it, deep in our half
    expect(t.phase).not.toBe('counterAttack');
    expect(phaseOf(t, counterScene(1), 1.2)).toBe('counterAttack'); // we win it; one of them is back
    // Long after the turnover the same position is ordinary play.
    expect(phaseOf(t, counterScene(1), 6)).not.toBe('counterAttack');
  });

  it('a ball won back with two of their players still back is ordinary progression, not a counter', () => {
    const t = tacticsFor('home');
    t.update(counterScene(6, true), 1);
    expect(phaseOf(t, counterScene(1, true), 1.2)).toBe('progression');
  });

  it('out of possession: counter-press right after losing it, then an organised defence', () => {
    const t = tacticsFor('home');
    const ours = world(
      [{ x: -L + 1, z: 0 }, { x: -6, z: 0 }, { x: -3, z: -6 }, { x: -3, z: 6 }, { x: 0, z: 0 }],
      [{ x: L - 1, z: 0 }, { x: 4, z: -3 }, { x: 4, z: 3 }, { x: 7, z: -6 }, { x: 7, z: 6 }],
      { x: -3, z: 0 },
      2,
    );
    t.update(ours, 1);
    const lost = world(
      [{ x: -L + 1, z: 0 }, { x: -6, z: 0 }, { x: -3, z: -6 }, { x: -3, z: 6 }, { x: 0, z: 0 }],
      [{ x: L - 1, z: 0 }, { x: -2, z: -3 }, { x: 4, z: 3 }, { x: 7, z: -6 }, { x: 7, z: 6 }],
      { x: -2, z: -3 },
      6,
    );
    expect(phaseOf(t, lost, 1.2)).toBe('counterPress');
    expect(phaseOf(t, lost, 5)).toBe('organisedDefence');
  });

  it('beaten, with fewer than two of ours goal-side of a ball in our half, is a recovery', () => {
    const t = tacticsFor('home');
    t.update(homeAttack(0), 1);
    const beaten = world(
      [{ x: -L + 1, z: 0 }, { x: -2, z: 4 }, { x: 4, z: -6 }, { x: 5, z: 6 }, { x: 8, z: 0 }],
      [{ x: L - 1, z: 0 }, { x: -10, z: 0 }, { x: -4, z: 3 }, { x: 0, z: -5 }, { x: 2, z: 5 }],
      { x: -10, z: 0 },
      6,
    );
    expect(phaseOf(t, beaten, 8)).toBe('recovery');
  });

  it('restarts are set pieces and breaks are stoppages; a loose ball is a loose ball', () => {
    const t = tacticsFor('home');
    expect(phaseOf(t, world(HOME_ROLES.map((_, i) => ({ x: -10 + i, z: 0 })), HOME_ROLES.map((_, i) => ({ x: 10 - i, z: 0 })), { x: 0, z: 0 }, null, 'kickOff'), 1)).toBe('setPiece');
    expect(phaseOf(t, world(HOME_ROLES.map((_, i) => ({ x: -10 + i, z: 0 })), HOME_ROLES.map((_, i) => ({ x: 10 - i, z: 0 })), { x: 0, z: 0 }, null, 'goal'), 2)).toBe('stoppage');
    expect(phaseOf(t, world(HOME_ROLES.map((_, i) => ({ x: -10 + i, z: 0 })), HOME_ROLES.map((_, i) => ({ x: 10 - i, z: 0 })), { x: 0, z: 0 }, null), 3)).toBe('looseBall');
  });

  it('a running match visits every in-play phase and publishes each team\'s phase', () => {
    const rt = cpuMatch(4, 120);
    const seen = new Set<TacticalPhase>();
    for (let i = 0; i < 120 * 150; i++) {
      rt.coordinator.step(1 / 120);
      const s = rt.coordinator.snapshot;
      if (s.phase === 'inPlay') {
        seen.add(s.tactics.home);
        seen.add(s.tactics.away);
      }
    }
    for (const p of ['buildUp', 'progression', 'finalThird', 'counterPress', 'organisedDefence', 'looseBall'] as const) expect(seen).toContain(p);
  });
});

describe('Role behaviour', () => {
  const assignmentOf = (t: TeamTactics, id: number): { kind: string; x: number; z: number; urgent: boolean } => t.assignment(id);

  it('the pivot pins their last line in the final third, not deeper than the edge of the area', () => {
    const t = tacticsFor('home');
    t.requestRunFor(1, 0.5); // the carrier is the runner, so the pivot plays his support role
    const s = homeAttack(L * 0.55);
    // Their deepest defender (not the keeper) is at x = L - 8.
    s.players[6]!.x = L - 8;
    t.update(s, 1);
    const piv = assignmentOf(t, 4);
    expect(t.phase).toBe('finalThird');
    expect(piv.x).toBeGreaterThanOrEqual(L - 8 - 1.7);
    expect(piv.x).toBeLessThanOrEqual(L - 6 + 1e-6);
  });

  it('the alas hold the width while building up', () => {
    const t = tacticsFor('home');
    const s = homeAttack(-L * 0.6);
    s.players[2]!.z = -1;
    s.players[3]!.z = 1;
    t.update(s, 1);
    expect(t.phase).toBe('buildUp');
    expect(assignmentOf(t, 2).z).toBeLessThanOrEqual(-pitch.halfWidth * 0.4 + 1e-6);
    expect(assignmentOf(t, 3).z).toBeGreaterThanOrEqual(pitch.halfWidth * 0.4 - 1e-6);
  });

  it('with the ball deep on one flank the far ala attacks the far post', () => {
    const t = tacticsFor('home');
    // Ball on the home team's right (+z) flank in the final third: the left ala (z < 0) goes to the far post.
    const s = homeAttack(L - 4, pitch.halfWidth - 2);
    t.update(s, 1);
    expect(t.phase).toBe('finalThird');
    const far = assignmentOf(t, 2);
    expect(far.kind).toBe('run');
    expect(far.x).toBeGreaterThan(L - 3.5);
    expect(far.z).toBeLessThan(0);
    expect(assignmentOf(t, 3).kind).not.toBe('run');
  });

  it('a counter-attack sends two runners into the space behind their last line', () => {
    const t = tacticsFor('home');
    t.update(counterScene(6), 1);
    t.update(counterScene(1), 1.2);
    expect(t.phase).toBe('counterAttack');
    const runs = [2, 3, 4].filter((id) => assignmentOf(t, id).kind === 'run');
    expect(runs.length).toBe(2);
    // Their last line is id 9 at x = 4; a counter run goes 3 m beyond it (an ordinary run 2.5 m).
    for (const id of runs) expect(assignmentOf(t, id).x).toBeGreaterThanOrEqual(4 + 3 - 1e-6);
  });

  it('the 2-1-1 brings the right ala inside, while in the 3-1 he holds the width', () => {
    const widthOf = (formationId: string): number => {
      const t = tacticsFor('home', formationId);
      t.update(homeAttack(0), 1);
      return Math.abs(assignmentOf(t, 3).z);
    };
    expect(widthOf('1-2-1')).toBeGreaterThan(pitch.halfWidth * 0.35);
    expect(widthOf('2-1-1')).toBeLessThan(widthOf('1-2-1'));
    expect(FormationList.flatMap((f) => f.slots.filter((x) => x.role.startsWith('ALA') && isInside(x)).map(() => f.id))).toEqual(['2-1-1', '1-1-2']);
  });

  it('the 3-0-1 leaves its pivot up the pitch while the others defend; the 3-1 brings him back', () => {
    const pivotAt = (formationId: string, pivotX = 4): { kind: string; x: number } => {
      const t = tacticsFor('home', formationId);
      const s = world(
        [{ x: -L + 1, z: 0 }, { x: -13, z: 0 }, { x: -11, z: -5 }, { x: -11, z: 5 }, { x: pivotX, z: 0 }],
        [{ x: L - 1, z: 0 }, { x: -7, z: 0 }, { x: -6, z: -6 }, { x: -6, z: 6 }, { x: 1, z: 0 }],
        { x: -7, z: 0 },
        6,
      );
      t.update(s, 1);
      t.update(s, 9);
      return assignmentOf(t, 4);
    };
    expect(pivotAt('3-0-1').kind).toBe('hold');
    expect(pivotAt('3-0-1').x).toBeGreaterThan(pivotAt('1-2-1').x);
    // Goal-side of the ball he defends like everybody else.
    expect(pivotAt('3-0-1', -9).kind).not.toBe('hold');
  });

  it('a low block waits on its line, and the same press in a high block engages straight away', () => {
    const pressAt = (formationId: string): { kind: string; urgent: boolean } => {
      const t = tacticsFor('home', formationId);
      // The away carrier is in their own half (x = 8), beyond a low block's pressing line.
      const away = world(
        [{ x: -L + 1, z: 0 }, { x: -8, z: 0 }, { x: -5, z: -5 }, { x: -5, z: 5 }, { x: -2, z: 0 }],
        [{ x: L - 1, z: 0 }, { x: 8, z: 0 }, { x: 10, z: -5 }, { x: 10, z: 5 }, { x: 13, z: 0 }],
        { x: 8, z: 0 },
        6,
      );
      t.update(away, 1);
      t.update(away, 9); // long after the turnover, so this is an organised defence
      expect(t.phase).toBe('organisedDefence');
      const presser = [1, 2, 3, 4].map((id) => t.assignment(id)).find((a) => a.kind === 'press' || (a.kind === 'hold' && a.targetId === 6));
      return { kind: presser?.kind ?? 'none', urgent: presser?.urgent ?? false };
    };
    // The 4-0 (low block) waits for an attacker at x = +8 (their half): 'hold'. The 1-3 (high block) presses.
    expect(pressAt('4-0').kind).toBe('hold');
    expect(pressAt('1-3').kind).toBe('press');
  });

  it('the 1-3 counter-presses with two: the second cuts the pass to their most advanced player', () => {
    const t = tacticsFor('home', '1-3');
    t.update(homeAttack(0), 1);
    const lost = world(
      [{ x: -L + 1, z: 0 }, { x: -8, z: 0 }, { x: -3, z: -6 }, { x: -3, z: 6 }, { x: 0, z: 0 }],
      [{ x: L - 1, z: 0 }, { x: -2, z: -1 }, { x: 4, z: 6 }, { x: 8, z: -5 }, { x: 12, z: 4 }],
      { x: -2, z: -1 },
      6,
    );
    t.update(lost, 1.2);
    expect(t.phase).toBe('counterPress');
    // Their most advanced player is the one closest to our goal: id 7 at x = 4 (id 9 is furthest back).
    const outletMarkers = [1, 2, 3, 4].map((id) => t.assignment(id)).filter((a) => a.kind === 'mark' && a.targetId === 7);
    expect(outletMarkers.length).toBeGreaterThanOrEqual(1);
  });

  it('marking picks up the most dangerous attacker first and keeps its man', () => {
    const t = tacticsFor('home');
    const s = world(
      [{ x: -L + 1, z: 0 }, { x: -12, z: -2 }, { x: -9, z: -6 }, { x: -9, z: 6 }, { x: -4, z: 0 }],
      [{ x: L - 1, z: 0 }, { x: -3, z: 0 }, { x: -14, z: 4 }, { x: -6, z: -5 }, { x: 2, z: 6 }],
      { x: -3, z: 0 },
      6,
    );
    t.update(s, 1);
    t.update(s, 9);
    const marking = new Map<number, number>();
    for (const id of [1, 2, 3, 4]) {
      const a = t.assignment(id);
      if (a.targetId !== null) marking.set(id, a.targetId);
    }
    // The attacker closest to our goal (id 7 at x = -14) is picked up by someone.
    expect([...marking.values()]).toContain(7);
    // Nudge the world slightly: nobody swaps men.
    const nudged = world(
      [{ x: -L + 1, z: 0 }, { x: -12, z: -2 }, { x: -9, z: -6 }, { x: -9, z: 6 }, { x: -4, z: 0 }],
      [{ x: L - 1, z: 0 }, { x: -3.4, z: 0.2 }, { x: -13.6, z: 4 }, { x: -6.2, z: -5 }, { x: 2.2, z: 6 }],
      { x: -3.4, z: 0.2 },
      6,
    );
    t.update(nudged, 9.5);
    for (const [id, target] of marking) expect(t.assignment(id).targetId).toBe(target);
  });
});

describe('Every formation plays a sound match', () => {
  for (const f of FormationList) {
    it(`${f.label}: both sides, no stalls, shots happen, the players stay on the pitch`, () => {
      const m = cpuMatchWith(f.id);
      let stuck = 0;
      let last = '';
      let maxOut = 0;
      for (let i = 0; i < 120 * 90; i++) {
        m.coordinator.step(1 / 120);
        const s = m.coordinator.snapshot;
        for (const p of s.players) maxOut = Math.max(maxOut, Math.abs(p.x) - m.pitch.boardsHalfLength, Math.abs(p.z) - m.pitch.boardsHalfWidth);
        if (i % 600 === 0) {
          const key = `${s.ball.x.toFixed(1)},${s.ball.z.toFixed(1)}`;
          if (key === last && s.phase === 'inPlay') stuck++;
          last = key;
        }
      }
      expect(stuck).toBeLessThan(3);
      expect(maxOut).toBeLessThanOrEqual(0);
      const st = m.coordinator.stats;
      expect(st.home.shots + st.away.shots).toBeGreaterThan(0);
    });
  }

  it('a match is still deterministic with the tactics in place', () => {
    const run = (): string => {
      const rt = cpuMatch(5, 60);
      runSteps(rt, 40);
      const s = rt.coordinator.snapshot;
      return JSON.stringify([s.ball, s.score, s.tactics, s.players.map((p) => [p.x.toFixed(4), p.z.toFixed(4)])]);
    };
    expect(run()).toBe(run());
  });
});

const cpuMatchWith = (formationId: string, seed = 11): ReturnType<typeof createMatch> =>
  createMatch({
    home: { ...DefaultHomeTeam, formationId },
    away: { ...DefaultAwayTeam, formationId: formationId === '1-2-1' ? '1-3' : '1-2-1' },
    seed,
    halfDurationSeconds: 60,
  });

