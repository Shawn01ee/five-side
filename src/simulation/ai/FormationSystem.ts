import { clamp } from '../../domain/math/Vec';
import type { Formation, FormationSlot } from '../../domain/models/Formation';
import type { PitchGeometry } from '../../domain/models/PitchGeometry';
import type { AttackDirection, PlayerRole } from '../../domain/models/Types';

export type ShapeMode = 'attack' | 'defend' | 'kickOff';

export interface MutablePoint {
  x: number;
  z: number;
}

/**
 * Formation anchors. Positions are worked out in team-relative coordinates
 * (u = metres toward the opponent goal, v = lateral) and converted to world space at
 * the end, so the same maths serves both halves and both teams.
 *
 * A new formation is just new slot data (open/closed): nothing here changes.
 */
export class FormationSystem {
  private readonly slotsByRole = new Map<PlayerRole, FormationSlot>();

  constructor(
    readonly formation: Formation,
    private readonly pitch: PitchGeometry,
  ) {
    for (const slot of formation.slots) this.slotsByRole.set(slot.role, slot);
  }

  slotFor(role: PlayerRole): FormationSlot {
    const slot = this.slotsByRole.get(role);
    if (!slot) throw new Error(`Formation ${this.formation.id} has no slot for ${role}`);
    return slot;
  }

  /** World-space anchor for `role`, shifted with the ball like a real block of players. */
  anchor(role: PlayerRole, mode: ShapeMode, dir: AttackDirection, ballX: number, ballZ: number, out: MutablePoint): MutablePoint {
    const L = this.pitch.halfLength;
    const W = this.pitch.halfWidth;
    const slot = this.slotFor(role);
    const base = slot[mode];
    let u = base.x * L;
    let v = base.z * W;

    if (mode !== 'kickOff') {
      const ballU = ballX * dir;
      const ballV = ballZ * dir;
      if (role === 'GK') {
        u = -L + 1.0;
        v = clamp(ballV * 0.15, -1.2, 1.2);
      } else if (mode === 'attack') {
        u += ballU * 0.5;
        v = v + ballV * 0.2;
        // The fixo stays behind the ball as the safety outlet.
        if (role === 'FIX') u = Math.min(u, ballU - 2.5);
      } else {
        u += ballU * 0.5;
        v = v * 0.85 + ballV * 0.35;
        // Defenders stay goal-side of the ball; the pivot may stay higher for counters.
        if (role !== 'PIV') u = Math.min(u, ballU - 0.8);
      }
      u = clamp(u, -L + 1.5, L - 2.5);
      v = clamp(v, -W + 0.9, W - 0.9);
    }
    out.x = u * dir;
    out.z = v * dir;
    return out;
  }
}
