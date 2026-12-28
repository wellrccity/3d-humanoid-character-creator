/** Assembles a CharacterConfig into a skinned, dressed three.js character. */
import * as THREE from "three";
import type { CharacterConfig, Garment } from "@/lib/character";
import { applyMorphs, addTarget, combineDetails, detailWeights, macroWeights, mergeWeights } from "@/lib/morph";
import { applyDeform, centroid, mergeDeform, type DeformContext } from "@/lib/deform";
import { refit, transferSkin } from "@/lib/binding";
import { RACES, STYLES } from "@/lib/presets";
import { jointFlexion, solvePose, type Pose, type Rig } from "@/lib/motion";
import type { Capsule } from "@/lib/physics";
import { loadBody, loadItem, texture, type BodyAsset, type ItemAsset, type MeshData } from "./assets";
import { createMaterial, createOutline, uniforms, type MaterialSpec, type Surface } from "./materials";
import * as acc from "./accessories";

export const EXPRESSIONS = ["blink", "eyesWide", "browUp", "browDown", "browSad", "smile", "frown", "mouthOpen", "pucker", "sneer"];

export interface Measurements {
  height: number;
  triangles: number;
  noseToEye: number;
  lipRatio: number;
  earAlignment: number;
  heads: number;
}

type V = THREE.Vector3;
const v3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const LEG_BONES = /UpLeg|Leg$|Foot|ToeBase/;

export class Character {
  readonly group = new THREE.Group();
  private skinned = new THREE.Group();
  private extras = new THREE.Group();
  private boneRoot = new THREE.Group();
  bones: THREE.Bone[] = [];
  skeleton!: THREE.Skeleton;
  rig!: Rig;
  private asset!: BodyAsset;
  private dynamics: acc.Dynamic[] = [];
  private morphMeshes: THREE.Mesh[] = [];
  private config!: CharacterConfig;
  private outlineOn = false;
  private restMap = new Map<string, V>();
  private frame: { pos: Map<string, V>; quat: Map<string, THREE.Quaternion> } = { pos: new Map(), quat: new Map() };
  private capsules: Capsule[] = [];
  private measures: { hipWidth: number; chestDepth: number; waistRadius: number; headRadius: number } = { hipWidth: 0.18, chestDepth: 0.14, waistRadius: 0.15, headRadius: 0.11 };
  armSpread = 0;
  stats: Measurements = { height: 0, triangles: 0, noseToEye: 0, lipRatio: 0, earAlignment: 0, heads: 0 };
  private generation = 0;

  constructor() {
    this.group.add(this.skinned, this.extras);
  }

  /** Rebuild from a config. Returns false when superseded by a newer call. */
  async build(config: CharacterConfig): Promise<boolean> {
    const generation = ++this.generation;
    const asset = await loadBody();
    const race = RACES[config.race];
    const style = STYLES[config.style];
    const k = config.raceStrength;

    const itemIds = [
      "eyes", "teeth", "eyelashes02",
      config.eyebrows !== "none" && race.surface === "skin" ? config.eyebrows : null,
      config.outfit?.id, config.shoes?.id, config.hat?.id,
      config.hair.mode === "asset" ? config.hair.asset : null,
    ].filter((id): id is string => !!id);
    const loaded = await Promise.all(itemIds.map((id) => loadItem(id).catch(() => null)));
    if (generation !== this.generation) return false;
    const items = new Map(itemIds.map((id, i) => [id, loaded[i]]));

    // 1. Morph targets (macro + detail sliders from user, style and race).
    const details = combineDetails([config.details, 1], [style.details, 1], [race.details, k]);
    if (race.hideHumanEars) details["ear-size"] = -1.3 * k;
    const weights = mergeWeights(macroWeights(config), detailWeights(details));
    const positions = applyMorphs(asset.positions, asset.morphs, weights);

    // 2. Proportion deformers, then ground the feet at y = 0.
    const deform = mergeDeform([style.deform, 1], [race.deform, k]);
    const ctx: DeformContext = { skinIndex: asset.skinIndex, skinWeight: asset.skinWeight, bones: asset.bones, eyes: asset.eyes, earRegion: asset.earRegion, noseRegion: asset.noseRegion };
    applyDeform(positions, ctx, deform);
    const body = asset.meshes.body;
    let minY = Infinity;
    for (const i of body.map) minY = Math.min(minY, positions[i * 3 + 1]);
    for (let i = 1; i < positions.length; i += 3) positions[i] -= minY;

    this.asset = asset;
    this.config = config;
    this.disposeMeshes();
    this.outlineOn = style.outline > 0;
    uniforms.uOutline.value = style.outline;

    // 3. Skeleton adapted to the deformed mesh.
    this.buildSkeleton(positions);
    this.measure(positions);
    this.updateUniforms(config, positions);

    // 4. Body.
    const hidden = new Uint8Array(positions.length / 3);
    for (const [id, item] of items) if (item && (id === config.outfit?.id || id === config.shoes?.id)) for (const v of item.delete) hidden[v] = 1;
    const noLegs = race.parts.includes("horse") || race.parts.includes("snake");
    const legs = new Set(asset.bones.map((b, i) => (LEG_BONES.test(b.name) ? i : -1)).filter((i) => i >= 0));
    if (noLegs) {
      for (let v = 0; v < hidden.length; v++) {
        let w = 0;
        for (let j = 0; j < 4; j++) if (legs.has(asset.skinIndex[v * 4 + j])) w += asset.skinWeight[v * 4 + j];
        if (w > 0.55) hidden[v] = 1;
      }
    }

    // Skin lying under a garment is pulled inwards so it never pokes through while moving.
    const worn: Float32Array[] = [];
    for (const g of [config.outfit, noLegs ? null : config.shoes]) {
      const item = g && items.get(g.id);
      if (item) worn.push(refit(item.binding, positions));
    }
    const skinPositions = tuckUnder(positions, body, worn);

    const skinId = config.skin.texture !== "auto" ? config.skin.texture : autoSkin(config);
    const skinMap = texture(`skin_${skinId}.jpg`);
    const tint = config.skin.tint ?? race.skinTint;
    const surface: Surface = race.surface;
    const skinSpec: MaterialSpec = { style: config.style, surface, map: skinMap, tint: surface === "fur" ? null : tint, furColor: tint ?? race.furColor, furPattern: surface === "fur" ? race.furPattern : undefined };
    const bodyNormals = normals(positions, body);
    const curvature = curvatureOf(positions, bodyNormals, body);
    const oil = this.oilZones(positions);
    const bodyGeometry = this.skinGeometry(skinPositions, body, asset.skinIndex, asset.skinWeight, bodyNormals, curvature, oil, hidden);
    this.addExpressions(bodyGeometry, (p) => p, skinPositions, body.map, deform.head);
    this.addSkinned(bodyGeometry, createMaterial(skinSpec), true);
    if (surface === "fur") for (let s = 1; s <= 5; s++) this.addSkinned(bodyGeometry, createMaterial({ ...skinSpec, shell: s * 0.0018 }), false);

    // 5. Bound items: eyes, brows, lashes, teeth, clothes, hair.
    const garment = (g: Garment | null | undefined, item: ItemAsset | null | undefined, outline: boolean, maxY?: number) => {
      if (!g || !item) return;
      const custom = g.texture !== "original";
      const surfaces: Record<Garment["texture"], Surface> = { original: "cloth", flat: "cloth", leather: "leather", linen: "linen", metal: "metal" };
      this.addItem(item, positions, hidden, noLegs ? legs : null, {
        style: config.style, surface: surfaces[g.texture], color: g.color,
        map: !custom && item.textures.map ? texture(item.textures.map) : null,
        normalMap: item.textures.normal ? texture(item.textures.normal, false) : null,
        aoMap: item.textures.ao ? texture(item.textures.ao, false) : null,
        doubleSide: true,
        inflate: 0.0028,
        maxY,
      }, outline);
    };
    const eyes = items.get("eyes");
    if (eyes) this.addItem(eyes, positions, null, null, { style: config.style, surface: "plain", map: texture(`eye_${config.eyes.color}.png`), emissive: race.eyeGlow, transparent: true }, false);
    const teeth = items.get("teeth");
    if (teeth?.textures.map) this.addItem(teeth, positions, null, null, { style: config.style, surface: "plain", map: texture(teeth.textures.map), color: "#e8e0d2" }, false);
    for (const id of ["eyelashes02", config.eyebrows]) {
      const item = items.get(id);
      if (item?.textures.map) this.addItem(item, positions, null, null, { style: config.style, surface: "hair", map: texture(item.textures.map), tint: id.startsWith("eyebrow") ? darken(config.hair.color) : null, color: id.startsWith("eyebrow") ? "#ffffff" : "#222222", transparent: true, blend: true }, false, id.startsWith("eyelash"));
    }
    if (config.outfit) garment(config.outfit, items.get(config.outfit.id), true);
    // Long trousers go over the shoes: trim the shoe's sock cuff so it cannot poke through.
    const ankle = this.restMap.get("LeftFoot")!.y;
    const trousers = !!config.outfit && !!worn[0]?.some((y, i) => i % 3 === 1 && y < ankle + 0.03);
    if (config.shoes && !noLegs) garment(config.shoes, items.get(config.shoes.id), true, trousers ? ankle + 0.012 : undefined);
    if (config.hat) garment(config.hat, items.get(config.hat.id), true);

    const hideHair = race.hideHumanEars && surface !== "skin" && config.race !== "lycan";
    if (config.hair.mode === "asset" && !hideHair) {
      const hair = items.get(config.hair.asset);
      if (hair?.textures.map) this.addItem(hair, positions, null, null, { style: config.style, surface: "hair", map: texture(hair.textures.map), tint: config.hair.color, transparent: true }, this.outlineOn);
    }

    // 6. Procedural parts.
    const hairMaterial = () => createMaterial({ style: config.style, surface: "hair", map: acc.strands(), color: config.hair.color, transparent: true, skinned: false });
    if (config.hair.mode === "cards" && !hideHair) {
      const guides = this.scalpGuides(positions, bodyNormals, config.hair.density);
      this.addScalpCap(positions, bodyNormals);
      this.addDynamic(acc.hairCards(guides, { length: 0.05 + config.hair.length * 0.55, curl: config.hair.curl, width: 0.02 + config.hair.width * 0.04, stiffness: 0.28 - config.hair.length * 0.14, skull: this.skull(positions) }, hairMaterial()));
    }
    if (config.beard > 0.02 && surface === "skin") {
      const guides = this.beardGuides(positions, bodyNormals);
      this.addDynamic(acc.hairCards(guides, { length: 0.015 + config.beard * 0.14, curl: 0.35, width: 0.016, stiffness: 0.45 }, hairMaterial()));
    }
    this.addRaceParts(positions, skinSpec, tint);
    this.addArmor(positions, bodyNormals, curvature, legs, noLegs);
    this.addCloth(noLegs);

    this.group.scale.setScalar(1 + (race.scale - 1) * k);
    uniforms.uSilhouette.value = uniforms.uSilhouette.value > 0 ? 1 : 0;

    let triangles = 0;
    for (const m of this.morphMeshes) triangles = Math.max(triangles, (m.geometry.index?.count ?? 0) / 3);
    this.stats.triangles = triangles;
    return true;
  }

  // ---------------------------------------------------------------- construction helpers
  private buildSkeleton(positions: Float32Array) {
    const names = this.asset.bones.map((b) => b.name);
    const parents = this.asset.bones.map((b) => b.parent);
    const rest = this.asset.bones.map((b) => centroid(positions, b.head));
    this.rig = { names, parents, rest };
    this.restMap = new Map(names.map((n, i) => [n, v3(...rest[i])]));
    this.boneRoot = new THREE.Group();
    this.bones = names.map((name) => Object.assign(new THREE.Bone(), { name: `mixamorig${name}` }));
    this.bones.forEach((bone, i) => {
      const p = parents[i];
      bone.position.set(...rest[i]);
      if (p >= 0) {
        bone.position.sub(v3(...rest[p]));
        this.bones[p].add(bone);
      } else this.boneRoot.add(bone);
    });
    this.boneRoot.updateMatrixWorld(true);
    this.skeleton?.dispose();
    this.skeleton = new THREE.Skeleton(this.bones);
  }

  private skinGeometry(source: Float32Array, mesh: MeshData, skinIndex: ArrayLike<number>, skinWeight: ArrayLike<number>, srcNormals: Float32Array, curvature: Float32Array | null, oil: Float32Array | null, hidden: Uint8Array | null) {
    const n = mesh.map.length;
    const position = new Float32Array(n * 3), normal = new Float32Array(n * 3), zone = new Float32Array(n * 2), corr = new Float32Array(n * 4);
    const index4 = new Uint16Array(n * 4), weight4 = new Float32Array(n * 4);
    const pairs = [["LeftArm", "LeftForeArm"], ["RightArm", "RightForeArm"], ["LeftUpLeg", "LeftLeg"], ["RightUpLeg", "RightLeg"]].map((p) => p.map((name) => this.rig.names.indexOf(name)));
    for (let i = 0; i < n; i++) {
      const s = mesh.map[i];
      for (let a = 0; a < 3; a++) {
        position[i * 3 + a] = source[s * 3 + a];
        normal[i * 3 + a] = srcNormals[s * 3 + a];
      }
      for (let j = 0; j < 4; j++) {
        index4[i * 4 + j] = skinIndex[s * 4 + j];
        weight4[i * 4 + j] = skinWeight[s * 4 + j];
      }
      zone[i * 2] = oil?.[s] ?? 0;
      zone[i * 2 + 1] = curvature?.[s] ?? 0;
      pairs.forEach(([a, b], k) => {
        let wa = 0, wb = 0;
        for (let j = 0; j < 4; j++) {
          if (skinIndex[s * 4 + j] === a) wa = skinWeight[s * 4 + j];
          if (skinIndex[s * 4 + j] === b) wb = skinWeight[s * 4 + j];
        }
        corr[i * 4 + k] = 4 * wa * wb;
      });
    }
    let index: ArrayLike<number> = mesh.index;
    if (hidden) {
      const kept: number[] = [];
      for (let t = 0; t < mesh.index.length; t += 3) {
        const [a, b, c] = [mesh.index[t], mesh.index[t + 1], mesh.index[t + 2]];
        if (!(hidden[mesh.map[a]] && hidden[mesh.map[b]] && hidden[mesh.map[c]])) kept.push(a, b, c);
      }
      index = kept;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(position, 3));
    g.setAttribute("normal", new THREE.BufferAttribute(normal, 3));
    g.setAttribute("uv", new THREE.BufferAttribute(mesh.uv.slice(), 2));
    g.setAttribute("aZone", new THREE.BufferAttribute(zone, 2));
    g.setAttribute("aCorr", new THREE.BufferAttribute(corr, 4));
    g.setAttribute("skinIndex", new THREE.BufferAttribute(index4, 4));
    g.setAttribute("skinWeight", new THREE.BufferAttribute(weight4, 4));
    g.setIndex(Array.from(index));
    return g;
  }

  /** Expression morph targets stay on the GPU so they can be animated every frame. */
  private addExpressions(geometry: THREE.BufferGeometry, transform: (p: Float32Array) => Float32Array, body: Float32Array, map: Uint16Array, scale: number) {
    const base = transform(body);
    geometry.morphAttributes.position = EXPRESSIONS.map((name) => {
      const delta = new Float32Array(body.length);
      addTarget(delta, this.asset.morphs, `x/${name}`, scale);
      for (let i = 0; i < delta.length; i++) delta[i] += body[i];
      const moved = transform(delta);
      const out = new Float32Array(map.length * 3);
      for (let i = 0; i < map.length; i++) for (let a = 0; a < 3; a++) out[i * 3 + a] = moved[map[i] * 3 + a] - base[map[i] * 3 + a];
      return new THREE.BufferAttribute(out, 3);
    });
    geometry.morphTargetsRelative = true;
  }

  private addSkinned(geometry: THREE.BufferGeometry, material: THREE.Material, outline: boolean, map: THREE.Texture | null = null, alpha = false) {
    const make = (m: THREE.Material, shadows: boolean) => {
      const mesh = new THREE.SkinnedMesh(geometry, m);
      mesh.bindMode = THREE.DetachedBindMode;
      mesh.bind(this.skeleton, new THREE.Matrix4());
      mesh.frustumCulled = false;
      mesh.castShadow = shadows;
      mesh.receiveShadow = false;
      this.skinned.add(mesh);
      if (geometry.morphAttributes.position) this.morphMeshes.push(mesh);
      return mesh;
    };
    make(material, true);
    if (outline && this.outlineOn) make(createOutline(map, alpha), false);
  }

  private addItem(item: ItemAsset, body: Float32Array, hidden: Uint8Array | null, legs: Set<number> | null, spec: MaterialSpec & { inflate?: number; maxY?: number }, outline: boolean, expressive = false) {
    const fitted = refit(item.binding, body);
    const skin = transferSkin(item.binding.refs, item.binding.weights, this.asset.skinIndex, this.asset.skinWeight);
    const n = normals(fitted, item);
    if (spec.inflate) for (let i = 0; i < fitted.length; i++) fitted[i] += n[i] * spec.inflate;
    let drop: Uint8Array | null = null;
    if (legs) {
      drop = new Uint8Array(fitted.length / 3);
      for (let v = 0; v < drop.length; v++) {
        let w = 0;
        for (let j = 0; j < 4; j++) if (legs.has(skin.index[v * 4 + j])) w += skin.weight[v * 4 + j];
        if (w > 0.55) drop[v] = 1;
      }
    }
    if (spec.maxY !== undefined) {
      drop ??= new Uint8Array(fitted.length / 3);
      for (let v = 0; v < drop.length; v++) if (fitted[v * 3 + 1] > spec.maxY) drop[v] = 1;
    }
    const geometry = this.skinGeometry(fitted, item, skin.index, skin.weight, n, curvatureOf(fitted, n, item), null, drop);
    if (expressive) this.addExpressions(geometry, (p) => refit(item.binding, p), body, item.map, 1);
    this.addSkinned(geometry, createMaterial(spec), outline, spec.map ?? null, !!spec.transparent);
  }

  private addDynamic(d: acc.Dynamic) {
    this.dynamics.push(d);
    this.extras.add(d.object);
  }

  private rigid(geometry: THREE.BufferGeometry, bone: string, spec: Omit<MaterialSpec, "style">, outline = true) {
    this.addSkinned(acc.weightTo(geometry, this.rig.names.indexOf(bone)), createMaterial({ ...spec, style: this.config.style }), outline);
  }

  private addRaceParts(p: Float32Array, skin: MaterialSpec, tint: string | null) {
    const race = RACES[this.config.race];
    const body = this.asset.meshes.body;
    const head = this.restMap.get("Head")!;
    const eyeL = v3(...centroid(p, this.asset.eyes.l));
    let top = -Infinity;
    for (const i of body.map) if (Math.abs(p[i * 3]) < 0.02) top = Math.max(top, p[i * 3 + 1]);
    const R = (top - eyeL.y) * 1.05; // head size unit
    /** Highest body vertex near (x, z) on the head. */
    const scalp = (x: number, z: number) => {
      let best = v3(x, head.y, z);
      for (const i of body.map) if (Math.abs(p[i * 3] - x) < 0.014 && Math.abs(p[i * 3 + 2] - z) < 0.02 && p[i * 3 + 1] > best.y) best = v3(p[i * 3], p[i * 3 + 1], p[i * 3 + 2]);
      return best;
    };
    const headZ = (this.restMap.get("Head")!.z + eyeL.z) / 2;
    const color = tint ?? race.furColor ?? "#c79a80";
    const fur: Omit<MaterialSpec, "style"> = { surface: "fur", furColor: color, furPattern: race.furPattern === "stripes" ? "stripes" : "plain" };
    const inner: Omit<MaterialSpec, "style"> = { surface: "plain", color: "#c9817d" };
    const horn: Omit<MaterialSpec, "style"> = { surface: "leather", color: "#2e2623" };
    const ivory: Omit<MaterialSpec, "style"> = { surface: "plain", color: "#efe6cf" };

    for (const part of race.parts) {
      if (part === "catEars" || part === "dogEars" || part === "rabbitEars" || part === "bearEars") {
        const cfg = { catEars: [0.7, 0.75, 0, 0.32], dogEars: [0.66, 1.0, 0.1, 0.45], rabbitEars: [0.5, 2.1, 0.3, 0.13], bearEars: [0.68, 0.55, 1, 0.55] }[part];
        for (const side of [1, -1]) {
          const at = scalp(side * R * (part === "rabbitEars" ? 0.28 : 0.48), headZ - R * 0.15);
          const place = (g: THREE.BufferGeometry, dz: number) => {
            g.rotateY(-side * 0.25).rotateZ(-side * cfg[3]);
            g.translate(at.x, at.y - R * 0.16, at.z + dz);
            return g;
          };
          this.rigid(place(acc.earGeometry(R * cfg[0], R * cfg[1], cfg[2]), 0), "Head", fur);
          this.rigid(place(acc.earGeometry(R * cfg[0] * 0.55, R * cfg[1] * 0.75, cfg[2]).translate(0, R * 0.05, 0), R * cfg[0] * 0.06), "Head", inner, false);
        }
      } else if (part === "horns") {
        for (const side of [1, -1]) {
          const at = scalp(side * R * 0.42, headZ);
          const pts = [at.clone().add(v3(0, -0.02, 0)), at.clone().add(v3(side * R * 0.3, R * 0.35, -R * 0.12)), at.clone().add(v3(side * R * 0.42, R * 0.55, -R * 0.6)), at.clone().add(v3(side * R * 0.3, R * 0.5, -R * 1.05))];
          this.rigid(acc.taperedTube(pts, (t) => R * 0.15 * (1 - t * 0.93)), "Head", horn);
        }
      } else if (part === "tusks" || part === "fangs") {
        const teeth = this.asset.meshes[part === "tusks" ? "helper-lower-teeth" : "helper-upper-teeth"];
        let front = -Infinity, y = 0;
        for (const i of teeth.map) if (p[i * 3 + 2] > front) [front, y] = [p[i * 3 + 2], p[i * 3 + 1]];
        for (const side of [1, -1]) {
          const at = v3(side * (part === "tusks" ? 0.022 : 0.012), y, front);
          const pts = part === "tusks"
            ? [at, at.clone().add(v3(side * 0.006, 0.018, 0.016)), at.clone().add(v3(side * 0.009, 0.042, 0.015))]
            : [at.clone().add(v3(0, 0.004, 0)), at.clone().add(v3(0, -0.007, 0.004)), at.clone().add(v3(0, -0.017, 0.004))];
          this.rigid(acc.taperedTube(pts, (t) => (part === "tusks" ? 0.0062 : 0.0028) * (1 - t * 0.9), 10, 8), "Head", ivory, false);
        }
      } else if (part === "claws") {
        this.asset.bones.forEach((bone) => {
          if (!/Hand(Index|Middle|Ring|Pinky|Thumb)3$/.test(bone.name)) return;
          const a = this.restMap.get(bone.name)!;
          const b = v3(...centroid(p, bone.tail));
          const d = b.clone().sub(a).normalize();
          const pts = [b.clone().addScaledVector(d, -0.008), b.clone().addScaledVector(d, 0.012), b.clone().addScaledVector(d, 0.024).add(v3(0, -0.01, 0))];
          this.rigid(acc.taperedTube(pts, (t) => 0.0055 * (1 - t * 0.9), 8, 6), bone.name, horn, false);
        });
      } else if (part === "catTail" || part === "dogTail" || part === "puffTail" || part === "bearTail" || part === "dragonTail") {
        const spec = {
          catTail: { length: 0.85, lift: 0.22, radius: (t: number) => 0.028 * (1 - t * 0.35) },
          dogTail: { length: 0.62, lift: 0.12, radius: (t: number) => 0.035 + Math.sin(t * Math.PI) * 0.035 - t * 0.03 },
          puffTail: { length: 0.14, lift: 0.04, radius: (t: number) => 0.015 + Math.sin(t * Math.PI) * 0.06 },
          bearTail: { length: 0.17, lift: 0, radius: (t: number) => 0.055 * (1 - t * 0.6) },
          dragonTail: { length: 1.25, lift: 0.1, radius: (t: number) => 0.09 * (1 - t) + 0.008 },
        }[part];
        const material = createMaterial({ ...(part === "dragonTail" ? { surface: "scales" as const, map: skin.map, tint: color } : fur), style: this.config.style, skinned: false });
        this.addDynamic(acc.tail(spec, material));
      } else if (part === "wings") {
        const membrane = createMaterial({ surface: "leather", color: "#5e2320", doubleSide: true, style: this.config.style, skinned: false });
        const bone = createMaterial({ surface: "leather", color: "#2c1412", style: this.config.style, skinned: false });
        this.addDynamic(acc.wings(membrane, bone, this.restMap.get("Hips")!.y / 0.95));
      } else if (part === "horse") {
        const coat = createMaterial({ surface: "fur", furColor: this.config.hair.color, furPattern: "plain", style: this.config.style, skinned: false });
        const hoof = createMaterial({ surface: "leather", color: "#201713", style: this.config.style, skinned: false });
        this.addDynamic(acc.horseBody(coat, hoof, this.restMap.get("Hips")!.y));
      } else if (part === "snake") {
        const material = createMaterial({ surface: "scales", color: "#ffffff", map: skin.map, tint: color, style: this.config.style, skinned: false });
        this.addDynamic(acc.snakeBody(material, this.restMap.get("Hips")!.y, this.measures.hipWidth * 0.95));
      }
    }
  }

  /** Armour plates are shells of body faces, so they conform to every morph and share the skinning. */
  private addArmor(p: Float32Array, n: Float32Array, curvature: Float32Array, legs: Set<number>, noLegs: boolean) {
    const a = this.config.armor;
    if (!a.chest && !a.pauldrons && !a.bracers && !a.greaves) return;
    const { skinIndex, skinWeight } = this.asset;
    const body = this.asset.meshes.body;
    const dominant = (v: number) => this.rig.names[skinIndex[v * 4]];
    const shoulderL = this.restMap.get("LeftArm")!;
    const chestY = this.restMap.get("Spine1")!.y, neckY = this.restMap.get("Neck")!.y;
    const hipY = this.restMap.get("Hips")!.y;
    const piece = (test: (v: number) => boolean, offset: number, smoothing = 2) => {
      const shell = new Float32Array(p);
      const keep = new Uint8Array(p.length / 3);
      for (const v of body.map) {
        keep[v] = test(v) ? 1 : 0;
        for (let c = 0; c < 3; c++) shell[v * 3 + c] = p[v * 3 + c] + n[v * 3 + c] * offset;
      }
      const index: number[] = [];
      const near = new Map<number, Set<number>>();
      for (let t = 0; t < body.index.length; t += 3) {
        const tri = [body.index[t], body.index[t + 1], body.index[t + 2]];
        if (!tri.every((i) => keep[body.map[i]])) continue;
        index.push(...tri);
        for (const i of tri) for (const j of tri) if (i !== j) (near.get(body.map[i]) ?? near.set(body.map[i], new Set()).get(body.map[i])!).add(body.map[j]);
      }
      // Laplacian smoothing turns skin-tight shells into rigid-looking plates that never sink below the offset.
      for (let pass = 0; pass < smoothing; pass++) {
        const previous = new Float32Array(shell);
        for (const [v, ring] of near) {
          for (let c = 0; c < 3; c++) {
            let sum = 0;
            for (const w of ring) sum += previous[w * 3 + c];
            shell[v * 3 + c] = previous[v * 3 + c] * 0.4 + (sum / ring.size) * 0.6;
          }
          let depth = 0;
          for (let c = 0; c < 3; c++) depth += (shell[v * 3 + c] - p[v * 3 + c]) * n[v * 3 + c];
          if (depth < offset) for (let c = 0; c < 3; c++) shell[v * 3 + c] += n[v * 3 + c] * (offset - depth);
        }
      }
      const geometry = this.skinGeometry(shell, { ...body, index: new Uint16Array(index) }, skinIndex, skinWeight, n, curvature, null, null);
      this.addSkinned(geometry, createMaterial({ style: this.config.style, surface: "metal", color: a.color, doubleSide: true }), false);
    };
    if (a.chest) piece((v) => /^(Spine|Spine1|Spine2|.*Shoulder)$/.test(dominant(v)) && p[v * 3 + 1] > chestY - 0.1 && p[v * 3 + 1] < neckY - 0.035 && Math.abs(p[v * 3]) < Math.abs(shoulderL.x) * 0.88, 0.022, 14);
    if (a.pauldrons) piece((v) => /(Arm|Shoulder)$/.test(dominant(v)) && !/Fore/.test(dominant(v)) && Math.hypot(Math.abs(p[v * 3]) - Math.abs(shoulderL.x), p[v * 3 + 1] - shoulderL.y) < 0.11, 0.036);
    if (a.bracers) piece((v) => /ForeArm$/.test(dominant(v)) && skinWeight[v * 4] > 0.6, 0.016);
    if (a.greaves && !noLegs) piece((v) => /(Left|Right)Leg$/.test(dominant(v)) && legs.has(skinIndex[v * 4]) && p[v * 3 + 1] < hipY * 0.52 && p[v * 3 + 1] > hipY * 0.08, 0.02);
  }

  private addCloth(noLegs: boolean) {
    const c = this.config;
    const { waistRadius, hipWidth, chestDepth } = this.measures;
    const hips = this.restMap.get("Hips")!, spine = this.restMap.get("Spine2")!, neck = this.restMap.get("Neck")!;
    const horse = RACES[c.race].parts.includes("horse");
    const legCapsules = (ctx: acc.FrameContext) => {
      if (!horse) return ctx.capsules;
      const h = ctx.pos("Hips");
      return [...ctx.capsules, { a: [h.x, h.y - 0.07, h.z], b: [h.x, h.y - 0.07, h.z - 0.72], r: 0.25 } as Capsule];
    };
    if (c.cape.on) {
      const width = Math.abs(this.restMap.get("LeftArm")!.x) * 1.9;
      const length = neck.y * 0.72;
      const rows = 14, cols = 11;
      const rest = Array.from({ length: rows }, (_, r) => {
        const t = r / (rows - 1);
        return Array.from({ length: cols }, (_, col) => {
          const u = col / (cols - 1) - 0.5;
          const edge = Math.abs(u) * 2;
          return v3(u * width * (1 + t * 0.55), neck.y - 0.035 - t * length - edge * edge * 0.02 * (1 - t), spine.z - chestDepth * 0.9 - 0.04 + edge * edge * 0.07 - t * 0.09);
        });
      });
      const material = createMaterial({ style: c.style, surface: "linen", color: c.cape.color, doubleSide: true, skinned: false });
      this.addDynamic(acc.clothSheet(rest, () => "Spine2", false, material, legCapsules));
    }
    if (c.skirt.on && !noLegs) {
      const rows = 9, cols = 26;
      const top = hips.y + 0.07;
      const length = top * (0.2 + c.skirt.length * 0.72);
      const rest = Array.from({ length: rows }, (_, r) => {
        const t = r / (rows - 1);
        const radius = waistRadius * 1.08 + (hipWidth * 0.55 + 0.03) * Math.min(1, t * 2.5) + t * 0.09 * c.skirt.length;
        return Array.from({ length: cols }, (_, col) => {
          const a = (col / cols) * Math.PI * 2;
          return v3(Math.sin(a) * radius, top - t * length, hips.z + Math.cos(a) * radius * 0.82);
        });
      });
      const material = createMaterial({ style: c.style, surface: "linen", color: c.skirt.color, doubleSide: true, skinned: false });
      this.addDynamic(acc.clothSheet(rest, () => "Hips", true, material, legCapsules, 0.012));
    }
  }

  private measure(p: Float32Array) {
    const body = this.asset.meshes.body;
    const hips = this.restMap.get("Hips")!, spine2 = this.restMap.get("Spine2")!, spine = this.restMap.get("Spine1")!;
    let hipW = 0.1, chest = 0.08, waist = 0.08, top = 0;
    for (const i of body.map) {
      const x = Math.abs(p[i * 3]), y = p[i * 3 + 1], z = p[i * 3 + 2];
      top = Math.max(top, y);
      if (Math.abs(y - hips.y) < 0.04 && x < 0.3) hipW = Math.max(hipW, x);
      if (Math.abs(y - spine2.y) < 0.04 && x < 0.08) chest = Math.max(chest, spine2.z - z);
      if (Math.abs(y - spine.y) < 0.03 && x < 0.22) waist = Math.max(waist, x);
    }
    const eye = centroid(p, this.asset.eyes.l);
    this.measures = { hipWidth: hipW, chestDepth: chest, waistRadius: waist, headRadius: (top - eye[1]) * 1.0 };

    // Anatomical references used by the face panel.
    const width = (region: number[]) => {
      let max = 0;
      for (const v of region) max = Math.max(max, Math.abs(p[v * 3]));
      return max * 2;
    };
    const span = (name: string, axis: number) => {
      const [start, count] = this.asset.morphs.targets[name] ?? [0, 0];
      let min = Infinity, max = -Infinity;
      for (let i = start; i < start + count; i++) {
        const v = this.asset.morphs.index[i];
        min = Math.min(min, p[v * 3 + axis]);
        max = Math.max(max, p[v * 3 + axis]);
      }
      return Number.isFinite(min) ? max - min : 0;
    };
    const innerEyes = Math.abs(eye[0]) * 2 - 0.031;
    const nostrils = width(this.asset.noseRegion.filter((v) => p[v * 3 + 2] > eye[2] && p[v * 3 + 1] < eye[1] - 0.025 && Math.abs(p[v * 3]) < 0.03));
    const upper = span("d/mouth-upperlip-volume+", 1), lower = span("d/mouth-lowerlip-volume+", 1);
    const ears = this.asset.earRegion.filter((v) => p[v * 3] > 0.05);
    const earCentre = ears.length ? centroid(p, ears)[1] : eye[1];
    this.stats = {
      height: top,
      triangles: 0,
      noseToEye: innerEyes > 0 ? nostrils / innerEyes : 0,
      lipRatio: upper > 0 ? lower / upper : 0,
      earAlignment: (earCentre - (eye[1] - 0.022)) * 100,
      heads: top / Math.max(0.05, (top - this.restMap.get("Head")!.y) * 1.25),
    };
  }

  private oilZones(p: Float32Array) {
    const out = new Float32Array(p.length / 3);
    const eyes = [centroid(p, this.asset.eyes.l), centroid(p, this.asset.eyes.r)];
    const head = this.restMap.get("Head")!;
    for (let v = 0; v < out.length; v++) {
      const x = p[v * 3], y = p[v * 3 + 1], z = p[v * 3 + 2];
      if (y < head.y) continue;
      const lids = Math.max(...eyes.map((e) => 1 - Math.hypot(x - e[0], y - e[1], z - e[2]) / 0.032));
      const nose = 1 - Math.hypot(x * 1.6, (y - (eyes[0][1] - 0.022)) * 0.9) / 0.05;
      const forehead = 1 - Math.hypot(x * 0.6, y - (eyes[0][1] + 0.05)) / 0.045;
      out[v] = z > head.z + 0.04 ? Math.max(0, Math.min(1, Math.max(lids, nose, forehead) * 1.6)) : 0;
    }
    return out;
  }

  private updateUniforms(c: CharacterConfig, p: Float32Array) {
    uniforms.uPores.value = c.skin.pores;
    uniforms.uWrinkles.value = c.skin.wrinkles;
    uniforms.uMicro.value = c.skin.micro;
    uniforms.uOil.value = c.skin.oil;
    uniforms.uDry.value = c.skin.dryness;
    uniforms.uScars.value = c.skin.scars;
    uniforms.uDirt.value = c.detailing.enabled ? c.detailing.dirt : 0;
    uniforms.uWear.value = c.detailing.enabled ? c.detailing.wear : 0;
    uniforms.uGrunge.value = c.detailing.enabled ? c.detailing.grunge : 0;
    uniforms.uGrungeScale.value = c.detailing.scale;

    const body = this.asset.meshes.body;
    uniforms.uNeck.value = this.restMap.get("Neck")!.y;
    let tip = v3(0, 0, -1);
    const eyeY = centroid(p, this.asset.eyes.l)[1];
    for (const v of this.asset.noseRegion) if (Math.abs(p[v * 3]) < 0.008 && p[v * 3 + 1] < eyeY - 0.005 && p[v * 3 + 2] > tip.z) tip = v3(p[v * 3], p[v * 3 + 1], p[v * 3 + 2]);
    uniforms.uNose.value.copy(tip);
    const surface = (x: number, y: number) => {
      let best = v3(x, y, -1);
      for (const i of body.map) if (Math.abs(p[i * 3] - x) < 0.012 && Math.abs(p[i * 3 + 1] - y) < 0.012 && p[i * 3 + 2] > best.z) best = v3(x, y, p[i * 3 + 2]);
      return best;
    };
    const eye = v3(...centroid(p, this.asset.eyes.l));
    const chest = this.restMap.get("Spine2")!, fore = this.restMap.get("LeftForeArm")!, hand = this.restMap.get("LeftHand")!, arm = this.restMap.get("RightArm")!;
    const mid = fore.clone().lerp(hand, 0.45);
    const scars: [V, V][] = [
      [surface(eye.x + 0.012, eye.y + 0.035), surface(eye.x - 0.004, eye.y - 0.04)],
      [surface(-eye.x - 0.02, eye.y - 0.035), surface(-eye.x + 0.012, eye.y - 0.065)],
      [surface(-0.1, chest.y + 0.07), surface(0.06, chest.y - 0.08)],
      [mid.clone().add(v3(-0.04, 0.025, 0.02)), mid.clone().add(v3(0.04, -0.005, 0.038))],
      [arm.clone().add(v3(-0.03, 0.035, 0.03)), arm.clone().add(v3(-0.12, 0.005, 0.045))],
      [surface(0.01, eye.y - 0.075), surface(0.022, eye.y - 0.103)],
    ];
    scars.forEach(([a, b], i) => {
      uniforms.uScarA.value[i].copy(a);
      uniforms.uScarB.value[i].copy(b);
    });
  }

  private addScalpCap(p: Float32Array, n: Float32Array) {
    const roots = new Set(this.scalpVertices(p));
    const body = this.asset.meshes.body;
    const index: number[] = [];
    for (let t = 0; t < body.index.length; t += 3) {
      const tri = [body.index[t], body.index[t + 1], body.index[t + 2]];
      if (tri.every((i) => roots.has(body.map[i]))) index.push(...tri);
    }
    const shell = new Float32Array(p);
    for (const v of roots) for (let c = 0; c < 3; c++) shell[v * 3 + c] += n[v * 3 + c] * 0.0025;
    const geometry = this.skinGeometry(shell, { ...body, index: new Uint16Array(index) }, this.asset.skinIndex, this.asset.skinWeight, n, null, null, null);
    this.addSkinned(geometry, createMaterial({ style: this.config.style, surface: "hair", color: darken(this.config.hair.color) }), false);
  }

  private scalpVertices(p: Float32Array): number[] {
    const eye = centroid(p, this.asset.eyes.l);
    const head = this.rig.names.indexOf("Head");
    const headZ = this.restMap.get("Head")!.z;
    const candidates: number[] = [];
    for (const v of new Set(this.asset.meshes.body.map)) {
      if (this.asset.skinIndex[v * 4] !== head) continue;
      const y = p[v * 3 + 1], z = p[v * 3 + 2], x = Math.abs(p[v * 3]);
      const hairline = y > eye[1] + 0.062 || (z < headZ + 0.012 && y > eye[1] - 0.01 && x < 0.1) || (z < headZ - 0.02 && y > eye[1] - 0.06);
      if (hairline) candidates.push(v);
    }
    return candidates;
  }

  private scalpGuides(p: Float32Array, n: Float32Array, density: number): acc.Guide[] {
    const candidates = this.scalpVertices(p);
    const count = Math.round(candidates.length * (0.15 + density * 0.85));
    return candidates
      .map((v) => [v, (v * 2654435761) % 4294967296] as const)
      .sort((a, b) => a[1] - b[1])
      .slice(0, Math.min(count, 420))
      .map(([v]) => ({ root: v3(p[v * 3], p[v * 3 + 1], p[v * 3 + 2]), normal: v3(n[v * 3], n[v * 3 + 1], n[v * 3 + 2]) }));
  }

  private skull(p: Float32Array): acc.Skull {
    const eye = centroid(p, this.asset.eyes.l);
    const head = this.rig.names.indexOf("Head");
    let top = eye[1], back = eye[2], front = eye[2], side = 0.05;
    for (const v of this.asset.meshes.body.map) {
      if (this.asset.skinIndex[v * 4] !== head) continue;
      const x = Math.abs(p[v * 3]), y = p[v * 3 + 1], z = p[v * 3 + 2];
      top = Math.max(top, y);
      if (y > eye[1]) back = Math.min(back, z);
      if (y > eye[1] + 0.03 && y < eye[1] + 0.05) front = Math.max(front, z);
      // Skull width is sampled above the ears.
      if (y > eye[1] + 0.035) side = Math.max(side, x);
    }
    const centre = v3(0, eye[1], (front + back) / 2);
    return { centre, radii: v3(side * 1.04, (top - eye[1]) * 1.02, ((front - back) / 2) * 1.02) };
  }

  private beardGuides(p: Float32Array, n: Float32Array): acc.Guide[] {
    const teeth = centroid(p, Array.from(this.asset.meshes["helper-lower-teeth"].map));
    const out: acc.Guide[] = [];
    const head = this.rig.names.indexOf("Head");
    for (const v of new Set(this.asset.meshes.body.map)) {
      const x = p[v * 3], y = p[v * 3 + 1], z = p[v * 3 + 2];
      if (this.asset.skinIndex[v * 4] !== head || y > teeth[1] - 0.012 || y < teeth[1] - 0.075 || z < teeth[2] - 0.055 || Math.abs(x) > 0.075 || n[v * 3 + 1] > 0.5) continue;
      out.push({ root: v3(x, y, z), normal: v3(n[v * 3], n[v * 3 + 1] - 0.5, n[v * 3 + 2]).normalize() });
    }
    return out.filter((_, i) => i % 2 === 0).slice(0, 220);
  }

  // ---------------------------------------------------------------- per frame
  setExpressions(values: Record<string, number>) {
    for (const mesh of this.morphMeshes) {
      if (!mesh.morphTargetInfluences) mesh.updateMorphTargets();
      EXPRESSIONS.forEach((name, i) => (mesh.morphTargetInfluences![i] = values[name] ?? 0));
    }
  }

  animate(pose: Pose, dt: number, time: number, speed: number, travel: [number, number]) {
    if (!this.rig) return;
    const solved = solvePose(this.rig, pose, this.config.posture, this.armSpread);
    const hips = this.rig.names.indexOf("Hips");
    solved.local.forEach((q, i) => this.bones[i].quaternion.copy(q));
    this.bones[hips].position.set(solved.positions[hips].x, solved.positions[hips].y, solved.positions[hips].z);
    this.boneRoot.updateMatrixWorld(true);

    const flex = jointFlexion(this.rig, solved);
    uniforms.uFlex.value.set(...(flex.map((f) => Math.min(1, f / 2.2)) as [number, number, number, number]));

    this.rig.names.forEach((name, i) => {
      this.frame.pos.set(name, solved.positions[i]);
      this.frame.quat.set(name, solved.world[i]);
    });
    this.skinned.position.set(travel[0], 0, travel[1]);
    this.extras.position.copy(this.skinned.position);
    const at = (n: string) => this.frame.pos.get(n)!;
    const capsule = (a: string, b: string, r: number): Capsule => ({ a: at(a).toArray(), b: at(b).toArray(), r });
    const { hipWidth, chestDepth, headRadius, waistRadius } = this.measures;
    this.capsules = [
      capsule("Hips", "Spine2", Math.max(chestDepth, waistRadius) * 0.98),
      capsule("Spine2", "Neck", chestDepth),
      capsule("LeftUpLeg", "LeftLeg", hipWidth * 0.55), capsule("RightUpLeg", "RightLeg", hipWidth * 0.55),
      capsule("LeftLeg", "LeftFoot", 0.075), capsule("RightLeg", "RightFoot", 0.075),
      { a: at("Head").clone().add(v3(0, headRadius * 0.5, 0)).toArray(), b: at("Head").clone().add(v3(0, headRadius * 0.9, 0)).toArray(), r: headRadius * 0.82 },
    ];
    const ctx: acc.FrameContext = {
      dt, time, speed,
      pos: (n) => this.frame.pos.get(n)!,
      quat: (n) => this.frame.quat.get(n)!,
      rest: (n) => this.restMap.get(n)!,
      capsules: this.capsules,
    };
    for (const d of this.dynamics) d.update(ctx);
  }

  /** Standing hip height, used to scale root motion. */
  get hipHeight() {
    return this.restMap.get("Hips")?.y ?? 0.95;
  }

  private disposeMeshes() {
    for (const root of [this.skinned, this.extras]) {
      root.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        mesh.geometry.dispose();
        (mesh.material as THREE.Material).dispose();
      });
      root.clear();
    }
    this.dynamics = [];
    this.morphMeshes = [];
  }

  /** Plain glTF-friendly clone: LBS skinned meshes with standard materials, plus an optional baked clip. */
  exportScene(clip?: { times: number[]; poses: Pose[] }) {
    const scene = new THREE.Group();
    scene.name = this.config.name;
    scene.scale.copy(this.group.scale);
    const bones = this.rig.names.map((name, i) => {
      const b = new THREE.Bone();
      b.name = `mixamorig${name}`;
      const p = this.rig.parents[i];
      b.position.set(...this.rig.rest[i]);
      if (p >= 0) b.position.sub(v3(...this.rig.rest[p]));
      return b;
    });
    bones.forEach((b, i) => (this.rig.parents[i] >= 0 ? bones[this.rig.parents[i]] : scene).add(b));
    scene.updateMatrixWorld(true);
    const skeleton = new THREE.Skeleton(bones);
    this.skinned.children.forEach((o) => {
      const source = o as THREE.SkinnedMesh;
      const m = source.material as THREE.MeshStandardMaterial;
      if (m.side === THREE.BackSide) return;
      const geometry = source.geometry.clone();
      geometry.deleteAttribute("aCorr");
      geometry.deleteAttribute("aZone");
      const material = new THREE.MeshStandardMaterial({ color: m.color, map: m.map, roughness: 0.7, alphaTest: m.alphaTest, side: m.side, transparent: m.alphaTest > 0 });
      const mesh = new THREE.SkinnedMesh(geometry, material);
      scene.add(mesh);
      mesh.bind(skeleton, mesh.matrixWorld);
    });
    const animations: THREE.AnimationClip[] = [];
    if (clip) {
      const tracks: THREE.KeyframeTrack[] = [];
      const solved = clip.poses.map((pose) => solvePose(this.rig, pose, this.config.posture, this.armSpread));
      bones.forEach((b, i) => tracks.push(new THREE.QuaternionKeyframeTrack(`${b.name}.quaternion`, clip.times, solved.flatMap((s) => s.local[i].toArray()))));
      const hips = this.rig.names.indexOf("Hips");
      tracks.push(new THREE.VectorKeyframeTrack(`${bones[hips].name}.position`, clip.times, solved.flatMap((s) => s.positions[hips].toArray())));
      animations.push(new THREE.AnimationClip("motion", -1, tracks));
    }
    return { scene, animations };
  }
}

function autoSkin(c: CharacterConfig) {
  const age = c.age < 38 ? "young" : c.age < 60 ? "middleage" : "old";
  const eth = (Object.entries(c.ethnicity) as [string, number][]).sort((a, b) => b[1] - a[1])[0][0];
  return `${age}_${eth}_${c.sex > 0.5 ? "male" : "female"}`;
}

const darken = (hex: string) => `#${new THREE.Color(hex).multiplyScalar(0.55).getHexString()}`;

/** Smooth normals computed on source vertices so UV seams stay invisible. */
export function normals(source: Float32Array, mesh: MeshData): Float32Array {
  const out = new Float32Array(source.length);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (let t = 0; t < mesh.index.length; t += 3) {
    const ids = [mesh.map[mesh.index[t]], mesh.map[mesh.index[t + 1]], mesh.map[mesh.index[t + 2]]];
    a.fromArray(source, ids[0] * 3);
    b.fromArray(source, ids[1] * 3).sub(a);
    c.fromArray(source, ids[2] * 3).sub(a);
    b.cross(c);
    for (const v of ids) {
      out[v * 3] += b.x;
      out[v * 3 + 1] += b.y;
      out[v * 3 + 2] += b.z;
    }
  }
  for (let i = 0; i < out.length; i += 3) {
    const len = Math.hypot(out[i], out[i + 1], out[i + 2]) || 1;
    out[i] /= len;
    out[i + 1] /= len;
    out[i + 2] /= len;
  }
  return out;
}

/** Mean signed curvature per vertex: positive in cavities, negative on convex edges. */
export function tuckUnder(source: Float32Array, mesh: MeshData, garments: Float32Array[], reach = 0.022, depth = 0.006): Float32Array {
  if (!garments.length) return source;
  const cell = (x: number, y: number, z: number) => `${Math.floor(x / reach)},${Math.floor(y / reach)},${Math.floor(z / reach)}`;
  const grid = new Set<string>();
  for (const g of garments) for (let i = 0; i < g.length; i += 3) grid.add(cell(g[i], g[i + 1], g[i + 2]));
  const n = normals(source, mesh);
  const out = new Float32Array(source);
  for (const v of new Set(mesh.map)) {
    if (!grid.has(cell(source[v * 3], source[v * 3 + 1], source[v * 3 + 2]))) continue;
    for (let a = 0; a < 3; a++) out[v * 3 + a] -= n[v * 3 + a] * depth;
  }
  return out;
}

export function curvatureOf(source: Float32Array, n: Float32Array, mesh: MeshData): Float32Array {
  const sum = new Float32Array(source.length / 3), count = new Uint16Array(source.length / 3);
  for (let t = 0; t < mesh.index.length; t += 3) {
    for (let e = 0; e < 3; e++) {
      const i = mesh.map[mesh.index[t + e]], j = mesh.map[mesh.index[t + ((e + 1) % 3)]];
      const dx = source[j * 3] - source[i * 3], dy = source[j * 3 + 1] - source[i * 3 + 1], dz = source[j * 3 + 2] - source[i * 3 + 2];
      const len = Math.hypot(dx, dy, dz) || 1;
      const d = (dx * n[i * 3] + dy * n[i * 3 + 1] + dz * n[i * 3 + 2]) / len;
      sum[i] += d;
      sum[j] -= (dx * n[j * 3] + dy * n[j * 3 + 1] + dz * n[j * 3 + 2]) / len;
      count[i]++;
      count[j]++;
    }
  }
  for (let i = 0; i < sum.length; i++) if (count[i]) sum[i] /= count[i];
  return sum;
}
