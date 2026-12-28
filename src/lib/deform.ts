/**
 * Rest-pose proportion deformers used by styles and races. They run on the body
 * vertex array (which also holds the joint cubes and helpers), so the skeleton,
 * clothes, hair and eyes follow automatically.
 */
import type { Deform } from "./presets";

export interface DeformContext {
  skinIndex: ArrayLike<number>;
  skinWeight: ArrayLike<number>;
  bones: { name: string; head: number[] }[];
  eyes: { l: number[]; r: number[] };
  earRegion: number[];
  noseRegion: number[];
}

export function centroid(p: Float32Array, ids: ArrayLike<number>): [number, number, number] {
  let x = 0, y = 0, z = 0;
  for (let i = 0; i < ids.length; i++) {
    x += p[ids[i] * 3];
    y += p[ids[i] * 3 + 1];
    z += p[ids[i] * 3 + 2];
  }
  const n = ids.length || 1;
  return [x / n, y / n, z / n];
}

const smooth = (t: number) => {
  const c = Math.min(1, Math.max(0, t));
  return c * c * (3 - 2 * c);
};

export function mergeDeform(...list: [Deform, number][]): Required<Deform> {
  const out: Required<Deform> = { head: 1, eyes: 1, hands: 1, feet: 1, legs: 1, broad: 1, limbs: 1, earTip: 0, muzzle: 0 };
  for (const [d, k] of list) {
    for (const key of ["head", "eyes", "hands", "feet", "legs", "broad", "limbs"] as const) out[key] *= 1 + ((d[key] ?? 1) - 1) * k;
    out.earTip += (d.earTip ?? 0) * k;
    out.muzzle += (d.muzzle ?? 0) * k;
  }
  return out;
}

/** Total skin weight of a vertex over a set of bone ids. */
function weightOf(ctx: DeformContext, v: number, set: Set<number>): number {
  let w = 0;
  for (let j = 0; j < 4; j++) if (set.has(ctx.skinIndex[v * 4 + j])) w += ctx.skinWeight[v * 4 + j];
  return w;
}

export function applyDeform(p: Float32Array, ctx: DeformContext, d: Required<Deform>): void {
  const n = p.length / 3;
  const boneIds = (test: (name: string) => boolean) => new Set(ctx.bones.map((b, i) => (test(b.name) ? i : -1)).filter((i) => i >= 0));
  const joint = (name: string) => centroid(p, ctx.bones.find((b) => b.name === name)!.head);
  // Vertex groups that include the joint-cube vertices are resolved by proximity for joints.
  const skinned = (v: number) => ctx.skinWeight[v * 4] > 0;

  if (d.muzzle > 0 && ctx.noseRegion.length) {
    let tip = ctx.noseRegion[0];
    for (const v of ctx.noseRegion) if (p[v * 3 + 2] > p[tip * 3 + 2] && Math.abs(p[v * 3]) < 0.01) tip = v;
    const c = [p[tip * 3], p[tip * 3 + 1] - 0.012, p[tip * 3 + 2]];
    for (let v = 0; v < n; v++) {
      const dx = p[v * 3] - c[0], dy = p[v * 3 + 1] - c[1], dz = p[v * 3 + 2] - c[2];
      const r = Math.hypot(dx * 1.2, dy, dz * 0.8);
      if (r > 0.082) continue;
      const f = smooth(1 - r / 0.082);
      p[v * 3 + 2] += 0.062 * d.muzzle * f;
      p[v * 3] -= dx * 0.18 * f * d.muzzle;
      p[v * 3 + 1] -= 0.008 * f * d.muzzle;
    }
  }

  if (d.earTip > 0 && ctx.earRegion.length) {
    for (const side of [1, -1]) {
      const ids = ctx.earRegion.filter((v) => p[v * 3] * side > 0.045);
      if (!ids.length) continue;
      const c = centroid(p, ids);
      const top = Math.max(...ids.map((v) => p[v * 3 + 1]));
      for (const v of ids) {
        const f = smooth((p[v * 3 + 1] - c[1]) / (top - c[1] || 1));
        const k = f * f * d.earTip;
        p[v * 3 + 1] += 0.028 * k;
        p[v * 3] += side * 0.018 * k;
        p[v * 3 + 2] -= 0.018 * k;
      }
    }
  }

  if (d.eyes !== 1) {
    for (const side of ["l", "r"] as const) {
      const c = centroid(p, ctx.eyes[side]);
      for (let v = 0; v < n; v++) {
        const dx = p[v * 3] - c[0], dy = p[v * 3 + 1] - c[1], dz = p[v * 3 + 2] - c[2];
        const r = Math.hypot(dx, dy, dz);
        if (r > 0.052) continue;
        const k = (d.eyes - 1) * smooth((0.052 - r) / 0.032);
        p[v * 3] += dx * k;
        p[v * 3 + 1] += dy * k;
        p[v * 3 + 2] += dz * k * 0.35;
      }
    }
  }

  const scaleAround = (bones: Set<number>, centre: number[], factor: number) => {
    for (let v = 0; v < n; v++) {
      if (!skinned(v)) continue;
      const w = weightOf(ctx, v, bones);
      if (w <= 0) continue;
      const k = (factor - 1) * w;
      for (let a = 0; a < 3; a++) p[v * 3 + a] += (p[v * 3 + a] - centre[a]) * k;
    }
  };

  for (const side of ["Left", "Right"]) {
    if (d.hands !== 1) scaleAround(boneIds((b) => b.startsWith(side + "Hand")), joint(side + "Hand"), d.hands);
    if (d.feet !== 1) scaleAround(boneIds((b) => b === side + "Foot" || b === side + "ToeBase"), joint(side + "Foot"), d.feet);
  }
  if (d.head !== 1) scaleAround(boneIds((b) => b === "Head"), joint("Head"), d.head);

  if (d.broad !== 1 || d.limbs !== 1) {
    const shoulder = Math.abs(joint("LeftArm")[0]);
    for (let v = 0; v < n; v++) {
      const x = p[v * 3], ax = Math.abs(x);
      // Torso widens; arms translate outwards so the hands keep their shape.
      const extra = Math.min(ax, shoulder) * (d.broad - 1) + Math.max(0, ax - shoulder) * (d.limbs - 1);
      p[v * 3] = x + Math.sign(x) * extra;
      p[v * 3 + 2] *= 1 + (d.broad - 1) * 0.5;
    }
  }

  if (d.legs !== 1) {
    const hip = joint("Hips")[1];
    for (let v = 0; v < n; v++) {
      const y = p[v * 3 + 1];
      p[v * 3 + 1] = y < hip ? hip + (y - hip) * d.legs : y;
    }
  }
}
