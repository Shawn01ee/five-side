import { describe, expect, it } from 'vitest';
import { DefaultAwayTeam, DefaultHomeTeam } from '../src/application/DefaultRosters';
import { cardOf, ClubPool, PlayerPool, samePerson, SeasonPool } from '../src/application/PlayerPool';
import type { PlayerSetup, TeamSetup } from '../src/domain/models/TeamSetup';
import { isRetiredTeam, isUntouchedRetiredTeam } from '../src/domain/rules/RetiredTeams';
import { checkTeam, isSamePlayer, presetAttributes, repairTeam, rerated, signPlayer } from '../src/domain/rules/RosterRules';
import { LocalRosterRepository, type KeyValueStore } from '../src/infrastructure/LocalRosterRepository';

const defaults = { home: DefaultHomeTeam, away: DefaultAwayTeam };
const from = (origin: string): PlayerSetup => PlayerPool.find((p) => p.player.origin === origin)!.player;
const withPlayer = (team: TeamSetup, index: number, player: PlayerSetup): TeamSetup => ({
  ...team,
  players: team.players.map((p, i) => (i === index ? player : p)),
});
const memory = (stored: unknown): KeyValueStore & { text: string | null } => ({
  text: JSON.stringify(stored),
  getItem(key) {
    return key === 'five-side.rosters' ? this.text : null;
  },
  setItem(_key, value) {
    this.text = value;
  },
});

describe('Player pool', () => {
  it('holds every club player once, each recognisable by origin', () => {
    expect(ClubPool).toHaveLength(40);
    expect(SeasonPool.length).toBeGreaterThanOrEqual(100);
    expect(new Set(PlayerPool.map((p) => p.player.origin)).size).toBe(PlayerPool.length);
    for (const c of PlayerPool) expect(cardOf({ ...c.player, name: 'another language' })).toBe(c);
  });

  it('knows a man in every season, and never puts him beside himself', () => {
    expect(samePerson(from('MKU-7'), from('RML15-7'))).toBe(true);
    expect(samePerson(from('BSD-10'), from('ARG22-10'))).toBe(true);
    expect(samePerson(from('RML15-7'), from('RML15-9'))).toBe(false);
    expect(cardOf(DefaultHomeTeam.players[2]!)!.from).toBe('MKU');
    expect(cardOf({ ...DefaultHomeTeam.players[2]!, name: '민수' })).toBeNull();
  });

  it('every player can be saved and read back without being changed', () => {
    for (const { player } of PlayerPool) {
      const index = DefaultHomeTeam.players.findIndex((p) => p.role === player.role);
      const team = withPlayer(DefaultHomeTeam, index, signPlayer(DefaultHomeTeam.players, index, player));
      const read = repairTeam(JSON.parse(JSON.stringify(team)), DefaultHomeTeam);
      expect(read.repaired, player.name).toBe(false);
      expect(read.team.players[index]).toEqual(team.players[index]);
    }
  });
});

describe('Signing a club player', () => {
  it('takes the place being filled and keeps a free shirt number', () => {
    const index = DefaultHomeTeam.players.findIndex((p) => p.role === 'ALA_R');
    const signed = signPlayer(DefaultHomeTeam.players, index, from('BSD-8')); // a left ala by trade
    expect(signed).toMatchObject({ role: 'ALA_R', shirtNumber: 8, origin: 'BSD-8' });
    expect(checkTeam(withPlayer(DefaultHomeTeam, index, signed), '')).toEqual([]);
  });

  it('takes over the freed number when a teammate already wears his', () => {
    const index = DefaultHomeTeam.players.findIndex((p) => p.role === 'ALA_R'); // number 18 leaves
    const signed = signPlayer(DefaultHomeTeam.players, index, from('THS-7')); // 7 stays at the club
    expect(signed.shirtNumber).toBe(18);
    expect(checkTeam(withPlayer(DefaultHomeTeam, index, signed), '')).toEqual([]);
  });

  it('never shares ratings with the pool', () => {
    const signed = signPlayer(DefaultHomeTeam.players, 4, from('BSD-10'));
    const before = from('BSD-10').attributes.sho;
    (signed.attributes as { sho: number }).sho = 1;
    expect(from('BSD-10').attributes.sho).toBe(before);
  });

  it('recognises a player already in the team, and not one who was renamed', () => {
    const club = from('MKU-7');
    expect(isSamePlayer(DefaultHomeTeam.players[2]!, club)).toBe(true); // default team, never picked: by name
    expect(isSamePlayer({ ...club, name: 'Ronaldu (EN)' }, club)).toBe(true); // other language: by origin
    const { origin: _gone, ...friend } = club;
    expect(isSamePlayer({ ...friend, name: '민수' }, club)).toBe(false);
  });
});

describe('Dissolved example teams', () => {
  const look = (name: string, shirtNumber: number, role: PlayerSetup['role'], playStyle: Exclude<PlayerSetup['playStyle'], 'custom' | undefined>, height: number, skinTone: number, hairStyle: number, hairColor: number, preferredFoot: 'left' | 'right' = 'right'): PlayerSetup => ({
    name, nickname: name, shirtNumber, role, playStyle, height, skinTone, hairStyle, hairColor, preferredFoot, attributes: presetAttributes(playStyle),
  });
  const hanpan: TeamSetup = {
    name: '한판 FC',
    abbreviation: 'HAN',
    kit: { primary: 0xd23b33, secondary: 0xf2efe6, shorts: 0xf2efe6, socks: 0xd23b33, goalkeeperPrimary: 0xe8c547, goalkeeperSecondary: 0x1c1d22 },
    formationId: '1-2-1',
    players: [
      look('노이얼', 1, 'GK', 'goalkeeper', 1.93, 0, 0, 3),
      look('반다잌', 4, 'FIX', 'defender', 1.93, 3, 1, 0),
      look('메쉬', 10, 'ALA_L', 'dribbler', 1.7, 1, 2, 1, 'left'),
      look('네이마류', 11, 'ALA_R', 'speedster', 1.75, 2, 3, 0),
      look('호날듀', 7, 'PIV', 'finisher', 1.87, 1, 1, 0),
    ],
  };
  const harbour: TeamSetup = {
    name: 'Harbour Blue',
    abbreviation: 'HBR',
    kit: { primary: 0x2a5bd7, secondary: 0xf2efe6, shorts: 0x1d3a8f, socks: 0x2a5bd7, goalkeeperPrimary: 0x3fbf7f, goalkeeperSecondary: 0x1c1d22 },
    formationId: '1-2-1',
    players: [
      look('Courtoir', 1, 'GK', 'goalkeeper', 1.95, 0, 1, 1),
      look('Ramoss', 4, 'FIX', 'defender', 1.84, 1, 0, 0),
      look('Mbappay', 10, 'ALA_L', 'speedster', 1.78, 4, 0, 0),
      look('Son Heung-ming', 7, 'ALA_R', 'finisher', 1.83, 1, 2, 0),
      look('Haalando', 9, 'PIV', 'finisher', 1.95, 0, 3, 4, 'left'),
    ],
  };

  it('replaces one nobody edited, and leaves the stored text alone', () => {
    const store = memory({ version: 1, teams: { home: hanpan, away: harbour } });
    const before = store.text;
    const { rosters } = new LocalRosterRepository(store, defaults).load();
    expect(rosters.home).toBe(DefaultHomeTeam);
    expect(rosters.away).toBe(DefaultAwayTeam);
    expect(store.text).toBe(before);
  });

  it('keeps one with any edit: a name, a rating, a kit colour, a formation', () => {
    const edits: TeamSetup[] = [
      withPlayer(hanpan, 2, { ...hanpan.players[2]!, name: '민수' }),
      withPlayer(hanpan, 2, { ...hanpan.players[2]!, playStyle: 'custom', attributes: { ...hanpan.players[2]!.attributes, pac: 50 } }),
      { ...hanpan, kit: { ...hanpan.kit, socks: 0 } },
      { ...hanpan, formationId: '2-2' },
    ];
    for (const home of edits) {
      expect(isUntouchedRetiredTeam(home)).toBe(false);
      expect(isRetiredTeam(home)).toBe(true);
      const loaded = new LocalRosterRepository(memory({ version: 1, teams: { home, away: harbour } }), defaults).load();
      expect(loaded.rosters.home).toEqual(rerated(home));
      expect(loaded.rosters.away).toBe(DefaultAwayTeam);
    }
  });

  it('leaves a renamed team and the current teams alone', () => {
    expect(isRetiredTeam({ ...hanpan, name: '목요풋살' })).toBe(false);
    expect(isRetiredTeam(DefaultHomeTeam) || isRetiredTeam(DefaultAwayTeam)).toBe(false);
  });
});
