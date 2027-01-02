import type { AttributeValues } from '../domain/models/PlayerAttributes';
import type { Wear } from '../domain/rules/Perks';
import { tr } from '../i18n/Language';

/**
 * What one player wears. He has two places, his feet (a keeper: his hands) and one extra, and what he
 * is given stays his: a new pair takes the place of the old one, and when he leaves it goes with him.
 */
export type GearPlace = 'main' | 'extra';
export const GEAR_PLACES: readonly GearPlace[] = ['main', 'extra'];
export type GearId = 'spikes' | 'cannon' | 'rice' | 'tops' | 'octopus' | 'springs' | 'shins' | 'knees' | 'heart' | 'chain' | 'shades' | 'cushion';

export interface Gear {
  readonly name: string;
  readonly text: string;
  readonly place: GearPlace;
  /** Keepers and the others wear different things. */
  readonly keeper: boolean;
  /** The colour it has in the shop, and on the pitch. */
  readonly colour: number;
  readonly price: number;
  readonly ratings?: Readonly<Partial<Record<keyof AttributeValues, number>>>;
  /** What it does in the match, beyond ratings. */
  readonly wear?: Wear;
  /** × what a match takes out of him. */
  readonly tiring?: number;
  /** × what his goals pay. */
  readonly pay?: number;
}

const boots = (name: string, text: string, colour: number, price: number, does: Pick<Gear, 'ratings' | 'wear'>): Gear => ({ name, text, colour, price, place: 'main', keeper: false, ...does });
const extra = (name: string, text: string, colour: number, price: number, does: Pick<Gear, 'ratings' | 'wear' | 'tiring' | 'pay'>): Gear => ({ name, text, colour, price, place: 'extra', keeper: false, ...does });

export const Gears: Readonly<Record<GearId, Gear>> = {
  spikes: boots(tr('번개 스파이크', 'BOLT SPIKES'), tr('전력 질주 +6%', 'Sprints 6% faster'), 0xffd23f, 260, { wear: { sprint: 1.06 } }),
  cannon: boots(tr('대포 축구화', 'CANNON BOOTS'), tr('슛 파워 +15%', 'Shot power +15%'), 0xe0442e, 260, { wear: { shotPace: 1.15 } }),
  rice: boots(tr('찹쌀 밑창', 'STICKY RICE SOLES'), tr('FTC +18, PAS +8', 'FTC +18, PAS +8'), 0xf2ead8, 240, { ratings: { ftc: 18, pas: 8 } }),
  tops: boots(tr('팽이 축구화', 'SPINNING TOPS'), tr('AGI +18, DRI +8', 'AGI +18, DRI +8'), 0xb05cd6, 240, { ratings: { agi: 18, dri: 8 } }),
  octopus: { name: tr('문어 장갑', 'OCTOPUS GLOVES'), text: tr('HAN +16', 'HAN +16'), colour: 0xe0567a, price: 240, place: 'main', keeper: true, ratings: { han: 16 } },
  springs: { name: tr('용수철 장갑', 'SPRING GLOVES'), text: tr('REF +12', 'REF +12'), colour: 0x8fe06a, price: 260, place: 'main', keeper: true, ratings: { ref: 12 } },
  shins: extra(tr('무쇠 정강이', 'IRON SHINS'), tr('태클 성공률 +8%', 'Tackles 8% surer'), 0x8d9aa6, 240, { wear: { tackleWin: 0.08 } }),
  knees: extra(tr('오뚝이 무릎', 'ROLY-POLY KNEES'), tr('공 뺏길 확률 -10%', '10% harder to tackle'), 0xff8a3c, 240, { wear: { tackleResist: 0.1 } }),
  heart: extra(tr('강철 심장', 'IRON HEART'), tr('체력 소모 -35%', 'Tires 35% less'), 0xe05a5a, 240, { wear: { drain: 0.65 }, tiring: 0.65 }),
  chain: extra(tr('금목걸이', 'GOLD CHAIN'), tr('이 선수 골 코인 ×1.5', 'His goals pay ×1.5'), 0xf0c13c, 280, { pay: 1.5 }),
  shades: extra(tr('얼음 안경', 'ICE SHADES'), tr('CMP +20, REA +8', 'CMP +20, REA +8'), 0x6fc7e8, 220, { ratings: { cmp: 20, rea: 8 } }),
  cushion: { name: tr('명당 방석', 'LUCKY CUSHION'), text: tr('POS +14', 'POS +14'), colour: 0xc98bd8, price: 240, place: 'extra', keeper: true, ratings: { pos: 14 } },
};
export const GEAR_IDS = Object.keys(Gears) as GearId[];

/** What somebody wears, place by place. */
export type Outfit = Readonly<Partial<Record<GearPlace, GearId>>>;
export const BARE: Outfit = {};
export const gearOf = (o: Outfit): Gear[] => GEAR_PLACES.flatMap((place) => (o[place] ? [Gears[o[place]]] : []));
