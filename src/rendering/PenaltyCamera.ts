import { PerspectiveCamera, Vector3 } from 'three';
import { clamp, dampFactor } from '../domain/math/Vec';
import type { PenaltyView } from '../simulation/Penalty';

const VIEW = {
  /** Behind the taker's shoulder: metres behind the ball, up and to the side, and what it looks at. */
  taker: { back: 4.7, up: 1.8, side: 1.15, lookUp: 0.95, fov: 33, fovCharged: 28 },
  /** Over the keeper's shoulder, from inside the goal's frame, looking out at the taker. */
  keeper: { back: 2.5, up: 1.5, side: 0.85, lookUp: 1, fov: 48, fovCharged: 48 },
  /** The view turns this share of the way to the ball once it is struck. */
  follow: 0.35,
  sharpness: 7,
  /** At least this wide a view (degrees), however narrow the screen. */
  minAcross: 42,
} as const;

/** A penalty as the one who takes it or the one who faces it sees it. */
export class PenaltyCamera {
  readonly camera = new PerspectiveCamera(VIEW.taker.fov, 16 / 9, 0.1, 400);
  private readonly look = new Vector3();
  private readonly wanted = new Vector3();
  private fov: number = VIEW.taker.fov;
  private live = false;

  /** The next update starts from scratch. */
  reset(): void {
    this.live = false;
  }

  update(view: PenaltyView, halfLength: number, ball: Readonly<Vector3>, aspect: number, dt: number): void {
    const { goalSign, role } = view;
    const v = VIEW[role];
    const taker = role === 'taker';
    // Right on the screen: +z when looking along +x.
    const right = taker ? goalSign : -goalSign;
    this.camera.position.set(taker ? view.ballX - goalSign * v.back : goalSign * (halfLength + v.back), v.up, right * v.side);
    this.wanted.set(taker ? goalSign * halfLength : view.ballX - goalSign, v.lookUp, 0);
    if (view.struck) this.wanted.lerp(ball, VIEW.follow);
    const k = this.live ? dampFactor(VIEW.sharpness, dt) : 1;
    this.look.lerp(this.wanted, k);
    this.fov += (v.fov + (v.fovCharged - v.fov) * clamp(view.charge, 0, 1) - this.fov) * k;
    this.live = true;
    // A narrow screen sees as far across as a wide one needs.
    const across = 2 * Math.atan(Math.tan((VIEW.minAcross * Math.PI) / 360) / aspect) * (180 / Math.PI);
    const fov = Math.max(this.fov, Math.min(75, across));
    if (Math.abs(this.camera.fov - fov) > 1e-3 || Math.abs(this.camera.aspect - aspect) > 1e-6) {
      this.camera.fov = fov;
      this.camera.aspect = aspect;
      this.camera.updateProjectionMatrix();
    }
    this.camera.lookAt(this.look);
  }
}
