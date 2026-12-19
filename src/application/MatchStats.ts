import type { IEventSubscriber } from '../domain/events/EventBus';
import type { PlayerId, TeamSide } from '../domain/models/Types';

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
  private pendingShot: { side: TeamSide; counted: boolean } | null = null;
  private readonly unsubscribe: Array<() => void> = [];

  constructor(
    events: IEventSubscriber,
    private readonly sideOf: (id: PlayerId) => TeamSide,
  ) {
    this.unsubscribe.push(
      events.on('BallKicked', (e) => {
        const side = this.sideOf(e.playerId);
        if (e.kind === 'shot' || e.kind === 'chip') {
          this.data[side].shots++;
          this.pendingShot = { side, counted: false };
        } else {
          this.data[side].passes++;
          this.pendingShot = null;
        }
      }),
      events.on('PassCompleted', (e) => {
        this.data[this.sideOf(e.fromId)].passesCompleted++;
      }),
      events.on('TackleWon', (e) => {
        this.data[this.sideOf(e.tacklerId)].tackles++;
      }),
      events.on('ShotSaved', (e) => {
        this.data[this.sideOf(e.goalkeeperId)].saves++;
        this.markOnTarget();
      }),
      events.on('GoalScored', (e) => {
        if (!e.ownGoal && this.pendingShot?.side === e.scoringSide) this.markOnTarget();
        this.pendingShot = null;
      }),
    );
  }

  get home(): Readonly<SideStats> {
    return this.data.home;
  }

  get away(): Readonly<SideStats> {
    return this.data.away;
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
  }

  dispose(): void {
    for (const off of this.unsubscribe) off();
    this.unsubscribe.length = 0;
  }

  private markOnTarget(): void {
    if (this.pendingShot && !this.pendingShot.counted) {
      this.data[this.pendingShot.side].shotsOnTarget++;
      this.pendingShot.counted = true;
    }
  }
}
