import { OrthographicCamera } from 'three';

/**
 * The title and menu view: the whole stadium as an isometric diorama — an orthographic
 * camera 30° down on the diagonal, turning slowly. (After the Pixel Tennis Open title.)
 */
export class DioramaCamera {
  readonly camera = new OrthographicCamera(-1, 1, 1, -1, 1, 260);
  private azimuth = Math.PI / 4;
  private aspect = 16 / 9;
  private readonly elevation = (30 * Math.PI) / 180;
  /** Metres of world that fit across the shorter screen dimension. */
  private readonly span = 58;

  setAspect(aspect: number): void {
    this.aspect = aspect;
  }

  update(dt: number): void {
    this.azimuth += dt * 0.035;
    const half = this.span / 2;
    const hw = this.aspect >= 1 ? half * this.aspect : half;
    const hh = this.aspect >= 1 ? half : half / this.aspect;
    const c = this.camera;
    c.left = -hw;
    c.right = hw;
    c.top = hh;
    c.bottom = -hh;
    const d = 110; // beyond the stadium's reach, so nothing is clipped by the near plane
    c.position.set(Math.sin(this.azimuth) * Math.cos(this.elevation) * d, Math.sin(this.elevation) * d, Math.cos(this.azimuth) * Math.cos(this.elevation) * d);
    c.lookAt(0, 0, 0);
    c.updateProjectionMatrix();
  }
}
