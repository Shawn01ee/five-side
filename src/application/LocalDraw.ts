import type { SeededRandom } from '../domain/math/SeededRandom';
import type { AttributeValues } from '../domain/models/PlayerAttributes';
import type { PlayerSetup } from '../domain/models/TeamSetup';
import type { PlayerRole } from '../domain/models/Types';
import { overall } from '../domain/rules/Overall';
import { LOCAL_NAMES } from './LocalNames';
import { StreetPlayers } from './LocalTeam';

const ratings = StreetPlayers.map(overall);
/** Nobody in the neighbourhood is better or worse than this. */
export const LOCAL_RANGE = { from: Math.min(...ratings), to: Math.max(...ratings) } as const;
/** Every rating is this much up or down on the day. */
const SPREAD = 4;

const pick = <T>(rng: SeededRandom, from: readonly T[]): T => from[Math.floor(rng.next() * from.length)]!;

/**
 * Somebody from the neighbourhood who turns up tonight: one of the types there are for the
 * position, with ratings a little different every time, and a name and a haircut of his own.
 * `not`: types who are out of the question (by origin), and names already taken.
 */
export const drawLocal = (rng: SeededRandom, role: PlayerRole, not: { readonly origins: readonly (string | undefined)[]; readonly names: readonly string[] }): PlayerSetup => {
  const like = pick(rng, StreetPlayers.filter((p) => p.role === role && !not.origins.includes(p.origin)));
  const name = pick(rng, LOCAL_NAMES.filter((n) => !not.names.includes(n)));
  const shift = (v: number, by: number): number => Math.max(1, Math.min(99, v + by));
  let attributes = Object.fromEntries(Object.entries(like.attributes).map(([k, v]) => [k, shift(v, Math.round(rng.range(-SPREAD, SPREAD)))])) as unknown as AttributeValues;
  // Still one of the neighbours: not better than the best of them, nor worse than the worst.
  for (let n = 0; n < 12; n++) {
    const v = overall({ role, attributes });
    const by = v > LOCAL_RANGE.to ? -1 : v < LOCAL_RANGE.from ? 1 : 0;
    if (by === 0) break;
    attributes = Object.fromEntries(Object.entries(attributes).map(([k, x]) => [k, shift(x, by)])) as unknown as AttributeValues;
  }
  return {
    ...like, name, nickname: name, attributes,
    height: Math.round((like.height + rng.range(-0.04, 0.04)) * 100) / 100,
    skinTone: rng.chance(0.7) ? 1 : 0,
    hairStyle: Math.floor(rng.next() * 5),
    hairColor: rng.chance(0.75) ? 0 : rng.chance(0.6) ? 1 : 2,
  };
};
