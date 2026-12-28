import type { TeamSetup } from '../domain/models/TeamSetup';
import type { TeamSide } from '../domain/models/Types';
import { isUntouchedRetiredTeam } from '../domain/rules/RetiredTeams';
import { repairTeam } from '../domain/rules/RosterRules';

export type Rosters = Readonly<Record<TeamSide, TeamSetup>>;

export interface RosterLoad {
  readonly rosters: Rosters;
  /** Stored data was missing parts, out of range or corrupt and was repaired or replaced. */
  readonly recovered: boolean;
}

/** Persistence for the friends' teams; the game only depends on this. */
export interface IRosterRepository {
  /** The teams a new player starts with. Reading them leaves what is stored alone. */
  readonly defaults: Rosters;
  load(): RosterLoad;
  save(rosters: Rosters): boolean;
}

/** The subset of the Web Storage API we use (injected, so tests can pass a fake). */
export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const KEY = 'five-side.rosters';
const VERSION = 1;

/**
 * Versioned rosters in LocalStorage. Loading never throws: unreadable JSON, an unknown
 * version or invalid fields fall back to the defaults (field by field where possible).
 */
export class LocalRosterRepository implements IRosterRepository {
  constructor(
    private readonly store: KeyValueStore | null,
    readonly defaults: Rosters,
  ) {}

  load(): RosterLoad {
    let text: string | null = null;
    try {
      text = this.store?.getItem(KEY) ?? null;
    } catch {
      return { rosters: this.defaults, recovered: true };
    }
    if (text === null) return { rosters: this.defaults, recovered: false };
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      return { rosters: this.defaults, recovered: true };
    }
    if (typeof data !== 'object' || data === null || (data as { version?: unknown }).version !== VERSION) {
      return { rosters: this.defaults, recovered: true };
    }
    const teams = (data as { teams?: Record<string, unknown> }).teams ?? {};
    const home = repairTeam(teams.home, this.defaults.home);
    const away = repairTeam(teams.away, this.defaults.away);
    // A dissolved example team nobody edited gives way to today's default team.
    const current = (side: TeamSide, team: TeamSetup): TeamSetup => (isUntouchedRetiredTeam(team) ? this.defaults[side] : team);
    return { rosters: { home: current('home', home.team), away: current('away', away.team) }, recovered: home.repaired || away.repaired };
  }

  save(rosters: Rosters): boolean {
    try {
      this.store?.setItem(KEY, JSON.stringify({ version: VERSION, teams: rosters }));
      return this.store !== null;
    } catch {
      return false; // quota exceeded or storage disabled
    }
  }
}

/** window.localStorage when the browser allows it, otherwise null (private modes can throw). */
export const browserStore = (): KeyValueStore | null => {
  try {
    const s = window.localStorage;
    s.getItem(KEY);
    return s;
  } catch {
    return null;
  }
};
