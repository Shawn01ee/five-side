import type { PlayerSetup, TeamSetup } from '../domain/models/TeamSetup';
import { tr } from '../i18n/Language';
import { player } from './DefaultRosters';

/** The five you start with: local players a step below the clubs, each good at one thing. */
const R = (ko: string, en: string, number: number, role: PlayerSetup['role'], preset: Parameters<typeof player>[4], look: Parameters<typeof player>[5]): PlayerSetup => player(tr(ko, en), tr(ko, en), number, role, preset, look);
export const LocalTeam: TeamSetup = {
  name: tr('동네 FC', 'Backyard FC'),
  abbreviation: 'DNG',
  kit: { primary: 0x9bd53a, secondary: 0x1c1d22, shorts: 0x1c1d22, socks: 0x9bd53a, goalkeeperPrimary: 0xff8c42, goalkeeperSecondary: 0x1c1d22 },
  formationId: '1-2-1',
  players: [
    R('다막아', 'Stoppa', 1, 'GK', 'goalkeeper', { height: 1.82, skin: 1, hair: 0, hairColor: 0, edge: { pac: 75, sho: 60, pas: 77, dri: 65, def: 73, sta: 87, agi: 79, cmp: 75, ftc: 73, wkf: 60, rea: 79, ref: 87, han: 85, pos: 83 } }),
    R('안비켜', 'Budgeless', 4, 'FIX', 'defender', { height: 1.84, skin: 1, hair: 1, hairColor: 0, edge: { pac: 81, sho: 65, pas: 77, dri: 71, def: 91, sta: 89, agi: 75, cmp: 79, ftc: 75, wkf: 63, rea: 83 } }),
    R('오달려', 'Runnalot', 11, 'ALA_L', 'speedster', { height: 1.73, skin: 1, hair: 2, hairColor: 0, foot: 'left', edge: { pac: 92, sho: 73, pas: 75, dri: 81, def: 71, sta: 91, agi: 87, cmp: 71, ftc: 77, wkf: 63, rea: 79 } }),
    R('다줄게', 'Givitaway', 8, 'ALA_R', 'playmaker', { height: 1.75, skin: 1, hair: 4, hairColor: 1, edge: { pac: 79, sho: 75, pas: 92, dri: 83, def: 73, sta: 85, agi: 81, cmp: 85, ftc: 85, wkf: 75, rea: 81 } }),
    R('나한방', 'Wallop', 9, 'PIV', 'finisher', { height: 1.86, skin: 1, hair: 3, hairColor: 0, edge: { pac: 81, sho: 92, pas: 73, dri: 77, def: 65, sta: 83, agi: 75, cmp: 83, ftc: 79, wkf: 71, rea: 77 } }),
  ],
};
