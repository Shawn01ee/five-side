import { describe, expect, it } from 'vitest';
import { SeededRandom } from '../src/domain/math/SeededRandom';
import { formationById } from '../src/domain/models/Formation';
import { createMatchSnapshot, type MatchSnapshotState } from '../src/domain/models/MatchSnapshot';
import { PitchGeometry } from '../src/domain/models/PitchGeometry';
import type { PlayerRole, TacticalPhase } from '../src/domain/models/Types';
import { AttackPatterns } from '../src/simulation/ai/AttackPatterns';
import { FormationSystem } from '../src/simulation/ai/FormationSystem';
import { SpaceControl } from '../src/simulation/ai/SpaceControl';
import { TeamTactics } from '../src/simulation/ai/TeamTactics';
import { evaluatePasses } from '../src/simulation/ai/UtilityAI';
import { cpuMatch, DT } from './support/TestHarness';

const pitch = new PitchGeometry();
const roles: readonly PlayerRole[] = ['GK', 'FIX', 'ALA_L', 'ALA_R', 'PIV'];
type Point = readonly [number, number];

function possession(s: MatchSnapshotState, owner: number): void {
  const player = s.players[owner]!;
  Object.assign(s.possession, {
    state: 'controlled',
    ownerId: owner,
    ownerSide: player.side,
    lastTouchId: owner,
    lastTouchSide: player.side,
    intendedReceiverId: null,
    teamInPossession: player.side,
  });
  Object.assign(s.ball, { x: player.x, z: player.z });
}

function scene(home: readonly Point[], away: readonly Point[], owner: number): MatchSnapshotState {
  const s = createMatchSnapshot(10);
  s.phase = 'inPlay';
  const points = [[-19, 0] as const, ...home, [19, 0] as const, ...away];
  for (const [id, [x, z]] of points.entries()) {
    const role = roles[id % 5]!;
    Object.assign(s.players[id]!, { id, side: id < 5 ? 'home' : 'away', role, isGoalkeeper: role === 'GK', x, z });
  }
  possession(s, owner);
  return s;
}

function createPatterns(s: MatchSnapshotState, phase: TacticalPhase) {
  const space = new SpaceControl(pitch);
  const patterns = new AttackPatterns('home', pitch, space);
  const update = (time: number): void => {
    space.update(s);
    patterns.update(s, phase, s.players.filter((p) => p.side === 'home'), s.players.filter((p) => p.side === 'away'), time);
  };
  update(1);
  return { patterns, update };
}

describe('Attacking patterns', () => {
  it('opens a passing angle in a two-on-one', () => {
    const s = scene([[-9, 0], [0, 0], [4, 4], [-7, -5]], [[4, -1.5], [11, -8], [14, 7], [16, -4]], 2);
    const { patterns } = createPatterns(s, 'progression');
    expect(patterns.kind).toBe('twoOnOne');
    expect(patterns.runFor(3)?.x).toBeGreaterThan(4);
    expect(patterns.passFor(2)?.receiverId).toBe(3);
  });

  it('offers a return pass after the pivot receives, and abandons it on a turnover', () => {
    const s = scene([[-2, 0], [-4, -7], [-5, 7], [5, 0]], [[-9, -8], [-8, 8], [13, -7], [13, 7]], 1);
    const { patterns, update } = createPatterns(s, 'progression');
    expect(patterns.kind).toBe('pivotLayoff');
    expect(patterns.passFor(1)?.receiverId).toBe(4);
    expect(patterns.runFor(1)).toBeDefined();
    Object.assign(s.possession, { state: 'pass', ownerId: null, lastTouchId: 1, intendedReceiverId: 4 });
    update(1.1);
    expect(patterns.kind).toBe('pivotLayoff');
    expect(patterns.passFor(1)).toBeNull();
    possession(s, 4);
    update(1.7);
    const run = patterns.runFor(1)!;
    Object.assign(s.players[1]!, { x: run.x, z: run.z });
    update(1.9);
    expect(patterns.passFor(4)?.receiverId).toBe(1);
    possession(s, 6);
    update(2);
    expect(patterns.kind).toBeNull();
    expect(patterns.passFor(4)).toBeNull();
  });

  it('sends an opposite winger to the far post and waits for him to arrive', () => {
    const s = scene([[3, 1], [15, -6], [14, 4], [10, -4]], [[8, -8], [3, -4], [6, 7], [8, 1]], 2);
    s.players[5]!.z = -4; // The keeper is covering the near post.
    const { patterns, update } = createPatterns(s, 'finalThird');
    expect(patterns.kind).toBe('farPost');
    expect(patterns.passFor(2)).toBeNull();
    const run = patterns.runFor(3)!;
    expect(run.z).toBeGreaterThan(0);
    Object.assign(s.players[3]!, { x: run.x, z: run.z });
    update(2);
    expect(patterns.passFor(2)?.receiverId).toBe(3);
  });

  it('sends an overlapping teammate ahead and outside the carrier', () => {
    const s = scene([[-8, 0], [0, -5], [8, 7], [-1, -4]], [[8, 2], [11, 7], [12, -2], [15, 6]], 2);
    const { patterns } = createPatterns(s, 'progression');
    expect(patterns.kind).toBe('overlap');
    expect(patterns.runFor(4)).toMatchObject({ x: 4.5, z: -7.1 });
  });

  it('uses a distinct third player when the direct lane to him is blocked', () => {
    const s = scene([[-7, -5], [0, 0], [5, 4], [0, 6]], [[1.7, 1.2], [13, -8], [12, -5], [14, 7]], 2);
    const { patterns, update } = createPatterns(s, 'progression');
    expect(patterns.kind).toBe('thirdMan');
    expect(patterns.passFor(2)?.receiverId).toBe(4);
    expect(patterns.runFor(3)).toBeDefined();
    possession(s, 4);
    update(1.6);
    expect(patterns.passFor(4)?.receiverId).toBe(3);
  });

  it('switches out of pressure to the opposite flank', () => {
    const s = scene([[-9, 1], [-3, -6], [-1, 6], [8, -1]], [[-1, -7], [7, -5], [10, -3], [12, 0]], 2);
    const { patterns } = createPatterns(s, 'progression');
    expect(patterns.kind).toBe('switchPlay');
    expect(patterns.passFor(2)).toEqual({ receiverId: 3, style: 'ground' });
  });

  it('reverses the far-post run when attacking the opposite end', () => {
    const s = scene([[3, 1], [15, -6], [14, 4], [10, -4]], [[8, -8], [3, -4], [6, 7], [8, 1]], 2);
    s.players[5]!.z = -4;
    s.attackDirection = { home: -1, away: 1 };
    for (const p of s.players) {
      p.x *= -1;
      p.z *= -1;
    }
    possession(s, 2);
    const { patterns } = createPatterns(s, 'finalThird');
    expect(patterns.kind).toBe('farPost');
    expect(patterns.runFor(3)).toMatchObject({ x: -(pitch.halfLength - 2.7), z: -1.6 });
  });

  it('feeds the runner to the existing pass evaluator but drops the preference if the lane closes', () => {
    const s = scene([[-9, 1], [-3, -6], [-1, 6], [8, -1]], [[-1, -7], [7, -5], [10, -3], [12, 0]], 2);
    const tactics = new TeamTactics('home', new FormationSystem(formationById('1-2-1'), pitch), pitch, new SeededRandom(1));
    tactics.update(s, 1);
    const suggestion = tactics.patternPass(2);
    expect(suggestion?.receiverId).toBe(3);
    const carrier = s.players[2]!;
    expect(evaluatePasses(s, carrier, 1, pitch, suggestion)?.targetId).toBe(3);
    Object.assign(s.players[6]!, { x: -2, z: 0 });
    expect(evaluatePasses(s, carrier, 1, pitch, suggestion)?.targetId).toBeUndefined();
  });
});

it('executes directed pattern passes during a regular CPU match', () => {
  const rt = cpuMatch(4, 90);
  const directedPasses: number[] = [];
  rt.coordinator.events.on('BallKicked', ({ playerId, kind }) => {
    const kick = rt.world.player(playerId).action.kickIntent;
    if ((kind === 'pass' || kind === 'lofted') && kick?.kind === 'pass' && kick.targetId !== null) directedPasses.push(kick.targetId);
  });
  // Allow for goals and foul restarts while the match clock is stopped.
  for (let i = 0; i < 120 * 250 && rt.coordinator.match.phase !== 'fullTime'; i++) rt.coordinator.step(DT);
  expect(rt.coordinator.match.phase).toBe('fullTime');
  expect(directedPasses.length).toBeGreaterThan(0);
});
