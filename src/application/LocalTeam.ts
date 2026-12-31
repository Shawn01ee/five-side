import type { PlayerSetup, TeamSetup } from '../domain/models/TeamSetup';
import { tr } from '../i18n/Language';
import { player } from './DefaultRosters';
import { localNameNow } from './LocalNames';

type Edge = Partial<PlayerSetup['attributes']>;
/** What each of the five is good at, on the scale rosters are written on. */
const KEEPER: Edge = { pac: 75, sho: 60, pas: 77, dri: 65, def: 73, sta: 87, agi: 79, cmp: 75, ftc: 73, wkf: 60, rea: 79, ref: 87, han: 85, pos: 83 };
const BACK: Edge = { pac: 81, sho: 65, pas: 77, dri: 71, def: 91, sta: 89, agi: 75, cmp: 79, ftc: 75, wkf: 63, rea: 83 };
const LEFT: Edge = { pac: 92, sho: 73, pas: 75, dri: 81, def: 71, sta: 91, agi: 87, cmp: 71, ftc: 77, wkf: 63, rea: 79 };
const RIGHT: Edge = { pac: 79, sho: 75, pas: 92, dri: 83, def: 73, sta: 85, agi: 81, cmp: 85, ftc: 85, wkf: 75, rea: 81 };
const FRONT: Edge = { pac: 81, sho: 92, pas: 73, dri: 77, def: 65, sta: 83, agi: 75, cmp: 83, ftc: 79, wkf: 71, rea: 77 };

/** The five you start with: local players a step below the clubs, each good at one thing. */
const R = (ko: string, en: string, number: number, role: PlayerSetup['role'], preset: Parameters<typeof player>[4], look: Parameters<typeof player>[5]): PlayerSetup => player(tr(ko, en), tr(ko, en), number, role, preset, look);
export const LocalTeam: TeamSetup = {
  name: tr('동네 FC', 'Backyard FC'),
  abbreviation: 'DNG',
  kit: { primary: 0x9bd53a, secondary: 0x1c1d22, shorts: 0x1c1d22, socks: 0x9bd53a, goalkeeperPrimary: 0xff8c42, goalkeeperSecondary: 0x1c1d22 },
  formationId: '1-2-1',
  players: [
    R('경동', 'Kyungdong', 1, 'GK', 'goalkeeper', { height: 1.82, skin: 1, hair: 0, hairColor: 0, edge: KEEPER }),
    R('승민', 'Seungmin', 4, 'FIX', 'defender', { height: 1.84, skin: 1, hair: 1, hairColor: 0, edge: BACK }),
    R('준혁', 'Junhyuk', 11, 'ALA_L', 'speedster', { height: 1.73, skin: 1, hair: 2, hairColor: 0, foot: 'left', edge: LEFT }),
    R('지호', 'Jiho', 8, 'ALA_R', 'playmaker', { height: 1.75, skin: 1, hair: 4, hairColor: 1, edge: RIGHT }),
    R('레이', 'Ray', 9, 'PIV', 'finisher', { height: 1.86, skin: 1, hair: 3, hairColor: 0, edge: FRONT }),
  ],
};

/** The rest of the neighbourhood: who else might turn up on the night. Numbers differ from the five above. */
const five = LocalTeam.players;
const S = (ko: string, en: string, number: number, role: PlayerSetup['role'], preset: Parameters<typeof player>[4], [height, skin, hair, hairColor]: readonly [number, number, number, number], like: Edge, edge: Edge, foot: 'left' | 'right' = 'right'): PlayerSetup =>
  R(ko, en, number, role, preset, { height: height / 100, skin, hair, hairColor, foot, edge: { ...like, ...edge } });

export const StreetPlayers: readonly PlayerSetup[] = [
  ...five,
  S('호영', 'Hoyoung', 12, 'GK', 'goalkeeper', [186, 1, 1, 0], KEEPER, { han: 92, ref: 80, pos: 80 }),
  S('지섭', 'Jisub', 21, 'GK', 'goalkeeper', [178, 0, 2, 1], KEEPER, { ref: 92, han: 78, pas: 83 }),
  S('웅재', 'Woongjae', 31, 'GK', 'goalkeeper', [191, 2, 0, 0], KEEPER, { pos: 90, ref: 82, pac: 66 }),
  S('석진', 'Seokjin', 5, 'FIX', 'defender', [190, 0, 0, 2], BACK, { def: 94, pac: 73, dri: 64 }),
  S('심환', 'Simhwan', 14, 'FIX', 'defender', [181, 1, 1, 0], BACK, { def: 88, pac: 87, sta: 92, pas: 70 }),
  S('철민', 'Cheolmin', 23, 'FIX', 'balanced', [176, 2, 4, 0], BACK, { def: 84, pas: 88, dri: 80, sho: 74 }),
  S('영준', 'Youngjun', 7, 'ALA_L', 'dribbler', [174, 1, 2, 1], LEFT, { dri: 91, agi: 92, pac: 86 }),
  S('하람', 'Haram', 17, 'ALA_L', 'dribbler', [170, 0, 3, 0], LEFT, { dri: 93, pac: 82, sho: 78, def: 60 }, 'left'),
  S('차돌', 'Chadol', 19, 'ALA_L', 'speedster', [177, 3, 1, 0], LEFT, { pac: 96, sta: 68, sho: 78 }),
  S('시온', 'Sion', 22, 'ALA_L', 'balanced', [179, 1, 0, 0], LEFT, { pac: 80, pas: 84, sho: 82, def: 80, sta: 80 }),
  S('지효', 'Jihyo', 18, 'ALA_R', 'dribbler', [172, 1, 4, 1], RIGHT, { dri: 92, pas: 78, agi: 91 }),
  S('명수', 'Myungsu', 20, 'ALA_R', 'finisher', [180, 0, 0, 3], RIGHT, { sho: 89, pas: 70, pac: 84 }),
  S('수호', 'Suho', 24, 'ALA_R', 'balanced', [168, 1, 1, 0], RIGHT, { sta: 96, def: 84, pas: 82, sho: 70 }),
  S('대호', 'Daeho', 10, 'PIV', 'finisher', [184, 2, 2, 0], FRONT, { sho: 90, pac: 88, cmp: 70 }),
  S('대박', 'Daebak', 13, 'PIV', 'finisher', [189, 3, 1, 0], FRONT, { sho: 94, pac: 72, pas: 66 }),
  S('태근', 'Taegeun', 15, 'PIV', 'speedster', [175, 1, 3, 1], FRONT, { pac: 92, sho: 86, dri: 82 }),
].map((p) => ({ ...p, origin: `DNG-${p.shirtNumber}` }));

/** What the local players were called before they had proper names, by shirt number (Korean, English). */
const OLD_NAMES: Readonly<Record<number, readonly [string, string]>> = {
  1: ['다막아', 'Stoppa'],
  4: ['안비켜', 'Budgeless'],
  5: ['벽돌이', 'Brickson'],
  7: ['옆줄이', 'Sideliner'],
  8: ['다줄게', 'Givitaway'],
  9: ['나한방', 'Wallop'],
  10: ['골대맞춤', 'Hitspost'],
  11: ['오달려', 'Runnalot'],
  12: ['손큰이', 'Bighand'],
  13: ['문전박대', 'Doorstep'],
  14: ['발목조심', 'Mindankle'],
  15: ['발가락슛', 'Toepoke'],
  17: ['알까기', 'Nutmegger'],
  18: ['헛다리', 'Stepovers'],
  19: ['숨차다', 'Outofbreath'],
  20: ['패스왜안줘', 'Passmeplz'],
  21: ['못넣지', 'Nochance'],
  22: ['퇴근했다', 'Justoffwork'],
  23: ['내공이야', 'Mineball'],
  24: ['물주전자', 'Waterboy'],
  31: ['장갑곰', 'Glovebear'],
};

/**
 * A saved local player who still has his old nickname gets his name, and one with a name from the
 * neighbourhood has it in the language of the game. One you have named yourself is left alone.
 */
export const properName = <P extends PlayerSetup>(p: P): P => {
  if (p.origin && localNameNow(p.name) !== p.name) return { ...p, name: localNameNow(p.name), nickname: localNameNow(p.nickname) };
  const local = StreetPlayers.find((s) => OLD_NAMES[s.shirtNumber]!.includes(p.name));
  return local ? { ...p, name: local.name, nickname: OLD_NAMES[local.shirtNumber]!.includes(p.nickname) ? local.nickname : p.nickname } : p;
};
