/**
 * Animation core: motion-bricks (Unitree G1, 34 joints) → humanoid retargeting,
 * pose solving for the 52-bone mixamo rig, loop extraction, procedural actions
 * and text commands. Pure functions (three.js is used only for maths).
 */
import { Euler, Matrix4, Quaternion, Vector3 } from "three";

export type V3 = [number, number, number];
export type Q = [number, number, number, number];
export const LIMBS = [
  "LeftArm", "LeftForeArm", "LeftHand", "RightArm", "RightForeArm", "RightHand",
  "LeftUpLeg", "LeftLeg", "RightUpLeg", "RightLeg",
] as const;
export type Limb = (typeof LIMBS)[number];

export interface Pose {
  hips: Q;
  chest: Q;
  head: Q;
  dirs: Record<Limb, V3>;
  feet: { LeftFoot: Q; RightFoot: Q };
  /** Root travel (x, z) as a multiple of standing hip height. */
  travel: [number, number];
  lift: number;
  curl: number;
}

export interface MotionClip {
  fps: number;
  frames: number;
  joints: string[];
  positions: number[];
}

const G1_STAND = 0.781;
const G1_FOOT_REST = new Vector3(0, -0.3, 0.95).normalize();
const UP = new Vector3(0, 1, 0);

function basisQuat(right: Vector3, up: Vector3): Quaternion {
  const y = up.clone().normalize();
  const z = right.clone().cross(y).normalize();
  const x = y.clone().cross(z);
  return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, y, z));
}

const toQ = (q: Quaternion): Q => [q.x, q.y, q.z, q.w];
export const fromQ = (q: Q) => new Quaternion(q[0], q[1], q[2], q[3]);
const toV = (v: Vector3): V3 => [v.x, v.y, v.z];

/** Convert one G1 frame (global joint positions) into a humanoid pose. */
export function retargetFrame(clip: MotionClip, frame: number): Pose {
  const J = clip.joints.length;
  const get = (name: string, f = frame) => {
    const j = clip.joints.indexOf(name + "_skel") >= 0 ? clip.joints.indexOf(name + "_skel") : clip.joints.indexOf(name);
    if (j < 0) throw new Error(`motion clip lacks joint ${name}`);
    const o = (f * J + j) * 3;
    return new Vector3(clip.positions[o], clip.positions[o + 1], clip.positions[o + 2]);
  };
  const dir = (a: string, b: string) => get(b).sub(get(a)).normalize();
  const pelvis = get("pelvis");
  const shoulders = get("left_shoulder_roll").add(get("right_shoulder_roll")).multiplyScalar(0.5);
  const torsoUp = shoulders.clone().sub(pelvis).normalize();
  const hipRight = get("left_hip_pitch").sub(get("right_hip_pitch"));
  const hips = basisQuat(hipRight, torsoUp.clone().lerp(UP, 0.35));
  const chest = basisQuat(get("left_shoulder_roll").sub(get("right_shoulder_roll")), torsoUp);
  const yaw = new Euler().setFromQuaternion(chest, "YXZ").y;
  const head = chest.clone().slerp(new Quaternion().setFromAxisAngle(UP, yaw), 0.6);
  const dirs = {} as Record<Limb, V3>;
  const foot = {} as Pose["feet"];
  for (const [side, s] of [["Left", "left"], ["Right", "right"]] as const) {
    dirs[`${side}Arm`] = toV(dir(`${s}_shoulder_roll`, `${s}_elbow`));
    dirs[`${side}ForeArm`] = toV(dir(`${s}_elbow`, `${s}_wrist_pitch`));
    dirs[`${side}Hand`] = toV(dir(`${s}_wrist_yaw`, `${s}_hand_roll`));
    dirs[`${side}UpLeg`] = toV(dir(`${s}_hip_roll`, `${s}_knee`));
    dirs[`${side}Leg`] = toV(dir(`${s}_knee`, `${s}_ankle_pitch`));
    const toe = get(`${s}_toe_base`).sub(get(`${s}_ankle_roll`)).normalize();
    foot[`${side}Foot`] = toQ(new Quaternion().setFromUnitVectors(G1_FOOT_REST, toe));
  }
  const origin = get("pelvis", 0);
  return {
    hips: toQ(hips), chest: toQ(chest), head: toQ(head), dirs, feet: foot,
    travel: [(pelvis.x - origin.x) / G1_STAND, (pelvis.z - origin.z) / G1_STAND],
    lift: 0, curl: 0.25,
  };
}

export function blendPose(a: Pose, b: Pose, t: number): Pose {
  if (t <= 0) return a;
  if (t >= 1) return b;
  const q = (x: Q, y: Q) => toQ(fromQ(x).slerp(fromQ(y), t));
  const v = (x: V3, y: V3) => toV(new Vector3(...x).lerp(new Vector3(...y), t).normalize());
  const n = (x: number, y: number) => x + (y - x) * t;
  return {
    hips: q(a.hips, b.hips), chest: q(a.chest, b.chest), head: q(a.head, b.head),
    dirs: Object.fromEntries(LIMBS.map((l) => [l, v(a.dirs[l], b.dirs[l])])) as Pose["dirs"],
    feet: { LeftFoot: q(a.feet.LeftFoot, b.feet.LeftFoot), RightFoot: q(a.feet.RightFoot, b.feet.RightFoot) },
    travel: [n(a.travel[0], b.travel[0]), n(a.travel[1], b.travel[1])],
    lift: n(a.lift, b.lift), curl: n(a.curl, b.curl),
  };
}

/** Find the most seamless [start, end) window of a generated clip (pelvis-relative pose + velocity match). */
export function findLoop(clip: MotionClip, minLength = 30, skip = 30): [number, number] {
  const J = clip.joints.length;
  const last = clip.frames - 2;
  if (last - skip <= minLength) return [0, clip.frames];
  const cost = (a: number, b: number) => {
    let sum = 0;
    for (let j = 1; j < J; j++) {
      for (let k = 0; k < 3; k++) {
        const rel = (f: number) => clip.positions[(f * J + j) * 3 + k] - clip.positions[f * J * 3 + k];
        const d = rel(a) - rel(b);
        const dv = rel(a + 1) - rel(a) - (rel(b + 1) - rel(b));
        sum += d * d + dv * dv * 40;
      }
    }
    return sum;
  };
  let best: [number, number] = [skip, last];
  let bestCost = Infinity;
  for (let s = skip; s < last - minLength; s += 2) {
    for (let e = s + minLength; e <= last; e++) {
      // Slightly favour long loops: short ones look repetitive.
      const c = cost(s, e) * (1 + 12 / (e - s));
      if (c < bestCost) {
        bestCost = c;
        best = [s, e];
      }
    }
  }
  return best;
}

export interface Looped {
  fps: number;
  poses: Pose[];
  /** Travel accumulated over one loop (hip heights). */
  stride: [number, number];
}

export function buildLoop(clip: MotionClip): Looped {
  const [start, end] = findLoop(clip);
  const poses: Pose[] = [];
  for (let f = start; f < end; f++) poses.push(retargetFrame(clip, f));
  const endPose = retargetFrame(clip, Math.min(end, clip.frames - 1));
  const stride: [number, number] = [endPose.travel[0] - poses[0].travel[0], endPose.travel[1] - poses[0].travel[1]];
  // Cross-fade the tail towards the frames preceding the loop start to hide the seam.
  const blend = Math.min(8, start, poses.length);
  for (let i = 0; i < blend; i++) {
    const at = poses.length - blend + i;
    const lead = retargetFrame(clip, start - blend + i);
    lead.travel = poses[at].travel;
    poses[at] = blendPose(poses[at], lead, (i + 1) / (blend + 1));
  }
  return { fps: clip.fps, poses, stride };
}

export function sampleLoop(loop: Looped, time: number): Pose {
  const n = loop.poses.length;
  const x = (((time * loop.fps) % n) + n) % n;
  const i = Math.floor(x);
  const cycles = Math.floor((time * loop.fps) / n);
  const next = loop.poses[(i + 1) % n];
  const wrapped = i + 1 >= n;
  const b = wrapped ? { ...next, travel: [next.travel[0] + loop.stride[0], next.travel[1] + loop.stride[1]] as [number, number] } : next;
  const pose = blendPose(loop.poses[i], b, x - i);
  return { ...pose, travel: [pose.travel[0] + cycles * loop.stride[0], pose.travel[1] + cycles * loop.stride[1]] };
}

// ------------------------------------------------------------------ procedural actions
const unit = (x: number, y: number, z: number): V3 => toV(new Vector3(x, y, z).normalize());
const rot = (x: number, y = 0, z = 0): Q => toQ(new Quaternion().setFromEuler(new Euler(x, y, z)));

export function standingPose(t = 0): Pose {
  const breathe = Math.sin(t * 1.7) * 0.015;
  return {
    hips: rot(0), chest: rot(breathe), head: rot(-breathe * 0.5, Math.sin(t * 0.37) * 0.08),
    dirs: {
      LeftArm: unit(0.24, -1, 0), LeftForeArm: unit(0.12, -1, 0.14), LeftHand: unit(0.08, -1, 0.14),
      RightArm: unit(-0.24, -1, 0), RightForeArm: unit(-0.12, -1, 0.14), RightHand: unit(-0.08, -1, 0.14),
      LeftUpLeg: unit(0.035, -1, 0), LeftLeg: unit(0.02, -1, -0.02),
      RightUpLeg: unit(-0.035, -1, 0), RightLeg: unit(-0.02, -1, -0.02),
    },
    feet: { LeftFoot: rot(0, 0.1), RightFoot: rot(0, -0.1) },
    travel: [0, 0], lift: 0, curl: 0.25,
  };
}

/** Right-arm wave layered on top of any pose. */
export function waveOverlay(base: Pose, t: number): Pose {
  const s = Math.sin(t * 7);
  return {
    ...base,
    dirs: {
      ...base.dirs,
      RightArm: unit(-1, 0.08, 0.15),
      RightForeArm: unit(-0.15 - s * 0.5, 1, 0.12),
      RightHand: unit(-0.1 - s * 0.75, 1, 0.1),
    },
    head: rot(0, -0.12, 0.08),
    curl: 0.05,
  };
}

export const PROCEDURAL: Record<string, (t: number) => Pose> = {
  tpose: () => ({
    ...standingPose(),
    head: rot(0), chest: rot(0),
    dirs: {
      LeftArm: [1, 0, 0], LeftForeArm: [1, 0, 0], LeftHand: [1, 0, 0], RightArm: [-1, 0, 0], RightForeArm: [-1, 0, 0], RightHand: [-1, 0, 0],
      LeftUpLeg: [0, -1, 0], LeftLeg: [0, -1, 0], RightUpLeg: [0, -1, 0], RightLeg: [0, -1, 0],
    },
    feet: { LeftFoot: rot(0), RightFoot: rot(0) }, curl: 0,
  }),
  stand: (t) => standingPose(t),
  wave: (t) => waveOverlay(standingPose(t), t),
  sit: (t) => {
    const p = standingPose(t);
    p.chest = rot(0.08 + Math.sin(t * 1.5) * 0.012);
    Object.assign(p.dirs, {
      LeftUpLeg: unit(0.12, -0.05, 1), RightUpLeg: unit(-0.12, -0.05, 1),
      LeftLeg: unit(0.02, -1, 0.02), RightLeg: unit(-0.02, -1, 0.02),
      LeftArm: unit(0.18, -1, 0.15), RightArm: unit(-0.18, -1, 0.15),
      LeftForeArm: unit(-0.05, -0.35, 1), RightForeArm: unit(0.05, -0.35, 1),
      LeftHand: unit(-0.05, -0.2, 1), RightHand: unit(0.05, -0.2, 1),
    });
    return p;
  },
  jump: (t) => {
    const phase = (t % 1.6) / 1.6;
    const crouch = phase < 0.3 ? Math.sin((phase / 0.3) * Math.PI * 0.5) : phase < 0.42 ? 1 - (phase - 0.3) / 0.12 : phase > 0.8 ? Math.sin(((phase - 0.8) / 0.2) * Math.PI) * 0.6 : 0;
    const air = phase >= 0.4 && phase <= 0.8 ? Math.sin(((phase - 0.4) / 0.4) * Math.PI) : 0;
    const p = standingPose(t);
    p.chest = rot(crouch * 0.45);
    p.lift = air * 0.45;
    const swing = air * 2 - crouch * 0.7;
    Object.assign(p.dirs, {
      LeftUpLeg: unit(0.08, -1, crouch * 1.1), RightUpLeg: unit(-0.08, -1, crouch * 1.1),
      LeftLeg: unit(0, -1, -crouch * 1.0 - air * 0.3), RightLeg: unit(0, -1, -crouch * 1.0 - air * 0.3),
      LeftArm: unit(0.4, -1 + Math.max(0, swing) * 1.3, Math.min(0, swing) + air * 0.3),
      RightArm: unit(-0.4, -1 + Math.max(0, swing) * 1.3, Math.min(0, swing) + air * 0.3),
      LeftForeArm: unit(0.15, -1 + air * 2, 0.3), RightForeArm: unit(-0.15, -1 + air * 2, 0.3),
    });
    return p;
  },
  bow: (t) => {
    const k = Math.max(0, Math.sin((t % 3) / 3 * Math.PI * 2));
    const p = standingPose(t);
    p.chest = rot(k * 0.85);
    p.head = rot(k * 0.7);
    return p;
  },
  cheer: (t) => {
    const s = Math.sin(t * 9);
    const p = standingPose(t);
    p.head = rot(-0.2);
    Object.assign(p.dirs, {
      LeftArm: unit(0.6, 0.7 + s * 0.2, 0), RightArm: unit(-0.6, 0.7 + s * 0.2, 0),
      LeftForeArm: unit(0.1, 1, s * 0.2), RightForeArm: unit(-0.1, 1, s * 0.2),
      LeftHand: [0, 1, 0], RightHand: [0, 1, 0],
    });
    p.curl = 1;
    return p;
  },
};

// ------------------------------------------------------------------ actions & text commands
export interface ActionSpec {
  label: string;
  clip?: string;
  style?: string;
  speed?: number;
  procedural?: string;
}

export const ACTIONS: Record<string, ActionSpec> = {
  idle: { label: "Parado", clip: "idle", style: "idle", speed: 0 },
  walk: { label: "Andar", clip: "walk", style: "walk" },
  run: { label: "Correr", clip: "run", style: "walk", speed: 2.8 },
  slow_walk: { label: "Caminhar devagar", clip: "slow_walk", style: "slow_walk" },
  stealth_walk: { label: "Furtivo", clip: "stealth_walk", style: "stealth_walk" },
  injured_walk: { label: "Ferido", clip: "injured_walk", style: "injured_walk" },
  walk_zombie: { label: "Zumbi", clip: "walk_zombie", style: "walk_zombie" },
  walk_happy_dance: { label: "Dançar", clip: "walk_happy_dance", style: "walk_happy_dance" },
  walk_boxing: { label: "Boxe", clip: "walk_boxing", style: "walk_boxing" },
  walk_scared: { label: "Assustado", clip: "walk_scared", style: "walk_scared" },
  walk_gun: { label: "Armado", clip: "walk_gun", style: "walk_gun" },
  hand_crawling: { label: "Engatinhar", clip: "hand_crawling", style: "hand_crawling" },
  elbow_crawling: { label: "Rastejar", clip: "elbow_crawling", style: "elbow_crawling" },
  wave: { label: "Acenar", procedural: "wave" },
  sit: { label: "Sentar", procedural: "sit" },
  jump: { label: "Pular", procedural: "jump" },
  bow: { label: "Reverência", procedural: "bow" },
  cheer: { label: "Comemorar", procedural: "cheer" },
  tpose: { label: "Pose T", procedural: "tpose" },
};

const KEYWORDS: [RegExp, string][] = [
  [/\bengatinh|\bcrawl/, "hand_crawling"], [/\brastej/, "elbow_crawling"], [/\bcorr|\brun|\bsprint/, "run"],
  [/\bfurtiv|\bsorrateir|\bstealth|\besgueir/, "stealth_walk"], [/\bferid|\bmanc|\binjur|\blimp/, "injured_walk"],
  [/\bzumbi|\bzombie/, "walk_zombie"], [/\bdan[cç]|\bdanc/, "walk_happy_dance"], [/\bbox|\blut|\bsoc(o|ando)|\bfight/, "walk_boxing"],
  [/\bassust|\bmedo|\bscared/, "walk_scared"], [/\barmad|\barma\b|\brifle|\bgun/, "walk_gun"], [/\bsent|\bsit/, "sit"],
  [/\bpul(a|o|e)|\bsalt|\bjump/, "jump"], [/\breverenc|\bcurvar|\bbow/, "bow"], [/\bcomemor|\bcelebr|\bvibr|\bcheer/, "cheer"],
  [/\bt-?pose|pose t\b/, "tpose"], [/\bdevagar|\blent|\bslow|\bpasse(ia|and|ar)/, "slow_walk"],
  [/\band(a|e|o)|\bcaminh|\bwalk/, "walk"], [/\bparad|\bidle|\bquiet|\bdescans|\besper/, "idle"],
];

export interface Command {
  action: string;
  wave: boolean;
  speed: number;
}

/** Interpret a free-text request such as "personagem andando rápido e acenando". */
export function parseCommand(text: string): Command | null {
  const t = text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const wave = /\bacen|\bwav(e|ing)|\btchau|\bcumpriment|\boi\b/.test(t);
  let action = KEYWORDS.find(([re]) => re.test(t))?.[1];
  if (!action) {
    if (!wave) return null;
    action = "wave";
  }
  const speed = /muito rapid|very fast/.test(t) ? 1.6 : /rapid|fast|depressa/.test(t) ? 1.3 : /muito (devagar|lent)/.test(t) ? 0.6 : 1;
  return { action, wave: wave && action !== "wave", speed };
}

// ------------------------------------------------------------------ rig solver
export interface Rig {
  names: string[];
  parents: number[];
  rest: V3[];
}

const CHILD: Record<string, string> = {
  LeftArm: "LeftForeArm", LeftForeArm: "LeftHand", LeftHand: "LeftHandMiddle1",
  RightArm: "RightForeArm", RightForeArm: "RightHand", RightHand: "RightHandMiddle1",
  LeftUpLeg: "LeftLeg", LeftLeg: "LeftFoot", RightUpLeg: "RightLeg", RightLeg: "RightFoot",
};
const CONTACT = ["LeftFoot", "RightFoot", "LeftToeBase", "RightToeBase", "LeftHand", "RightHand", "Hips", "Head"];

export interface Solved {
  local: Quaternion[];
  world: Quaternion[];
  positions: Vector3[];
}

/**
 * Solve local bone rotations for a pose. `posture` (-1 hunched … 1 rigid) is layered on the spine.
 * The hips are moved vertically so the lowest contact point rests on the ground.
 */
export function solvePose(rig: Rig, pose: Pose, posture = 0, armSpread = 0): Solved {
  const world = rig.names.map(() => new Quaternion());
  const local = rig.names.map(() => new Quaternion());
  const positions = rig.rest.map((p) => new Vector3(...p));
  const lean = (k: number) => new Quaternion().setFromEuler(new Euler(-posture * k * (posture < 0 ? 2.4 : 0.7), 0, 0));
  const hips = fromQ(pose.hips);
  const chest = fromQ(pose.chest).multiply(lean(0.13));
  const head = fromQ(pose.head).multiply(lean(posture < 0 ? 0.03 : 0.05));
  const index = new Map(rig.names.map((n, i) => [n, i]));
  rig.names.forEach((name, i) => {
    const p = rig.parents[i];
    const parentWorld = p >= 0 ? world[p] : new Quaternion();
    if (p >= 0) positions[i].set(...rig.rest[i]).sub(new Vector3(...rig.rest[p])).applyQuaternion(parentWorld).add(positions[p]);
    const q = world[i];
    if (name === "Hips") q.copy(hips);
    else if (name === "Spine") q.copy(hips).slerp(chest, 0.34);
    else if (name === "Spine1") q.copy(hips).slerp(chest, 0.67);
    else if (name === "Spine2") q.copy(chest);
    else if (name === "Neck") q.copy(chest).slerp(head, 0.5);
    else if (name === "Head") q.copy(head);
    else if (name === "LeftFoot" || name === "RightFoot") q.copy(fromQ(pose.feet[name]));
    else if (name in CHILD && index.has(CHILD[name])) {
      const restDir = new Vector3(...rig.rest[index.get(CHILD[name])!]).sub(new Vector3(...rig.rest[i])).normalize();
      const current = restDir.clone().applyQuaternion(parentWorld);
      const target = new Vector3(...pose.dirs[name as Limb]);
      if (armSpread && /Arm$/.test(name) && !/Fore/.test(name)) {
        const side = name.startsWith("Left") ? 1 : -1;
        if (target.y < -0.5) target.x += side * armSpread;
        target.normalize();
      }
      q.setFromUnitVectors(current, target).multiply(parentWorld);
    } else if (/Hand(Index|Middle|Ring|Pinky)\d/.test(name)) {
      const side = name.startsWith("Left") ? -1 : 1;
      q.copy(parentWorld).multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), side * pose.curl * 0.9));
    } else q.copy(parentWorld);
    local[i].copy(parentWorld).invert().multiply(q);
  });

  let lowest = Infinity;
  for (const name of CONTACT) {
    const i = index.get(name);
    if (i === undefined) continue;
    const need = name.includes("Foot") || name.includes("Toe") ? rig.rest[i][1] : name === "Hips" ? 0.1 : 0.05;
    lowest = Math.min(lowest, positions[i].y - need);
  }
  if (Number.isFinite(lowest)) {
    const hipHeight = rig.rest[index.get("Hips") ?? 0][1];
    const dy = -lowest + pose.lift * hipHeight;
    for (const p of positions) p.y += dy;
  }
  return { local, world, positions };
}

/** Flexion (radians) of elbows and knees — drives corrective blend shapes. */
export function jointFlexion(rig: Rig, solved: Solved): [number, number, number, number] {
  const at = (n: string) => solved.positions[rig.names.indexOf(n)];
  const bend = (a: string, b: string, c: string) => {
    if (!at(a) || !at(b) || !at(c)) return 0;
    return at(b).clone().sub(at(a)).angleTo(at(c).clone().sub(at(b)));
  };
  return [bend("LeftArm", "LeftForeArm", "LeftHand"), bend("RightArm", "RightForeArm", "RightHand"), bend("LeftUpLeg", "LeftLeg", "LeftFoot"), bend("RightUpLeg", "RightLeg", "RightFoot")];
}
