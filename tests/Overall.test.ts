import { describe, expect, it } from 'vitest';
import { cardOf, PlayerPool } from '../src/application/PlayerPool';
import { LocalTeam, StreetPlayers } from '../src/application/LocalTeam';
import { LEGENDS } from '../src/application/SeasonTeams';
import { frameOf, tierOf } from '../src/application/Tiers';
import { ability01, PlayerAttributes, toRating, type AttributeValues } from '../src/domain/models/PlayerAttributes';
import type { PlayerRole } from '../src/domain/models/Types';
import { overall, teamOverall } from '../src/domain/rules/Overall';

const flat = PlayerAttributes.preset('balanced').toValues();
const of = (role: PlayerRole, change: Partial<AttributeValues> = {}): number => overall({ role, attributes: { ...flat, ...change } });

describe('The rating scale', () => {
  it('keeps the order, spreads out the top and leaves room above the best', () => {
    for (let v = 2; v <= 99; v++) expect(toRating(v)).toBeGreaterThanOrEqual(toRating(v - 1));
    expect(toRating(99) - toRating(90)).toBeGreaterThan(15);
    expect(toRating(99)).toBeLessThan(99);
  });

  it('is worth more on the pitch with every point, from 0 to 1', () => {
    expect([ability01(1), ability01(99)]).toEqual([0, 1]);
    for (let v = 2; v <= 99; v++) expect(ability01(v)).toBeGreaterThan(ability01(v - 1));
  });

  it('plays a good player as he was written', () => {
    for (const v of [95, 97, 99]) expect(ability01(toRating(v))).toBeCloseTo((v - 1) / 98, 1);
  });
});

describe('Overall', () => {
  it('counts what the position needs', () => {
    expect(of('FIX', { def: 95 })).toBeGreaterThan(of('FIX', { sho: 95 }));
    expect(of('PIV', { sho: 95 })).toBeGreaterThan(of('PIV', { def: 95 }));
    expect(of('GK', { ref: 95, han: 95, pos: 95 }) - of('GK')).toBeGreaterThan(30);
    expect(of('PIV', { ref: 95, han: 95, pos: 95 })).toBe(of('PIV'));
  });

  it('takes a winger for what he is best at', () => {
    const weak = { pac: 60, sho: 60, pas: 60, dri: 60, def: 60, agi: 60, cmp: 60, ftc: 60, sta: 60 };
    for (const best of [{ pas: 94 }, { dri: 94 }, { pac: 94 }, { sho: 94 }]) expect(of('ALA_L', { ...weak, ...best })).toBeGreaterThanOrEqual(of('ALA_L', weak) + 10);
  });

  it('rates a side by its players', () => {
    const v = LocalTeam.players.map(overall);
    expect(teamOverall(LocalTeam)).toBe(Math.round(v.reduce((a, b) => a + b, 0) / 5));
  });
});

describe('Tiers', () => {
  it('have every legend among the cards, and nobody a legend twice', () => {
    const names = [...LEGENDS].map((o) => PlayerPool.find((c) => c.player.origin === o)!.player.name);
    expect(new Set(names).size).toBe(LEGENDS.size);
    for (const o of LEGENDS) expect(tierOf(o)).toBe('legend');
  });

  it('frame a local and a friend of your own as such, and a ready-made player as his card', () => {
    expect(frameOf(StreetPlayers[0]!)).toBe('street');
    expect(frameOf({ ...LocalTeam.players[0]!, name: '민수' })).toBe('street');
    const card = PlayerPool[0]!.player;
    const { origin, ...plain } = card;
    expect(cardOf(plain)?.player.origin).toBe(origin);
    expect(frameOf(plain)).toBe(tierOf(origin!));
  });
});
