import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { refit, transferSkin } from "../src/lib/binding";
import { defaultCharacter, sanitizeCharacter } from "../src/lib/character";
import { addTarget, ageWeights, applyMorphs, detailWeights, macroWeights, tri, type MorphLibrary } from "../src/lib/morph";
import { unpack } from "../src/lib/pack";

const lib: MorphLibrary = { targets: { a: [0, 1], b: [1, 1] }, scale: 0.001, index: [0, 1], delta: [1000, 0, 0, 0, 2000, 0] };

test("tri() is a partition of unity", () => {
  for (const v of [0, 0.2, 0.5, 0.8, 1]) assert.ok(Math.abs(tri(v).reduce((a, b) => a + b) - 1) < 1e-9);
  assert.deepEqual(tri(0.5), [0, 1, 0]);
});

test("age weights interpolate between child, young and old", () => {
  assert.deepEqual(ageWeights(25), { child: 0, young: 1, old: 0 });
  assert.equal(ageWeights(10).child, 1);
  assert.equal(ageWeights(70).old, 1);
});

test("applyMorphs blends linearly without mutating the base", () => {
  const base = new Float32Array(6);
  const out = applyMorphs(base, lib, { a: 0.5, b: 1, missing: 1 });
  assert.deepEqual([...out], [0.5, 0, 0, 0, 2, 0]);
  assert.deepEqual([...base], [0, 0, 0, 0, 0, 0]);
  assert.equal(addTarget(new Float32Array(6), lib, "missing", 1), false);
});

test("signed detail sliders select the matching target", () => {
  assert.deepEqual(detailWeights({ nose: -0.5, chin: 0.25, zero: 0 }), { "d/nose-": 0.5, "d/chin+": 0.25 });
});

test("universal macro weights always sum to one", () => {
  const c = { ...defaultCharacter(), sex: 0.3, age: 47, muscle: 0.8, weight: 0.2 };
  const sum = Object.entries(macroWeights(c)).filter(([k]) => k.startsWith("uni/")).reduce((s, [, w]) => s + w, 0);
  assert.ok(Math.abs(sum - 1) < 1e-9);
});

test("generated morph library covers every macro target and changes the real mesh", () => {
  const load = <M>(name: string) => {
    const b = readFileSync(`public/assets/${name}`);
    return unpack<M>(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  };
  const body = load("body.bin");
  const morph = load<{ targets: MorphLibrary["targets"]; scale: number }>("morphs.bin");
  const real: MorphLibrary = { ...morph.meta, index: morph.arrays.index, delta: morph.arrays.delta };
  const config = { ...defaultCharacter(), sex: 0.5, age: 50, weight: 0.9, muscle: 0.1, height: 1 };
  const weights = macroWeights(config);
  for (const name of Object.keys(weights)) assert.ok(real.targets[name], `missing target ${name}`);
  const base = body.arrays.positions as Float32Array;
  const out = applyMorphs(base, real, weights);
  const height = (p: Float32Array) => {
    let min = Infinity, max = -Infinity;
    for (const v of body.arrays["body.map"]) {
      min = Math.min(min, p[v * 3 + 1]);
      max = Math.max(max, p[v * 3 + 1]);
    }
    return max - min;
  };
  assert.ok(height(out) > height(base));
  const triangles = body.arrays["body.index"].length / 3;
  assert.ok(triangles >= 15000 && triangles <= 30000, `${triangles} triangles`);
});

test("bound items follow the body and inherit normalised skin weights", () => {
  const binding = { refs: [0, 1, 2], weights: [0.5, 0.5, 0], offsets: [0, 0.1, 0], scale: [null, null, null] };
  const body = new Float32Array([0, 0, 0, 2, 0, 0, 0, 2, 0]);
  assert.deepEqual([...refit(binding, body)].map((v) => +v.toFixed(3)), [1, 0.1, 0]);
  const skin = transferSkin(binding.refs, binding.weights, [3, 0, 0, 0, 7, 0, 0, 0, 1, 0, 0, 0], [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]);
  assert.deepEqual([...skin.index.slice(0, 2)].sort(), [3, 7]);
  assert.ok(Math.abs(skin.weight.reduce((a, b) => a + b) - 1) < 1e-6);
});

test("sanitizeCharacter clamps and drops untrusted input", () => {
  const c = sanitizeCharacter({ age: 500, muscle: "x", details: { "nose-hump": 9, "<bad>": 1 }, evil: true, outfit: null });
  assert.equal(c.age, 80);
  assert.equal(c.muscle, 0.5);
  assert.deepEqual(c.details, { "nose-hump": 1.5 });
  assert.equal(c.outfit, null);
  assert.equal("evil" in c, false);
});
