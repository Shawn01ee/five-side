import { Vec2, type ReadonlyVec2 } from '../math/Vec';

export type SpeedTier = 'walk' | 'jog' | 'sprint';
export type PassStyle = 'ground' | 'through' | 'lofted' | 'driven' | 'loftedThrough';
export type ShotStyle = 'normal' | 'finesse' | 'chip';
export type TackleStyle = 'standing' | 'slide';
/** Ball-carrier skill moves (Shift + direction) and the fake shot (D then S). */
export type SkillMove =
  | 'stepOver'
  | 'dragBack'
  | 'sideStep'
  | 'burst'
  | 'fakeShot'
  /** Outside of the foot one way, inside snaps it back the other (flip-flap). */
  | 'elastico'
  /** 360° spin over the ball, sole on it, shielding it on the way round. */
  | 'roulette'
  /** Shoulder dropped one way without touching the ball. */
  | 'bodyFeint'
  /** Ball flicked up from the heel over his own head, run onto. */
  | 'rainbow'
  /** Ball lifted over a close opponent's head, collected behind him. */
  | 'sombrero'
  /** Ball slipped through a close opponent's legs, collected behind him. */
  | 'nutmeg'
  /** Kick with the striking leg wrapped behind the standing leg (set on the kick, not a skill action). */
  | 'rabona';

/** What a controller wants the player to do this step. Resolved by simulation systems. */
export type ActionIntent =
  | {
      readonly kind: 'pass';
      readonly style: PassStyle;
      readonly aim: ReadonlyVec2 | null;
      readonly targetId: number | null;
      /** Q + S: the passer bursts forward after the pass. */
      readonly andRun?: boolean;
      /** Held pass key: 0–1 extra power over the assisted pass (absent = a tap, assisted). */
      readonly power?: number;
      /** Shift + pass key: played as a rabona. */
      readonly rabona?: true;
    }
  | {
      readonly kind: 'shoot';
      readonly style: ShotStyle;
      readonly power: number;
      readonly aim: ReadonlyVec2 | null;
      /** Deliberate attempt on the current input edge, never an automatic aerial strike. */
      readonly overhead?: true;
      /** X + D: struck as a rabona. */
      readonly rabona?: true;
      /** An exact place in the goal, metres across and up (penalties), instead of a post. */
      readonly spot?: { readonly z: number; readonly y: number };
    }
  | { readonly kind: 'tackle'; readonly style: TackleStyle }
  | { readonly kind: 'dive'; readonly target: ReadonlyVec2; readonly height: number }
  | {
      readonly kind: 'skill';
      readonly move: SkillMove;
      readonly dir: ReadonlyVec2;
      /** A follow-up that turns this move, just started, into another (side-step -> elastico...). */
      readonly from?: SkillMove;
    };

/**
 * A reusable command object. Controllers own one instance each and overwrite it every
 * step, so command generation does not allocate in the hot loop.
 */
export class PlayerCommand {
  /** Desired movement direction in pitch space. Length 0–1 scales the chosen speed tier. */
  readonly move = new Vec2();
  speedTier: SpeedTier = 'jog';
  /** C key: controlled dribble / jockey. */
  precise = false;
  /** Optional point the player should face (e.g. the ball) while moving. */
  readonly faceTarget = new Vec2();
  hasFaceTarget = false;
  action: ActionIntent | null = null;
  /** User-level requests that the coordinator resolves (not player actions). */
  requestSwitch = false;
  requestTeammatePressure = false;
  /** Q while attacking: ask a teammate to make a forward run. */
  requestTeammateRun = false;
  /** W held while defending: our goalkeeper comes off the line. */
  requestKeeperRush = false;
  /** Screen-independent hint of where the user is steering (for player switching). */
  readonly switchHint = new Vec2();
  /** Where the first touch should push a ball being received (zero = no preference). */
  readonly touchDir = new Vec2();

  reset(): this {
    this.move.set(0, 0);
    this.speedTier = 'jog';
    this.precise = false;
    this.hasFaceTarget = false;
    this.action = null;
    this.requestSwitch = false;
    this.requestTeammatePressure = false;
    this.requestTeammateRun = false;
    this.requestKeeperRush = false;
    this.switchHint.set(0, 0);
    this.touchDir.set(0, 0);
    return this;
  }

  setFaceTarget(x: number, z: number): this {
    this.faceTarget.set(x, z);
    this.hasFaceTarget = true;
    return this;
  }
}
