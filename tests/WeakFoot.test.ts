import { describe, expect, it } from 'vitest';
import { GameplayConfig } from '../src/config/GameplayConfig';
import { createMatchSnapshot } from '../src/domain/models/MatchSnapshot';
import { RigMaterialCache } from '../src/rendering/views/PlayerRig';
import { PlayerView } from '../src/rendering/views/PlayerView';
import { DT, humanMatch } from './support/TestHarness';

const view = (strongLeg: 0 | 1): PlayerView =>
  new PlayerView(0, {
    height: 1.8, skin: 0xb38a6a, hair: 0x322525, hairStyle: 0, jersey: 0x329565, sleeve: 0x329565, shorts: 0xffffff,
    socks: 0xffffff, boots: 0x101010, longSleeves: false, numberTexture: null,
  }, new RigMaterialCache(), strongLeg);

/** A kick starting while facing +x, sent toward (dx, dz). */
const kickLeg = (strongLeg: 0 | 1, kind: 'pass' | 'shot', dx: number, dz: number): number => {
  const v = view(strongLeg);
  const s = createMatchSnapshot(1);
  const p = s.players[0]!;
  p.facing = 0;
  v.update(s, s, 1, DT, undefined);
  p.action = 'kick';
  p.kickKind = kind;
  p.actionDirX = dx;
  p.actionDirZ = dz;
  v.update(s, s, 1, DT, undefined);
  return v.kickLeg;
};

describe('Strong and weak foot', () => {
  it('kicks with the strong foot ahead and across the body', () => {
    expect(kickLeg(1, 'shot', 1, 0)).toBe(1);
    expect(kickLeg(1, 'pass', 0.5, -0.8)).toBe(1); // to the left, across: inside of the right foot
    expect(kickLeg(0, 'shot', 1, 0)).toBe(0);
  });

  it('swaps to the other leg for a strike sharply to the strong-foot side, as the accuracy penalty assumes', () => {
    // Facing +x, local right is +z. A right-footer sending it hard right uses his left.
    expect(kickLeg(1, 'shot', 0.1, 1)).toBe(0);
    expect(kickLeg(0, 'shot', 0.1, -1)).toBe(1);
    // Passes open up further (75°) than shots (40°).
    expect(kickLeg(1, 'pass', 0.6, 0.8)).toBe(1); // 53°: still the strong foot
    expect(kickLeg(1, 'pass', 0.1, 1)).toBe(0); // 84°
    expect(kickLeg(1, 'shot', 0.6, 0.8)).toBe(0); // 53° > 40°
  });

  it('is clearly weaker: a weak-foot shot loses pace and gains error beyond what it did', () => {
    expect(GameplayConfig.shooting.weakFootErrorDeg).toBeGreaterThanOrEqual(14);
    expect(GameplayConfig.shooting.weakFootPaceLoss).toBeGreaterThanOrEqual(0.2);
    expect(GameplayConfig.passing.weakFootErrorDeg).toBeGreaterThanOrEqual(9);
  });
});

describe('Off-ball movement', () => {
  it('keeps team-mates moving when the user stands on the ball', () => {
    let still = 0;
    let samples = 0;
    for (const seed of [1, 2, 3]) {
      const m = humanMatch(seed);
      const { coordinator, world } = m.runtime;
      m.run(1);
      const me = world.player(coordinator.snapshot.controlledPlayerId ?? 2);
      me.placeAt(-3, 0, 0);
      coordinator.stageBall(-2.6, 0, me.id);
      const mates = world.team(me.side).getOutfieldPlayers().filter((p) => p !== me);
      for (let i = 0; i < 8 / DT; i++) {
        m.run(DT);
        if (coordinator.snapshot.possession.ownerId !== me.id) break;
        for (const p of mates) {
          samples++;
          if (p.speed < 0.6) still++;
        }
      }
    }
    expect(samples).toBeGreaterThan(3000);
    // Without off-ball movement this was about half of the time.
    expect(still / samples).toBeLessThan(0.42);
  });
});
