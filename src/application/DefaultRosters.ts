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

const P = (ko: string, en: string, number: number, role: PlayerRole, preset: AttributePresetId, look: Parameters<typeof player>[5]): PlayerSetup =>
  player(tr(ko, en), tr(ko, en), number, role, preset, look);

/** Manchester United around 2008: the side that won everything. */
export const DefaultHomeTeam: TeamSetup = {
  name: tr('멘체스터 유나이티뜨', 'Menchester Unighted'),
  abbreviation: 'MNU',
  kit: {
    primary: 0xd23b33,
    secondary: 0xf2efe6,
    shorts: 0xf2efe6,
    socks: 0x1c1d22,
    goalkeeperPrimary: 0xe8c547,
    goalkeeperSecondary: 0x1c1d22,
  },
  formationId: '1-2-1',
  players: [
    P('반데사', 'Van der Saar', 1, 'GK', 'goalkeeper', { height: 1.95, skin: 0, hair: 1, hairColor: 4 }),
    P('비디찌', 'Vidicci', 15, 'FIX', 'defender', { height: 1.9, skin: 0, hair: 1, hairColor: 0 }),
    P('호날듀', 'Ronaldu', 7, 'ALA_L', 'speedster', { height: 1.86, skin: 1, hair: 4, hairColor: 0 }),
    P('스콜쓰', 'Scholls', 18, 'ALA_R', 'playmaker', { height: 1.7, skin: 0, hair: 1, hairColor: 2 }),
    P('루니이', 'Roonie', 10, 'PIV', 'finisher', { height: 1.76, skin: 0, hair: 1, hairColor: 3 }),
  ],
};

/** Real Madrid in their best years: Casillas to Benzema. */
export const DefaultAwayTeam: TeamSetup = {
  name: tr('레알 마들리드', 'Real Madlid'),
  abbreviation: 'RMD',
  kit: {
    primary: 0xf4f2ea,
    secondary: 0x2a2f6a,
    shorts: 0xf4f2ea,
    socks: 0xf4f2ea,
    goalkeeperPrimary: 0x3fbf7f,
    goalkeeperSecondary: 0x1c1d22,
  },
  formationId: '1-2-1',
  players: [
    P('카씨야쓰', 'Casillass', 1, 'GK', 'goalkeeper', { height: 1.85, skin: 1, hair: 1, hairColor: 0 }),
    P('라모쓰', 'Ramoss', 4, 'FIX', 'defender', { height: 1.84, skin: 1, hair: 0, hairColor: 0 }),
    P('베일리', 'Baley', 11, 'ALA_L', 'speedster', { height: 1.85, skin: 0, hair: 4, hairColor: 2, foot: 'left' }),
    P('모드리취', 'Modrich', 10, 'ALA_R', 'playmaker', { height: 1.72, skin: 0, hair: 2, hairColor: 3 }),
    P('벤제맙', 'Benzemah', 9, 'PIV', 'finisher', { height: 1.85, skin: 1, hair: 1, hairColor: 0 }),
  ],
};
