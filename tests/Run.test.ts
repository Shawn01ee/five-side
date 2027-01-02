import { describe, expect, it } from 'vitest';
import { cardOf, PlayerPool, samePerson, StreetPool } from '../src/application/PlayerPool';
import {
  addRun, asHePlays, BENCH, BossTraits, buy, CAPTAIN, cardByOrigin, chooseCaptain, chooseTactic, Condition, conditionAhead, conditionOf, extendRun, finishMatch, goOn, HEARTS, income, keepFive, kickOff, leaveShop, levelOf, mainKeys, mustRest, newRun, NO_RECORD, nextOpponent, opponentPerks, opponentTeam, outfitOf, payRules,
  placesFor, Plans, Prices, readRecord, readRun, renewMain, respin, restock, restockPrice, runPerks, runTeam, runWear, settle, signMain, SPINS, squadOf, stageAt, STAGES, swap, tiredBy, TRAIN, train, trainPrice, treat, wearersOf, type Offer, type PlanId, type Run,
} from '../src/application/Run';
import { GEAR_IDS, GEAR_PLACES, Gears, type GearId } from '../src/application/Gear';
import { SideTactics } from '../src/application/SideTactics';
import { boardKind, Boards, BOARD_IDS, MAIN_IDS, Mains, openClauses, SLOTS, TOP_CLAUSE, type BoardId, type Contract } from '../src/application/Sponsors';
import { DIFFICULTY_ORDER } from '../src/config/DifficultyConfig';
import type { PlayerSetup } from '../src/domain/models/TeamSetup';
import { tierOf } from '../src/application/Tiers';
import { StreetPlayers } from '../src/application/LocalTeam';
import { LOCAL_RANGE } from '../src/application/LocalDraw';
import { LOCAL_NAMES } from '../src/application/LocalNames';
import { overall } from '../src/domain/rules/Overall';
import { checkTeam, kitsClash } from '../src/domain/rules/RosterRules';

const CHICKEN: Contract = { id: 'chicken', money: 0, power: 0 };
/** Signs with the first who wants to, or raises the first clause. */
const through = (r: Run): Run => (r.phase !== 'contract' ? r : r.main ? renewMain(r, openClauses(r.main)[0]!) : signMain(r, r.offers[0]!));
/** Before the first match, with a main sponsor who changes no rating. */
const started = (seed = 1): Run => ({ ...through(chooseCaptain(keepFive(newRun(seed)), 0)), main: CHICKEN });
/** The same, with somebody from the neighbourhood on the bench. */
const withSub = (seed: number): Run => {
  const r = started(seed);
  const sub = StreetPlayers.find((p) => p.role === 'FIX' && !r.team.players.some((q) => q.shirtNumber === p.shirtNumber || samePerson(p, q)))!;
  return { ...r, bench: [sub] };
};
const play = (r: Run, gf: number, ga: number, o: { earned?: number; work?: number[]; plan?: PlanId } = {}): Run => {
  const plan = o.plan ?? r.plans[0]!;
  return finishMatch(kickOff({ ...r, plans: r.plans.includes(plan) ? r.plans : [plan, ...r.plans.slice(1)] }, plan), gf, ga, o.earned ?? 0, o.work ?? []);
};
/** Everybody fresh, so a scenario can go on as long as it likes. */
const rested = (r: Run): Run => ({ ...r, condition: {} });
const next = (r: Run): Run => rested(leaveShop(through(r)));
const rich = (r: Run): Run => ({ ...r, coins: 100000 });
const shelfOf = (r: Run, offer: Offer, price = 100): Run => ({ ...r, phase: 'shop', shelf: [{ offer, price, sold: false }] });
const mains = (p: PlayerSetup): number => (p.role === 'GK' ? p.attributes.ref + p.attributes.han + p.attributes.pos : p.attributes.pac + p.attributes.sho + p.attributes.pas + p.attributes.dri + p.attributes.def);
const total = (t: { players: readonly PlayerSetup[] }): number => t.players.reduce((a, p) => a + Object.values(p.attributes).reduce((x, y) => x + y, 0), 0);

describe('The machine', () => {
  const isReal = (p: PlayerSetup): boolean => !p.origin!.startsWith('DNG');

  it('draws a full five from the neighbourhood; a real card is a rarity', () => {
    let real = 0;
    const seen = new Set<string>();
    for (let seed = 1; seed <= 400; seed++) {
      const r = newRun(seed);
      expect(r).toMatchObject({ phase: 'draw', spins: SPINS, coins: 0 });
      expect(checkTeam(r.team, '')).toEqual([]);
      for (const p of r.team.players) {
        seen.add(p.origin!);
        if (isReal(p)) real++;
      }
    }
    expect(real / 2000).toBeGreaterThan(0.005);
    expect(real / 2000).toBeLessThan(0.04);
    expect(StreetPool.every((c) => seen.has(c.player.origin!))).toBe(true);
  });

  it('even held and spun to the last, most runs start without one, and none with two', () => {
    let lucky = 0;
    for (let seed = 1; seed <= 600; seed++) {
      let r = newRun(seed * 7);
      for (let k = 0; k < SPINS; k++) r = respin(r, new Set(r.team.players.flatMap((p, i) => (isReal(p) ? [i] : []))));
      const cards = r.team.players.filter(isReal);
      expect(cards.length).toBeLessThanOrEqual(1);
      for (const p of cards) expect(tierOf(p.origin!)).toBe('bronze');
      lucky += cards.length;
    }
    expect(lucky / 600).toBeGreaterThan(0.15);
    expect(lucky / 600).toBeLessThan(0.35);
  });

  it('keeps what is held, changes everything else, and stops after two more spins', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const r = newRun(seed);
      const again = respin(r, new Set([0, 3]));
      again.team.players.forEach((p, i) => (i === 0 || i === 3 ? expect(p).toEqual(r.team.players[i]) : expect(samePerson(p, r.team.players[i]!)).toBe(false)));
      expect(checkTeam(again.team, '')).toEqual([]);
      const last = respin(again, new Set());
      expect(last.spins).toBe(0);
      expect(respin(last, new Set())).toBe(last);
    }
    const r = newRun(3);
    expect(respin(r, new Set([0, 1, 2, 3, 4]))).toBe(r); // everything held is no spin
  });

  it('locals have a name of their own every time, and stay on the level of the neighbourhood', () => {
    const names = new Set<string>();
    const faces = new Set<string>();
    const ovr: number[] = [];
    for (let seed = 1; seed <= 300; seed++) {
      const r = respin(newRun(seed), new Set());
      const five = r.team.players.filter((p) => !isReal(p));
      expect(new Set(r.team.players.map((p) => p.name)).size).toBe(5);
      for (const p of five) {
        expect(LOCAL_NAMES).toContain(p.name);
        names.add(p.name);
        faces.add(`${p.skinTone} ${p.hairStyle} ${p.hairColor}`);
        ovr.push(overall(p));
      }
    }
    // Each of the hundred turns up sooner or later, with many a haircut.
    expect(LOCAL_NAMES).toHaveLength(100);
    expect(names.size).toBe(100);
    expect(faces.size).toBeGreaterThan(20);
    expect(Math.min(...ovr)).toBeGreaterThanOrEqual(LOCAL_RANGE.from);
    expect(Math.max(...ovr)).toBeLessThanOrEqual(LOCAL_RANGE.to);
    expect(new Set(ovr).size).toBeGreaterThan(8);
    // The same seed is still the same night.
    expect(newRun(77)).toEqual(newRun(77));
  });

  it('the captain is one of the five, and nobody comes for free', () => {
    for (let seed = 1; seed <= 30; seed++) {
      const five = keepFive(newRun(seed));
      const r = chooseCaptain(five, seed % 5);
      expect(squadOf(r)).toEqual(five.team.players);
      expect(r.captain).toBe(five.team.players[seed % 5]!.shirtNumber);
      expect(r).toMatchObject({ phase: 'contract', main: null });
      expect(through(r).foe).not.toBeNull();
      expect(new Set(through(r).plans).size).toBe(3);
    }
    const five = keepFive(newRun(1));
    expect(chooseCaptain(five, 5)).toBe(five);
    expect(chooseCaptain(newRun(1), 0)).toMatchObject({ phase: 'draw', captain: null });
  });

  it('the armband makes him better at what he does, on the pitch and wherever his number is shown', () => {
    for (const place of [0, 4]) {
      const r = chooseCaptain(keepFive(newRun(9)), place);
      const p = r.team.players[place]!;
      expect(overall(asHePlays(r, p))).toBeGreaterThanOrEqual(overall(p) + CAPTAIN - 1);
      expect(asHePlays(r, r.team.players[2]!)).toBe(r.team.players[2]);
      const plain = runTeam({ ...r, captain: null }, 'clear', null).players;
      const led = runTeam(r, 'clear', null).players;
      led.forEach((q, i) => (i === place ? expect(mains(q)).toBeGreaterThan(mains(plain[i]!)) : expect(q).toEqual(plain[i])));
    }
  });
});

describe('Opponents', () => {
  it('one is drawn, not met before, in another shirt; some come as an elite side, and every boss is known for something else', () => {
    const elites: number[] = [];
    for (let seed = 1; seed <= 60; seed++) {
      let r = started(seed);
      const met: string[] = [];
      const traits: string[] = [];
      while (r.phase === 'route') {
        const o = nextOpponent(r);
        expect(met).not.toContain(o.id);
        expect(kitsClash(o.team, r.team)).toBe(false);
        expect(o.traits).toHaveLength(o.boss ? 1 : 0);
        traits.push(...o.traits);
        // Never before the first win, and a boss is hard enough as he is.
        if (o.elite) {
          expect(o.boss || r.stage === 0).toBe(false);
          elites.push(r.stage);
        }
        expect(DIFFICULTY_ORDER.indexOf(o.difficulty)).toBe(Math.min(3, DIFFICULTY_ORDER.indexOf(stageAt(r.stage).difficulty) + (o.elite ? 1 : 0)));
        met.push(o.id);
        r = play(r, 2, 0);
        if (r.phase !== 'won') r = next(r);
      }
      expect(r).toMatchObject({ phase: 'won', stage: STAGES.length });
      expect(new Set(traits).size).toBe(3);
    }
    // About one in three of the ordinary matches after the first.
    expect(new Set(elites)).toEqual(new Set([1, 3, 5]));
    expect(elites.length / 60).toBeGreaterThan(0.6);
    expect(elites.length / 60).toBeLessThan(1.4);
  });

  it('a boss brings his speciality, and everybody can be raised by a plan of yours', () => {
    const r: Run = { ...started(4), stage: 2 };
    const o = nextOpponent(r);
    expect(opponentPerks(o)).toEqual(BossTraits[o.traits[0]!].perks);
    expect(total(opponentTeam(o))).toBeGreaterThan(total(opponentTeam({ ...o, boss: false })));
    expect(total(opponentTeam({ ...o, boss: false }, 'allIn'))).toBeGreaterThan(total(opponentTeam({ ...o, boss: false })));
  });

  it('after the seventh it can go on: the hardest level, and more specialities the further it goes', () => {
    const won: Run = { ...started(6), phase: 'won', stage: STAGES.length, foe: null };
    let r = next(goOn(won));
    const counts: number[] = [];
    for (let i = 0; i < 9; i++) {
      const o = nextOpponent(r);
      expect(o.difficulty).toBe('pro');
      counts.push(o.traits.length);
      r = next(play(r, 1, 0));
      expect(r.phase).toBe('route');
    }
    expect(Math.min(...counts)).toBe(1);
    expect(Math.max(...counts)).toBe(3);
    expect(readRun(JSON.parse(JSON.stringify(r)))).toEqual(r);
  });
});

describe('Before the shop', () => {
  it('who comes next is known before a coin is spent, and no restock changes them or the weather', () => {
    for (let seed = 1; seed <= 25; seed++) {
      const shop = rich(play(started(seed), seed % 3, 1));
      expect(shop).toMatchObject({ phase: 'shop' });
      const known = nextOpponent(shop);
      const later = leaveShop(restock(restock(shop)));
      expect(later).toMatchObject({ phase: 'route', shelf: [], restocked: 0, plans: shop.plans });
      expect(nextOpponent(later)).toEqual(known);
      expect(shop.met).not.toContain(known.id);
    }
    // Won, and on it goes: the same.
    expect(goOn({ ...started(6), phase: 'won', stage: STAGES.length, foe: null }).foe).not.toBeNull();
  });

  it('the weather and the hour still differ from match to match', () => {
    const seen = new Set<string>();
    let r = started(8);
    for (let i = 0; i < 12; i++) {
      const o = nextOpponent(r);
      seen.add(`${o.weather} ${o.session}`);
      r = next(play(r, 1, 1));
    }
    expect(seen.size).toBeGreaterThan(2);
  });

  it('what a match would take out of the players is what an ordinary one does', () => {
    const r = withSub(5);
    for (const plan of Object.keys(Plans) as PlanId[]) {
      const done = play(r, 1, 0, { plan });
      const ahead = conditionAhead(r, plan);
      for (const p of squadOf(r)) expect(ahead[p.shirtNumber]).toBe(conditionOf(done, p));
    }
    expect(r.condition).toEqual({}); // only a look ahead
  });
});

describe('The final whistle', () => {
  it('a win moves on, a draw costs nothing, a defeat a heart, and none left is the end', () => {
    const r = started(3);
    expect(play(r, 1, 0)).toMatchObject({ phase: 'shop', stage: 1, hearts: 3 });
    expect(play(r, 2, 2)).toMatchObject({ phase: 'shop', stage: 0, hearts: 3 });
    const beaten = play(r, 0, 1);
    expect(beaten).toMatchObject({ phase: 'shop', stage: 0, hearts: 2 });
    expect(play({ ...r, hearts: 1 }, 0, 1)).toMatchObject({ phase: 'over', hearts: 0 });
    expect(finishMatch(r, 1, 0)).toBe(r); // nothing without a kick-off
    expect(play({ ...r, stage: 2, hearts: 2 }, 1, 0).hearts).toBe(3); // a boss gives one back
  });

  it('pays what the goals were worth, a bonus for the win and the clean sheet, and more against an elite side', () => {
    const r = started(3);
    const plan = r.plans.find((p) => p !== 'wager')!;
    const won = play(r, 2, 0, { earned: 500, plan });
    expect(won.coins).toBe(income(won));
    expect(won.pay).toMatchObject({ goals: 500, wager: 0 });
    expect(won.pay!.cleanSheet).toBeGreaterThan(0);
    expect(play(r, 2, 1, { plan }).pay!.cleanSheet).toBe(0);
    const great = play({ ...r, elite: true }, 2, 0, { plan });
    expect(great.pay!.win).toBeGreaterThan(won.pay!.win);
    expect([won.eliteWin, great.eliteWin]).toEqual([false, true]);
    expect(play(r, 1, 2, { earned: 80, plan }).pay).toMatchObject({ goals: 80, win: 0, cleanSheet: 0 });
  });

  it('the dinner bet pays or costs half of what you had', () => {
    const r = { ...started(3), coins: 400 };
    expect(play(r, 1, 0, { plan: 'wager' }).pay!.wager).toBe(300);
    expect(play(r, 0, 1, { plan: 'wager' }).coins).toBe(200);
    expect(play(r, 1, 1, { plan: 'wager' }).pay!.wager).toBe(0);
  });

  it('walking out is a defeat without pay', () => {
    const r = started(6);
    const left = settle(kickOff(r, r.plans[0]!));
    expect(left).toMatchObject({ hearts: 2, playing: false, walkedOut: true, phase: 'shop' });
    expect(settle(left)).toBe(left);
  });
});

describe('Condition', () => {
  it('the five tire by how much they ran, the bench recovers', () => {
    const r: Run = { ...withSub(5), condition: Object.fromEntries(squadOf(withSub(5)).map((p) => [p.shirtNumber, 60])) };
    const after = play(r, 1, 0, { plan: 'allIn', work: [0.2, 0.5, 1, 1.5, 1] });
    const [, a, b, c] = r.team.players.map((p) => conditionOf(after, p));
    expect(a).toBeLessThan(60);
    expect(conditionOf(after, r.bench[0]!)).toBe(60 + Condition.rest);
    // Same legs, more running: more tired.
    const same = r.team.players.map((p) => ({ ...p, attributes: { ...p.attributes, sta: 80 } }));
    const even = play({ ...r, team: { ...r.team, players: same } }, 1, 0, { plan: 'allIn', work: [0.2, 0.5, 1, 1.5, 1] });
    const [, x, y, z] = same.map((p) => conditionOf(even, p));
    expect(x!).toBeGreaterThan(y!);
    expect(y!).toBeGreaterThan(z!);
    expect([b, c].every((v) => v! >= 0)).toBe(true);
  });

  it('plans decide how much it costs', () => {
    const r = started(5);
    const left = (plan: PlanId): number => r.team.players.reduce((s, p) => s + conditionOf(play(r, 1, 0, { plan }), p), 0);
    expect(left('save')).toBeGreaterThan(left('allIn'));
    const captain = r.team.players.find((p) => p.shirtNumber === r.captain)!;
    expect(conditionOf(play(r, 1, 0, { plan: 'star' }), captain)).toBeLessThan(conditionOf(play(r, 1, 0, { plan: 'allIn' }), captain));
  });

  it('tired players play worse', () => {
    const r = started(5);
    const p = r.team.players[2]!;
    const at = (v: number): number => mains(runTeam({ ...r, condition: { [p.shirtNumber]: v } }, 'clear', null).players[2]!);
    expect(at(Condition.tired)).toBe(at(100));
    expect(at(30)).toBeLessThan(at(60));
    expect(at(0)).toBeLessThan(at(30));
    expect(tiredBy(r, 100)).toBe(0);
  });

  it('a spent player cannot start while somebody else can; with nobody else he has to', () => {
    const r = withSub(5);
    const bench = r.bench[0]!;
    const out = r.team.players.findIndex((p) => (p.role === 'GK') === (cardOf(bench)?.player.role === 'GK'));
    const tired: Run = { ...r, condition: { [r.team.players[out]!.shirtNumber]: 5 } };
    expect(mustRest(tired)).toEqual([out]);
    expect(kickOff(tired, tired.plans[0]!)).toBe(tired);
    const changed = swap(tired, out, 5);
    expect(mustRest(changed)).toEqual([]);
    expect(kickOff(changed, changed.plans[0]!).playing).toBe(true);
    expect(mustRest({ ...tired, condition: { ...tired.condition, [bench.shirtNumber]: 5 } })).toEqual([]);
  });

  it('swapping keeps a valid five, and a keeper only changes with a keeper', () => {
    const r = withSub(5);
    expect(swap(r, 0, 1)).toBe(r);
    expect(swap(r, 0, 5)).toBe(r);
    const places = swap(r, 2, 4);
    expect(places.team.players[2]!.shirtNumber).toBe(r.team.players[4]!.shirtNumber);
    expect(checkTeam(places.team, '')).toEqual([]);
    const on = swap(r, 3, 5);
    expect(on.team.players[3]!.role).toBe(r.team.players[3]!.role);
    expect(checkTeam(on.team, '')).toEqual([]);
    expect(swap(on, 3, 5)).toEqual(r);
  });
});

describe('The shop', () => {
  const open = (seed = 7): Run => play(started(seed), 1, 0);

  it('always has three players nobody in the squad is, two boards and two pieces of gear', () => {
    for (let seed = 1; seed <= 60; seed++) {
      const r = open(seed);
      const kinds = r.shelf.map((w) => w.offer.kind);
      expect(kinds.filter((k) => k === 'card')).toHaveLength(3);
      expect(kinds.filter((k) => k === 'board')).toHaveLength(2);
      const gear = r.shelf.flatMap((w) => (w.offer.kind === 'gear' ? [Gears[w.offer.id]] : []));
      expect(gear).toHaveLength(2);
      expect(gear.filter((g) => g.keeper).length).toBeLessThan(2);
      expect(kinds).not.toContain('heart'); // three hearts already
      const ids = r.shelf.map((w) => JSON.stringify(w.offer));
      expect(new Set(ids).size).toBe(ids.length);
      for (const w of r.shelf) if (w.offer.kind === 'card') for (const p of squadOf(r)) expect(samePerson(p, cardByOrigin(w.offer.origin).player)).toBe(false);
      expect(boardKind((r.shelf.find((w) => w.offer.kind === 'board')!.offer as { id: BoardId }).id)).toBe('play');
    }
    expect(play(started(1), 0, 1).shelf.some((w) => w.offer.kind === 'heart')).toBe(true);
  });

  it('sells nothing you cannot pay, takes the price once, and marks it sold', () => {
    const r = open();
    expect(buy({ ...r, coins: 0 }, 0)).toEqual({ ...r, coins: 0 });
    const price = r.shelf[0]!.price;
    const after = buy({ ...r, coins: price }, 0);
    expect(after.coins).toBe(0);
    expect(after.bench).toHaveLength(r.bench.length + 1);
    expect(after.shelf[0]!.sold).toBe(true);
    expect(buy(rich(after), 0).bench).toHaveLength(r.bench.length + 1);
  });

  it('a new player goes to the bench; with a full bench somebody leaves, with all he was given', () => {
    let r = rich(open());
    const cards = PlayerPool.filter((c) => c.player.role !== 'GK' && !squadOf(r).some((p) => samePerson(p, c.player)));
    const distinct = cards.filter((c, i) => cards.findIndex((d) => samePerson(c.player, d.player)) === i);
    for (const c of distinct.slice(0, BENCH - r.bench.length)) r = buy(shelfOf(r, { kind: 'card', origin: c.player.origin! }), 0);
    expect(r.bench).toHaveLength(BENCH);
    const more = distinct[5]!.player.origin!;
    const full = shelfOf(r, { kind: 'card', origin: more });
    expect(buy(full, 0)).toBe(full); // needs to know who leaves
    const starter = placesFor(full, more).find((i) => i < 5 && full.team.players[i]!.shirtNumber !== full.captain)!;
    const number = full.team.players[starter]!.shirtNumber;
    const after = buy({ ...full, levels: { [number]: { sho: 2 } }, gear: { [number]: { main: 'spikes' } } }, 0, starter);
    expect(squadOf(after)).toHaveLength(5 + BENCH);
    expect(after.team.players[starter]!.origin).toBe(more);
    expect(levelOf(after, after.team.players[starter]!)).toBe(0);
    expect(after.gear).toEqual({});
    expect(checkTeam(after.team, '')).toEqual([]);
    expect(placesFor(full, more)).not.toContain(0); // an outfield player is no keeper
    expect(new Set(squadOf(after).map((p) => p.shirtNumber)).size).toBe(8);
  });

  it('training raises the one rating you choose, costs more each time, and ends after six', () => {
    let r = rich(open());
    const before = r.team.players[1]!;
    const prices: number[] = [];
    for (const key of ['def', 'def', 'pas', 'pac', 'dri', 'sho'] as const) {
      const was = r.team.players[1]!.attributes;
      prices.push(trainPrice(r, 1)!);
      const paid = r.coins;
      r = train(r, 1, key);
      expect(paid - r.coins).toBe(prices.at(-1));
      expect(r.team.players[1]!.attributes).toEqual({ ...was, [key]: Math.min(99, was[key] + TRAIN.points) });
    }
    expect(prices).toEqual([...TRAIN.prices]);
    expect(prices).toEqual([...prices].sort((a, b) => a - b));
    expect(r.levels[before.shirtNumber]).toEqual({ def: 2, pas: 1, pac: 1, dri: 1, sho: 1 });
    expect(trainPrice(r, 1)).toBeNull();
    expect(train(r, 1, 'pas')).toBe(r);
    expect(trainPrice(r, 2)).toBe(prices[0]); // the others can still have theirs
    expect(train(r, 0, 'sho')).toBe(r); // a keeper trains as a keeper
    expect(mainKeys(r.team.players[0]!)).toEqual(['ref', 'han', 'pos']);
    expect(train({ ...r, coins: 0 }, 2, 'pas')).toEqual({ ...r, coins: 0 });
    const best = { ...r, team: { ...r.team, players: r.team.players.map((p, i) => (i === 2 ? { ...p, attributes: { ...p.attributes, pas: 99 } } : p)) } };
    expect(train(best, 2, 'pas')).toBe(best); // nothing left to learn
  });

  it('a treatment brings a player back, and a heart is only for sale when one is missing', () => {
    const r = rich(open());
    const p = r.team.players[3]!;
    const tired = { ...r, condition: { [p.shirtNumber]: 20 } };
    const fresh = treat(tired, 3);
    expect(conditionOf(fresh, p)).toBe(20 + Condition.physio);
    expect(tired.coins - fresh.coins).toBe(Prices.physio);
    const well = { ...r, condition: {} };
    expect(treat(well, 3)).toBe(well);
    const heart = rich(shelfOf({ ...open(), hearts: 1 }, { kind: 'heart' }));
    expect(buy(heart, 0).hearts).toBe(2);
    expect(buy({ ...heart, hearts: HEARTS }, 0).coins).toBe(heart.coins);
  });

  it('restocking costs more every time, less with the lottery on a board, and starts afresh in the next shop', () => {
    const r = rich(open());
    const again = restock(r);
    expect(again.shelf).not.toEqual(r.shelf);
    expect(r.coins - again.coins).toBe(restockPrice(r));
    expect(restockPrice(again)).toBeGreaterThan(restockPrice(r));
    expect(restockPrice({ ...r, boards: ['coin'] })).toBe(0);
    expect(restock({ ...r, coins: 0 })).toEqual({ ...r, coins: 0 });
    expect(restockPrice(play(next(again), 1, 0))).toBe(restockPrice(r));
  });
});

describe('Gear', () => {
  const shop = (id: GearId, seed = 7): Run => rich(shelfOf(play(started(seed), 1, 0), { kind: 'gear', id }));

  it('belongs to one player; a new pair takes the place of the old one, and a keeper wears his own', () => {
    const r = shop('spikes');
    expect(buy(r, 0)).toBe(r); // needs to know whose
    expect(buy(r, 0, 0)).toBe(r);
    expect(wearersOf(r, 'octopus')).toEqual([0]);
    const one = buy(r, 0, 3);
    const man = one.team.players[3]!;
    expect(outfitOf(one, man)).toEqual({ main: 'spikes' });
    expect(one.shelf[0]!.sold).toBe(true);
    const two = buy({ ...shop('chain'), gear: one.gear }, 0, 3);
    expect(outfitOf(two, man)).toEqual({ main: 'spikes', extra: 'chain' });
    expect(outfitOf(buy({ ...shop('rice'), gear: two.gear }, 0, 3), man)).toEqual({ main: 'rice', extra: 'chain' });
  });

  it('every piece does something for him, and nothing for the others', () => {
    for (const id of GEAR_IDS) {
      const r = shop(id);
      const place = Gears[id].keeper ? 0 : 3;
      const on = buy(r, 0, place);
      const does = (x: Run): unknown[] => [runTeam(x, 'clear', null).players.map((p) => p.attributes), runWear(x), payRules(x), play({ ...x, phase: 'route' }, 1, 0).condition];
      expect(does(on), id).not.toEqual(does(r));
      runTeam(on, 'clear', null).players.forEach((p, i) => i !== place && expect(p, id).toEqual(runTeam(r, 'clear', null).players[i]));
      const seen = runTeam(on, 'clear', null).players[place]!.boots;
      expect(seen, id).toBe(Gears[id].place === 'main' ? Gears[id].colour : undefined);
    }
    expect(new Set(GEAR_IDS.map((id) => Gears[id].colour)).size).toBe(GEAR_IDS.length);
  });

  it('nobody is offered what somebody already has', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const r = play({ ...started(seed), gear: { 99: { main: 'spikes', extra: 'chain' }, 98: { main: 'cannon' } } }, 1, 0);
      for (const w of r.shelf) if (w.offer.kind === 'gear') expect(['spikes', 'chain', 'cannon']).not.toContain(w.offer.id);
    }
    const all = Object.fromEntries(GEAR_IDS.map((id, i) => [String(50 + i), { [Gears[id].place]: id }]));
    expect(play({ ...started(3), gear: all }, 1, 0).shelf.some((w) => w.offer.kind === 'gear')).toBe(false);
    expect(new Set(GEAR_IDS.map((id) => Gears[id].place))).toEqual(new Set(GEAR_PLACES));
  });

  it('his goals pay more with the chain, and the iron heart saves his legs', () => {
    const r = started(7);
    const number = r.team.players[3]!.shirtNumber;
    expect(payRules({ ...r, gear: { [number]: { extra: 'chain' } } }).by).toEqual({ 3: 1.5 });
    expect(payRules(r).by).toBeUndefined();
    const spared = play({ ...r, gear: { [number]: { extra: 'heart' } } }, 1, 0);
    const plain = play(r, 1, 0);
    expect(spared.condition[number]!).toBeGreaterThan(plain.condition[number]! + 8);
  });
});

describe('Sponsors', () => {
  const paid = (r: Run): string => `${JSON.stringify(payRules(r))} ${income(play({ ...r, coins: 1000 }, 1, 0))}`;

  it('three different ones want to sign, and one may: for the whole run', () => {
    const seen = new Set<string>();
    for (let seed = 1; seed <= 30; seed++) {
      const r = chooseCaptain(keepFive(newRun(seed)), 0);
      expect(new Set(r.offers).size).toBe(3);
      r.offers.forEach((id) => seen.add(id));
      const other = MAIN_IDS.find((id) => !r.offers.includes(id))!;
      expect(signMain(r, other)).toBe(r);
      const done = signMain(r, r.offers[1]!);
      expect(done).toMatchObject({ phase: 'route', main: { id: r.offers[1], money: 0, power: 0 }, offers: [] });
      expect(signMain(done, r.offers[0]!)).toBe(done);
    }
    expect(seen.size).toBe(MAIN_IDS.length);
  });

  it('each of them pays and helps, and more with every step', () => {
    const tired = { ...started(9), condition: Object.fromEntries(started(9).team.players.map((p) => [p.shirtNumber, 20])) };
    for (const id of MAIN_IDS) {
      const at = (money: number, power: number): Run => ({ ...tired, main: { id, money, power } });
      const strength = (r: Run): number => total(runTeam(r, 'clear', null)) + Object.values(play({ ...r, condition: {} }, 1, 0).condition).reduce((a, b) => a + b, 0);
      for (let n = 0; n <= TOP_CLAUSE; n++) {
        const before = n === 0 ? { ...tired, main: null } : at(n - 1, 0);
        expect(paid(at(n, 0)), `${id} money ${n}`).not.toBe(paid(before));
        expect(strength(at(0, n)), `${id} power ${n}`).toBeGreaterThan(strength(n === 0 ? { ...tired, main: null } : at(0, n - 1)));
        expect(Mains[id].says.money(n).length * Mains[id].says.power(n).length).toBeGreaterThan(0);
      }
      expect(new Set([0, 1, 2, 3].map(Mains[id].says.money)).size).toBe(4);
    }
  });

  it('after every boss one clause goes up, until both are at the top; after the others none', () => {
    const r = started(6);
    expect(play(r, 1, 0).phase).toBe('shop');
    expect(play({ ...r, stage: 2 }, 1, 1).phase).toBe('shop');
    const boss = play({ ...r, stage: 2 }, 1, 0);
    expect(boss).toMatchObject({ phase: 'contract', stage: 3, main: CHICKEN });
    const renewed = renewMain(boss, 'power');
    expect(renewed).toMatchObject({ phase: 'shop', main: { id: 'chicken', money: 0, power: 1 }, shelf: boss.shelf, foe: boss.foe });
    expect(renewMain(renewed, 'power')).toBe(renewed);
    const top: Contract = { id: 'chicken', money: TOP_CLAUSE, power: 1 };
    const last = play({ ...r, stage: 2, main: top }, 1, 0);
    expect(renewMain(last, 'money')).toBe(last);
    expect(renewMain(last, 'power').main).toEqual({ ...top, power: 2 });
    expect(play({ ...r, stage: 2, main: { ...top, power: TOP_CLAUSE } }, 1, 0).phase).toBe('shop');
  });

  it('every board does something: for the ratings, the way you play, or the coins', () => {
    const base: Run = { ...started(9), hearts: 1 };
    for (const id of BOARD_IDS) {
      const r: Run = { ...base, boards: [id] };
      expect(Boards[id].name.length * Boards[id].text.length).toBeGreaterThan(0);
      if (boardKind(id) === 'play') expect(runPerks(r), id).toContain(id);
      else if (boardKind(id) === 'money') expect(paid(r), id).not.toBe(paid(base));
      else if (id === 'coin') expect(restockPrice(r)).toBe(0);
      else if (id === 'scarf') expect(total(runTeam(r, 'rain'))).toBeGreaterThanOrEqual(total(runTeam(base, 'rain')));
      else expect(total(runTeam(r, 'rain')), id).toBeGreaterThan(total(runTeam(base, 'rain')));
    }
  });

  it('there are four boards: the fifth goes up when another comes down', () => {
    const four: BoardId[] = ['boots', 'gloves', 'pairs', 'hyena'];
    const r = rich({ ...shelfOf(started(3), { kind: 'board', id: 'scarf' }), boards: four.slice(0, 3) });
    expect(buy(r, 0).boards).toEqual(['boots', 'gloves', 'pairs', 'scarf']);
    const full = { ...r, boards: four };
    expect(full.boards).toHaveLength(SLOTS);
    expect(buy(full, 0)).toBe(full);
    expect(buy(full, 0, 1)).toMatchObject({ boards: ['boots', 'scarf', 'pairs', 'hyena'], coins: full.coins - 100 });
    expect(buy({ ...full, boards: ['scarf', 'gloves', 'pairs', 'hyena'] }, 0, 1).boards[1]).toBe('gloves'); // it is up already
  });

  it('a run from before there were any goes on: three sponsors come at once, four boards stay, the rest is paid back', () => {
    const { main: _main, offers: _offers, boards: _boards, ...rest } = { ...started(25), coins: 100 };
    const now = readRun(JSON.parse(JSON.stringify({ ...rest, relics: ['boots', 'oneTwo', 'gloves', 'pairs', 'hyena', 'scarf'] })))!;
    expect(now).toMatchObject({ phase: 'contract', main: null, boards: ['gloves', 'pairs', 'hyena', 'scarf'], foe: rest.foe });
    expect(now.coins).toBe(100 + 340 + 420);
    expect(signMain(now, now.offers[0]!)).toMatchObject({ phase: 'route', foe: rest.foe, plans: rest.plans });
    const shop = play(started(25), 1, 0);
    const { main: _m, offers: _o, boards: _b, ...inShop } = shop;
    const back = readRun(JSON.parse(JSON.stringify({ ...inShop, relics: [], shelf: shop.shelf.map((w) => (w.offer.kind === 'board' ? { ...w, offer: { ...w.offer, kind: 'relic' } } : w)) })))!;
    expect(signMain(back, back.offers[2]!)).toMatchObject({ phase: 'shop', shelf: shop.shelf, foe: shop.foe });
  });
});

describe('Plans', () => {
  it('every plan changes something, and one has to be chosen', () => {
    const r = started(9);
    const o = nextOpponent(r);
    for (const id of Object.keys(Plans) as PlanId[]) {
      const with_: Run = { ...r, plan: id };
      const changes = total(runTeam(with_, 'clear')) !== total(runTeam(r, 'clear')) || runPerks(with_).length > 0 || payRules(with_).all !== 1 || total(opponentTeam(o, id)) !== total(opponentTeam(o)) || id === 'wager';
      expect(changes, id).toBe(true);
      expect(Plans[id].good.length * Plans[id].bad.length).toBeGreaterThan(0);
    }
    const missing = (Object.keys(Plans) as PlanId[]).find((p) => !r.plans.includes(p))!;
    expect(kickOff(r, missing)).toBe(r); // only one of the three on the table
  });
});

describe('Core tactics', () => {
  it('your own stays until you change it, and is written down with every match', () => {
    const r = started(9);
    const wide = chooseTactic(r, 'wings');
    expect(chooseTactic(wide, 'wings')).toBe(wide);
    const after = play(wide, 2, 1);
    expect(after.tactic).toBe('wings');
    expect(leaveShop(after).tactic).toBe('wings');
    expect(after.log.matches.at(-1)!.tactic).toBe('wings');
  });

  it('an opponent plays his own, and a boss the one he is feared for', () => {
    const r = started(4);
    expect(nextOpponent(r).tactic).toBe(SideTactics.get(r.foe!));
    const seen = new Map<string, string>();
    for (let seed = 1; seed < 40; seed++) {
      const o = nextOpponent({ ...started(seed), stage: 2 });
      seen.set(o.traits[0]!, o.tactic);
    }
    expect([seen.get('press'), seen.get('passers'), seen.get('ambush')]).toEqual(['press', 'tikiTaka', 'counter']);
  });

  it('a run from before there were any goes on, with a new plan for each that is gone', () => {
    const { tactic: _tactic, ...old } = { ...started(22), plans: ['press', 'save', 'waiting'], plan: null };
    const now = readRun(JSON.parse(JSON.stringify(old)))!;
    expect(now.phase).toBe('route');
    expect(now.tactic).toBe('oneTwo');
    expect(now.plans).toHaveLength(3);
    expect(new Set(now.plans).size).toBe(3);
    expect(now.plans).toContain('save');
  });
});

describe('A stored run', () => {
  const stored = (v: unknown): unknown => JSON.parse(JSON.stringify(v));

  it('comes back as it was at every step', () => {
    let r = newRun(21);
    const steps: Run[] = [r, respin(r, new Set([1]))];
    r = keepFive(r);
    steps.push(r);
    r = chooseCaptain(r, 2);
    steps.push(r);
    r = through(r);
    steps.push(r, kickOff(r, r.plans[1]!), swap(r, 1, 2));
    r = play(r, 2, 1, { earned: 700 });
    steps.push(r, buy(rich(r), 0), restock(rich(r)));
    const i = r.shelf.findIndex((w) => w.offer.kind === 'gear' && !Gears[w.offer.id].keeper);
    steps.push(buy(rich(r), i, 2), train(rich(r), 2, 'pas'), treat(rich(r), 1), leaveShop(r), play({ ...r, ...started(21), hearts: 1 }, 0, 1));
    steps.push(play({ ...started(21), stage: 4, boards: ['boots', 'pairs'] }, 2, 0));
    steps.push({ ...started(21), phase: 'won', stage: STAGES.length, foe: null, plans: [] });
    for (const s of steps) expect(readRun(stored(s)), s.phase).toEqual(s);
  });

  it('from before you chose what to train keeps it all, and the prices it had come to', () => {
    const r = play(started(21), 2, 1);
    const number = r.team.players[2]!.shirtNumber;
    const { gear: _gear, ...older } = { ...r, levels: { [number]: 2 }, shelf: [...r.shelf.filter((w) => w.offer.kind !== 'gear'), { offer: { kind: 'upgrade' }, price: 340, sold: false }, { offer: { kind: 'physio' }, price: 200, sold: false }] };
    const now = readRun(stored(older))!;
    expect(now.shelf.map((w) => w.offer.kind)).toEqual(r.shelf.filter((w) => w.offer.kind !== 'gear').map((w) => w.offer.kind));
    expect(now.gear).toEqual({});
    expect(levelOf(now, now.team.players[2]!)).toBe(4);
    expect(trainPrice(now, 2)).toBe(TRAIN.prices[4]);
    expect(readRun(stored({ ...r, gear: { [number]: { main: 'octopus', extra: 'spikes' } } }))!.gear).toEqual({}); // not for him, not there
  });

  it('from before there were coins goes on, with some to spend', () => {
    const r = started(22);
    const old = { version: 1, seed: 5, draws: 4, phase: 'reward', stage: 2, hearts: 2, rerolls: 1, team: r.team, captain: r.captain, relics: ['boots'], offers: [{ kind: 'training' }, { kind: 'heart' }, { kind: 'training' }], route: [], met: ['MKU', 'KOR02'], playing: null };
    const now = readRun(stored(old))!;
    expect(now).toMatchObject({ version: 2, phase: 'contract', stage: 2, hearts: 2, boards: ['boots'], bench: [] });
    expect(now.coins).toBeGreaterThan(0);
    expect(now.shelf.length).toBeGreaterThan(5);
    const between = readRun(stored({ ...old, phase: 'route', offers: [], route: ['RML', 'KOR22'] }))!;
    expect(between.phase).toBe('contract');
    expect(through(between)).toMatchObject({ phase: 'route', foe: between.foe });
    expect(between.plans).toHaveLength(3);
  });

  it('stored in a shop that did not know yet who comes next, it learns it', () => {
    const shop = play(started(12), 2, 1);
    const { log: _log, ...older } = { ...shop, foe: null, plans: [] };
    const back = readRun(JSON.parse(JSON.stringify(older)))!;
    expect(back.shelf).toEqual(shop.shelf);
    expect(back.foe).not.toBeNull();
    expect(back.plans).toHaveLength(3);
    expect(back.log).toEqual({ matches: [], styles: {}, players: [] });
    expect(readRun(JSON.parse(JSON.stringify(back)))).toEqual(back);
  });

  it('from when there were two opponents to choose from keeps the first, or whoever it was playing', () => {
    const { foe, elite: _elite, ...rest } = { ...started(25) };
    const old = { ...rest, route: [foe!, 'ESP10'], playing: null };
    expect(readRun(stored(old))).toEqual(started(25));
    expect(readRun(stored({ ...old, plan: rest.plans[0], playing: 1 }))).toMatchObject({ foe: 'ESP10', elite: true, playing: true });
    expect(settle(readRun(stored({ ...old, plan: rest.plans[0], playing: 0 }))!).met).toEqual([foe]);
  });

  it('that makes no sense is no run', () => {
    const r = play(started(22), 1, 0);
    for (const bad of [null, 3, {}, { ...r, version: 3 }, { ...r, phase: 'x' }, { ...r, shelf: [] }, { ...r, shelf: [{ offer: { kind: 'card', origin: 'XXX-1' }, price: 1, sold: false }] }, { ...r, hearts: 0 }, { ...r, stage: 7 }, { ...r, team: null }, { ...r, bench: [r.team.players[1]] }, { ...r, bench: [7] }, { ...leaveShop(r), foe: 'XXX' }, { ...leaveShop(r), plans: [] }]) expect(readRun(stored(bad))).toBeNull();
  });

  it('the record counts runs once, and an endless one by how far it got', () => {
    const over = play({ ...started(23), hearts: 1, stage: 4 }, 0, 1);
    const rec = addRun(addRun(NO_RECORD, over), { ...over, stage: 2 });
    expect(rec).toEqual({ runs: 2, cleared: 0, best: 4 });
    expect(extendRun(rec, { ...over, stage: 11 })).toEqual({ runs: 2, cleared: 0, best: 11 });
    expect(readRecord(stored(rec))).toEqual(rec);
    expect(readRecord('x')).toEqual(NO_RECORD);
  });

  it('knows a tier for every card', () => {
    for (const c of PlayerPool) expect(['bronze', 'silver', 'gold', 'legend']).toContain(tierOf(c.player.origin!));
  });

  it('has the number say the tier: the neighbourhood below bronze, then silver, gold and legends', () => {
    const of = (tier: string) => PlayerPool.filter((c) => tierOf(c.player.origin!) === tier).map((c) => overall(c.player));
    const [bronze, silver, gold, legend] = ['bronze', 'silver', 'gold', 'legend'].map(of) as [number[], number[], number[], number[]];
    const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
    const street = StreetPlayers.map(overall);
    expect(Math.max(...street)).toBeLessThan(mean(bronze));
    expect(Math.max(...bronze)).toBeLessThan(Math.min(...silver));
    expect(Math.max(...silver)).toBeLessThan(Math.min(...gold));
    expect(mean(legend)).toBeGreaterThan(mean(gold));
    // Room for team colours, relics and training.
    expect(Math.max(...legend)).toBeLessThan(95);
  });

  it('stored while three captains were on offer, it lets one of the five lead instead', () => {
    const waiting = keepFive(newRun(24));
    const now = readRun(stored({ ...waiting, offers: [{ kind: 'card', origin: 'GER14-8' }] }))!;
    expect(now).toEqual(waiting);
    expect(through(chooseCaptain(now, 3)).phase).toBe('route');
  });
});
