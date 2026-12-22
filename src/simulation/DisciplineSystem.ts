import { GameplayConfig } from '../config/GameplayConfig';
import type { Player } from '../domain/entities/Player';
import { otherSide, type CardColor, type FoulSeverity, type PlayerId, type TeamSide } from '../domain/models/Types';
import type { SimulationWorld } from './SimulationWorld';

export interface FoulRecord {
  /** The offender's team's fouls this half, this one included. */
  readonly fouls: number;
  /** This foul was beyond the allowed number: the kick is from the second penalty mark. */
  readonly accumulated: boolean;
  readonly card: CardColor | null;
  /** A red card that is the offender's second yellow. */
  readonly secondYellow: boolean;
}

interface Dismissal {
  readonly id: PlayerId;
  remaining: number;
}

/**
 * Accumulated fouls per half and cards. A team may commit `foulsAllowed` fouls per half;
 * every further one is a direct kick from the second penalty mark. Reckless fouls and a
 * player's third foul earn a yellow card, violent ones a red, a second yellow is a red. A
 * sent-off outfield player waits beyond the boards: his team plays a man short until the
 * clock has run `redCardSeconds` or it concedes, whichever comes first (futsal law).
 *
 * Keepers are shown yellow at most (a sent-off keeper would need an outfield player in goal).
 */
export class DisciplineSystem {
  private readonly fouls: Record<TeamSide, number> = { home: 0, away: 0 };
  private readonly yellows: Uint8Array;
  private readonly foulsBy: Uint8Array;
  private readonly out: Record<TeamSide, Dismissal[]> = { home: [], away: [] };

  constructor(
    private readonly world: SimulationWorld,
    private readonly cfg = GameplayConfig.discipline,
  ) {
    this.yellows = new Uint8Array(world.players.length);
    this.foulsBy = new Uint8Array(world.players.length);
  }

  /** Fouls this half, per team. */
  get count(): Readonly<Record<TeamSide, number>> {
    return this.fouls;
  }

  /** Outfield players of `side` sent off and not yet back. */
  playersShort(side: TeamSide): number {
    return this.out[side].length;
  }

  /** Counts a foul by `offender` and decides the cards. */
  record(offender: Player, severity: FoulSeverity): FoulRecord {
    const side = offender.side;
    this.fouls[side] += 1;
    const accumulated = this.fouls[side] > this.cfg.foulsAllowed;
    this.foulsBy[offender.id] += 1;
    const persistent = this.foulsBy[offender.id] === this.cfg.persistentFouls;

    let card: CardColor | null = null;
    let secondYellow = false;
    if (severity === 'violent' && !offender.isGoalkeeper) {
      card = 'red';
    } else if (severity !== 'minor' || persistent) {
      this.yellows[offender.id] += 1;
      card = 'yellow';
      if (this.yellows[offender.id] >= 2 && !offender.isGoalkeeper) {
        card = 'red';
        secondYellow = true;
      }
    }
    if (card === 'red') this.sendOff(offender);
    return { fouls: this.fouls[side], accumulated, card, secondYellow };
  }

  /** Ticks the penalty clocks while the match clock runs; returns who may come back on. */
  update(dt: number, clockRunning: boolean): Player[] {
    if (!clockRunning) return [];
    const back: Player[] = [];
    for (const side of ['home', 'away'] as const) {
      const list = this.out[side];
      for (let i = list.length - 1; i >= 0; i--) {
        list[i]!.remaining -= dt;
        if (list[i]!.remaining <= 0) back.push(this.release(side, i));
      }
    }
    return back;
  }

  /** `scoringSide` scored: the other team's earliest dismissed player comes back. */
  onGoal(scoringSide: TeamSide): Player[] {
    const side = otherSide(scoringSide);
    const list = this.out[side];
    if (list.length === 0) return [];
    let first = 0;
    for (let i = 1; i < list.length; i++) if (list[i]!.remaining < list[first]!.remaining) first = i;
    return [this.release(side, first)];
  }

  /** A new half: the foul count starts again (cards and dismissals stay). */
  newHalf(): void {
    this.fouls.home = 0;
    this.fouls.away = 0;
  }

  reset(): void {
    this.newHalf();
    this.yellows.fill(0);
    this.foulsBy.fill(0);
    for (const side of ['home', 'away'] as const) {
      for (const d of this.out[side]) this.world.player(d.id).returnToPlay();
      this.out[side].length = 0;
    }
  }

  /** Seconds left on a team's earliest dismissal (0 when at full strength). */
  secondsLeft(side: TeamSide): number {
    const list = this.out[side];
    return list.length === 0 ? 0 : Math.max(0, Math.min(...list.map((d) => d.remaining)));
  }

  private sendOff(player: Player): void {
    const side = player.side;
    this.out[side].push({ id: player.id, remaining: this.cfg.redCardSeconds });
    const lane = this.out[side].length - 1;
    player.sendOff((side === 'home' ? -1 : 1) * (4 + lane * 2), this.cfg.parkingZ);
  }

  private release(side: TeamSide, index: number): Player {
    const [d] = this.out[side].splice(index, 1);
    const player = this.world.player(d!.id);
    player.returnToPlay();
    return player;
  }
}
