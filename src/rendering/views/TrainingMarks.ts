import { BoxGeometry, EdgesGeometry, Group, LineBasicMaterial, LineSegments, Mesh, MeshBasicMaterial, PlaneGeometry } from 'three';
import type { Mark } from '../../domain/models/TrainingMark';

/** Half the distance between the two posts of a gate. */
const HALF = 1.1;
const LIT = 0xffd23f;
const DIM = 0x7fe0c4;

/** The training ground's gates and the lit part of the goal. Drawn only while a drill asks for them. */
export class TrainingMarks {
  readonly group = new Group();
  private readonly lit = new MeshBasicMaterial({ color: LIT });
  private readonly dim = new MeshBasicMaterial({ color: DIM, transparent: true, opacity: 0.35, depthWrite: false });
  private readonly floor = new MeshBasicMaterial({ color: LIT, transparent: true, opacity: 0.4, depthWrite: false });
  private readonly glass = new MeshBasicMaterial({ color: LIT, transparent: true, opacity: 0.4, depthWrite: false });
  private readonly line = new LineBasicMaterial({ color: LIT });
  private readonly post = new BoxGeometry(0.16, 1.15, 0.16);
  private readonly strip = new PlaneGeometry(HALF * 2, 0.5);
  private readonly box = new BoxGeometry(1, 1, 1);
  private readonly edges = new EdgesGeometry(this.box);
  private readonly gates = [0, 1].map(() => {
    const g = new Group();
    const posts = [-HALF, HALF].map((x) => {
      const p = new Mesh(this.post, this.lit);
      p.position.set(x, 0.575, 0);
      return p;
    });
    const strip = new Mesh(this.strip, this.floor);
    strip.rotation.x = -Math.PI / 2;
    strip.position.y = 0.025;
    strip.renderOrder = 2;
    g.add(...posts, strip);
    g.visible = false;
    this.group.add(g);
    return { g, posts, strip };
  });
  private readonly zone = new Group();
  private time = 0;

  constructor(private readonly goalLine: number) {
    this.zone.add(new Mesh(this.box, this.glass), new LineSegments(this.edges, this.line));
    this.zone.visible = false;
    this.group.add(this.zone);
  }

  update(marks: readonly Mark[], dt: number): void {
    this.time += dt;
    const beat = 0.5 + 0.5 * Math.sin(this.time * 6);
    this.floor.opacity = 0.25 + 0.3 * beat;
    this.glass.opacity = 0.28 + 0.27 * beat;
    const gates = marks.filter((m) => m.kind === 'gate');
    this.gates.forEach(({ g, posts, strip }, i) => {
      const m = gates[i];
      g.visible = m !== undefined;
      if (!m) return;
      // The posts stand across the way in.
      g.position.set(m.x, 0, m.z);
      g.rotation.y = -m.angle + Math.PI / 2;
      for (const p of posts) p.material = m.lit ? this.lit : this.dim;
      strip.visible = m.lit;
    });
    const zone = marks.find((m) => m.kind === 'zone');
    this.zone.visible = zone !== undefined;
    if (zone) {
      // Deep enough to be seen from the side, where the camera is.
      this.zone.scale.set(0.5, zone.height, zone.width);
      this.zone.position.set(this.goalLine + 0.26, zone.y, zone.z);
    }
  }

  dispose(): void {
    this.group.removeFromParent();
    for (const x of [this.lit, this.dim, this.floor, this.glass, this.line, this.post, this.strip, this.box, this.edges]) x.dispose();
  }
}
