/** Serializable character description shared by the client, the REST API and the database. */
export type StyleId = "realistic" | "anime" | "cartoon";
export type RaceId =
  | "human" | "elf" | "dwarf" | "orc" | "goblin"
  | "feline" | "canine" | "rabbit" | "bear"
  | "dragon" | "centaur" | "naga" | "undead" | "vampire" | "lycan";

export interface Garment {
  id: string;
  color: string;
  texture: "original" | "flat" | "leather" | "linen" | "metal";
}

export interface CharacterConfig {
  version: 1;
  name: string;
  sex: number;
  age: number;
  weight: number;
  muscle: number;
  height: number;
  proportions: number;
  cup: number;
  ethnicity: { african: number; asian: number; caucasian: number };
  details: Record<string, number>;
  expressions: Record<string, number>;
  style: StyleId;
  race: RaceId;
  raceStrength: number;
  skin: {
    texture: string;
    tint: string | null;
    pores: number;
    wrinkles: number;
    micro: number;
    oil: number;
    scars: number;
    dryness: number;
  };
  eyes: { color: string };
  hair: { mode: "none" | "asset" | "cards"; asset: string; color: string; density: number; length: number; curl: number; width: number };
  eyebrows: string;
  beard: number;
  outfit: Garment | null;
  shoes: Garment | null;
  hat: Garment | null;
  armor: { chest: boolean; pauldrons: boolean; bracers: boolean; greaves: boolean; color: string };
  cape: { on: boolean; color: string };
  skirt: { on: boolean; color: string; length: number };
  detailing: { enabled: boolean; dirt: number; wear: number; grunge: number; scale: number };
  posture: number;
  story: string | null;
}

export function defaultCharacter(): CharacterConfig {
  return {
    version: 1,
    name: "Novo personagem",
    sex: 0,
    age: 25,
    weight: 0.5,
    muscle: 0.5,
    height: 0.5,
    proportions: 0.6,
    cup: 0.5,
    ethnicity: { african: 0, asian: 0, caucasian: 1 },
    details: {},
    expressions: {},
    style: "realistic",
    race: "human",
    raceStrength: 1,
    skin: { texture: "auto", tint: null, pores: 0.5, wrinkles: 0.2, micro: 0.4, oil: 0.4, scars: 0, dryness: 0 },
    eyes: { color: "brown" },
    hair: { mode: "asset", asset: "long01", color: "#4a2e1f", density: 0.55, length: 0.45, curl: 0.2, width: 0.5 },
    eyebrows: "eyebrow001",
    beard: 0,
    outfit: { id: "female_casualsuit01", color: "#ffffff", texture: "original" },
    shoes: { id: "shoes01", color: "#ffffff", texture: "original" },
    hat: null,
    armor: { chest: false, pauldrons: false, bracers: false, greaves: false, color: "#8d949c" },
    cape: { on: false, color: "#7a1f2b" },
    skirt: { on: false, color: "#31507a", length: 0.6 },
    detailing: { enabled: true, dirt: 0.15, wear: 0.15, grunge: 0.3, scale: 0.5 },
    posture: 0,
    story: null,
  };
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

const RANGES: Record<string, [number, number]> = {
  age: [8, 80], posture: [-1, 1], raceStrength: [0, 1],
};

/**
 * Merge untrusted input onto the defaults: unknown keys are dropped, types are
 * enforced and numbers are clamped (0..1 unless listed in RANGES).
 */
export function sanitizeCharacter(input: unknown): CharacterConfig {
  const merge = (base: unknown, value: unknown, key: string): unknown => {
    if (typeof base === "number") {
      const [lo, hi] = RANGES[key] ?? [0, 1];
      return typeof value === "number" && Number.isFinite(value) ? Math.min(hi, Math.max(lo, value)) : base;
    }
    if (typeof base === "string") return typeof value === "string" ? value.slice(0, 80) : base;
    if (typeof base === "boolean") return typeof value === "boolean" ? value : base;
    if (base === null) return typeof value === "string" ? value.slice(0, 80) : null;
    if (isObject(base)) {
      const source = isObject(value) ? value : {};
      if (key === "details" || key === "expressions") {
        const out: Record<string, number> = {};
        for (const [k, v] of Object.entries(source).slice(0, 200)) {
          if (typeof v === "number" && Number.isFinite(v) && /^[\w-]{1,48}$/.test(k)) out[k] = Math.min(1.5, Math.max(-1.5, v));
        }
        return out;
      }
      return Object.fromEntries(Object.entries(base).map(([k, v]) => [k, merge(v, source[k], k)]));
    }
    return base;
  };
  const defaults = defaultCharacter();
  const result = merge(defaults, input, "") as CharacterConfig;
  const source = isObject(input) ? input : {};
  for (const slot of ["outfit", "shoes", "hat"] as const) {
    const value = source[slot];
    if (value === null) result[slot] = null;
    else if (isObject(value) && typeof value.id === "string" && /^[\w-]{1,48}$/.test(value.id)) {
      result[slot] = merge({ id: "", color: "#ffffff", texture: "original" }, value, slot) as Garment;
    }
  }
  return result;
}
