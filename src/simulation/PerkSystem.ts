import type { Player } from '../domain/entities/Player';
import type { IEventPublisher, IEventSubscriber } from '../domain/events/EventBus';
import type { Technique } from '../domain/events/GameEvents';
import { otherSide, type PlayerId, type TeamSide } from '../domain/models/Types';
import { PerkTuning, type PerkId, type Wear } from '../domain/rules/Perks';

export type PerkSides = Readonly<Partial<Record<TeamSide, readonly PerkId[]>>>;

/** What each player wears, by his place in the team. */
export type WearSides = Readonly<Partial<Record<TeamSide, readonly Wear[]>>>;

/** What the systems ask about a player: factors (1 = none) and additions to a chance (0 = none). */
export interface PerkEffects {
  sprint(p: Player): number;
  /** × the stamina a sprint costs. */
  drain(p: Player): number;
  passError(p: Player): number;
  shotError(p: Player, distance: number, firstTime: boolean): number;
  shotPace(p: Player, distance: number, firstTime: boolean): number;
  tackleWin(p: Player): number;
  tackleResist(p: Player): number;
}

export const NO_PERKS: PerkEffects = {
  sprint: () => 1, drain: () => 1, passError: () => 1, shotError: () => 1, shotPace: () => 1, tackleWin: () => 0, tackleResist: () => 0,
};

interface MatchState {
  readonly score: Readonly<Record<TeamSide, number>>;
  readonly half: number;
  /** Seconds left in this half. */
  readonly left: number;
}

const TRICKS: ReadonlySet<Technique> = new Set<Technique>(['stepOver', 'dragBack', 'sideStep', 'burst', 'fakeShot', 'elastico', 'roulette', 'bodyFeint', 'rainbow', 'sombrero', 'nutmeg']);

/**
 * Team perks at work. It listens to what happens (passes, tackles, saves, tricks), remembers who
 * is helped until when, and answers the systems that ask. A match without perks never asks it.
 */
export class PerkSystem implements PerkEffects {
  private time = 0;
  /** Until when each perk helps each player. */
  private readonly until = new Map<string, number>();
  private readonly steady = new Set<string>();
  private lastPass: { from: PlayerId; to: PlayerId; at: number } | null = null;
  private readonly streak: Record<TeamSide, number> = { home: 0, away: 0 };
  private readonly worn = new Map<PlayerId, Wear>();

  constructor(
    private readonly sides: PerkSides,
    private readonly events: IEventPublisher & IEventSubscriber,
    private readonly playersOf: (side: TeamSide) => readonly Player[],
    private readonly player: (id: PlayerId) => Player,
    wear: WearSides = {},
  ) {
    for (const side of ['home', 'away'] as const) this.playersOf(side).forEach((p, i) => wear[side]?.[i] && this.worn.set(p.id, wear[side][i]!));
    const t = PerkTuning;
    events.on('PassCompleted', (e) => {
      const side = this.player(e.fromId).side;
      const back = this.lastPass;
      if (this.has(side, 'oneTwo') && back && back.from === e.toId && back.to === e.fromId && this.time - back.at < t.oneTwoWindow) this.help('oneTwo', side, [e.toId], t.oneTwo.seconds, e.toId);
      this.lastPass = { from: e.fromId, to: e.toId, at: this.time };
      this.streak[otherSide(side)] = 0;
      this.streak[side]++;
      if (this.has(side, 'tikiTaka') && this.streak[side] >= t.tikiTakaPasses) this.help('tikiTaka', side, this.idsOf(side), t.tikiTaka.seconds, null);
    });
    events.on('PossessionChanged', (e) => {
      if (e.side && e.state === 'controlled') this.streak[otherSide(e.side)] = 0;
    });
    events.on('TackleWon', (e) => {
      const side = this.player(e.tacklerId).side;
      if (this.has(side, 'hyena')) this.help('hyena', side, [e.tacklerId], t.hyena.seconds, e.tacklerId);
    });
    events.on('ShotSaved', (e) => {
      const side = this.player(e.goalkeeperId).side;
      if (this.has(side, 'launchPad')) this.help('launchPad', side, this.idsOf(side), t.launchPad.seconds, null);
    });
    events.on('TechniqueUsed', (e) => {
      const side = this.player(e.playerId).side;
      if (TRICKS.has(e.technique) && this.has(side, 'soloist')) this.help('soloist', side, [e.playerId], t.soloist.seconds, e.playerId);
    });
  }

  reset(): void {
    this.until.clear();
    this.steady.clear();
    this.lastPass = null;
    this.streak.home = this.streak.away = 0;
  }

  /** Once a step: the perks that depend on the score and the clock. */
  update(time: number, match: MatchState): void {
    this.time = time;
    for (const side of ['home', 'away'] as const) {
      this.hold('comeback', side, match.score[side] < match.score[otherSide(side)]);
      this.hold('lateHero', side, match.half > 2 || (match.half === 2 && match.left < PerkTuning.lateHeroSeconds));
    }
  }

  /** Is this perk helping this player now? */
  active(perk: PerkId, p: Player): boolean {
    return this.steady.has(`${perk}:${p.side}`) || (this.until.get(`${perk}:${p.id}`) ?? -1) > this.time;
  }

  // --- what the systems ask ----------------------------------------------------

  sprint(p: Player): number {
    const t = PerkTuning;
    let f = this.worn.get(p.id)?.sprint ?? 1;
    if (this.active('oneTwo', p)) f *= t.oneTwo.sprint;
    if (this.active('comeback', p)) f *= t.comeback.sprint;
    if (this.active('hyena', p)) f *= t.hyena.sprint;
    if (this.active('launchPad', p)) f *= t.launchPad.sprint;
    if (this.active('lateHero', p)) f *= t.lateHero.sprint;
    if (this.active('soloist', p)) f *= t.soloist.sprint;
    if (this.has(p.side, 'suffocate')) f *= t.suffocate.sprint;
    // However many come together, nobody outruns the ball.
    return Math.min(f, 1.2);
  }

  drain(p: Player): number {
    return (this.active('lateHero', p) ? PerkTuning.lateHero.drain : 1) * (this.worn.get(p.id)?.drain ?? 1);
  }

  passError(p: Player): number {
    const t = PerkTuning;
    return (this.active('tikiTaka', p) ? t.tikiTaka.passError : 1) * (this.active('hyena', p) ? t.hyena.passError : 1) * (this.active('launchPad', p) ? t.launchPad.passError : 1);
  }

  shotError(p: Player, distance: number, firstTime: boolean): number {
    let f = 1;
    for (const s of this.shotPerks(p, distance, firstTime)) f *= s.shotError;
    return Math.max(f, 0.25);
  }

  /** Also the moment a perk about the shot itself shows. */
  shotPace(p: Player, distance: number, firstTime: boolean): number {
    let f = this.worn.get(p.id)?.shotPace ?? 1;
    for (const s of this.shotPerks(p, distance, firstTime)) f *= s.shotPace ?? 1;
    if (firstTime && this.has(p.side, 'nonStop')) this.announce('nonStop', p.side, p.id);
    if (distance > PerkTuning.longShotFrom && this.has(p.side, 'longShot')) this.announce('longShot', p.side, p.id);
    return Math.min(f, 1.3);
  }

  tackleWin(p: Player): number {
    return (this.has(p.side, 'suffocate') ? PerkTuning.suffocate.tackleWin : 0) + (this.worn.get(p.id)?.tackleWin ?? 0);
  }

  tackleResist(p: Player): number {
    return (this.active('soloist', p) ? PerkTuning.soloist.tackleResist : 0) + (this.has(p.side, 'daredevil') ? PerkTuning.daredevil.tackleResist : 0) + (this.worn.get(p.id)?.tackleResist ?? 0);
  }

  // -----------------------------------------------------------------------------

  private shotPerks(p: Player, distance: number, firstTime: boolean): ReadonlyArray<{ readonly shotError: number; readonly shotPace?: number }> {
    const t = PerkTuning;
    return [
      ...(this.active('oneTwo', p) ? [t.oneTwo] : []),
      ...(this.active('tikiTaka', p) ? [t.tikiTaka] : []),
      ...(this.active('comeback', p) ? [t.comeback] : []),
      ...(this.active('lateHero', p) ? [t.lateHero] : []),
      ...(firstTime && this.has(p.side, 'nonStop') ? [t.nonStop] : []),
      ...(distance > t.longShotFrom && this.has(p.side, 'longShot') ? [t.longShot] : []),
      ...(this.has(p.side, 'daredevil') ? [t.daredevil] : []),
    ];
  }

  private has(side: TeamSide, perk: PerkId): boolean {
    return this.sides[side]?.includes(perk) ?? false;
  }

  private idsOf(side: TeamSide): PlayerId[] {
    return this.playersOf(side).map((p) => p.id);
  }

  private help(perk: PerkId, side: TeamSide, ids: readonly PlayerId[], seconds: number, who: PlayerId | null): void {
    // Lengthening what is already running is no news.
    const running = ids.some((id) => (this.until.get(`${perk}:${id}`) ?? -1) > this.time);
    for (const id of ids) this.until.set(`${perk}:${id}`, this.time + seconds);
    if (!running) this.announce(perk, side, who);
  }

  private hold(perk: PerkId, side: TeamSide, on: boolean): void {
    if (!this.has(side, perk)) return;
    const key = `${perk}:${side}`;
    if (on === this.steady.has(key)) return;
    if (on) {
      this.steady.add(key);
      this.announce(perk, side, null);
    } else this.steady.delete(key);
  }

  private announce(perk: PerkId, side: TeamSide, playerId: PlayerId | null): void {
    this.events.publish('PerkTriggered', { side, perk, playerId });
  }
}
