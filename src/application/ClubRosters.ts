import type { TeamSetup } from '../domain/models/TeamSetup';
import { DefaultAwayTeam, DefaultHomeTeam, player } from './DefaultRosters';
import { tr } from '../i18n/Language';

/**
 * Famous clubs as parodies: the same sound with a twist in the spelling, in the
 * tradition of the default teams. Looks and ratings are invented for the game; each squad
 * mixes the play styles so the signature traits and pass synergies show.
 */

export const ManchesterParody: TeamSetup = {
  name: tr('맨체스타 씨티', 'Manchesta City'),
  abbreviation: 'MCT',
  kit: { primary: 0x6cabdd, secondary: 0xffffff, shorts: 0xffffff, socks: 0x6cabdd, goalkeeperPrimary: 0xf2d13a, goalkeeperSecondary: 0x1c1d22 },
  formationId: '1-2-1',
  players: [
    player(tr('에더르쓴', 'Edersun'), tr('에더르쓴', 'Edersun'), 31, 'GK', 'goalkeeper', { height: 1.88, skin: 2, hair: 1, hairColor: 0 }),
    player(tr('루벤 디아쓰', 'Ruben Diazz'), tr('디아쓰', 'Diazz'), 3, 'FIX', 'defender', { height: 1.87, skin: 0, hair: 0, hairColor: 0 }),
    player(tr('포돈', 'Fodon'), tr('포돈', 'Fodon'), 47, 'ALA_L', 'dribbler', { height: 1.71, skin: 0, hair: 0, hairColor: 4 }),
    player(tr('더브루이너', 'De Bruiner'), tr('더브루이너', 'De Bruiner'), 17, 'ALA_R', 'playmaker', { height: 1.81, skin: 0, hair: 0, hairColor: 3 }),
    player(tr('알바레쓰', 'Alvarezz'), tr('알바레쓰', 'Alvarezz'), 19, 'PIV', 'finisher', { height: 1.7, skin: 1, hair: 0, hairColor: 0 }),
  ],
};

export const LiverpoolParody: TeamSetup = {
  name: tr('리버푸딩 FC', 'Liverpudding FC'),
  abbreviation: 'LVP',
  kit: { primary: 0xc8102e, secondary: 0xf6eb61, shorts: 0xc8102e, socks: 0xc8102e, goalkeeperPrimary: 0x39d16f, goalkeeperSecondary: 0x1c1d22 },
  formationId: '1-2-1',
  players: [
    player(tr('알리쏜', 'Alizon'), tr('알리쏜', 'Alizon'), 1, 'GK', 'goalkeeper', { height: 1.93, skin: 2, hair: 1, hairColor: 0 }),
    player(tr('코나토', 'Konato'), tr('코나토', 'Konato'), 5, 'FIX', 'defender', { height: 1.94, skin: 4, hair: 1, hairColor: 0 }),
    player(tr('쌀라', 'Salla'), tr('쌀라', 'Salla'), 11, 'ALA_L', 'speedster', { height: 1.75, skin: 2, hair: 3, hairColor: 0, foot: 'left' }),
    player(tr('맥알리쓰터', 'Mac Alistar'), tr('맥알리쓰터', 'Mac Alistar'), 10, 'ALA_R', 'playmaker', { height: 1.76, skin: 0, hair: 0, hairColor: 3 }),
    player(tr('각포', 'Gakpoo'), tr('각포', 'Gakpoo'), 18, 'PIV', 'finisher', { height: 1.89, skin: 2, hair: 0, hairColor: 0 }),
  ],
};

export const ArsenalParody: TeamSetup = {
  name: tr('아쓰날 FC', 'Arsenul FC'),
  abbreviation: 'ASN',
  kit: { primary: 0xf4f4f4, secondary: 0xdb0007, shorts: 0xdb0007, socks: 0xf4f4f4, goalkeeperPrimary: 0x2a2a35, goalkeeperSecondary: 0xf6eb61 },
  formationId: '1-2-1',
  players: [
    player(tr('라야야', 'Rayaya'), tr('라야야', 'Rayaya'), 22, 'GK', 'goalkeeper', { height: 1.83, skin: 0, hair: 0, hairColor: 1 }),
    player(tr('살리바바', 'Salibaba'), tr('살리바바', 'Salibaba'), 2, 'FIX', 'defender', { height: 1.92, skin: 3, hair: 1, hairColor: 0 }),
    player(tr('사카카', 'Sakaka'), tr('사카카', 'Sakaka'), 7, 'ALA_L', 'dribbler', { height: 1.78, skin: 3, hair: 3, hairColor: 0, foot: 'left' }),
    player(tr('외데고어', 'Odegore'), tr('외데고어', 'Odegore'), 8, 'ALA_R', 'playmaker', { height: 1.78, skin: 0, hair: 4, hairColor: 3, foot: 'left' }),
    player(tr('하베르쯔', 'Haverts'), tr('하베르쯔', 'Haverts'), 29, 'PIV', 'finisher', { height: 1.9, skin: 0, hair: 0, hairColor: 1 }),
  ],
};

export const SpursParody: TeamSetup = {
  name: tr('토뜨놈 핫쓰퍼', 'Tottenom Hotspurs'),
  abbreviation: 'THS',
  kit: { primary: 0x132257, secondary: 0xffffff, shorts: 0xffffff, socks: 0x132257, goalkeeperPrimary: 0xf26b3a, goalkeeperSecondary: 0x1c1d22 },
  formationId: '1-2-1',
  players: [
    player(tr('요리쓰', 'Yorris'), tr('요리쓰', 'Yorris'), 1, 'GK', 'goalkeeper', { height: 1.88, skin: 0, hair: 0, hairColor: 1, edge: { ref: 96, han: 92, pos: 94 } }),
    player(tr('베르통헨', 'Vertonghan'), tr('베르통헨', 'Vertonghan'), 5, 'FIX', 'defender', { height: 1.89, skin: 0, hair: 2, hairColor: 2, edge: { def: 97, pas: 95, pac: 86 } }),
    player(tr('손흥밍', 'Son Heung-ming'), tr('손흥밍', 'Son Heung-ming'), 7, 'ALA_L', 'speedster', { height: 1.83, skin: 1, hair: 0, hairColor: 0, edge: { pac: 98, sho: 96, wkf: 95, dri: 94 } }),
    player(tr('에릭쓴', 'Eriksun'), tr('에릭쓴', 'Eriksun'), 23, 'ALA_R', 'playmaker', { height: 1.8, skin: 0, hair: 4, hairColor: 4, edge: { pas: 99, sho: 94, cmp: 96, pac: 84 } }),
    player(tr('해리 케잉', 'Harry Kaine'), tr('케잉', 'Kaine'), 10, 'PIV', 'finisher', { height: 1.88, skin: 0, hair: 0, hairColor: 2, edge: { sho: 99, pas: 95, pac: 82, ftc: 97 } }),
  ],
};

export const ChelseaParody: TeamSetup = {
  name: tr('첼시리얼 FC', 'Chelcereal FC'),
  abbreviation: 'CHS',
  kit: { primary: 0x034694, secondary: 0xffffff, shorts: 0x034694, socks: 0xffffff, goalkeeperPrimary: 0xf2a33a, goalkeeperSecondary: 0x1c1d22 },
  formationId: '1-2-1',
  players: [
    player(tr('쳬흐', 'Chekh'), tr('쳬흐', 'Chekh'), 1, 'GK', 'goalkeeper', { height: 1.95, skin: 0, hair: 1, hairColor: 0, edge: { ref: 98, han: 95, pos: 96 } }),
    player(tr('존 테뤼', 'John Terrie'), tr('테뤼', 'Terrie'), 26, 'FIX', 'defender', { height: 1.87, skin: 0, hair: 1, hairColor: 2, edge: { def: 99, rea: 99, pac: 84, dri: 80, sho: 78 } }),
    player(tr('아자흐', 'Azzar'), tr('아자흐', 'Azzar'), 10, 'ALA_L', 'dribbler', { height: 1.75, skin: 0, hair: 2, hairColor: 0, edge: { dri: 99, agi: 99, pac: 94, sho: 90, def: 76 } }),
    player(tr('람파드', 'Lampadd'), tr('람파드', 'Lampadd'), 8, 'ALA_R', 'playmaker', { height: 1.84, skin: 0, hair: 0, hairColor: 1, edge: { sho: 98, pas: 96, sta: 99, pac: 86, dri: 88 } }),
    player(tr('드록빠', 'Drogbah'), tr('드록빠', 'Drogbah'), 11, 'PIV', 'finisher', { height: 1.89, skin: 4, hair: 1, hairColor: 0, edge: { sho: 98, pac: 92, def: 88, sta: 96, dri: 88, agi: 84 } }),
  ],
};

export const BarcelonaParody: TeamSetup = {
  name: tr('FC 바르샐러드', 'FC Barcesalad'),
  abbreviation: 'BSD',
  kit: { primary: 0xa50044, secondary: 0xedbb00, shorts: 0x004d98, socks: 0xa50044, goalkeeperPrimary: 0xe8c547, goalkeeperSecondary: 0x1c1d22 },
  formationId: '1-2-1',
  players: [
    player(tr('발데쓰', 'Valdez'), tr('발데쓰', 'Valdez'), 1, 'GK', 'goalkeeper', { height: 1.83, skin: 1, hair: 0, hairColor: 0, edge: { ref: 95, han: 94, pos: 95, pas: 92 } }),
    player(tr('풀욜', 'Pooyol'), tr('풀욜', 'Pooyol'), 5, 'FIX', 'defender', { height: 1.78, skin: 1, hair: 3, hairColor: 2, edge: { def: 99, rea: 99, pac: 86, dri: 78, sho: 70 } }),
    player(tr('이니에쓰타', 'Iniestaa'), tr('이니에쓰타', 'Iniestaa'), 8, 'ALA_L', 'dribbler', { height: 1.71, skin: 0, hair: 1, hairColor: 1, edge: { dri: 99, agi: 99, pas: 98, cmp: 97, pac: 88, sho: 85, def: 78 } }),
    player(tr('사비쓰', 'Xavis'), tr('사비쓰', 'Xavis'), 6, 'ALA_R', 'playmaker', { height: 1.7, skin: 1, hair: 0, hairColor: 1, edge: { pas: 99, cmp: 99, dri: 94, rea: 98, pac: 80, sho: 82, def: 86 } }),
    player(tr('메쉬', 'Messh'), tr('메쉬', 'Messh'), 10, 'PIV', 'finisher', { height: 1.7, skin: 1, hair: 0, hairColor: 1, foot: 'left', edge: { dri: 99, agi: 99, sho: 98, pas: 97, ftc: 99, cmp: 99, pac: 94, def: 70 } }),
  ],
};

/** Every team a side can be set to for a match, the default two first. */
export const TeamCatalogue: readonly TeamSetup[] = [DefaultHomeTeam, DefaultAwayTeam, ManchesterParody, LiverpoolParody, ArsenalParody, SpursParody, ChelseaParody, BarcelonaParody];
