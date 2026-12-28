/** Shared, cached loading of the converted MakeHuman assets (the reusable "ingredient library"). */
import * as THREE from "three";
import { unpack } from "@/lib/pack";
import type { MorphLibrary } from "@/lib/morph";
import type { ItemBinding } from "@/lib/binding";

export interface BoneDef {
  name: string;
  parent: number;
  head: number[];
  tail: number[];
}

export interface MeshData {
  map: Uint16Array;
  uv: Float32Array;
  index: Uint16Array;
}

export interface BodyAsset {
  positions: Float32Array;
  skinIndex: Uint8Array;
  skinWeight: Float32Array;
  bones: BoneDef[];
  eyes: { l: number[]; r: number[] };
  meshes: Record<string, MeshData>;
  morphs: MorphLibrary;
  details: string[];
  earRegion: number[];
  noseRegion: number[];
}

export interface CatalogItem {
  id: string;
  category: "outfit" | "shoes" | "hat" | "hair" | "eyebrows" | "eyelashes" | "eyes" | "teeth";
  label: string;
  textures: { map?: string; normal?: string; ao?: string };
}

export interface Catalog {
  license: string;
  items: CatalogItem[];
  eyeColors: string[];
  skins: string[];
}

export interface ItemAsset extends MeshData {
  binding: ItemBinding;
  delete: Uint16Array;
  textures: CatalogItem["textures"];
}

async function fetchBuffer(url: string) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Falha ao carregar ${url} (${res.status})`);
  return res.arrayBuffer();
}

let bodyPromise: Promise<BodyAsset> | null = null;

export function loadBody(): Promise<BodyAsset> {
  bodyPromise ??= (async () => {
    const [bodyBuf, morphBuf] = await Promise.all([fetchBuffer("/assets/body.bin"), fetchBuffer("/assets/morphs.bin")]);
    const body = unpack<{ bones: BoneDef[]; eyes: { l: number[]; r: number[] } }>(bodyBuf);
    const morph = unpack<{ targets: MorphLibrary["targets"]; scale: number; details: string[] }>(morphBuf);
    const a = body.arrays;
    const meshes: Record<string, MeshData> = {};
    for (const key of Object.keys(a)) {
      if (!key.endsWith(".map")) continue;
      const name = key.slice(0, -4);
      meshes[name] = { map: a[key] as Uint16Array, uv: a[`${name}.uv`] as Float32Array, index: a[`${name}.index`] as Uint16Array };
    }
    const morphs: MorphLibrary = { targets: morph.meta.targets, scale: morph.meta.scale, index: morph.arrays.index, delta: morph.arrays.delta };
    const region = (...names: string[]) => {
      const set = new Set<number>();
      for (const name of names) {
        const [start, count] = morphs.targets[name] ?? [0, 0];
        for (let i = start; i < start + count; i++) set.add(morphs.index[i]);
      }
      return [...set];
    };
    return {
      positions: a.positions as Float32Array,
      skinIndex: a.skinIndex as Uint8Array,
      skinWeight: a.skinWeight as Float32Array,
      bones: body.meta.bones,
      eyes: body.meta.eyes,
      meshes,
      morphs,
      details: morph.meta.details,
      earRegion: region("d/ear-size+"),
      noseRegion: region("d/nose-scale-depth+", "d/nose-scale-horiz+"),
    };
  })();
  return bodyPromise;
}

let catalogPromise: Promise<Catalog> | null = null;
export function loadCatalog(): Promise<Catalog> {
  catalogPromise ??= fetch("/api/assets").then((r) => {
    if (!r.ok) throw new Error("Falha ao carregar o catálogo");
    return r.json();
  });
  return catalogPromise;
}

const items = new Map<string, Promise<ItemAsset>>();
export function loadItem(id: string): Promise<ItemAsset> {
  let promise = items.get(id);
  if (!promise) {
    promise = fetchBuffer(`/assets/items/${id}.bin`).then((buffer) => {
      const { meta, arrays } = unpack<{ scale: ItemBinding["scale"]; textures: CatalogItem["textures"] }>(buffer);
      return {
        binding: { refs: arrays.refs, weights: arrays.weights, offsets: arrays.offsets, scale: meta.scale },
        map: arrays.map as Uint16Array,
        uv: arrays.uv as Float32Array,
        index: arrays.index as Uint16Array,
        delete: arrays.delete as Uint16Array,
        textures: meta.textures,
      };
    });
    promise.catch(() => items.delete(id));
    items.set(id, promise);
  }
  return promise;
}

const textures = new Map<string, THREE.Texture>();
const loader = () => new THREE.TextureLoader();

export function texture(file: string, color = true): THREE.Texture {
  const key = `${file}:${color}`;
  let t = textures.get(key);
  if (!t) {
    t = loader().load(`/assets/textures/${file}`);
    if (color) t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    textures.set(key, t);
  }
  return t;
}
