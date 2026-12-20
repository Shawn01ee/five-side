/**
 * Trauma-based screen shake (Eiserloh, "Math for Game Programmers: Juicing Your Cameras").
 * Impacts add trauma (0–1); the shake is trauma² so small knocks are subtle and big
 * strikes are violent, and trauma bleeds away over a fraction of a second. The motion is
 * smooth layered sines rather than random jitter, which reads better with pixel art.
 * Visual only: it offsets the rendered camera and never touches the simulation.
 */
export class CameraShake {
  private trauma = 0;
  private time = 0;
  /** Latest offsets (metres) and roll (radians), for the renderer to apply. */
  readonly offset = { x: 0, y: 0, z: 0, roll: 0 };

  constructor(
    private readonly maxOffset = 0.32,
    private readonly maxRoll = 0.022,
    private readonly decayPerSecond = 1.7,
  ) {}

  get amount(): number {
    return this.trauma;
  }

  add(trauma: number): void {
    this.trauma = Math.min(1, this.trauma + Math.max(0, trauma));
  }

  reset(): void {
    this.trauma = 0;
    this.offset.x = this.offset.y = this.offset.z = this.offset.roll = 0;
  }

  update(dt: number): void {
    this.time += dt;
    this.trauma = Math.max(0, this.trauma - this.decayPerSecond * dt);
    const s = this.trauma * this.trauma;
    const t = this.time;
    const wave = (a: number, b: number, c: number): number => (Math.sin(t * a) + Math.sin(t * b + 1.7) * 0.6 + Math.sin(t * c + 4.1) * 0.3) / 1.9;
    this.offset.x = this.maxOffset * s * wave(37, 59, 83);
    this.offset.y = this.maxOffset * 0.7 * s * wave(41, 67, 97);
    this.offset.z = this.maxOffset * s * wave(43, 71, 89);
    this.offset.roll = this.maxRoll * s * wave(31, 53, 79);
  }
}
