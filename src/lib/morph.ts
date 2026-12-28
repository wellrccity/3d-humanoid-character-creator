/** Morph-target maths (MakeHuman macro model + detail sliders). Pure and unit-tested. */
import type { CharacterConfig } from "./character";

export interface MorphLibrary {
  targets: Record<string, [start: number, count: number]>;
  scale: number;
  index: ArrayLike<number>;
  delta: ArrayLike<number>;
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** Split a 0..1 slider into min / average / max partition-of-unity weights. */
export function tri(v: number): [number, number, number] {
  const min = clamp01(1 - 2 * v);
  const max = clamp01(2 * v - 1);
  return [min, 1 - min - max, max];
}

/** Age in years → child / young / old weights (MakeHuman anchors: ~10, 25, 70). */
export function ageWeights(age: number): { child: number; young: number; old: number } {
  if (age < 25) {
    const child = clamp01((25 - age) / 15);
    return { child, young: 1 - child, old: 0 };
  }
  const old = clamp01((age - 25) / 45);
  return { child: 0, young: 1 - old, old };
}

export function macroWeights(c: CharacterConfig): Record<string, number> {
  const out: Record<string, number> = {};
  const set = (k: string, w: number) => {
    if (w > 1e-4) out[k] = (out[k] ?? 0) + w;
  };
  const genders = { female: 1 - c.sex, male: c.sex };
  const ages = ageWeights(c.age);
  const muscle = tri(c.muscle);
  const weight = tri(c.weight);
  const eth = c.ethnicity;
  const ethTotal = eth.african + eth.asian + eth.caucasian || 1;
  const [hMin, , hMax] = tri(c.height);
  const [pUncommon, , pIdeal] = tri(c.proportions);
  const muscleNames = ["minmuscle", "averagemuscle", "maxmuscle"];
  const weightNames = ["minweight", "averageweight", "maxweight"];
  for (const [gender, g] of Object.entries(genders)) {
    for (const [age, a] of Object.entries(ages)) {
      const ga = g * a;
      if (ga <= 0) continue;
      for (const race of ["african", "asian", "caucasian"] as const) {
        const w = eth.african + eth.asian + eth.caucasian ? eth[race] / ethTotal : race === "caucasian" ? 1 : 0;
        set(`race/${race}-${gender}-${age}`, ga * w);
      }
      muscle.forEach((mu, i) => weight.forEach((we, j) => set(`uni/${gender}-${age}-${muscleNames[i]}-${weightNames[j]}`, ga * mu * we)));
      set(`height/${gender}-${age}-minheight`, ga * hMin);
      set(`height/${gender}-${age}-maxheight`, ga * hMax);
      set(`prop/${gender}-${age}-uncommonproportions`, ga * pUncommon);
      set(`prop/${gender}-${age}-idealproportions`, ga * pIdeal);
    }
  }
  const [cupMin, , cupMax] = tri(c.cup);
  const breast = genders.female * (1 - ages.child);
  set("cup/mincup", breast * cupMin);
  set("cup/maxcup", breast * cupMax);
  return out;
}

/** Detail sliders are signed: negative drives the "-" target, positive the "+" target. */
export function detailWeights(details: Record<string, number>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [id, v] of Object.entries(details)) {
    if (v > 1e-4) out[`d/${id}+`] = v;
    else if (v < -1e-4) out[`d/${id}-`] = -v;
  }
  return out;
}

export function addTarget(positions: Float32Array, lib: MorphLibrary, name: string, weight: number): boolean {
  const entry = lib.targets[name];
  if (!entry) return false;
  const [start, count] = entry;
  const k = lib.scale * weight;
  for (let n = start; n < start + count; n++) {
    const v = lib.index[n] * 3;
    positions[v] += lib.delta[n * 3] * k;
    positions[v + 1] += lib.delta[n * 3 + 1] * k;
    positions[v + 2] += lib.delta[n * 3 + 2] * k;
  }
  return true;
}

/** Linear blend of the base mesh with every weighted target. */
export function applyMorphs(base: Float32Array, lib: MorphLibrary, weights: Record<string, number>): Float32Array {
  const out = new Float32Array(base);
  for (const [name, w] of Object.entries(weights)) addTarget(out, lib, name, w);
  return out;
}

export function mergeWeights(...sets: Record<string, number>[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const set of sets) for (const [k, v] of Object.entries(set)) out[k] = (out[k] ?? 0) + v;
  return out;
}

/** Sum slider offsets from several sources (user, style, race, story), clamped to a safe range. */
export function combineDetails(...sets: [Record<string, number>, number][]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [set, k] of sets) for (const [id, v] of Object.entries(set)) out[id] = Math.min(1.5, Math.max(-1.5, (out[id] ?? 0) + v * k));
  return out;
}
