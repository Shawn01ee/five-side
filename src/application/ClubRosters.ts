import type { TeamSetup } from '../domain/models/TeamSetup';
import { DefaultAwayTeam, DefaultHomeTeam, player } from './DefaultRosters';
import { tr } from '../i18n/Language';

/**
 * Four famous English clubs as parodies: the same sound with a twist in the spelling, in the
 * tradition of the default teams. Looks and ratings are invented for the game; each squad
 * mixes the play styles so the signature traits and pass synergies show.
 */

export const ManchesterParody: TeamSetup = {
  name: tr('맨체스타 씨티', 'Manchesta City'),
  abbreviation: 'MCT',
  kit: { primary: 0x6cabdd, secondary: 0xffffff, shorts: 0xffffff, socks: 0x6cabdd, goalkeeperPrimary: 0xf2d13a, goalkeeperSecondary: 0x1c1d22 },
  formationId: '1-2-1',
  players: [
    player(tr('에더르쓴', 'Edersun'), tr('에더르쓴', 'Edersun'), 31, 'GK', 'goalkeeper', { height: 1.88, skin: 1, hair: 1, hairColor: 0 }),
    player(tr('루벤 디아쓰', 'Ruben Diazz'), tr('디아쓰', 'Diazz'), 3, 'FIX', 'defender', { height: 1.86, skin: 0, hair: 0, hairColor: 1 }),
    player(tr('포돈', 'Fodon'), tr('포돈', 'Fodon'), 47, 'ALA_L', 'dribbler', { height: 1.71, skin: 0, hair: 4, hairColor: 4, foot: 'left' }),
    player(tr('더브루이너', 'De Bruiner'), tr('더브루이너', 'De Bruiner'), 17, 'ALA_R', 'playmaker', { height: 1.81, skin: 0, hair: 0, hairColor: 3 }),
    player(tr('알바레쓰', 'Alvarezz'), tr('알바레쓰', 'Alvarezz'), 19, 'PIV', 'finisher', { height: 1.7, skin: 1, hair: 0, hairColor: 0 }),
  ],
};

export const LiverpoolParody: TeamSetup = {
  name: tr('리바풀 FC', 'Livapool FC'),
  abbreviation: 'LVP',
  kit: { primary: 0xc8102e, secondary: 0xf6eb61, shorts: 0xc8102e, socks: 0xc8102e, goalkeeperPrimary: 0x39d16f, goalkeeperSecondary: 0x1c1d22 },
  formationId: '1-2-1',
  players: [
    player(tr('알리쏜', 'Alizon'), tr('알리쏜', 'Alizon'), 1, 'GK', 'goalkeeper', { height: 1.91, skin: 2, hair: 1, hairColor: 0 }),
    player(tr('코나토', 'Konato'), tr('코나토', 'Konato'), 5, 'FIX', 'defender', { height: 1.94, skin: 1, hair: 3, hairColor: 0 }),
    player(tr('쌀라', 'Salla'), tr('쌀라', 'Salla'), 11, 'ALA_L', 'speedster', { height: 1.75, skin: 2, hair: 3, hairColor: 0, foot: 'left' }),
    player(tr('맥알리쓰터', 'Mac Alistar'), tr('맥알리쓰터', 'Mac Alistar'), 10, 'ALA_R', 'playmaker', { height: 1.78, skin: 0, hair: 2, hairColor: 3 }),
    player(tr('각포', 'Gakpoo'), tr('각포', 'Gakpoo'), 18, 'PIV', 'finisher', { height: 1.89, skin: 1, hair: 0, hairColor: 4 }),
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
    player(tr('사카카', 'Sakaka'), tr('사카카', 'Sakaka'), 7, 'ALA_L', 'dribbler', { height: 1.78, skin: 3, hair: 5, hairColor: 0, foot: 'left' }),
    player(tr('외데고어', 'Odegore'), tr('외데고어', 'Odegore'), 8, 'ALA_R', 'playmaker', { height: 1.78, skin: 0, hair: 4, hairColor: 3, foot: 'left' }),
    player(tr('하베르쯔', 'Haverts'), tr('하베르쯔', 'Haverts'), 29, 'PIV', 'finisher', { height: 1.9, skin: 0, hair: 0, hairColor: 1 }),
  ],
};

export const SpursParody: TeamSetup = {
  name: tr('토튼험 핫쓰퍼', 'Totnum Hotspurs'),
  abbreviation: 'THS',
  kit: { primary: 0x132257, secondary: 0xffffff, shorts: 0xffffff, socks: 0x132257, goalkeeperPrimary: 0xf26b3a, goalkeeperSecondary: 0x1c1d22 },
  formationId: '1-2-1',
  players: [
    player(tr('비카리요', 'Vicarillo'), tr('비카리요', 'Vicarillo'), 1, 'GK', 'goalkeeper', { height: 1.94, skin: 0, hair: 1, hairColor: 0 }),
    player(tr('로메루', 'Romeru'), tr('로메루', 'Romeru'), 17, 'FIX', 'defender', { height: 1.85, skin: 1, hair: 0, hairColor: 0 }),
    player(tr('쿨루세프쓰키', 'Kulusevsky'), tr('쿨루세프쓰키', 'Kulusevsky'), 21, 'ALA_L', 'speedster', { height: 1.8, skin: 0, hair: 0, hairColor: 1, foot: 'left' }),
    player(tr('매디쓴', 'Maddisun'), tr('매디쓴', 'Maddisun'), 10, 'ALA_R', 'playmaker', { height: 1.75, skin: 0, hair: 2, hairColor: 3 }),
    player(tr('솔랭케', 'Solanky'), tr('솔랭케', 'Solanky'), 9, 'PIV', 'finisher', { height: 1.86, skin: 3, hair: 1, hairColor: 0 }),
  ],
};

/** Every team a side can be set to for a match, the default two first. */
export const TeamCatalogue: readonly TeamSetup[] = [DefaultHomeTeam, DefaultAwayTeam, ManchesterParody, LiverpoolParody, ArsenalParody, SpursParody];
