import { describe, expect, it } from 'vitest';
import { DefaultAwayTeam, DefaultHomeTeam } from '../src/application/DefaultRosters';
import { createMatch, type MatchRuntime } from '../src/application/MatchFactory';
import { DEFAULT_DIFFICULTY, DIFFICULTY_ORDER, Difficulty, isDifficultyId, type DifficultyId } from '../src/config/DifficultyConfig';
import type { Player } from '../src/domain/entities/Player';
import { AIController } from '../src/simulation/controllers/AIController';
import { GoalkeeperAIController } from '../src/simulation/controllers/GoalkeeperAIController';
import { classicMapper, ScriptedInput, runSteps } from './support/TestHarness';

const human = (difficulty?: DifficultyId): MatchRuntime =>
  createMatch({
    home: DefaultHomeTeam,
    away: DefaultAwayTeam,
    human: { side: 'home', input: new ScriptedInput(), directionMapper: classicMapper },
    seed: 5,
    ...(difficulty ? { difficulty } : {}),
  });

/** The perception delay of an outfield player's own AI. */
const delay = (p: Player): number => {
  const c = p.controller;
  if (!(c instanceof AIController)) throw new Error('not an outfield AI');
  return c.perceptionDelay;
};

const outfield = (rt: MatchRuntime, side: 'home' | 'away'): Player => rt.world.team(side).getPlayers().find((p) => !p.isGoalkeeper && !p.isHumanControlled)!;

describe('Difficulty', () => {
  it('four levels, easiest first, semi-pro (as tuned before) the default, every factor neutral there', () => {
    expect(DIFFICULTY_ORDER).toEqual(['beginner', 'amateur', 'semiPro', 'pro']);
    expect(DEFAULT_DIFFICULTY).toBe('semiPro');
    const p = Difficulty.semiPro;
    expect([p.cpuReaction, p.cpuThinking, p.cpuTackle, p.cpuTackleCooldown, p.cpuAccuracy, p.humanAccuracy, p.cpuFeintBite]).toEqual([1, 1, 1, 1, 1, 1, 0]);
    expect(isDifficultyId('pro')).toBe(true);
    expect(isDifficultyId('legend')).toBe(false);
  });

  it('each level is sharper than the one below it on every CPU factor', () => {
    for (let i = 1; i < DIFFICULTY_ORDER.length; i++) {
      const easy = Difficulty[DIFFICULTY_ORDER[i - 1]!];
      const hard = Difficulty[DIFFICULTY_ORDER[i]!];
      expect(hard.cpuReaction).toBeLessThan(easy.cpuReaction);
      expect(hard.cpuThinking).toBeLessThan(easy.cpuThinking);
      expect(hard.cpuAccuracy).toBeLessThan(easy.cpuAccuracy);
      expect(hard.cpuFeintBite).toBeLessThan(easy.cpuFeintBite);
      expect(hard.humanAccuracy).toBeGreaterThanOrEqual(easy.humanAccuracy);
    }
  });

  it('the default plays exactly the match it played before difficulty existed', () => {
    const play = (rt: MatchRuntime): string => {
      runSteps(rt, 40);
      const s = rt.coordinator.snapshot;
      return `${s.score.home}-${s.score.away} ${s.ball.x.toFixed(4)},${s.ball.z.toFixed(4)}`;
    };
    expect(play(human('semiPro'))).toBe(play(human()));
  });

  it('the CPU side reads the game slower on beginner and faster on pro; the user’s teammates never read it slower than the CPU', () => {
    const base = human('semiPro');
    const easy = human('beginner');
    const hard = human('pro');
    expect(delay(outfield(easy, 'away'))).toBeCloseTo(delay(outfield(base, 'away')) * Difficulty.beginner.cpuReaction, 6);
    expect(delay(outfield(hard, 'away'))).toBeCloseTo(delay(outfield(base, 'away')) * Difficulty.pro.cpuReaction, 6);
    expect(delay(outfield(easy, 'home'))).toBeCloseTo(delay(outfield(base, 'home')), 6);
    expect(delay(outfield(hard, 'home'))).toBeCloseTo(delay(outfield(base, 'home')) * Difficulty.pro.mateReaction, 6);
    for (const id of DIFFICULTY_ORDER) expect(Difficulty[id].mateReaction).toBeLessThanOrEqual(Difficulty[id].cpuReaction);
  });

  it('on pro both keepers read a shot equally soon; on beginner the user’s is sooner', () => {
    // The same keeper on both sides, so only the difficulty can tell them apart.
    const reaction = (id: DifficultyId, side: 'home' | 'away'): number => {
      const rt = createMatch({
        home: DefaultHomeTeam,
        away: DefaultHomeTeam,
        human: { side: 'home', input: new ScriptedInput(), directionMapper: classicMapper },
        seed: 5,
        difficulty: id,
      });
      const c = rt.world.team(side).getPlayers().find((p) => p.isGoalkeeper)!.controller;
      if (!(c instanceof GoalkeeperAIController)) throw new Error('not a keeper AI');
      return c.shotReaction;
    };
    expect(reaction('pro', 'home')).toBeCloseTo(reaction('pro', 'away'), 6);
    expect(reaction('pro', 'home')).toBeCloseTo(reaction('semiPro', 'home') * 0.6, 6);
    expect(reaction('semiPro', 'home')).toBeCloseTo(reaction('semiPro', 'away'), 6);
    expect(reaction('beginner', 'home')).toBeLessThan(reaction('beginner', 'away'));
  });

  it('aim error: the CPU side is looser on beginner, the user’s own player tighter, his AI teammates as tuned', () => {
    const rt = human('beginner');
    const w = rt.world;
    const me = w.players.find((p) => p.isHumanControlled)!;
    const mate = outfield(rt, 'home');
    const cpu = outfield(rt, 'away');
    expect(w.aimErrorScale(cpu)).toBe(Difficulty.beginner.cpuAccuracy);
    expect(w.aimErrorScale(me)).toBe(Difficulty.beginner.humanAccuracy);
    expect(w.aimErrorScale(mate)).toBe(1);
  });

  it('a CPU-only match has no handicap unless a side is named', () => {
    const neutral = createMatch({ home: DefaultHomeTeam, away: DefaultAwayTeam, seed: 3, difficulty: 'beginner' });
    expect(neutral.world.players.every((p) => neutral.world.aimErrorScale(p) === 1)).toBe(true);
    const graded = createMatch({ home: DefaultHomeTeam, away: DefaultAwayTeam, seed: 3, difficulty: 'beginner', difficultySide: 'away' });
    expect(graded.world.aimErrorScale(outfield(graded, 'away'))).toBe(Difficulty.beginner.cpuAccuracy);
    expect(graded.world.aimErrorScale(outfield(graded, 'home'))).toBe(1);
  });
});
