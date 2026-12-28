/** Lightweight damped-spring (Verlet) solver for capes, skirts, hair guides and tails. */
export interface Capsule {
  a: [number, number, number];
  b: [number, number, number];
  r: number;
}

export class Verlet {
  pos: Float32Array;
  prev: Float32Array;
  private links: { i: number; j: number; rest: number; k: number }[] = [];
  pinned: Uint8Array;

  constructor(initial: ArrayLike<number>) {
    this.pos = Float32Array.from(initial);
    this.prev = Float32Array.from(initial);
    this.pinned = new Uint8Array(this.pos.length / 3);
  }

  link(i: number, j: number, k = 1) {
    const p = this.pos;
    const rest = Math.hypot(p[i * 3] - p[j * 3], p[i * 3 + 1] - p[j * 3 + 1], p[i * 3 + 2] - p[j * 3 + 2]);
    this.links.push({ i, j, rest, k });
  }

  pin(i: number, x: number, y: number, z: number) {
    this.pinned[i] = 1;
    this.pos.set([x, y, z], i * 3);
    this.prev.set([x, y, z], i * 3);
  }

  /** Pull a free particle towards a target pose (keeps hair styles and tails in shape). */
  attract(i: number, x: number, y: number, z: number, k: number) {
    if (this.pinned[i]) return;
    const p = this.pos;
    p[i * 3] += (x - p[i * 3]) * k;
    p[i * 3 + 1] += (y - p[i * 3 + 1]) * k;
    p[i * 3 + 2] += (z - p[i * 3 + 2]) * k;
  }

  step(dt: number, capsules: Capsule[] = [], gravity = -9.8, damping = 0.96, iterations = 4, floor = 0.005) {
    const h = Math.min(dt, 1 / 45);
    const p = this.pos;
    const n = p.length / 3;
    for (let i = 0; i < n; i++) {
      if (this.pinned[i]) continue;
      for (let a = 0; a < 3; a++) {
        const k = i * 3 + a;
        const velocity = (p[k] - this.prev[k]) * damping;
        this.prev[k] = p[k];
        p[k] += velocity + (a === 1 ? gravity * h * h : 0);
      }
    }
    for (let it = 0; it < iterations; it++) {
      for (const { i, j, rest, k } of this.links) {
        const dx = p[j * 3] - p[i * 3], dy = p[j * 3 + 1] - p[i * 3 + 1], dz = p[j * 3 + 2] - p[i * 3 + 2];
        const d = Math.hypot(dx, dy, dz) || 1e-6;
        const wi = this.pinned[i] ? 0 : 1, wj = this.pinned[j] ? 0 : 1;
        if (!wi && !wj) continue;
        const c = ((d - rest) / d / (wi + wj)) * k;
        p[i * 3] += dx * c * wi; p[i * 3 + 1] += dy * c * wi; p[i * 3 + 2] += dz * c * wi;
        p[j * 3] -= dx * c * wj; p[j * 3 + 1] -= dy * c * wj; p[j * 3 + 2] -= dz * c * wj;
      }
      for (let i = 0; i < n; i++) {
        if (this.pinned[i]) continue;
        for (const capsule of capsules) collide(p, i, capsule);
        if (p[i * 3 + 1] < floor) p[i * 3 + 1] = floor;
      }
    }
  }
}

/** Push particle i out of a capsule. */
export function collide(p: Float32Array, i: number, { a, b, r }: Capsule) {
  const abx = b[0] - a[0], aby = b[1] - a[1], abz = b[2] - a[2];
  const apx = p[i * 3] - a[0], apy = p[i * 3 + 1] - a[1], apz = p[i * 3 + 2] - a[2];
  const t = Math.min(1, Math.max(0, (apx * abx + apy * aby + apz * abz) / (abx * abx + aby * aby + abz * abz || 1)));
  const dx = apx - abx * t, dy = apy - aby * t, dz = apz - abz * t;
  const d = Math.hypot(dx, dy, dz);
  if (d >= r || d < 1e-6) return;
  const s = (r - d) / d;
  p[i * 3] += dx * s;
  p[i * 3 + 1] += dy * s;
  p[i * 3 + 2] += dz * s;
}
