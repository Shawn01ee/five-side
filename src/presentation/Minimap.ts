import type { MatchSnapshot } from '../domain/models/MatchSnapshot';
import type { PitchGeometry } from '../domain/models/PitchGeometry';
import type { TeamSide } from '../domain/models/Types';
import { el, hex } from './dom';

/** Compact radar of all ten players and the ball, drawn straight from the snapshot. */
export class Minimap {
  readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly width: number;
  private readonly height: number;
  private readonly scale: number;
  private readonly dpr: number;

  constructor(
    private readonly pitch: PitchGeometry,
    private readonly colors: Readonly<Record<TeamSide, number>>,
    widthCss = 220,
  ) {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = widthCss;
    this.scale = (widthCss - 16) / pitch.length;
    this.height = Math.round(pitch.width * this.scale + 16);
    this.canvas = el('canvas');
    this.canvas.width = Math.round(this.width * this.dpr);
    this.canvas.height = Math.round(this.height * this.dpr);
    this.canvas.style.width = `${this.width}px`;
    this.canvas.style.height = `${this.height}px`;
    this.ctx = this.canvas.getContext('2d')!;
  }

  draw(s: MatchSnapshot): void {
    const c = this.ctx;
    const k = this.scale;
    const cx = this.width / 2;
    const cy = this.height / 2;
    // Screen up = far touchline (-Z), matching the broadcast camera.
    const X = (x: number): number => cx + x * k;
    const Y = (z: number): number => cy + z * k;
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    c.clearRect(0, 0, this.width, this.height);
    c.fillStyle = 'rgba(47, 125, 64, 0.85)';
    c.fillRect(X(-this.pitch.halfLength), Y(-this.pitch.halfWidth), this.pitch.length * k, this.pitch.width * k);
    c.strokeStyle = 'rgba(242, 239, 230, 0.8)';
    c.lineWidth = 1;
    c.strokeRect(X(-this.pitch.halfLength), Y(-this.pitch.halfWidth), this.pitch.length * k, this.pitch.width * k);
    c.beginPath();
    c.moveTo(X(0), Y(-this.pitch.halfWidth));
    c.lineTo(X(0), Y(this.pitch.halfWidth));
    c.stroke();
    c.beginPath();
    c.arc(X(0), Y(0), this.pitch.centreCircleRadius * k, 0, Math.PI * 2);
    c.stroke();
    c.fillStyle = '#f2efe6';
    for (const sign of [1, -1]) {
      c.fillRect(X(sign * this.pitch.halfLength) - (sign > 0 ? 0 : 3), Y(-this.pitch.goalHalfWidth), 3, this.pitch.goalHalfWidth * 2 * k);
    }

    for (const p of s.players) {
      if (p.sentOff) continue;
      const x = X(p.x);
      const y = Y(p.z);
      c.fillStyle = hex(this.colors[p.side]);
      c.beginPath();
      c.arc(x, y, p.isGoalkeeper ? 3.2 : 3.6, 0, Math.PI * 2);
      c.fill();
      c.strokeStyle = p.isGoalkeeper ? '#ffd23f' : 'rgba(0,0,0,0.75)';
      c.lineWidth = 1;
      c.stroke();
      if (p.id === s.controlledPlayerId) {
        c.strokeStyle = '#45e3d4';
        c.lineWidth = 2;
        c.beginPath();
        c.arc(x, y, 6.2, 0, Math.PI * 2);
        c.stroke();
      }
    }
    c.fillStyle = '#ffffff';
    c.strokeStyle = '#000';
    c.lineWidth = 1;
    c.beginPath();
    c.arc(X(s.ball.x), Y(s.ball.z), 2.4, 0, Math.PI * 2);
    c.fill();
    c.stroke();
  }
}
