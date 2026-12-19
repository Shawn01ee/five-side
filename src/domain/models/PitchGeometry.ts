import { GameplayConfig } from '../../config/GameplayConfig';
import { clamp, pointSegmentDistance, type ReadonlyVec2 } from '../math/Vec';

type PitchDimensions = typeof GameplayConfig.pitch;

/**
 * Authoritative pitch and goal dimensions. Both physics collision geometry and the
 * rendered goals/markings are built from this single source so they always agree.
 */
export class PitchGeometry {
  readonly length: number;
  readonly width: number;
  readonly halfLength: number;
  readonly halfWidth: number;
  readonly goalHalfWidth: number;
  readonly goalHeight: number;
  readonly goalDepth: number;
  readonly centreCircleRadius: number;
  readonly penaltyAreaRadius: number;
  readonly penaltyMarkDistance: number;
  readonly secondPenaltyMarkDistance: number;
  readonly cornerArcRadius: number;
  /** Advertising-board perimeter (inner faces). */
  readonly boardsHalfLength: number;
  readonly boardsHalfWidth: number;

  constructor(dims: PitchDimensions = GameplayConfig.pitch) {
    this.length = dims.length;
    this.width = dims.width;
    this.halfLength = dims.length / 2;
    this.halfWidth = dims.width / 2;
    this.goalHalfWidth = dims.goalWidth / 2;
    this.goalHeight = dims.goalHeight;
    this.goalDepth = dims.goalDepth;
    this.centreCircleRadius = dims.centreCircleRadius;
    this.penaltyAreaRadius = dims.penaltyAreaRadius;
    this.penaltyMarkDistance = dims.penaltyMarkDistance;
    this.secondPenaltyMarkDistance = dims.secondPenaltyMarkDistance;
    this.cornerArcRadius = dims.cornerArcRadius;
    this.boardsHalfLength = this.halfLength + dims.runOffEnd;
    this.boardsHalfWidth = this.halfWidth + dims.runOffSide;
  }

  /** Centre of the goal mouth on the goal line at +X (sign 1) or -X (sign -1). */
  goalCentreX(goalSign: 1 | -1): number {
    return goalSign * this.halfLength;
  }

  /** Futsal penalty area: 6 m quarter circles around each post joined by a straight line. */
  isInPenaltyArea(p: ReadonlyVec2, goalSign: 1 | -1, margin = 0): boolean {
    const lineX = goalSign * this.halfLength;
    if ((lineX - p.x) * goalSign < -0.5) return false;
    const { distance } = pointSegmentDistance(
      p,
      { x: lineX, z: -this.goalHalfWidth },
      { x: lineX, z: this.goalHalfWidth },
    );
    return distance <= this.penaltyAreaRadius + margin;
  }

  /** Nearest point inside the penalty area (shrunk by `margin`) to (x, z). */
  clampToPenaltyArea(x: number, z: number, goalSign: 1 | -1, margin = 0): { x: number; z: number } {
    const lineX = goalSign * this.halfLength;
    const sz = clamp(z, -this.goalHalfWidth, this.goalHalfWidth);
    let dx = x - lineX;
    let dz = z - sz;
    if (dx * goalSign > 0) dx = 0; // never behind the goal line
    const d = Math.hypot(dx, dz);
    const r = Math.max(0.5, this.penaltyAreaRadius - margin);
    if (d > r) {
      dx *= r / d;
      dz *= r / d;
    }
    return { x: lineX + dx, z: sz + dz };
  }

  isOnPitch(p: ReadonlyVec2, margin = 0): boolean {
    return Math.abs(p.x) <= this.halfLength + margin && Math.abs(p.z) <= this.halfWidth + margin;
  }

  /** Keeps a target inside the playable area (with optional run-off margin). */
  clampToPlayable(x: number, z: number, margin = 0.3): { x: number; z: number } {
    return {
      x: clamp(x, -this.halfLength - margin, this.halfLength + margin),
      z: clamp(z, -this.halfWidth - margin, this.halfWidth + margin),
    };
  }
}
