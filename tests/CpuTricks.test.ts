import { describe, expect, it } from 'vitest';
import { GameplayConfig } from '../src/config/GameplayConfig';
import { Difficulty, DIFFICULTY_ORDER } from '../src/config/DifficultyConfig';
import { IdleController } from '../src/application/Tutorial';
import { cpuMatch, DT } from './support/TestHarness';

const TRICKS = new Set(['sideStep', 'stepOver', 'burst', 'nutmeg', 'elastico']);

/** A CPU carrier with one idle defender two metres ahead, nobody else near. */
const duel = (seed: number, rate: number): number => {
  const ai = GameplayConfig.ai as { trickRate: number };
  const before = ai.trickRate;
  ai.trickRate = rate;
  try {
    const { world, coordinator } = cpuMatch(seed);
    const carrier = world.player(2);
    const defender = world.player(7);
    for (const p of world.players) {
      if (p === carrier || p === defender) continue;
      p.assignController(new IdleController());
      p.placeAt(p.side === 'home' ? -15 : 15, -9 + p.id, 0);
    }
    defender.assignController(new IdleController());
    carrier.placeAt(0, 0, 0);
    defender.placeAt(2.2, 0, Math.PI);
    coordinator.stageBall(0.4, 0, carrier.id);
    let used = 0;
    coordinator.events.on('TechniqueUsed', (e) => {
      if (e.playerId === carrier.id && TRICKS.has(e.technique)) used++;
    });
    for (let i = 0; i < 4 / DT; i++) coordinator.step(DT);
    return used;
  } finally {
    ai.trickRate = before;
  }
};

describe('CPU tricks in a 1v1', () => {
  it('beats a lone defender with a trick, and never when tricks are off', () => {
    let on = 0;
    let off = 0;
    for (let seed = 1; seed <= 40; seed++) {
      on += duel(seed, 1);
      off += duel(seed, 0);
    }
    expect(on).toBeGreaterThanOrEqual(4);
    expect(off).toBe(0);
  });

  it('is rarer at lower difficulty and off for beginners', () => {
    const rates = DIFFICULTY_ORDER.map((id) => Difficulty[id].cpuTricks);
    expect(rates[0]).toBe(0);
    expect(rates).toEqual([...rates].sort((a, b) => a - b));
    expect(Difficulty.semiPro.cpuTricks).toBe(1);
  });
});
