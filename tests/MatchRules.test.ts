import { describe, expect, it } from 'vitest';
import type { BallRuleContext } from '../src/domain/interfaces/IMatchRules';
import { PitchGeometry } from '../src/domain/models/PitchGeometry';
import type { TeamSide } from '../src/domain/models/Types';
import { FutsalRules } from '../src/domain/rules/FutsalRules';

const pitch = new PitchGeometry();
const rules = new FutsalRules(pitch);
const R = 0.11;
const L = pitch.halfLength;

const ctx = (
  from: [number, number, number],
  to: [number, number, number],
  lastTouchSide: TeamSide | null = 'home',
): BallRuleContext => ({
  previous: { x: from[0], y: from[1], z: from[2] },
  current: { x: to[0], y: to[1], z: to[2] },
  ballRadius: R,
  lastTouchSide,
  attackDirection: { home: 1, away: -1 },
});

describe('FutsalRules', () => {
  it('awards a goal only once the whole ball has crossed the line inside the goal', () => {
    // Ball centre on the line: most of it is over, but not all of it.
    expect(rules.evaluateBall(ctx([L - 0.3, 0.5, 0], [L + 0.05, 0.5, 0]))).toBeNull();
    const goal = rules.evaluateBall(ctx([L + 0.05, 0.5, 0], [L + 0.2, 0.5, 0]));
    expect(goal).toEqual({ type: 'goal', goalSign: 1, scoringSide: 'home' });
  });

  it('detects a fast ball that crosses the line within a single step', () => {
    const goal = rules.evaluateBall(ctx([L - 0.4, 0.4, 0.2], [L + 0.4, 0.4, 0.2]));
    expect(goal?.type).toBe('goal');
  });

  it('rejects balls wide of the posts or over the crossbar', () => {
    const wide = rules.evaluateBall(ctx([L - 0.2, 0.3, 2.5], [L + 0.3, 0.3, 2.5], 'home'));
    expect(wide).toMatchObject({ type: 'outOfPlay', restart: 'goalClearance', side: 'away' });
    const over = rules.evaluateBall(ctx([L - 0.2, 2.4, 0], [L + 0.3, 2.4, 0], 'home'));
    expect(over?.type).toBe('outOfPlay');
  });

  it('gives a corner when the defending side touched it last', () => {
    const corner = rules.evaluateBall(ctx([L - 0.2, 0.3, 4], [L + 0.3, 0.3, 4], 'away'));
    expect(corner).toMatchObject({ type: 'outOfPlay', restart: 'corner', side: 'home', spotX: L, spotZ: pitch.halfWidth });
  });

  it('scores own goals for the other side', () => {
    const own = rules.evaluateBall(ctx([-L + 0.2, 0.3, 0], [-L - 0.3, 0.3, 0], 'home'));
    expect(own).toEqual({ type: 'goal', goalSign: -1, scoringSide: 'away' });
  });

  it('awards a kick-in to the other team at the crossing point', () => {
    const W = pitch.halfWidth;
    const out = rules.evaluateBall(ctx([5, 0.11, W - 0.1], [5.4, 0.11, W + 0.3], 'home'));
    expect(out).toMatchObject({ type: 'outOfPlay', restart: 'kickIn', side: 'away', spotZ: W });
    if (out?.type === 'outOfPlay') expect(out.spotX).toBeGreaterThan(5);
  });

  it('ignores balls that stay in play', () => {
    expect(rules.evaluateBall(ctx([0, 0.11, 0], [0.5, 0.11, 0.3]))).toBeNull();
  });
});
