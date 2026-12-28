/** Material factory: PBR / toon variants with dual-quaternion skinning, correctives and layered surface detail. */
import * as THREE from "three";
import { DQS_BASE, DQS_NORMAL, DQS_PARS, DQS_POSITION } from "@/lib/dualquat";
import type { StyleId } from "@/lib/character";

/** Uniforms shared by every material so sliders update without recompiling. */
export const uniforms = {
  uDqs: { value: 1 },
  uFlex: { value: new THREE.Vector4() },
  uCorrective: { value: 1 },
  uPores: { value: 0.5 },
  uWrinkles: { value: 0.2 },
  uMicro: { value: 0.4 },
  uOil: { value: 0.4 },
  uDry: { value: 0 },
  uScars: { value: 0 },
  uScarA: { value: Array.from({ length: 6 }, () => new THREE.Vector3()) },
  uScarB: { value: Array.from({ length: 6 }, () => new THREE.Vector3()) },
  uDirt: { value: 0 },
  uWear: { value: 0 },
  uGrunge: { value: 0 },
  uGrungeScale: { value: 0.5 },
  uOutline: { value: 0 },
  uSilhouette: { value: 0 },
  uNeck: { value: 1.4 },
  uNose: { value: new THREE.Vector3(0, 1.55, 0.12) },
};

export type Surface = "skin" | "fur" | "scales" | "cloth" | "leather" | "metal" | "linen" | "plain" | "hair";

export interface MaterialSpec {
  style: StyleId;
  surface: Surface;
  color?: string;
  map?: THREE.Texture | null;
  normalMap?: THREE.Texture | null;
  aoMap?: THREE.Texture | null;
  /** Replace hue of the map with this colour (race skin tint, hair dye). */
  tint?: string | null;
  furColor?: string;
  furPattern?: "stripes" | "spots" | "plain";
  emissive?: string;
  transparent?: boolean;
  /** Alpha blending instead of cut-out (brows, lashes). */
  blend?: boolean;
  skinned?: boolean;
  doubleSide?: boolean;
  /** Fur shell height in metres (0 = not a shell). */
  shell?: number;
}

const NOISE = /* glsl */ `
float h13(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
float vnoise(vec3 x) {
  vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(h13(i), h13(i + vec3(1,0,0)), f.x), mix(h13(i + vec3(0,1,0)), h13(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(h13(i + vec3(0,0,1)), h13(i + vec3(1,0,1)), f.x), mix(h13(i + vec3(0,1,1)), h13(i + vec3(1,1,1)), f.x), f.y), f.z);
}
float fbm(vec3 p) { return vnoise(p) * 0.55 + vnoise(p * 2.03 + 7.1) * 0.3 + vnoise(p * 4.1 + 3.3) * 0.15; }
float cells(vec3 p) {
  vec3 i = floor(p), f = fract(p); float d1 = 8.0, d2 = 8.0;
  for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) for (int z = -1; z <= 1; z++) {
    vec3 g = vec3(x, y, z); vec3 o = vec3(h13(i + g), h13(i + g + 19.7), h13(i + g + 41.3));
    float d = length(g + o - f); if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d;
  }
  return d2 - d1;
}
`;

function injectVertex(shader: THREE.WebGLProgramParametersWithUniforms, spec: MaterialSpec, outline: boolean) {
  let v = shader.vertexShader;
  v = v.replace("#include <common>", `#include <common>
attribute vec4 aCorr;
attribute vec2 aZone;
uniform vec4 uFlex;
uniform float uCorrective;
uniform float uOutline;
varying vec3 vRest;
varying vec2 vZone;`);
  if (spec.skinned !== false) {
    v = v
      .replace("#include <skinning_pars_vertex>", `#include <skinning_pars_vertex>\n${DQS_PARS}`)
      .replace("#include <skinbase_vertex>", DQS_BASE)
      .replace("#include <skinnormal_vertex>", DQS_NORMAL)
      .replace("#include <skinning_vertex>", DQS_POSITION);
  }
  const push = outline ? "uOutline" : spec.shell ? spec.shell.toFixed(5) : "0.0";
  v = v.replace("#include <morphtarget_vertex>", `#include <morphtarget_vertex>
vRest = position;
vZone = aZone;
// Pose-space corrective blend shape: restore volume on the outside of bent elbows and knees.
#ifdef USE_SKINNING
float corr = dot(aCorr, uFlex) * uCorrective;
#else
float corr = 0.0;
#endif
transformed += normalize(normal) * (corr * 0.008 + ${push});`);
  shader.vertexShader = v;
}

export function createMaterial(spec: MaterialSpec): THREE.Material {
  const toon = spec.style !== "realistic";
  const isSkin = spec.surface === "skin" || spec.surface === "fur" || spec.surface === "scales";
  const common = {
    color: new THREE.Color(spec.color ?? "#ffffff"),
    map: spec.map ?? null,
    transparent: !!spec.blend,
    depthWrite: !spec.blend,
    alphaTest: spec.blend ? 0.04 : spec.transparent ? 0.4 : 0,
    alphaToCoverage: !!spec.transparent && !spec.blend,
    side: spec.doubleSide || spec.transparent ? THREE.DoubleSide : THREE.FrontSide,
    emissive: new THREE.Color(spec.emissive ?? "#000000"),
    emissiveMap: spec.emissive ? (spec.map ?? null) : null,
    emissiveIntensity: spec.emissive ? 1.4 : 1,
  };
  let material: THREE.MeshToonMaterial | THREE.MeshPhysicalMaterial;
  if (toon) {
    material = new THREE.MeshToonMaterial({ ...common, gradientMap: gradient(spec.style) });
  } else {
    const metal = spec.surface === "metal";
    material = new THREE.MeshPhysicalMaterial({
      ...common,
      normalMap: spec.normalMap ?? null,
      aoMap: spec.aoMap ?? null,
      roughness: metal ? 0.36 : spec.surface === "leather" ? 0.55 : isSkin ? 0.52 : spec.surface === "hair" ? 0.6 : spec.surface === "plain" ? 0.3 : 0.85,
      metalness: metal ? 0.85 : 0,
      sheen: spec.surface === "linen" || spec.surface === "cloth" || spec.surface === "fur" ? 0.35 : 0,
      sheenRoughness: 0.7,
      sheenColor: new THREE.Color("#887766"),
      clearcoat: spec.surface === "scales" ? 0.35 : 0,
    });
  }

  const defines: string[] = [`SURF_${spec.surface.toUpperCase()}`];
  if (toon) defines.push("TOON");
  if (spec.tint) defines.push("TINT");
  if (spec.shell) defines.push("SHELL");
  if (spec.furPattern) defines.push(`FUR_${spec.furPattern.toUpperCase()}`);

  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms, {
      uTint: { value: new THREE.Color(spec.tint ?? "#ffffff") },
      uFur: { value: new THREE.Color(spec.furColor ?? "#886644") },
    });
    injectVertex(shader, spec, false);
    const head = defines.map((d) => `#define ${d}`).join("\n");
    let f = shader.fragmentShader;
    f = f.replace("#include <common>", `#include <common>
${head}
uniform float uPores, uWrinkles, uMicro, uOil, uDry, uScars, uDirt, uWear, uGrunge, uGrungeScale, uSilhouette;
uniform vec3 uScarA[6]; uniform vec3 uScarB[6];
uniform vec3 uTint; uniform vec3 uFur; uniform float uNeck; uniform vec3 uNose;
varying vec3 vRest; varying vec2 vZone;
${NOISE}
float scarMask() {
  float m = 0.0;
  for (int i = 0; i < 6; i++) {
    vec3 a = uScarA[i], ab = uScarB[i] - a;
    float t = clamp(dot(vRest - a, ab) / max(dot(ab, ab), 1e-6), 0.0, 1.0);
    float d = length(vRest - a - ab * t) + (vnoise(vRest * 420.0) - 0.5) * 0.0025;
    m = max(m, smoothstep(0.0042, 0.0012, d) * (1.0 - pow(abs(t * 2.0 - 1.0), 4.0)));
  }
  return m * uScars;
}
float surfaceHeight() {
  float h = 0.0;
  float aa = clamp(1.0 - length(fwidth(vRest)) * 420.0, 0.0, 1.0);
#ifdef SURF_SKIN
  h -= (1.0 - smoothstep(0.0, 0.35, cells(vRest * 520.0))) * 0.00022 * uPores * aa;   // meso: pores
  h += pow(1.0 - abs(vnoise(vRest * vec3(55.0, 260.0, 55.0)) * 2.0 - 1.0), 6.0) * -0.0007 * uWrinkles * smoothstep(0.45, 0.75, vnoise(vRest * 28.0)); // meso: wrinkles
  h += (vnoise(vRest * 1400.0) - 0.5) * 0.00012 * uMicro * aa;                          // micro grain
  h += scarMask() * 0.0009;
#endif
#ifdef SURF_SCALES
  h += smoothstep(0.0, 0.35, cells(vRest * 75.0)) * 0.0022 + scarMask() * 0.0009;
#endif
#ifdef SURF_LINEN
  h += sin(vRest.x * 1900.0 + vnoise(vRest * 90.0) * 3.0) * sin(vRest.y * 1900.0) * 0.00018 * aa;
#endif
#ifdef SURF_LEATHER
  h += smoothstep(0.0, 0.25, cells(vRest * 210.0)) * 0.00035 * aa;
#endif
#ifdef SURF_METAL
  h += (vnoise(vRest * 22.0) - 0.5) * 0.006 * uWear;                                    // dents
#endif
  return h;
}`);
    f = f.replace("#include <map_fragment>", `#include <map_fragment>
#ifdef TINT
  { float lum = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114)); diffuseColor.rgb = uTint * (0.38 + lum * 0.95); }
#endif
#if defined(TOON) && defined(SURF_SKIN)
  // Flatten photographic variation for cel shading.
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.70, 0.40, 0.29), 0.45);
  #ifdef TINT
  diffuseColor.rgb = mix(diffuseColor.rgb, uTint, 0.75);
  #endif
#endif
#ifdef SURF_FUR
  {
    vec3 fur = uFur * (0.75 + 0.5 * fbm(vRest * 38.0));
  #ifdef FUR_STRIPES
    float stripe = smoothstep(0.55, 0.85, sin(vRest.y * 85.0 + fbm(vRest * 14.0) * 9.0 + abs(vRest.x) * 22.0));
    fur = mix(fur, uFur * 0.22, stripe);
  #endif
  #ifdef FUR_SPOTS
    fur = mix(fur, uFur * 0.3, smoothstep(0.55, 0.3, vnoise(vRest * 32.0)));
  #endif
    float belly = smoothstep(0.02, 0.09, vRest.z) * smoothstep(0.17, 0.05, abs(vRest.x)) * smoothstep(uNeck, uNeck - 0.08, vRest.y);
    fur = mix(fur, mix(uFur, vec3(0.9, 0.85, 0.75), 0.7), belly * 0.8);
    // Lighter muzzle with a dark nose pad.
    float muzzle = length((vRest - uNose) * vec3(0.9, 1.2, 0.8) + vec3(0.0, 0.012, 0.0));
    fur = mix(fur, mix(uFur, vec3(0.92, 0.88, 0.8), 0.65), smoothstep(0.05, 0.028, muzzle));
    float pad = length((vRest - uNose) * vec3(0.8, 1.35, 0.8));
    fur = mix(fur, vec3(0.05, 0.028, 0.025), smoothstep(0.019, 0.013, pad));
    diffuseColor.rgb = mix(diffuseColor.rgb, fur, 0.9);
  }
#endif
#ifdef SHELL
  {
    vec3 cell = floor(vRest * 640.0);
    if (h13(cell) < ${spec.shell ? Math.min(0.92, 0.25 + spec.shell * 65).toFixed(3) : "0.0"} || diffuseColor.a < 0.5) discard;
    diffuseColor.rgb *= ${spec.shell ? (0.85 + spec.shell * 32).toFixed(3) : "1.0"};
  }
#endif
#ifdef SURF_SCALES
  diffuseColor.rgb *= mix(0.5, 1.1, smoothstep(0.0, 0.3, cells(vRest * 75.0))) * (0.8 + 0.4 * vnoise(vRest * 12.0));
#endif
#if defined(SURF_SKIN) || defined(SURF_SCALES)
  {
    float scar = scarMask();
    diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.35, 0.78, 0.75) + vec3(0.07, 0.02, 0.02), scar);
    float flakes = smoothstep(0.55, 0.9, fbm(vRest * 120.0));
    diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 1.18 + 0.025, flakes * uDry * 0.6);
  }
#else
  {
    // Procedural detailing: curvature drives edge wear, cavities/AO collect dirt, rotated grunge breaks tiling.
    float gs = mix(6.0, 30.0, uGrungeScale);
    mat3 rot = mat3(0.36, 0.48, -0.8, -0.8, 0.6, 0.0, 0.48, 0.64, 0.6);
    float g = fbm(vRest * gs) * 0.6 + fbm(rot * vRest * gs * 2.7) * 0.4;
    float convex = clamp(-vZone.y * 2.4, 0.0, 1.0);
    float cavity = clamp(vZone.y * 3.0, 0.0, 1.0) + smoothstep(0.45, 0.0, vRest.y) * 0.5;
    float wear = smoothstep(0.62, 0.86, g + convex * 0.45) * uWear;
    float dirt = clamp(smoothstep(0.42, 0.75, g + cavity * 0.4) * uDirt * (0.55 + cavity), 0.0, 0.85);
    diffuseColor.rgb *= 1.0 + (g - 0.5) * uGrunge * 0.9;
  #ifdef SURF_METAL
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.75), wear * 0.7);
  #else
    diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 1.5 + 0.08, wear * 0.75);
  #endif
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.085, 0.055, 0.03), dirt);
  }
#endif`);
    f = f.replace("#include <roughnessmap_fragment>", `#include <roughnessmap_fragment>
#ifdef SURF_SKIN
  {
    float gloss = (fbm(vRest * 16.0) - 0.5) * 0.22;                   // low frequency: broad gloss map
    float micro = (vnoise(vRest * 900.0) - 0.5) * 0.3 * uMicro;       // tiling micro roughness
    roughnessFactor = clamp(roughnessFactor + gloss + micro - vZone.x * uOil * 0.3 - (uOil - 0.4) * 0.15 + uDry * 0.3, 0.12, 1.0);
  }
#else
  roughnessFactor = clamp(roughnessFactor + fbm(vRest * 24.0) * uDirt * 0.5 - smoothstep(0.6, 0.85, fbm(vRest * 31.0)) * uWear * 0.25, 0.08, 1.0);
#endif`);
    f = f.replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>
#ifndef TOON
  {
    float h = surfaceHeight();
    vec3 sigmaX = dFdx(-vViewPosition), sigmaY = dFdy(-vViewPosition);
    vec3 r1 = cross(sigmaY, normal), r2 = cross(normal, sigmaX);
    float det = dot(sigmaX, r1);
    normal = normalize(abs(det) * normal - sign(det) * (dFdx(h) * r1 + dFdy(h) * r2));
  }
#endif`);
    f = f.replace("#include <dithering_fragment>", `#include <dithering_fragment>
  gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(0.012), uSilhouette);`);
    shader.fragmentShader = f;
  };
  material.customProgramCacheKey = () => `${defines.join()}|${spec.skinned !== false}|${spec.shell ?? 0}|${material.type}`;
  return material;
}

/** Inverted-hull outline used by the anime and cartoon styles. */
export function createOutline(map: THREE.Texture | null, alpha: boolean, skinned = true): THREE.Material {
  const material = new THREE.MeshBasicMaterial({ color: "#1b1116", side: THREE.BackSide, map: alpha ? map : null, alphaTest: alpha ? 0.5 : 0 });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    injectVertex(shader, { style: "anime", surface: "plain", skinned }, true);
  };
  material.customProgramCacheKey = () => `outline|${skinned}|${alpha}`;
  return material;
}

const gradients = new Map<StyleId, THREE.DataTexture>();
function gradient(style: StyleId) {
  let t = gradients.get(style);
  if (!t) {
    const steps = style === "anime" ? [120, 130, 225, 235] : [85, 150, 150, 215, 245];
    t = new THREE.DataTexture(new Uint8Array(steps), steps.length, 1, THREE.RedFormat);
    t.minFilter = t.magFilter = THREE.NearestFilter;
    t.needsUpdate = true;
    gradients.set(style, t);
  }
  return t;
}
