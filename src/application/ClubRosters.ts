import type { TeamSetup } from '../domain/models/TeamSetup';
import { DefaultAwayTeam, DefaultHomeTeam, player } from './DefaultRosters';

/**
 * Four famous English clubs as parodies: the same sound with a twist in the spelling, in the
 * tradition of the default teams. Looks and ratings are invented for the game; each squad
 * mixes the play styles so the signature traits and pass synergies show.
 */

export const ManchesterParody: TeamSetup = {
  name: '맨체스타 씨티',
  abbreviation: 'MCT',
  kit: { primary: 0x6cabdd, secondary: 0xffffff, shorts: 0xffffff, socks: 0x6cabdd, goalkeeperPrimary: 0xf2d13a, goalkeeperSecondary: 0x1c1d22 },
  formationId: '1-2-1',
  players: [
    player('에더르쓴', '에더르쓴', 31, 'GK', 'goalkeeper', { height: 1.88, skin: 1, hair: 1, hairColor: 0 }),
    player('루벤 디아쓰', '디아쓰', 3, 'FIX', 'defender', { height: 1.86, skin: 0, hair: 0, hairColor: 1 }),
    player('포돈', '포돈', 47, 'ALA_L', 'dribbler', { height: 1.71, skin: 0, hair: 4, hairColor: 4, foot: 'left' }),
    player('더브루이너', '더브루이너', 17, 'ALA_R', 'playmaker', { height: 1.81, skin: 0, hair: 0, hairColor: 3 }),
    player('알바레쓰', '알바레쓰', 19, 'PIV', 'finisher', { height: 1.7, skin: 1, hair: 0, hairColor: 0 }),
  ],
};

export const LiverpoolParody: TeamSetup = {
  name: '리바풀 FC',
  abbreviation: 'LVP',
  kit: { primary: 0xc8102e, secondary: 0xf6eb61, shorts: 0xc8102e, socks: 0xc8102e, goalkeeperPrimary: 0x39d16f, goalkeeperSecondary: 0x1c1d22 },
  formationId: '1-2-1',
  players: [
    player('알리쏜', '알리쏜', 1, 'GK', 'goalkeeper', { height: 1.91, skin: 2, hair: 1, hairColor: 0 }),
    player('코나토', '코나토', 5, 'FIX', 'defender', { height: 1.94, skin: 1, hair: 3, hairColor: 0 }),
    player('쌀라', '쌀라', 11, 'ALA_L', 'speedster', { height: 1.75, skin: 2, hair: 3, hairColor: 0, foot: 'left' }),
    player('맥알리쓰터', '맥알리쓰터', 10, 'ALA_R', 'playmaker', { height: 1.78, skin: 0, hair: 2, hairColor: 3 }),
    player('각포', '각포', 18, 'PIV', 'finisher', { height: 1.89, skin: 1, hair: 0, hairColor: 4 }),
  ],
};

export const ArsenalParody: TeamSetup = {
  name: '아쓰날 FC',
  abbreviation: 'ASN',
  kit: { primary: 0xf4f4f4, secondary: 0xdb0007, shorts: 0xdb0007, socks: 0xf4f4f4, goalkeeperPrimary: 0x2a2a35, goalkeeperSecondary: 0xf6eb61 },
  formationId: '1-2-1',
  players: [
    player('라야야', '라야야', 22, 'GK', 'goalkeeper', { height: 1.83, skin: 0, hair: 0, hairColor: 1 }),
    player('살리바바', '살리바바', 2, 'FIX', 'defender', { height: 1.92, skin: 3, hair: 1, hairColor: 0 }),
    player('사카카', '사카카', 7, 'ALA_L', 'dribbler', { height: 1.78, skin: 3, hair: 5, hairColor: 0, foot: 'left' }),
    player('외데고어', '외데고어', 8, 'ALA_R', 'playmaker', { height: 1.78, skin: 0, hair: 4, hairColor: 3, foot: 'left' }),
    player('하베르쯔', '하베르쯔', 29, 'PIV', 'finisher', { height: 1.9, skin: 0, hair: 0, hairColor: 1 }),
  ],
};

export const SpursParody: TeamSetup = {
  name: '토튼험 핫쓰퍼',
  abbreviation: 'THS',
  kit: { primary: 0x132257, secondary: 0xffffff, shorts: 0xffffff, socks: 0x132257, goalkeeperPrimary: 0xf26b3a, goalkeeperSecondary: 0x1c1d22 },
  formationId: '1-2-1',
  players: [
    player('비카리요', '비카리요', 1, 'GK', 'goalkeeper', { height: 1.94, skin: 0, hair: 1, hairColor: 0 }),
    player('로메루', '로메루', 17, 'FIX', 'defender', { height: 1.85, skin: 1, hair: 0, hairColor: 0 }),
    player('쿨루세프쓰키', '쿨루세프쓰키', 21, 'ALA_L', 'speedster', { height: 1.8, skin: 0, hair: 0, hairColor: 1, foot: 'left' }),
    player('매디쓴', '매디쓴', 10, 'ALA_R', 'playmaker', { height: 1.75, skin: 0, hair: 2, hairColor: 3 }),
    player('솔랭케', '솔랭케', 9, 'PIV', 'finisher', { height: 1.86, skin: 3, hair: 1, hairColor: 0 }),
  ],
};

/** Every team a side can be set to for a match, the default two first. */
export const TeamCatalogue: readonly TeamSetup[] = [DefaultHomeTeam, DefaultAwayTeam, ManchesterParody, LiverpoolParody, ArsenalParody, SpursParody];
