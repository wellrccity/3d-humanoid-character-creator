/** Procedural parts: rigid attachments (skinned to one bone) and physics-driven dynamic meshes. */
import * as THREE from "three";
import { Verlet, type Capsule } from "@/lib/physics";

export interface FrameContext {
  dt: number;
  time: number;
  /** Apparent wind from locomotion (m/s, character space, -z = backwards). */
  speed: number;
  pos: (bone: string) => THREE.Vector3;
  quat: (bone: string) => THREE.Quaternion;
  rest: (bone: string) => THREE.Vector3;
  capsules: Capsule[];
}

export interface Dynamic {
  object: THREE.Object3D;
  update: (ctx: FrameContext) => void;
}

/** Move a rest-space point along with a bone. */
export function follow(ctx: FrameContext, bone: string, p: THREE.Vector3, out = new THREE.Vector3()) {
  return out.copy(p).sub(ctx.rest(bone)).applyQuaternion(ctx.quat(bone)).add(ctx.pos(bone));
}

/** Give a geometry authored in rest space full weight on one bone so it uses the common skinned path. */
export function weightTo(geometry: THREE.BufferGeometry, bone: number) {
  const n = geometry.attributes.position.count;
  const index = new Uint16Array(n * 4);
  const weight = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    index[i * 4] = bone;
    weight[i * 4] = 1;
  }
  geometry.setAttribute("skinIndex", new THREE.BufferAttribute(index, 4));
  geometry.setAttribute("skinWeight", new THREE.BufferAttribute(weight, 4));
  geometry.setAttribute("aCorr", new THREE.BufferAttribute(new Float32Array(n * 4), 4));
  geometry.setAttribute("aZone", new THREE.BufferAttribute(new Float32Array(n * 2), 2));
  return geometry;
}

/** Tapered tube along a curve: horns, tusks, claws, tails. */
export function taperedTube(points: THREE.Vector3[], radius: (t: number) => number, segments = 24, radial = 10) {
  const geometry = new THREE.BufferGeometry();
  const position = new Float32Array((segments + 1) * (radial + 1) * 3);
  const uv = new Float32Array((segments + 1) * (radial + 1) * 2);
  const index: number[] = [];
  for (let i = 0; i <= segments; i++) {
    for (let j = 0; j <= radial; j++) {
      uv.set([j / radial, i / segments], (i * (radial + 1) + j) * 2);
      if (i < segments && j < radial) {
        const a = i * (radial + 1) + j, b = a + radial + 1;
        index.push(a, b, a + 1, b, b + 1, a + 1);
      }
    }
  }
  geometry.setAttribute("position", new THREE.BufferAttribute(position, 3));
  geometry.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  geometry.setIndex(index);
  writeTube(geometry, points, radius, segments, radial);
  return geometry;
}

export function writeTube(geometry: THREE.BufferGeometry, points: THREE.Vector3[], radius: (t: number) => number, segments = 24, radial = 10) {
  const curve = new THREE.CatmullRomCurve3(points);
  const frames = curve.computeFrenetFrames(segments, false);
  const position = geometry.attributes.position as THREE.BufferAttribute;
  const p = new THREE.Vector3();
  for (let i = 0; i <= segments; i++) {
    curve.getPointAt(i / segments, p);
    const r = radius(i / segments);
    for (let j = 0; j <= radial; j++) {
      const a = (j / radial) * Math.PI * 2;
      const n = frames.normals[i], b = frames.binormals[i];
      position.setXYZ(i * (radial + 1) + j, p.x + (n.x * Math.cos(a) + b.x * Math.sin(a)) * r, p.y + (n.y * Math.cos(a) + b.y * Math.sin(a)) * r, p.z + (n.z * Math.cos(a) + b.z * Math.sin(a)) * r);
    }
  }
  position.needsUpdate = true;
  geometry.computeVertexNormals();
}

/** Flat-ish pointed animal ear: cone squashed in depth, curved backwards. */
export function earGeometry(width: number, height: number, round: number) {
  const g = new THREE.SphereGeometry(1, 18, 14);
  const p = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const t = (y + 1) / 2;
    const taper = THREE.MathUtils.lerp(Math.max(0, 1 - Math.pow(t, 1.25)) * Math.min(1, 0.75 + t * 2), Math.sqrt(Math.max(0, 1 - y * y)), round);
    const len = Math.hypot(x, z) || 1;
    const depth = z > 0 ? 0.08 : 0.32; // hollow front
    p.setXYZ(i, (x / len) * taper * width * 0.5, t * height, (z / len) * taper * width * depth - t * t * height * 0.12);
  }
  g.computeVertexNormals();
  return g;
}

let strandTexture: THREE.Texture | null = null;
/** Semi-transparent strand texture used by procedural hair cards. */
export function strands(): THREE.Texture {
  if (strandTexture) return strandTexture;
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 512;
  const g = canvas.getContext("2d")!;
  let seed = 7;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 90; i++) {
    const x = 8 + rand() * 112;
    const length = 300 + rand() * 212;
    const shade = 150 + Math.floor(rand() * 105);
    g.strokeStyle = `rgb(${shade},${shade},${shade})`;
    g.lineWidth = 1 + rand() * 2.6;
    g.beginPath();
    g.moveTo(x, 0);
    g.bezierCurveTo(x + rand() * 14 - 7, length * 0.33, x + rand() * 18 - 9, length * 0.66, 64 + (x - 64) * 0.55, length);
    g.stroke();
  }
  strandTexture = new THREE.CanvasTexture(canvas);
  strandTexture.colorSpace = THREE.SRGBColorSpace;
  strandTexture.flipY = false;
  strandTexture.anisotropy = 8;
  return strandTexture;
}

export interface Guide {
  root: THREE.Vector3;
  normal: THREE.Vector3;
}

/** Ellipsoid approximating the cranium; styled strands are kept just outside it. */
export interface Skull {
  centre: THREE.Vector3;
  radii: THREE.Vector3;
}

/** Hair cards generated from scalp guides; each guide is a damped-spring chain. */
export function hairCards(guides: Guide[], options: { length: number; curl: number; width: number; stiffness: number; bone?: string; skull?: Skull }, material: THREE.Material): Dynamic {
  const POINTS = 7;
  const bone = options.bone ?? "Head";
  const styled: THREE.Vector3[] = [];
  const down = new THREE.Vector3(0, -1, 0);
  const skull = options.skull;
  guides.forEach((guide, g) => {
    let p = guide.root.clone();
    // Flow along the scalp: front strands part sideways and sweep back, the rest fall down.
    const flow = guide.normal.clone().multiplyScalar(0.15);
    if (skull) {
      const side = Math.sign(guide.root.x || 1);
      const frontness = THREE.MathUtils.clamp((guide.root.z - skull.centre.z) / skull.radii.z, 0, 1);
      flow.add(new THREE.Vector3(side * (0.35 + frontness * 0.7), -0.25, -0.25 - frontness * 0.8));
    } else flow.addScaledVector(guide.normal, 0.8);
    const step = (options.length * (0.85 + ((g * 37) % 100) / 330)) / (POINTS - 1);
    const layer = 1.035 + ((g * 53) % 100) / 1400;
    for (let i = 0; i < POINTS; i++) {
      styled.push(p.clone());
      const t = (i + 1) / POINTS;
      const d = flow.clone().normalize().lerp(down, Math.min(1, t * 1.25)).normalize();
      const phase = i * 2.3 + g * 1.7;
      d.x += Math.sin(phase) * options.curl * 0.75;
      d.z += Math.cos(phase) * options.curl * 0.75;
      p = p.clone().addScaledVector(d.normalize(), step);
      if (!skull) continue;
      const local = p.clone().sub(skull.centre).divide(skull.radii);
      if (local.length() < layer && p.y > skull.centre.y - skull.radii.y * 0.6) p = local.setLength(layer).multiply(skull.radii).add(skull.centre);
      // Keep the face clear.
      const faceHalf = skull.radii.x * 0.92;
      if (p.z > skull.centre.z + skull.radii.z * 0.25 && p.y < skull.centre.y + skull.radii.y * 0.55 && Math.abs(p.x) < faceHalf) {
        p.x = Math.sign(guide.root.x || 1) * faceHalf;
        p.z -= step * 0.5;
      }
    }
  });
  const flat = styled.flatMap((v) => v.toArray());
  const sim = new Verlet(flat);
  for (let g = 0; g < guides.length; g++) {
    for (let i = 0; i < POINTS - 1; i++) sim.link(g * POINTS + i, g * POINTS + i + 1);
    for (let i = 0; i < POINTS - 2; i++) sim.link(g * POINTS + i, g * POINTS + i + 2, 0.3);
  }

  const count = guides.length * POINTS * 2;
  const position = new Float32Array(count * 3);
  const uv = new Float32Array(count * 2);
  const index: number[] = [];
  for (let g = 0; g < guides.length; g++) {
    for (let i = 0; i < POINTS; i++) {
      const v = (g * POINTS + i) * 2;
      uv.set([0, i / (POINTS - 1), 1, i / (POINTS - 1)], v * 2);
      if (i < POINTS - 1) index.push(v, v + 2, v + 1, v + 1, v + 2, v + 3);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(position, 3));
  geometry.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  geometry.setIndex(index);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.castShadow = true;

  let started = false;
  const tmp = new THREE.Vector3(), side = new THREE.Vector3(), tangent = new THREE.Vector3(), out = new THREE.Vector3();
  return {
    object: mesh,
    update(ctx) {
      for (let g = 0; g < guides.length; g++) {
        for (let i = 0; i < POINTS; i++) {
          const k = g * POINTS + i;
          follow(ctx, bone, styled[k], tmp);
          if (i === 0 || !started) {
            if (i === 0) sim.pin(k, tmp.x, tmp.y, tmp.z);
            else {
              sim.pos.set(tmp.toArray(), k * 3);
              sim.prev.set(tmp.toArray(), k * 3);
            }
          } else {
            sim.prev[k * 3 + 2] += ctx.speed * ctx.dt * ctx.dt * 1.4 * (i / POINTS); // wind
            sim.attract(k, tmp.x, tmp.y, tmp.z, options.stiffness * (1 - i / (POINTS + 1.5)));
          }
        }
      }
      started = true;
      sim.step(ctx.dt, ctx.capsules.slice(0, 2), -6, 0.9, 2);
      const head = ctx.pos(bone);
      for (let g = 0; g < guides.length; g++) {
        for (let i = 0; i < POINTS; i++) {
          const k = g * POINTS + i;
          const a = Math.max(0, i - 1) + g * POINTS, b = Math.min(POINTS - 1, i + 1) + g * POINTS;
          tangent.fromArray(sim.pos, b * 3).sub(tmp.fromArray(sim.pos, a * 3));
          tmp.fromArray(sim.pos, k * 3);
          out.copy(tmp).sub(head);
          out.y *= 0.3;
          side.crossVectors(tangent, out).normalize().multiplyScalar(options.width * 0.5 * (1 - (i / POINTS) * 0.55));
          position.set([tmp.x - side.x, tmp.y - side.y, tmp.z - side.z, tmp.x + side.x, tmp.y + side.y, tmp.z + side.z], k * 6);
        }
      }
      geometry.attributes.position.needsUpdate = true;
      geometry.computeVertexNormals();
    },
  };
}

/** Grid cloth (cape = open sheet, skirt = closed ring) pinned on its first row. */
export function clothSheet(
  rest: THREE.Vector3[][],
  pinBone: (column: number) => string,
  closed: boolean,
  material: THREE.Material,
  capsuleSet: (ctx: FrameContext) => Capsule[],
  stiffness = 0.02,
): Dynamic {
  const rows = rest.length, cols = rest[0].length;
  const sim = new Verlet(rest.flat().flatMap((v) => v.toArray()));
  const at = (r: number, c: number) => r * cols + ((c + cols) % cols);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const wrap = closed || c < cols - 1;
      if (wrap) sim.link(at(r, c), at(r, c + 1), r ? 0.9 : 1);
      if (r < rows - 1) sim.link(at(r, c), at(r + 1, c));
      if (r < rows - 1 && wrap) {
        sim.link(at(r, c), at(r + 1, c + 1), 0.4);
        sim.link(at(r, c + 1), at(r + 1, c), 0.4);
      }
      if (r < rows - 2) sim.link(at(r, c), at(r + 2, c), 0.15);
    }
  }
  const uv: number[] = [], index: number[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      uv.push(c / (cols - 1), r / (rows - 1));
      if (r < rows - 1 && (closed || c < cols - 1)) index.push(at(r, c), at(r + 1, c), at(r, c + 1), at(r, c + 1), at(r + 1, c), at(r + 1, c + 1));
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(sim.pos, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(index);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.castShadow = true;
  let started = false;
  const tmp = new THREE.Vector3();
  return {
    object: mesh,
    update(ctx) {
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const k = at(r, c);
          follow(ctx, r === 0 ? pinBone(c) : "Hips", rest[r][c], tmp);
          if (r === 0) sim.pin(k, tmp.x, tmp.y, tmp.z);
          else if (!started) {
            follow(ctx, pinBone(c), rest[r][c], tmp);
            sim.pos.set(tmp.toArray(), k * 3);
            sim.prev.set(tmp.toArray(), k * 3);
          } else {
            sim.prev[k * 3 + 2] += ctx.speed * ctx.dt * ctx.dt * 0.45;
            if (closed) sim.attract(k, tmp.x, tmp.y, tmp.z, stiffness);
          }
        }
      }
      started = true;
      const capsules = capsuleSet(ctx);
      sim.step(ctx.dt / 2, capsules, -7, 0.95, 3);
      sim.step(ctx.dt / 2, capsules, -7, 0.95, 3);
      geometry.attributes.position.needsUpdate = true;
      geometry.computeVertexNormals();
    },
  };
}

/** Animal / dragon tail: spring chain from the hips rendered as a tapered tube. */
export function tail(options: { length: number; radius: (t: number) => number; lift: number }, material: THREE.Material): Dynamic {
  const N = 9;
  const rest: THREE.Vector3[] = [];
  const state = new Verlet(new Float32Array(N * 3));
  const points = Array.from({ length: N }, () => new THREE.Vector3());
  const geometry = taperedTube(points.map((_, i) => new THREE.Vector3(0, 0, -i * 0.1)), options.radius, 28, 10);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.castShadow = true;
  for (let i = 0; i < N - 1; i++) {
    state.pos[(i + 1) * 3 + 2] = -(i + 1) * (options.length / (N - 1));
  }
  for (let i = 0; i < N - 1; i++) state.link(i, i + 1);
  let started = false;
  return {
    object: mesh,
    update(ctx) {
      if (!rest.length) {
        const start = ctx.rest("Hips").clone().add(new THREE.Vector3(0, 0.0, -0.09));
        for (let i = 0; i < N; i++) {
          const t = i / (N - 1);
          rest.push(start.clone().add(new THREE.Vector3(0, -Math.sin(t * Math.PI * 0.8) * options.length * 0.3 + t * t * options.lift, -t * options.length * 0.85)));
        }
      }
      const tmp = new THREE.Vector3();
      for (let i = 0; i < N; i++) {
        follow(ctx, "Hips", rest[i], tmp);
        tmp.x += Math.sin(ctx.time * 2.2 - i * 0.6) * 0.012 * i;
        if (i === 0) state.pin(0, tmp.x, tmp.y, tmp.z);
        else if (!started) {
          state.pos.set(tmp.toArray(), i * 3);
          state.prev.set(tmp.toArray(), i * 3);
        } else state.attract(i, tmp.x, tmp.y, tmp.z, 0.16 * (1 - i / (N + 2)));
      }
      started = true;
      state.step(ctx.dt, ctx.capsules, -2.5, 0.88, 4, 0.04);
      points.forEach((p, i) => p.fromArray(state.pos, i * 3));
      writeTube(geometry, points, options.radius, 28, 10);
    },
  };
}

export function wings(material: THREE.Material, bone: THREE.Material, scale = 1): Dynamic {
  const group = new THREE.Group();
  const sides = [1, -1].map((side) => {
    const wing = new THREE.Group();
    const tips = [[0.34, 0.34], [0.95, 0.42], [0.86, -0.08], [0.6, -0.34], [0.3, -0.46], [0.02, -0.3]];
    const shape = new THREE.Shape();
    shape.moveTo(0, 0);
    shape.lineTo(tips[0][0], tips[0][1]);
    shape.lineTo(tips[1][0], tips[1][1]);
    for (let i = 2; i < tips.length; i++) shape.quadraticCurveTo((tips[i - 1][0] + tips[i][0]) / 2 - 0.02, (tips[i - 1][1] + tips[i][1]) / 2 + 0.12, tips[i][0], tips[i][1]);
    shape.lineTo(0, -0.08);
    const membrane = new THREE.Mesh(new THREE.ShapeGeometry(shape, 12), material);
    membrane.castShadow = true;
    wing.add(membrane);
    const v = (p: number[]) => new THREE.Vector3(p[0], p[1], 0);
    for (const [from, to, r] of [[[0, 0], tips[0], 0.028], [tips[0], tips[1], 0.02], [tips[0], tips[2], 0.012], [tips[0], tips[3], 0.012], [tips[0], tips[4], 0.012]] as [number[], number[], number][]) {
      wing.add(new THREE.Mesh(taperedTube([v(from), v(from).lerp(v(to), 0.5), v(to)], (t) => r * (1 - t * 0.7), 8, 6), bone));
    }
    wing.scale.set(side * scale, scale, scale);
    group.add(wing);
    return { wing, side };
  });
  return {
    object: group,
    update(ctx) {
      const anchor = follow(ctx, "Spine2", ctx.rest("Spine2").clone().add(new THREE.Vector3(0, 0.05, -0.12)));
      group.position.copy(anchor);
      group.quaternion.copy(ctx.quat("Spine2"));
      const flap = Math.sin(ctx.time * (2.2 + ctx.speed)) * 0.22;
      for (const { wing, side } of sides) wing.rotation.y = side * (0.45 + flap);
    },
  };
}

/** Centaur lower body: horse barrel and four jointed legs driven by the gait speed. */
export function horseBody(coat: THREE.Material, hoof: THREE.Material, hipHeight: number): Dynamic {
  const group = new THREE.Group();
  const add = (geometry: THREE.BufferGeometry, material: THREE.Material, parent: THREE.Object3D, x = 0, y = 0, z = 0) => {
    const m = new THREE.Mesh(geometry, material);
    m.position.set(x, y, z);
    m.castShadow = true;
    parent.add(m);
    return m;
  };
  const h = hipHeight;
  const barrel = add(new THREE.CapsuleGeometry(0.21, 0.62, 10, 24), coat, group, 0, h - 0.09, -0.38);
  barrel.rotation.x = Math.PI / 2;
  add(new THREE.SphereGeometry(0.205, 24, 18), coat, group, 0, h - 0.05, -0.03).scale.set(0.95, 1.05, 1);
  add(new THREE.SphereGeometry(0.235, 24, 18), coat, group, 0, h - 0.07, -0.68);
  add(taperedTube([new THREE.Vector3(0, h, -0.86), new THREE.Vector3(0, h - 0.12, -1.02), new THREE.Vector3(0, h - 0.48, -1.04)], (t) => 0.06 * (1 - t * 0.8) + Math.sin(t * Math.PI) * 0.035), hoof, group);
  const legs: { upper: THREE.Group; lower: THREE.Group; phase: number; back: boolean }[] = [];
  const upperLen = (h - 0.14) * 0.52, lowerLen = (h - 0.14) * 0.48;
  [[0.13, -0.04, 0, false], [-0.13, -0.04, Math.PI, false], [0.14, -0.72, Math.PI, true], [-0.14, -0.72, 0, true]].forEach(([x, z, phase, back]) => {
    const upper = new THREE.Group();
    upper.position.set(x as number, h - 0.14, z as number);
    add(taperedTube([new THREE.Vector3(0, 0.08, 0), new THREE.Vector3(0, -upperLen * 0.5, 0), new THREE.Vector3(0, -upperLen, 0)], (t) => 0.105 - t * 0.06), coat, upper);
    const lower = new THREE.Group();
    lower.position.y = -upperLen;
    add(new THREE.SphereGeometry(0.048, 12, 10), coat, lower);
    add(new THREE.CylinderGeometry(0.043, 0.035, lowerLen - 0.07, 12), coat, lower, 0, -(lowerLen - 0.07) / 2, 0);
    add(new THREE.CylinderGeometry(0.045, 0.065, 0.075, 14), hoof, lower, 0, -lowerLen + 0.035, 0);
    upper.add(lower);
    group.add(upper);
    legs.push({ upper, lower, phase: phase as number, back: back as boolean });
  });
  let gait = 0;
  return {
    object: group,
    update(ctx) {
      const hips = ctx.pos("Hips");
      group.position.set(hips.x, hips.y - h, hips.z);
      gait += ctx.dt * Math.min(ctx.speed, 3) * 4.6;
      const amp = Math.min(1, ctx.speed / 1.1);
      for (const leg of legs) {
        const swing = Math.sin(gait + leg.phase);
        leg.upper.rotation.x = swing * 0.42 * amp + (leg.back ? 0.12 : -0.05);
        const bend = Math.max(0, Math.cos(gait + leg.phase)) * 0.9 * amp;
        leg.lower.rotation.x = leg.back ? -0.12 - bend * 0.6 : 0.05 + bend;
      }
    },
  };
}

/** Naga lower body: undulating serpent tail replacing the legs. */
export function snakeBody(material: THREE.Material, hipHeight: number, girth: number): Dynamic {
  const N = 14;
  const points = Array.from({ length: N }, (_, i) => new THREE.Vector3(0, hipHeight - i * 0.1, 0));
  const radius = (t: number) => girth * (t < 0.3 ? 1 + Math.sin((t / 0.3) * Math.PI) * 0.12 : 1 - Math.pow((t - 0.3) / 0.7, 1.3) * 0.94);
  const geometry = taperedTube(points, radius, 90, 22);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.castShadow = true;
  mesh.frustumCulled = false;
  let wave = 0;
  return {
    object: mesh,
    update(ctx) {
      wave += ctx.dt * (1 + ctx.speed * 3);
      const hips = ctx.pos("Hips");
      points[0].copy(hips).add(new THREE.Vector3(0, 0.07, -0.005));
      points[1].copy(hips).add(new THREE.Vector3(0, -0.15, 0));
      points[2].set(hips.x, Math.max(girth, hips.y * 0.45), hips.z + 0.04);
      points[3].set(hips.x, girth * 0.95, hips.z - 0.1);
      for (let i = 4; i < N; i++) {
        const t = (i - 3) / (N - 4);
        points[i].set(Math.sin(t * 7 - wave * 2) * 0.28 * Math.min(1, t * 2), girth * (1 - t * 0.85), hips.z - 0.1 - t * 1.45);
      }
      writeTube(geometry, points, radius, 90, 22);
    },
  };
}
