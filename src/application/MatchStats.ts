import type { IEventSubscriber } from '../domain/events/EventBus';
import type { PlayerId, TeamSide } from '../domain/models/Types';
import { emptyPlayerStats, type PlayerMatchStats } from '../domain/rules/PlayerRating';

export interface SideStats {
  shots: number;
  shotsOnTarget: number;
  passes: number;
  passesCompleted: number;
  tackles: number;
  saves: number;
  possessionSeconds: number;
}

const empty = (): SideStats => ({ shots: 0, shotsOnTarget: 0, passes: 0, passesCompleted: 0, tackles: 0, saves: 0, possessionSeconds: 0 });

/**
 * Records only what actually happened, from domain events plus possession time the
 * coordinator reports each step. The results screen shows nothing it did not record.
 */
export class MatchStats {
  private readonly data: Record<TeamSide, SideStats> = { home: empty(), away: empty() };
  /** Shots awaiting an outcome, so a goal or save counts as on target only once. */
  private pendingShot: { side: TeamSide; counted: boolean; playerId: PlayerId } | null = null;
  private readonly players = new Map<PlayerId, PlayerMatchStats>();
  /** The last completed pass, until anything else happens: a goal from it is an assist. */
  private lastPass: { from: PlayerId; to: PlayerId } | null = null;
  private readonly unsubscribe: Array<() => void> = [];

  constructor(
    events: IEventSubscriber,
    private readonly sideOf: (id: PlayerId) => TeamSide,
  ) {
    this.unsubscribe.push(
      events.on('BallKicked', (e) => {
        const side = this.sideOf(e.playerId);
        if (this.lastPass && this.lastPass.to !== e.playerId) this.lastPass = null;
        if (e.kind === 'shot' || e.kind === 'chip') {
          this.data[side].shots++;
          this.of(e.playerId).shots++;
          this.pendingShot = { side, counted: false, playerId: e.playerId };
        } else {
          this.data[side].passes++;
          this.of(e.playerId).passes++;
          this.pendingShot = null;
        }
      }),
      events.on('PassCompleted', (e) => {
        this.data[this.sideOf(e.fromId)].passesCompleted++;
        this.of(e.fromId).passesCompleted++;
        this.lastPass = { from: e.fromId, to: e.toId };
      }),
      events.on('TackleWon', (e) => {
        this.data[this.sideOf(e.tacklerId)].tackles++;
        this.of(e.tacklerId).tackles++;
        this.lastPass = null;
      }),
      events.on('ShotSaved', (e) => {
        this.data[this.sideOf(e.goalkeeperId)].saves++;
        this.of(e.goalkeeperId).saves++;
        this.markOnTarget();
      }),
      events.on('GoalScored', (e) => {
        if (!e.ownGoal && this.pendingShot?.side === e.scoringSide) this.markOnTarget();
        if (e.scorerId !== null) {
          if (e.ownGoal) this.of(e.scorerId).ownGoals++;
          else {
            this.of(e.scorerId).goals++;
            if (this.lastPass && this.lastPass.to === e.scorerId && this.lastPass.from !== e.scorerId) this.of(this.lastPass.from).assists++;
          }
        }
        this.pendingShot = null;
        this.lastPass = null;
      }),
      events.on('FoulCalled', (e) => {
        this.of(e.tacklerId).fouls++;
        this.lastPass = null;
      }),
      events.on('CardShown', (e) => {
        if (e.color === 'yellow') this.of(e.playerId).yellow++;
        else this.of(e.playerId).red = true;
      }),
    );
  }

  get home(): Readonly<SideStats> {
    return this.data.home;
  }

  get away(): Readonly<SideStats> {
    return this.data.away;
  }

  /** One player's record (an empty one if he did nothing). */
  playerStats(id: PlayerId): Readonly<PlayerMatchStats> {
    return this.players.get(id) ?? emptyPlayerStats();
  }

  /** Possession share 0–100 for `side` (50 when nobody has had the ball yet). */
  possessionShare(side: TeamSide): number {
    const total = this.data.home.possessionSeconds + this.data.away.possessionSeconds;
    return total > 0 ? Math.round((this.data[side].possessionSeconds / total) * 100) : 50;
  }

  addPossession(side: TeamSide | null, dt: number): void {
    if (side) this.data[side].possessionSeconds += dt;
  }

  reset(): void {
    this.data.home = empty();
    this.data.away = empty();
    this.pendingShot = null;
    this.players.clear();
    this.lastPass = null;
  }

  dispose(): void {
    for (const off of this.unsubscribe) off();
    this.unsubscribe.length = 0;
  }

  private of(id: PlayerId): PlayerMatchStats {
    let p = this.players.get(id);
    if (!p) {
      p = emptyPlayerStats();
      this.players.set(id, p);
    }
    return p;
  }

  private markOnTarget(): void {
    if (this.pendingShot && !this.pendingShot.counted) {
      this.data[this.pendingShot.side].shotsOnTarget++;
      this.of(this.pendingShot.playerId).shotsOnTarget++;
      this.pendingShot.counted = true;
    }
  }
}
