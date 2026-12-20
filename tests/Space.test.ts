import { describe, expect, it } from 'vitest';
import { createMatchSnapshot, type MatchSnapshotState } from '../src/domain/models/MatchSnapshot';
import { PitchGeometry } from '../src/domain/models/PitchGeometry';
import { SpaceControl } from '../src/simulation/ai/SpaceControl';
import { arrivalTime, findInterception, reachDistance, runTime } from '../src/simulation/physics/SpatialQueries';

const pitch = new PitchGeometry();

const scene = (spots: { x: number; z: number; vx?: number }[]): MatchSnapshotState => {
  const s = createMatchSnapshot(10);
  spots.forEach((at, i) => {
    const p = s.players[i]!;
    p.id = i;
    p.side = i < 5 ? 'home' : 'away';
    p.x = at.x;
    p.z = at.z;
    p.vx = at.vx ?? 0;
    p.facing = (at.vx ?? 0) < 0 ? Math.PI : 0;
  });
  return s;
};

describe('Arrival-time model', () => {
  it('reachDistance and runTime agree, and cap at top speed', () => {
    for (const d of [0.5, 2, 6, 15]) {
      expect(reachDistance(runTime(d, 0, 6.6), 0, 6.6)).toBeCloseTo(d, 6);
      expect(reachDistance(runTime(d, 4, 6.6), 4, 6.6)).toBeCloseTo(d, 6);
    }
    expect(reachDistance(10, 0, 6.6)).toBeLessThan(66);
    expect(runTime(100, 6.6, 6.6)).toBeCloseTo(100 / 6.6, 6);
  });

  it('a runner arrives sooner than a standing player; running the other way is slower still', () => {
    const s = scene([{ x: 0, z: 0 }, { x: 0, z: 0, vx: 6 }, { x: 0, z: 0, vx: -6 }]);
    const t = (i: number): number => arrivalTime(s.players[i]!, 8, 0, 6.6);
    expect(t(1)).toBeLessThan(t(0));
    expect(t(2)).toBeGreaterThan(t(0));
  });

  it('a standing player is slower than distance / top speed over a short run (he must accelerate)', () => {
    const s = scene([{ x: 0, z: 0 }]);
    expect(arrivalTime(s.players[0]!, 3, 0, 6.6)).toBeGreaterThan(3 / 6.6 + 0.1);
  });

  it('interception is later for a player who must first stop and turn back', () => {
    const ball = { x: 6, y: 0.11, z: 0, vx: 0, vy: 0, vz: 0, grounded: true };
    const s = scene([{ x: 0, z: 0, vx: 6 }, { x: 0, z: 0, vx: -6 }]);
    expect(findInterception(s.players[1]!, ball, 6.6).time).toBeGreaterThan(findInterception(s.players[0]!, ball, 6.6).time);
  });
});

describe('Space control map', () => {
  it('space next to a player is his, space between two is shared, and the totals add up', () => {
    const map = new SpaceControl(pitch);
    map.update(scene([{ x: -10, z: 0 }, { x: -10, z: 5 }, { x: -12, z: -5 }, { x: -14, z: 0 }, { x: -18, z: 0 }, { x: 10, z: 0 }, { x: 10, z: 5 }, { x: 12, z: -5 }, { x: 14, z: 0 }, { x: 18, z: 0 }]));
    expect(map.control('home', -10, 0)).toBeGreaterThan(0.9);
    expect(map.control('away', 10, 0)).toBeGreaterThan(0.9);
    expect(map.control('home', 0, 0)).toBeGreaterThan(0.35);
    expect(map.control('home', 0, 0)).toBeLessThan(0.65);
    expect(map.control('home', 3, 3) + map.control('away', 3, 3)).toBeCloseTo(1, 6);
    expect(map.share('home') + map.share('away')).toBeCloseTo(1, 5);
    expect(map.share('home')).toBeGreaterThan(0.4);
    expect(map.share('home')).toBeLessThan(0.6);
  });

  it('a runner owns more ground ahead of him than behind', () => {
    const map = new SpaceControl(pitch);
    const spots = [{ x: 0, z: 0, vx: 6 }, { x: -18, z: 8 }, { x: -18, z: -8 }, { x: -18, z: 4 }, { x: -18, z: -4 }, { x: 12, z: 0 }, { x: 14, z: 6 }, { x: 14, z: -6 }, { x: 16, z: 3 }, { x: 16, z: -3 }];
    map.update(scene(spots));
    const ahead = map.control('home', 6, 0);
    spots[0] = { x: 0, z: 0, vx: -6 };
    const flipped = new SpaceControl(pitch);
    flipped.update(scene(spots));
    expect(ahead).toBeGreaterThan(flipped.control('home', 6, 0));
  });

  it('answers for points off the grid without throwing', () => {
    const map = new SpaceControl(pitch);
    map.update(scene([{ x: 0, z: 0 }]));
    expect(Number.isFinite(map.control('home', 999, -999))).toBe(true);
  });
});
