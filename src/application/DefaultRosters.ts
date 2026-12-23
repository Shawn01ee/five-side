import { PlayerAttributes, type AttributePresetId } from '../domain/models/PlayerAttributes';
import type { PlayerSetup, TeamSetup } from '../domain/models/TeamSetup';
import type { PlayerRole } from '../domain/models/Types';
import { tr } from '../i18n/Language';

/**
 * Example teams with playful, deliberately misspelled parody names of famous players
 * (in the tradition of unlicensed football games). Ratings and looks are invented for
 * the game. The team editor replaces them with the user's friends.
 */

export const player = (
  name: string,
  nickname: string,
  shirtNumber: number,
  role: PlayerRole,
  preset: AttributePresetId,
  look: { height: number; skin: number; hair: number; hairColor: number; foot?: 'left' | 'right' },
): PlayerSetup => {
  const a = PlayerAttributes.preset(preset);
  return {
    name,
    nickname,
    shirtNumber,
    role,
    height: look.height,
    skinTone: look.skin,
    hairStyle: look.hair,
    hairColor: look.hairColor,
    preferredFoot: look.foot ?? 'right',
    attributes: a.toValues(),
    playStyle: preset,
  };
};

export const DefaultHomeTeam: TeamSetup = {
  name: tr('한판 FC', 'Hanpan FC'),
  abbreviation: 'HAN',
  kit: {
    primary: 0xd23b33,
    secondary: 0xf2efe6,
    shorts: 0xf2efe6,
    socks: 0xd23b33,
    goalkeeperPrimary: 0xe8c547,
    goalkeeperSecondary: 0x1c1d22,
  },
  formationId: '1-2-1',
  players: [
    player(tr('노이얼', 'Noyer'), tr('노이얼', 'Noyer'), 1, 'GK', 'goalkeeper', { height: 1.93, skin: 0, hair: 0, hairColor: 3 }),
    player(tr('반다잌', 'Van Dike'), tr('반다잌', 'Van Dike'), 4, 'FIX', 'defender', { height: 1.93, skin: 3, hair: 1, hairColor: 0 }),
    player(tr('메쉬', 'Messh'), tr('메쉬', 'Messh'), 10, 'ALA_L', 'dribbler', { height: 1.7, skin: 1, hair: 2, hairColor: 1, foot: 'left' }),
    player(tr('네이마류', 'Neymarr'), tr('네이마류', 'Neymarr'), 11, 'ALA_R', 'speedster', { height: 1.75, skin: 2, hair: 3, hairColor: 0 }),
    player(tr('호날듀', 'Ronaldu'), tr('호날듀', 'Ronaldu'), 7, 'PIV', 'finisher', { height: 1.87, skin: 1, hair: 1, hairColor: 0 }),
  ],
};

export const DefaultAwayTeam: TeamSetup = {
  name: 'Harbour Blue',
  abbreviation: 'HBR',
  kit: {
    primary: 0x2a5bd7,
    secondary: 0xf2efe6,
    shorts: 0x1d3a8f,
    socks: 0x2a5bd7,
    goalkeeperPrimary: 0x3fbf7f,
    goalkeeperSecondary: 0x1c1d22,
  },
  formationId: '1-2-1',
  players: [
    player(tr('쿠르뚜아', 'Courtoir'), tr('쿠르뚜아', 'Courtoir'), 1, 'GK', 'goalkeeper', { height: 1.95, skin: 0, hair: 1, hairColor: 1 }),
    player(tr('라모쓰', 'Ramoss'), tr('라모쓰', 'Ramoss'), 4, 'FIX', 'defender', { height: 1.84, skin: 1, hair: 0, hairColor: 0 }),
    player(tr('음바뻬', 'Mbappay'), tr('음바뻬', 'Mbappay'), 10, 'ALA_L', 'speedster', { height: 1.78, skin: 4, hair: 0, hairColor: 0 }),
    player(tr('손흥밍', 'Son Heung-ming'), tr('손흥밍', 'Son Heung-ming'), 7, 'ALA_R', 'finisher', { height: 1.83, skin: 1, hair: 2, hairColor: 0 }),
    player(tr('홀란두', 'Haalando'), tr('홀란두', 'Haalando'), 9, 'PIV', 'finisher', { height: 1.95, skin: 0, hair: 3, hairColor: 4, foot: 'left' }),
  ],
};
