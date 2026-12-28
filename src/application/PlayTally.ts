import type { IEventSubscriber } from '../domain/events/EventBus';
import type { MatchSnapshot } from '../domain/models/MatchSnapshot';

/** What was done on the ball and in the tackle, as plain counts that can be added up over matches. */
export interface PlayCounts {
  shots: number;
  onTarget: number;
  goals: number;
  passes: number;
  passesCompleted: number;
  /** Completed passes the receiver shot from. */
  chances: number;
  /** Times the ball was lost to a tackle. */
  losses: number;
  tackleTries: number;
  tackles: number;
}

export const PLAY_KEYS = ['shots', 'onTarget', 'goals', 'passes', 'passesCompleted', 'chances', 'losses', 'tackleTries', 'tackles'] as const satisfies readonly (keyof PlayCounts)[];

export const noPlay = (): PlayCounts => ({ shots: 0, onTarget: 0, goals: 0, passes: 0, passesCompleted: 0, chances: 0, losses: 0, tackleTries: 0, tackles: 0 });

/**
 * Counts one person's play in a match. `isMine` says whether a player was theirs when the step
 * began: the user's cursor jumps to the receiver the moment a pass is struck, and the pass still
 * belongs to them. What AI teammates do is not counted.
 */
export class PlayTally {
  private data = noPlay();
  /** My shot, until it is saved, scored or the ball is kicked again. */
  private shot: { readonly by: number; counted: boolean } | null = null;
  /** My pass on its way or just received, until the next kick or tackle. */
  private pass: { readonly from: number; to: number | null } | null = null;
  private readonly unsubscribe: Array<() => void>;

  constructor(
    events: IEventSubscriber,
    private readonly isMine: (id: number) => boolean,
  ) {
    this.unsubscribe = [
      events.on('BallKicked', (e) => {
        const shooting = e.kind === 'shot' || e.kind === 'chip';
        if (shooting && this.pass?.to === e.playerId) this.data.chances++;
        this.pass = null;
        this.shot = null;
        if (!this.isMine(e.playerId)) return;
        if (shooting) {
          this.data.shots++;
          this.shot = { by: e.playerId, counted: false };
        } else {
          this.data.passes++;
          this.pass = { from: e.playerId, to: null };
        }
      }),
      events.on('PassCompleted', (e) => {
        if (this.pass?.from !== e.fromId || this.pass.to !== null) return;
        this.data.passesCompleted++;
        this.pass.to = e.toId;
      }),
      events.on('ShotSaved', () => this.markOnTarget()),
      events.on('GoalScored', (e) => {
        if (this.shot && !e.ownGoal && e.scorerId === this.shot.by) {
          this.markOnTarget();
          this.data.goals++;
        }
        this.shot = null;
        this.pass = null;
      }),
      events.on('TackleWon', (e) => {
        if (this.isMine(e.tacklerId)) this.data.tackles++;
        if (this.isMine(e.victimId)) this.data.losses++;
        this.pass = null;
      }),
    ];
  }

  get counts(): Readonly<PlayCounts> {
    return this.data;
  }

  /** Tackles are counted as they are started, so that the missed ones show too. */
  afterStep(before: MatchSnapshot, after: MatchSnapshot): void {
    for (let i = 0; i < after.players.length; i++) {
      const now = after.players[i]!.action;
      if ((now === 'tackle' || now === 'slide') && before.players[i]!.action !== now && this.isMine(after.players[i]!.id)) this.data.tackleTries++;
    }
  }

  reset(): void {
    this.data = noPlay();
    this.shot = null;
    this.pass = null;
  }

  dispose(): void {
    for (const off of this.unsubscribe) off();
    this.unsubscribe.length = 0;
  }

  private markOnTarget(): void {
    if (!this.shot || this.shot.counted) return;
    this.shot.counted = true;
    this.data.onTarget++;
  }
}
