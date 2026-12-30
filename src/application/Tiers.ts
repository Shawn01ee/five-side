import type { PlayerSetup } from '../domain/models/TeamSetup';
import { overall } from '../domain/rules/Overall';
import { cardOf, PlayerPool } from './PlayerPool';
import { LEGENDS } from './SeasonTeams';

export type Tier = 'bronze' | 'silver' | 'gold' | 'legend';

/** The number says the tier: 86 and up is gold, 81 and up silver. Legends are chosen by name. */
const FROM = { gold: 86, silver: 81 } as const;
const tiers = new Map(PlayerPool.map((c): [string, Tier] => {
  const v = overall(c.player);
  return [c.player.origin!, LEGENDS.has(c.player.origin!) ? 'legend' : v >= FROM.gold ? 'gold' : v >= FROM.silver ? 'silver' : 'bronze'];
}));

/** The tier of a card, by its origin. */
export const tierOf = (origin: string): Tier => tiers.get(origin) ?? 'bronze';

/** The frame for any player: the tier of his card, or 'street' for the neighbourhood and for people of your own. */
export const frameOf = (p: PlayerSetup): Tier | 'street' => {
  const card = cardOf(p);
  return card ? (tiers.get(card.player.origin!) ?? 'street') : 'street';
};
