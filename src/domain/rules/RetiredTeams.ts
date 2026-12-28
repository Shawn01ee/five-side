import type { TeamSetup } from '../models/TeamSetup';

/**
 * The two example teams the game shipped with before the clubs. A browser that saved its
 * teams back then still has them, so they are recognised here.
 */
interface RetiredTeam {
  readonly names: readonly string[];
  readonly abbreviation: string;
  /** primary, secondary, shorts, socks, goalkeeperPrimary, goalkeeperSecondary */
  readonly kit: readonly number[];
  /** Korean name, English name, then number, role, style, height, skin, hair, hair colour, foot. */
  readonly players: ReadonlyArray<readonly [string, string, string]>;
}

const RETIRED: readonly RetiredTeam[] = [
  {
    names: ['한판 FC', 'Hanpan FC'],
    abbreviation: 'HAN',
    kit: [0xd23b33, 0xf2efe6, 0xf2efe6, 0xd23b33, 0xe8c547, 0x1c1d22],
    players: [
      ['노이얼', 'Noyer', '1 GK goalkeeper 1.93 0 0 3 right'],
      ['반다잌', 'Van Dike', '4 FIX defender 1.93 3 1 0 right'],
      ['메쉬', 'Messh', '10 ALA_L dribbler 1.7 1 2 1 left'],
      ['네이마류', 'Neymarr', '11 ALA_R speedster 1.75 2 3 0 right'],
      ['호날듀', 'Ronaldu', '7 PIV finisher 1.87 1 1 0 right'],
    ],
  },
  {
    names: ['Harbour Blue'],
    abbreviation: 'HBR',
    kit: [0x2a5bd7, 0xf2efe6, 0x1d3a8f, 0x2a5bd7, 0x3fbf7f, 0x1c1d22],
    players: [
      ['쿠르뚜아', 'Courtoir', '1 GK goalkeeper 1.95 0 1 1 right'],
      ['라모쓰', 'Ramoss', '4 FIX defender 1.84 1 0 0 right'],
      ['음바뻬', 'Mbappay', '10 ALA_L speedster 1.78 4 0 0 right'],
      ['손흥밍', 'Son Heung-ming', '7 ALA_R finisher 1.83 1 2 0 right'],
      ['홀란두', 'Haalando', '9 PIV finisher 1.95 0 3 4 left'],
    ],
  },
];

const find = (team: TeamSetup): RetiredTeam | undefined =>
  RETIRED.find((r) => r.abbreviation === team.abbreviation && r.names.includes(team.name));

/** Still goes by the name of a dissolved example team (whoever plays in it now). */
export const isRetiredTeam = (team: TeamSetup): boolean => find(team) !== undefined;

/**
 * A dissolved example team exactly as it shipped: nothing of the user's is in it, so it can
 * be replaced. Anything edited, or anything unclear, counts as the user's and returns false.
 * Edited ratings show as the style 'custom'.
 */
export const isUntouchedRetiredTeam = (team: TeamSetup): boolean => {
  const old = find(team);
  if (!old) return false;
  const k = team.kit;
  const kit = [k.primary, k.secondary, k.shorts, k.socks, k.goalkeeperPrimary, k.goalkeeperSecondary];
  return (
    team.formationId === '1-2-1' &&
    kit.every((c, i) => c === old.kit[i]) &&
    team.players.length === old.players.length &&
    team.players.every((p, i) => {
      const [ko, en, rest] = old.players[i]!;
      const facts = [p.shirtNumber, p.role, p.playStyle, p.height, p.skinTone, p.hairStyle, p.hairColor, p.preferredFoot].join(' ');
      // Nicknames were stored at full length but are read back cut to the 12 the editor allows.
      return (p.name === ko || p.name === en) && (p.nickname === p.name || p.nickname === p.name.slice(0, 12)) && facts === rest;
    })
  );
};
