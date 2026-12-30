import type { AttributeValues } from '../models/PlayerAttributes';
import type { PlayerRole } from '../models/Types';

/**
 * One number for a player at his position. Each position weighs the ratings by what its job
 * needs in futsal; out wide there are several jobs, and a player counts as what he is best at.
 * The spread is whatever the players are: nobody is moved to make it look like a bell curve.
 */
type Weights = Readonly<Partial<Record<keyof AttributeValues, number>>>;

const KEEPER: Weights = { ref: 0.36, han: 0.3, pos: 0.24, rea: 0.05, pas: 0.05 };
const FIXO: Weights = { def: 0.58, pas: 0.12, rea: 0.1, pac: 0.1, dri: 0.05, sta: 0.05 };
const PIVOT: Weights = { sho: 0.42, dri: 0.16, pac: 0.14, cmp: 0.12, pas: 0.1, ftc: 0.06 };
const WINGS: readonly Weights[] = [
  { pas: 0.42, dri: 0.2, cmp: 0.12, ftc: 0.12, sho: 0.08, pac: 0.06 }, // runs the game
  { dri: 0.4, agi: 0.16, pac: 0.16, pas: 0.14, sho: 0.14 }, // beats his man
  { pac: 0.38, dri: 0.2, sho: 0.16, agi: 0.14, pas: 0.12 }, // gets in behind
  { sho: 0.38, dri: 0.2, pac: 0.18, cmp: 0.14, pas: 0.1 }, // scores
  { def: 0.3, pas: 0.2, pac: 0.2, dri: 0.15, sta: 0.15 }, // works back
];
/** Points that make the positions comparable: a great keeper and a great winger come out about the same. */
const LEVEL = { GK: 2, FIX: 1, ALA: -2, PIV: 0 } as const;

const weigh = (a: AttributeValues, w: Weights): number => Object.entries(w).reduce((sum, [k, v]) => sum + a[k as keyof AttributeValues] * v, 0);

export const overall = (p: { readonly role: PlayerRole; readonly attributes: AttributeValues }): number => {
  const a = p.attributes;
  const v =
    p.role === 'GK' ? weigh(a, KEEPER) + LEVEL.GK
    : p.role === 'FIX' ? weigh(a, FIXO) + LEVEL.FIX
    : p.role === 'PIV' ? weigh(a, PIVOT) + LEVEL.PIV
    : Math.max(...WINGS.map((w) => weigh(a, w))) + LEVEL.ALA;
  return Math.round(Math.min(99, Math.max(1, v)));
};

/** The number for a side: the average of its players. */
export const teamOverall = (team: { readonly players: ReadonlyArray<{ readonly role: PlayerRole; readonly attributes: AttributeValues }> }): number =>
  Math.round(team.players.reduce((sum, p) => sum + overall(p), 0) / team.players.length);
