import { PlayerAttributes, type AttributePresetId } from '../domain/models/PlayerAttributes';
import type { PlayerSetup, TeamSetup } from '../domain/models/TeamSetup';
import type { PlayerRole } from '../domain/models/Types';

/**
 * Example teams with playful, deliberately misspelled parody names of famous players
 * (in the tradition of unlicensed football games). Ratings and looks are invented for
 * the game. The team editor replaces them with the user's friends.
 */

const player = (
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
    attributes: { pac: a.pac, sho: a.sho, pas: a.pas, dri: a.dri, def: a.def, sta: a.sta, ref: a.ref, han: a.han, pos: a.pos },
  };
};

export const DefaultHomeTeam: TeamSetup = {
  name: '한판 FC',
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
    player('노이얼', '노이얼', 1, 'GK', 'goalkeeper', { height: 1.93, skin: 0, hair: 0, hairColor: 3 }),
    player('반다잌', '반다잌', 4, 'FIX', 'defender', { height: 1.93, skin: 3, hair: 1, hairColor: 0 }),
    player('메쉬', '메쉬', 10, 'ALA_L', 'dribbler', { height: 1.7, skin: 1, hair: 2, hairColor: 1, foot: 'left' }),
    player('네이마류', '네이마류', 11, 'ALA_R', 'speedster', { height: 1.75, skin: 2, hair: 3, hairColor: 0 }),
    player('호날듀', '호날듀', 7, 'PIV', 'finisher', { height: 1.87, skin: 1, hair: 1, hairColor: 0 }),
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
    player('쿠르뚜아', '쿠르뚜아', 1, 'GK', 'goalkeeper', { height: 1.95, skin: 0, hair: 1, hairColor: 1 }),
    player('라모쓰', '라모쓰', 4, 'FIX', 'defender', { height: 1.84, skin: 1, hair: 0, hairColor: 0 }),
    player('음바뻬', '음바뻬', 10, 'ALA_L', 'speedster', { height: 1.78, skin: 4, hair: 0, hairColor: 0 }),
    player('손흥밍', '손흥밍', 7, 'ALA_R', 'finisher', { height: 1.83, skin: 1, hair: 2, hairColor: 0 }),
    player('홀란두', '홀란두', 9, 'PIV', 'finisher', { height: 1.95, skin: 0, hair: 3, hairColor: 4, foot: 'left' }),
  ],
};
