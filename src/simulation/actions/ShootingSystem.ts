import { PenaltyTuning, penaltySpread } from '../Penalty';
import { traitOf } from '../../domain/rules/PlayStyleTraits';
import { GameplayConfig } from '../../config/GameplayConfig';
import type { Player } from '../../domain/entities/Player';
import { Vec3, clamp, lerp, smoothstep, type ReadonlyVec2 } from '../../domain/math/Vec';
import type { MatchSnapshot } from '../../domain/models/MatchSnapshot';
import type { ShotStyle } from '../../domain/models/PlayerCommand';
import type { AerialShotKind } from '../../domain/models/Types';
import { firstTimeErrorFactor } from '../../domain/rules/FirstTime';
import { usesWeakFoot, weakFootPenalty } from '../../domain/rules/Footedness';
import { solveStrike } from '../physics/TrajectorySolver';
import type { SimulationWorld } from '../SimulationWorld';

type ShootingTuning = typeof GameplayConfig.shooting;

/**
 * Shots aim at a point just inside a post (Yard Box approach), with angular error from
 * skill, power, pressure and body orientation. The outcome is decided purely by the
 * resulting physical trajectory — never scripted.
 */
export class ShootingSystem {
  private readonly from = new Vec3();
  private readonly target = new Vec3();
  private readonly velocity = new Vec3();
  private readonly spin = new Vec3();

  constructor(
    private readonly world: SimulationWorld,
    private readonly cfg: ShootingTuning = GameplayConfig.shooting,
  ) {}

  execute(shooter: Player, style: ShotStyle, rawPower: number, aim: ReadonlyVec2 | null, snapshot: MatchSnapshot, time: number, aerial: AerialShotKind | null = null, spot: { readonly z: number; readonly y: number } | null = null): void {
    const { ball, pitch, possession, rng, events } = this.world;
    const cfg = this.cfg;
    const goalSign = this.world.attackDirection(shooter.side);
    const goalX = goalSign * (pitch.halfLength + 0.25);
    const air = GameplayConfig.aerial;
    if (aerial === 'overhead' || (aerial === 'header' && style === 'finesse')) style = 'normal';
    const power = clamp(rawPower, cfg.minPower, 1);
    const skill = shooter.attributes.shooting01;

    // Choose a post: explicit aim, else the side with more space from the keeper.
    const insideZ = pitch.goalHalfWidth - cfg.insidePostMargin;
    let sideZ: number;
    if (aim && Math.abs(aim.z) > 0.3) {
      sideZ = Math.sign(aim.z);
    } else {
      // The post the keeper covers least, as seen from the ball.
      const keeper = snapshot.players.find((p) => p.isGoalkeeper && p.side !== shooter.side);
      if (keeper) {
        const kx = keeper.x - ball.position.x;
        const kz = keeper.z - ball.position.z;
        const gap = (side: number): number => {
          const tx = goalX - ball.position.x;
          const tz = side * insideZ - ball.position.z;
          return Math.abs(Math.atan2(kx * tz - kz * tx, kx * tx + kz * tz));
        };
        sideZ = gap(1) >= gap(-1) ? 1 : -1;
      } else {
        sideZ = ball.position.z > 0 ? -1 : 1;
      }
    }
    let targetZ = sideZ * insideZ;
    let targetY = lerp(cfg.lowShotHeight, cfg.highShotHeight, Math.pow(power, 1.6));
    let speed = lerp(cfg.speedMin, cfg.speedMax, power) * (0.88 + 0.12 * skill);
    let sideSpin = 0;

    if (style === 'finesse') {
      // A placement shot: tight inside the post, at a set height (power only adds pace).
      targetZ = sideZ * (pitch.goalHalfWidth - cfg.finesseMargin);
      speed *= cfg.finesseSpeedFactor;
      targetY = cfg.finesseHeight + 0.15 * power;
      // Curl back toward the goal centre: spin sign chosen so drift points inward.
      const toGoalX = goalX - ball.position.x;
      sideSpin = cfg.finesseSpin * Math.sign(toGoalX) * Math.sign(targetZ) || cfg.finesseSpin;
    } else if (style === 'chip') {
      targetZ *= 0.6;
      targetY = pitch.goalHeight - 0.35;
    }
    if (spot) {
      targetZ = spot.z;
      targetY = spot.y;
      if (style !== 'chip') speed *= lerp(PenaltyTuning.softPace, 1, clamp((power - cfg.minPower) / (PenaltyTuning.hardFrom - cfg.minPower), 0, 1));
    }

    // Error model.
    const tgx = goalX - ball.position.x;
    const tgz = targetZ - ball.position.z;
    const tgl = Math.hypot(tgx, tgz) || 1;
    const orientation = 1 - (Math.cos(shooter.facing) * tgx + Math.sin(shooter.facing) * tgz) / tgl;
    const alignmentError = aerial === 'overhead' ? 2 - orientation : orientation;
    let errorDeg = cfg.errorDegBase + (1 - skill) * cfg.errorDegSkill + cfg.orientationErrorDeg * alignmentError * 0.5;
    if (power > cfg.overPowerFrom) errorDeg += ((power - cfg.overPowerFrom) / (1 - cfg.overPowerFrom)) * cfg.overPowerErrorDeg;
    if (this.isPressured(shooter)) errorDeg += cfg.pressureErrorDeg * shooter.attributes.pressureFactor;
    errorDeg += cfg.onTheRunErrorDeg * smoothstep(3, 6.5, shooter.speed);
    // From a tight angle the goal is a sliver: a shot is much harder to place inside the posts.
    const toLine = Math.max(0.1, goalX * goalSign - ball.position.x * goalSign);
    const crossing = Math.atan2(toLine, Math.abs(targetZ - ball.position.z));
    const narrow = clamp((cfg.narrowAngle - crossing) / (cfg.narrowAngle - cfg.narrowAngleMin), 0, 1);
    errorDeg += cfg.narrowErrorDeg * narrow;
    // The chance to strike it true; otherwise it is scuffed far off line, one way or the other.
    const trueStrike = Math.pow(1 - narrow, 1.5);
    const scuffed = narrow > 0 && rng.next() > trueStrike;
    const scuff = scuffed ? (rng.chance(0.5) ? 1 : -1) * (((cfg.narrowMishitMin + (cfg.narrowMishitMax - cfg.narrowMishitMin) * rng.next()) * Math.PI) / 180) : 0;
    // The weak foot: less accurate and less pace, more so for a poor weak-foot rating.
    const rabona = shooter.action.skillMove === 'rabona';
    if (rabona) errorDeg *= GameplayConfig.skills.rabonaErrorFactor;
    else if (aerial !== 'overhead' && usesWeakFoot(shooter.facing, tgx, tgz, shooter.identity.preferredFoot, (cfg.weakFootAngleDeg * Math.PI) / 180)) {
      const penalty = weakFootPenalty(shooter.attributes.weakFoot01);
      if (shooter.isHumanControlled) this.world.events.publish('TechniqueUsed', { playerId: shooter.id, technique: 'weakFoot' });
      errorDeg += cfg.weakFootErrorDeg * penalty;
      speed *= 1 - cfg.weakFootPaceLoss * penalty;
    }
    errorDeg *= traitOf(shooter.playStyle).shotError;
    if (style === 'finesse') errorDeg *= cfg.finesseErrorFactor;
    if (aerial === 'overhead') {
      speed *= air.overhead.shotSpeedFactor;
      errorDeg *= air.overhead.errorFactor;
    } else if (aerial === 'header') {
      speed *= air.headerShotSpeedFactor;
      errorDeg *= air.headerErrorFactor;
    } else if (aerial) {
      errorDeg *= air.volleyErrorFactor;
    } else if (!possession.isOwner(shooter.id)) {
      // Struck first time: the incoming pace makes it harder to place.
      errorDeg *= firstTimeErrorFactor(Math.hypot(ball.velocity.x - shooter.velocity.x, ball.velocity.z - shooter.velocity.z), shooter.attributes.firstTouch01);
    }
    errorDeg *= this.world.aimErrorScale(shooter); // difficulty
    const firstTime = !possession.isOwner(shooter.id);
    errorDeg *= this.world.perks.shotError(shooter, tgl, firstTime);
    speed *= this.world.perks.shotPace(shooter, tgl, firstTime);
    if (spot) errorDeg += penaltySpread(power, targetY, pitch.goalHeight);
    const errorRad = (errorDeg * Math.PI) / 180;

    this.from.copy(ball.position);
    if (style === 'chip') {
      this.target.set(goalX, targetY, targetZ);
      const d = Math.hypot(goalX - ball.position.x, targetZ - ball.position.z);
      const launch = (cfg.chipLaunchDeg * Math.PI) / 180;
      // Speed for a vacuum lob reaching targetY at distance d, slightly boosted for drag.
      const denom = 2 * Math.cos(launch) ** 2 * (d * Math.tan(launch) - (targetY - ball.position.y));
      speed = denom > 0 ? Math.sqrt((9.81 * d * d) / denom) * 1.06 : speed * cfg.chipSpeedFactor;
      const heading = Math.atan2(targetZ - ball.position.z, goalX - ball.position.x) + errorRad * rng.gaussian() * 0.6 + scuff;
      this.velocity.set(Math.cos(heading) * Math.cos(launch) * speed, Math.sin(launch) * speed, Math.sin(heading) * Math.cos(launch) * speed);
    } else {
      this.target.set(goalX, targetY, targetZ);
      solveStrike(this.from, this.target, speed, sideSpin, this.velocity);
      // Apply yaw and pitch error by rotating the solved velocity.
      const yawErr = errorRad * rng.gaussian() * 0.6 + scuff;
      const pitchErr = errorRad * (rng.gaussian() * 0.45 + (power > 0.95 ? 0.3 : 0));
      const h = Math.hypot(this.velocity.x, this.velocity.z);
      const heading = Math.atan2(this.velocity.z, this.velocity.x) + yawErr;
      const pitchAngle = Math.atan2(this.velocity.y, h) + pitchErr;
      const total = this.velocity.length();
      this.velocity.set(
        Math.cos(heading) * Math.cos(pitchAngle) * total,
        Math.sin(pitchAngle) * total,
        Math.sin(heading) * Math.cos(pitchAngle) * total,
      );
    }
    this.spin.set(0, sideSpin, 0);
    ball.kick(this.velocity, this.spin);
    possession.release('shot', shooter.id, shooter.side, time);
    events.publish('BallKicked', { playerId: shooter.id, kind: style === 'chip' ? 'chip' : 'shot', speed: this.velocity.length(), shot: { distance: tgl, firstTime }, ...(aerial ? { aerial: aerial === 'header' ? 'header' : 'volley' } : {}) });
  }

  private isPressured(p: Player): boolean {
    for (const o of this.world.players) {
      if (o.side !== p.side && !o.isGoalkeeper && Math.hypot(o.position.x - p.position.x, o.position.z - p.position.z) < 1.5) return true;
    }
    return false;
  }
}
