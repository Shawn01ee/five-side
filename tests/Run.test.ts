import { describe, expect, it } from 'vitest';
import {
  addRun, cardByOrigin, chooseCaptain, colourExtra, finishMatch, HEARTS, kickOff, newRun, NO_RECORD, opponentAt, opponentTeam, placesFor, readRecord, readRun, Relics, reroll, runTeam, settle, STAGES, takeReward, tierOf, type Run,
} from '../src/application/Run';
import { PlayerPool, samePerson } from '../src/application/PlayerPool';
import { teamColours } from '../src/application/TeamColour';
import { DIFFICULTY_ORDER } from '../src/config/DifficultyConfig';
import { checkTeam, kitsClash } from '../src/domain/rules/RosterRules';

const started = (seed = 1): Run => chooseCaptain(newRun(seed), 0);
const play = (r: Run, gf: number, ga: number, index = 0): Run => finishMatch(kickOff(r, index), gf, ga);
/** Takes the first offer that can be taken. */
const take = (r: Run): Run => {
  const i = r.offers.findIndex((o) => o.kind !== 'card');
  return takeReward(r, i);
};
const card = (r: Run): number => r.offers.findIndex((o) => o.kind === 'card');

describe('Rogue run', () => {
  it('starts with a choice of three captains, who leads four local players', () => {
    const r = newRun(5);
    expect(r).toMatchObject({ phase: 'captain', stage: 0, hearts: HEARTS });
    expect(r.offers).toHaveLength(3);
    const c = chooseCaptain(r, 1);
    expect(c.phase).toBe('route');
    const captain = c.team.players.find((p) => p.shirtNumber === c.captain)!;
    expect(captain.origin).toBe((r.offers[1] as { origin: string }).origin);
    expect(c.team.players.filter((p) => p.origin)).toHaveLength(1);
    expect(checkTeam(c.team, '')).toEqual([]);
  });

  it('is the same for the same seed and different for another', () => {
    const story = (seed: number): string => {
      let r = started(seed);
      for (let i = 0; i < 4; i++) r = take(play(r, 1, 0));
      return JSON.stringify(r);
    };
    expect(story(11)).toBe(story(11));
    expect(story(11)).not.toBe(story(12));
  });

  it('offers two opponents not met before, in other shirts than yours; the second is a level harder', () => {
    for (let seed = 1; seed <= 40; seed++) {
      let r = started(seed);
      const met: string[] = [];
      while (r.phase === 'route') {
        const [a, b] = [opponentAt(r, 0), opponentAt(r, 1)];
        expect(a.id).not.toBe(b.id);
        for (const o of [a, b]) {
          expect(met).not.toContain(o.id);
          expect(kitsClash(o.team, r.team)).toBe(false);
        }
        const base = DIFFICULTY_ORDER.indexOf(STAGES[r.stage]!.difficulty);
        expect(DIFFICULTY_ORDER.indexOf(a.difficulty)).toBe(base);
        expect(DIFFICULTY_ORDER.indexOf(b.difficulty)).toBe(Math.min(3, base + 1));
        met.push(a.id);
        r = play(r, 2, 0);
        if (r.phase === 'reward') r = take(r);
      }
      expect(r.phase).toBe('won');
      expect(r.stage).toBe(STAGES.length);
    }
  });

  it('a win brings three offers, a draw costs nothing, a defeat costs a heart, and none left is the end', () => {
    let r = started(3);
    expect(play(r, 1, 0)).toMatchObject({ phase: 'reward', stage: 1, hearts: 3 });
    expect(play(r, 1, 0).offers).toHaveLength(3);
    const drawn = play(r, 2, 2);
    expect(drawn).toMatchObject({ phase: 'route', stage: 0, hearts: 3 });
    expect(drawn.route).not.toContain(r.route[0]);
    r = play(play(r, 0, 1), 0, 1);
    expect(r).toMatchObject({ phase: 'route', stage: 0, hearts: 1 });
    expect(play(r, 0, 1)).toMatchObject({ phase: 'over', hearts: 0 });
    expect(finishMatch(started(3), 1, 0).stage).toBe(0); // nothing without a kick-off
  });

  it('a boss gives a heart back, and never more than you started with', () => {
    let r = play(started(4), 0, 1);
    r = take(play(r, 1, 0));
    r = takeReward(play({ ...r, hearts: 2 }, 1, 0), null);
    expect(STAGES[r.stage]!.boss).toBe(true);
    expect(play(r, 1, 0).hearts).toBe(3);
    expect(play({ ...r, hearts: 3 }, 1, 0).hearts).toBe(3);
  });

  it('walking out of a match is a defeat', () => {
    const r = settle(kickOff(started(6), 1));
    expect(r).toMatchObject({ hearts: 2, playing: null, walkedOut: true });
    expect(settle(r)).toBe(r);
  });

  it('a card takes a place that fits: a keeper the goal, everybody else the field', () => {
    let keepers = 0;
    for (let seed = 1; seed <= 60; seed++) {
      const r = play(started(seed), 1, 0);
      r.offers.forEach((o, i) => {
        if (o.kind !== 'card') return;
        const keeper = cardByOrigin(o.origin).player.role === 'GK';
        if (keeper) keepers++;
        const places = placesFor(r, o.origin);
        expect(places).toHaveLength(keeper ? 1 : 4);
        expect(r.team.players.some((p) => samePerson(p, cardByOrigin(o.origin).player))).toBe(false);
        const wrong = r.team.players.findIndex((_, j) => !places.includes(j));
        expect(takeReward(r, i, wrong)).toBe(r);
        expect(takeReward(r, i)).toBe(r);
        const after = takeReward(r, i, places[0]);
        expect(after.phase).toBe('route');
        expect(after.team.players[places[0]!]!.origin).toBe(o.origin);
        expect(checkTeam(after.team, '')).toEqual([]);
        expect(after.team.players.some((p) => p.shirtNumber === after.captain)).toBe(true);
      });
    }
    expect(keepers).toBeGreaterThan(0);
  });

  it('often offers a card that fits what you have, and better ones for harder opponents', () => {
    let linked = 0;
    const gold = [0, 0];
    for (let seed = 1; seed <= 200; seed++) {
      const r = started(seed);
      const now = teamColours(r.team.players).filter((c) => c.kind === 'nation' || c.id !== 'DNG').length;
      const o = play(r, 1, 0).offers[0] as { origin: string };
      if (takeReward(play(r, 1, 0), 0, placesFor(r, o.origin).find((i) => r.team.players[i]!.shirtNumber !== r.captain)).team.players.length === 5) {
        const after = takeReward(play(r, 1, 0), 0, placesFor(r, o.origin).find((i) => r.team.players[i]!.shirtNumber !== r.captain));
        if (teamColours(after.team.players).filter((c) => c.kind === 'nation' || c.id !== 'DNG').length > now) linked++;
      }
      for (const i of [0, 1]) for (const x of play(r, 1, 0, i).offers) if (x.kind === 'card' && tierOf(x.origin) === 'gold') gold[i]!++;
    }
    expect(linked).toBeGreaterThan(100);
    expect(gold[1]).toBeGreaterThan(1.5 * gold[0]!);
  });

  it('a reroll changes the offers and is used up', () => {
    const r = play(started(8), 1, 0);
    const again = reroll(r);
    expect(again.offers).not.toEqual(r.offers);
    expect(again.rerolls).toBe(r.rerolls - 1);
    expect(reroll({ ...again, rerolls: 0 }).offers).toEqual(again.offers);
  });

  it('every relic does something', () => {
    const base = { ...started(9), hearts: 1 };
    const c = base.team.players.find((p) => p.shirtNumber === base.captain)!;
    const total = (r: Run): number => runTeam(r, 'rain').players.reduce((a, p) => a + Object.values(p.attributes).reduce((x, y) => x + y, 0), 0);
    for (const id of Object.keys(Relics) as Array<keyof typeof Relics>) {
      const r: Run = { ...base, relics: [id] };
      if (id === 'coin') {
        const offered: Run = { ...base, phase: 'reward', stage: 1, offers: [{ kind: 'relic', id }] };
        expect(takeReward(offered, 0).rerolls).toBe(base.rerolls + 3);
      } else expect(total(r), id).toBeGreaterThan(total(base));
      expect(Relics[id].text.length).toBeGreaterThan(5);
    }
    expect(colourExtra({ ...base, relics: ['scarf'] })).toBe(1);
    expect(runTeam({ ...base, relics: ['umbrella'] }, 'clear')).toEqual(runTeam(base, 'clear'));
    expect(c.origin).toBeDefined();
  });

  it('training stays, and a boss is stronger than the same side otherwise', () => {
    const r = play(started(10), 1, 0);
    const trained = takeReward({ ...r, offers: [{ kind: 'training' }] }, 0);
    trained.team.players.forEach((p, i) => {
      if (p.role !== 'GK') expect(p.attributes.def).toBe(Math.min(99, r.team.players[i]!.attributes.def + 3));
    });
    const o = opponentAt({ ...started(10), stage: 2 }, 0);
    expect(o.boss).toBe(true);
    const sum = (t: ReturnType<typeof opponentTeam>): number => t.players.reduce((a, p) => a + p.attributes.pac + p.attributes.def, 0);
    expect(sum(opponentTeam(o))).toBeGreaterThan(sum(opponentTeam({ ...o, boss: false })));
  });
});

describe('A stored run', () => {
  const stored = (v: unknown): unknown => JSON.parse(JSON.stringify(v));

  it('comes back as it was at every step, also in the middle of a match', () => {
    let r = newRun(21);
    const steps: Run[] = [r];
    r = chooseCaptain(r, 2);
    steps.push(r, kickOff(r, 1));
    r = play(r, 2, 1);
    steps.push(r);
    r = takeReward(r, card(r), placesFor(r, (r.offers[card(r)] as { origin: string }).origin)[0]);
    steps.push(r, play({ ...r, hearts: 1 }, 0, 1));
    for (const s of steps) expect(readRun(stored(s))).toEqual(s);
  });

  it('that makes no sense is no run', () => {
    const r = play(started(22), 1, 0);
    for (const bad of [null, 3, {}, { ...r, version: 2 }, { ...r, phase: 'x' }, { ...r, offers: [] }, { ...r, offers: [{ kind: 'card', origin: 'XXX-1' }, ...r.offers.slice(1)] }, { ...r, hearts: 0 }, { ...r, stage: 7 }, { ...r, team: null }, { ...r, phase: 'route', route: ['MKU'] }]) expect(readRun(stored(bad))).toBeNull();
  });

  it('the record counts runs, and keeps the best', () => {
    const over = play({ ...started(23), hearts: 1, stage: 4 }, 0, 1);
    const rec = addRun(addRun(NO_RECORD, over), { ...over, stage: 2 });
    expect(rec).toEqual({ runs: 2, cleared: 0, best: 4 });
    expect(readRecord(stored(rec))).toEqual(rec);
    expect(readRecord('x')).toEqual(NO_RECORD);
  });

  it('knows every card it can offer', () => {
    for (const c of PlayerPool) expect(['bronze', 'silver', 'gold']).toContain(tierOf(c.player.origin!));
  });
});
