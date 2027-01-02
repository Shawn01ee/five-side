import { describe, expect, it } from 'vitest';
import { chooseCaptain, finishMatch, goOn, keepFive, kickOff, newRun, pastOf, readRun, renewMain, settle, signMain, STAGES, type Run } from '../src/application/Run';
import { averageOf, bestOf, KEPT_RUNS, lineOf, NO_LOG, readLog, readPast, remember, stylesOf, type MatchReport, type PastRun } from '../src/application/RunLog';
import { emptyPlayerStats, type PlayerMatchStats } from '../src/domain/rules/PlayerRating';

/** Signs with the first main sponsor, or raises what he pays; at the top, what he does. */
const through = (r: Run): Run => {
  if (r.phase !== 'contract') return r;
  const paid = r.main ? renewMain(r, 'money') : signMain(r, r.offers[0]!);
  return paid === r ? renewMain(r, 'power') : paid;
};
const started = (seed = 1): Run => through(chooseCaptain(keepFive(newRun(seed)), 0));
const did = (rating: number, stats: Partial<PlayerMatchStats> = {}): MatchReport['showings'][number] => ({ rating, stats: { ...emptyPlayerStats(), ...stats } });
const five = (star: Partial<PlayerMatchStats> = {}, rating = 7.5): MatchReport['showings'] => [did(6), did(6), did(6), did(6), did(rating, star)];
const play = (r: Run, gf: number, ga: number, report: MatchReport): Run => through(finishMatch(kickOff({ ...r, phase: 'route', condition: {} }, r.plans[0]!), gf, ga, 0, [], report));

describe('The log of a run', () => {
  it('adds up what everybody did, match by match, and how the goals were made', () => {
    let r = started(3);
    const foes = [r.foe!];
    r = play(r, 2, 1, { showings: five({ goals: 2, assists: 1, passes: 10, passesCompleted: 7 }), styles: ['oneTwo', 'nonStop', 'oneTwo'] });
    foes.push(r.foe!);
    r = play(r, 1, 1, { showings: five({ goals: 1 }, 6.5), styles: ['late'] });
    const star = r.team.players[4]!;
    expect(lineOf(r.log, star)).toMatchObject({ name: star.name, matches: 2, goals: 3, assists: 1, passes: 10, passesCompleted: 7 });
    expect(averageOf(lineOf(r.log, star)!)).toBeCloseTo(7);
    expect(bestOf(r.log)).toBe(lineOf(r.log, star));
    expect(r.log.matches.map((m) => m.foe)).toEqual(foes);
    expect(r.log.matches[0]).toMatchObject({ goalsFor: 2, goalsAgainst: 1, boss: false, elite: false, walkedOut: false });
    expect(stylesOf(r.log)).toEqual([['oneTwo', 2], ['nonStop', 1], ['late', 1]]);
    expect(readRun(JSON.parse(JSON.stringify(r)))).toEqual(r);
  });

  it('keeps those who have left, and starts a line of his own for whoever takes the shirt', () => {
    let r = play(started(4), 1, 0, { showings: five({ goals: 1 }), styles: [] });
    const gone = r.team.players[4]!;
    r = { ...r, team: { ...r.team, players: r.team.players.map((p, i) => (i === 4 ? { ...p, name: 'Newcomer' } : p)) } };
    r = play(r, 3, 0, { showings: five({ goals: 3 }, 9), styles: [] });
    expect(r.log.players).toHaveLength(6);
    expect(lineOf(r.log, gone)).toMatchObject({ matches: 1, goals: 1 });
    expect(lineOf(r.log, r.team.players[4]!)).toMatchObject({ matches: 1, goals: 3 });
  });

  it('one great evening does not make the best of a long run', () => {
    const line = { origin: '', role: 'PIV', goals: 0, assists: 0, shots: 0, passes: 0, passesCompleted: 0, tackles: 0, saves: 0 } as const;
    const log = { ...NO_LOG, players: [{ ...line, name: 'Guest', matches: 1, rating: 95 }, { ...line, name: 'Regular', matches: 6, rating: 420 }] };
    expect(bestOf(log)!.name).toBe('Regular');
    expect(bestOf(NO_LOG)).toBeNull();
  });

  it('a match walked out of is written down as that, and nobody gets a mark for it', () => {
    const r = settle(kickOff({ ...started(5), elite: true }, started(5).plans[0]!));
    expect(r.log.matches).toEqual([expect.objectContaining({ goalsFor: 0, goalsAgainst: 1, elite: true, walkedOut: true })]);
    expect(r.log.players).toEqual([]);
  });
});

describe('The runs before this one', () => {
  it('a run that went on after it was won stays one run, and only the latest are kept', () => {
    let r = started(6);
    while (r.phase !== 'won') r = play(r, 1, 0, { showings: five(), styles: [] });
    let past: readonly PastRun[] = remember([], pastOf(r, 100));
    expect(past[0]).toMatchObject({ seed: r.seed, stage: STAGES.length, cleared: true, captain: r.team.players[0]!.name });
    r = { ...play(through(goOn(r)), 1, 0, { showings: five(), styles: [] }), phase: 'over', hearts: 0 };
    past = remember(past, pastOf(r, 200));
    expect(past).toHaveLength(1);
    expect(past[0]).toMatchObject({ at: 200, stage: STAGES.length + 1, cleared: true });
    expect(past[0]!.log.matches).toHaveLength(STAGES.length + 1);
    for (let seed = 100; seed < 100 + KEPT_RUNS; seed++) past = remember(past, { ...past[0]!, seed });
    expect(past).toHaveLength(KEPT_RUNS);
    expect(past[0]!.seed).toBe(99 + KEPT_RUNS);
    expect(readPast(JSON.parse(JSON.stringify(past)))).toEqual(past);
  });

  it('reads nonsense as nothing', () => {
    for (const bad of [null, 'x', 7, {}, [], { matches: 'x', players: [null, { name: 'A', role: 'KING' }], styles: { oneTwo: -2, magic: 5 } }]) expect(readLog(bad)).toEqual(NO_LOG);
    for (const bad of [null, 'x', {}, [null, 3]]) expect(readPast(bad)).toEqual([]);
  });
});
