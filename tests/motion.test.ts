import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { Quaternion, Vector3 } from "three";
import { skinDualQuat, skinLinear } from "../src/lib/dualquat";
import { ACTIONS, buildLoop, parseCommand, PROCEDURAL, retargetFrame, sampleLoop, solvePose, type MotionClip, type Rig, type V3 } from "../src/lib/motion";
import { parseMotionRequest, workerLine } from "../src/lib/motionProtocol";
import { Verlet } from "../src/lib/physics";

const clip = (name: string) => JSON.parse(readFileSync(`public/motions/${name}.json`, "utf8")) as MotionClip;

const bones: [string, string, V3][] = [
  ["Hips", "", [0, 1, 0]], ["Spine", "Hips", [0, 1.1, 0]], ["Spine1", "Spine", [0, 1.2, 0]], ["Spine2", "Spine1", [0, 1.3, 0]],
  ["Neck", "Spine2", [0, 1.45, 0]], ["Head", "Neck", [0, 1.55, 0]],
  ...(["Left", "Right"] as const).flatMap((s): [string, string, V3][] => {
    const x = s === "Left" ? 1 : -1;
    return [
      [`${s}Arm`, "Spine2", [0.18 * x, 1.4, 0]], [`${s}ForeArm`, `${s}Arm`, [0.45 * x, 1.4, 0]], [`${s}Hand`, `${s}ForeArm`, [0.7 * x, 1.4, 0]],
      [`${s}UpLeg`, "Hips", [0.09 * x, 0.95, 0]], [`${s}Leg`, `${s}UpLeg`, [0.09 * x, 0.52, 0]], [`${s}Foot`, `${s}Leg`, [0.09 * x, 0.08, 0]],
    ];
  }),
];
const rig: Rig = { names: bones.map((b) => b[0]), parents: bones.map((b) => bones.findIndex((o) => o[0] === b[1])), rest: bones.map((b) => b[2]) };

test("every motion-bricks action has a baked clip from the G1 model", () => {
  for (const action of Object.values(ACTIONS)) {
    if (!action.clip) continue;
    const data = clip(action.clip);
    assert.equal(data.joints.length, 34);
    assert.equal(data.positions.length, data.frames * 34 * 3);
  }
});

test("retargeting keeps limbs pointing the way the G1 robot does", () => {
  const data = clip("walk");
  const pose = retargetFrame(data, 60);
  const solved = solvePose(rig, pose);
  const at = (n: string) => solved.positions[rig.names.indexOf(n)];
  for (const limb of ["LeftArm", "RightArm", "LeftUpLeg", "RightLeg"] as const) {
    const child = { LeftArm: "LeftForeArm", RightArm: "RightForeArm", LeftUpLeg: "LeftLeg", RightLeg: "RightFoot" }[limb];
    const direction = at(child).clone().sub(at(limb)).normalize();
    assert.ok(direction.angleTo(new Vector3(...pose.dirs[limb])) < 0.02, limb);
  }
  assert.ok(Math.abs(Math.min(at("LeftFoot").y, at("RightFoot").y) - 0.08) < 1e-6, "a foot rests on the ground");
});

test("walk loop travels forward and stays continuous", () => {
  const loop = buildLoop(clip("walk"));
  assert.ok(loop.poses.length >= 30);
  assert.ok(loop.stride[1] > 0.5);
  const duration = loop.poses.length / loop.fps;
  const a = sampleLoop(loop, duration - 0.001), b = sampleLoop(loop, duration + 0.001);
  assert.ok(Math.abs(a.travel[1] - b.travel[1]) < 0.05);
});

test("procedural actions solve to finite poses", () => {
  for (const [name, make] of Object.entries(PROCEDURAL)) {
    const solved = solvePose(rig, make(0.7), name === "stand" ? -1 : 0);
    assert.ok(solved.positions.every((p) => Number.isFinite(p.x + p.y + p.z)), name);
  }
});

test("text commands in Portuguese and English", () => {
  assert.deepEqual(parseCommand("personagem acenando"), { action: "wave", wave: false, speed: 1 });
  assert.deepEqual(parseCommand("andando rápido e acenando"), { action: "walk", wave: true, speed: 1.3 });
  assert.equal(parseCommand("correr")?.action, "run");
  assert.equal(parseCommand("sentar")?.action, "sit");
  assert.equal(parseCommand("zombie")?.action, "walk_zombie");
  assert.equal(parseCommand("xyz"), null);
});

test("motion requests are validated before reaching the worker", () => {
  assert.equal(parseMotionRequest({ style: "walk; rm -rf /" }), null);
  assert.equal(parseMotionRequest({ style: "walk", speed: "1" }), null);
  const r = parseMotionRequest({ style: "walk", speed: 99, frames: 10_000, seed: -3 })!;
  assert.deepEqual(r, { style: "walk", speed: 4, frames: 240, seed: 3 });
  assert.equal(workerLine("r1", r), "r1 walk 4 0 1 240 3\n");
});

const runtime = process.env.MOTIONBRICKS_DIR ?? path.join(homedir(), ".motionbricks");
test("integration: motion-bricks.cpp worker generates 34-joint motion", { skip: !existsSync(path.join(runtime, "bin", "mb_worker")) && "runtime not built" }, () => {
  const request = parseMotionRequest({ style: "walk", frames: 60, seed: 5 })!;
  const run = spawnSync(path.join(runtime, "bin", "mb_worker"), [path.join(runtime, "models"), path.join(runtime, "styles"), "2"], { input: workerLine("t", request), encoding: "utf8", timeout: 120_000 });
  const data = JSON.parse(run.stdout.trim()) as MotionClip & { id: string };
  assert.equal(data.id, "t");
  assert.equal(data.frames, 60);
  assert.equal(data.positions.length, 60 * 34 * 3);
  assert.ok(data.positions[59 * 102 + 2] > 0.8, "root moved forward");
});

test("dual quaternion skinning preserves volume in a 120 degree twist (<5% loss)", () => {
  const still = { rotation: new Quaternion(), translation: new Vector3() };
  const twisted = { rotation: new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), (Math.PI * 2) / 3), translation: new Vector3() };
  const skinPoint = new Vector3(0.1, 0.05, 0);
  const radius = (p: Vector3) => Math.hypot(p.y, p.z);
  const dqs = radius(skinDualQuat(skinPoint, [still, twisted], [0.5, 0.5]));
  const lbs = radius(skinLinear(skinPoint, [still, twisted], [0.5, 0.5]));
  assert.ok(dqs / 0.05 > 0.95, `dqs ${dqs}`);
  assert.ok(lbs / 0.05 < 0.6, `linear blending collapses: ${lbs}`);
});

test("cloth solver keeps pins fixed, lengths bounded and stays outside capsules", () => {
  const sim = new Verlet([0, 1, 0, 0.1, 1, 0, 0.2, 1, 0]);
  sim.link(0, 1);
  sim.link(1, 2);
  sim.pin(0, 0, 1, 0);
  const capsule = { a: [0.05, 0.85, -0.5] as V3, b: [0.05, 0.85, 0.5] as V3, r: 0.08 };
  for (let i = 0; i < 240; i++) sim.step(1 / 60, [capsule]);
  assert.deepEqual([...sim.pos.slice(0, 3)], [0, 1, 0]);
  for (const i of [1, 2]) {
    assert.ok(Math.hypot(sim.pos[i * 3] - 0.05, sim.pos[i * 3 + 1] - 0.85) > 0.075);
    assert.ok(Math.abs(Math.hypot(sim.pos[i * 3] - sim.pos[(i - 1) * 3], sim.pos[i * 3 + 1] - sim.pos[(i - 1) * 3 + 1]) - 0.1) < 0.02);
  }
});
