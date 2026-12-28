/** Reader for the compact asset container written by scripts/build_assets.py. */
export type TypedArray = Float32Array | Uint16Array | Int16Array | Uint8Array;

export interface Packed<M = Record<string, unknown>> {
  meta: M;
  arrays: Record<string, TypedArray>;
}

const CTORS = { f: Float32Array, H: Uint16Array, h: Int16Array, B: Uint8Array } as const;

export function unpack<M>(buffer: ArrayBuffer): Packed<M> {
  const headerLength = new DataView(buffer).getUint32(0, true);
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, headerLength)));
  const base = 4 + headerLength;
  const arrays: Record<string, TypedArray> = {};
  for (const [name, spec] of Object.entries(header.arrays as Record<string, { type: keyof typeof CTORS; offset: number; length: number }>)) {
    arrays[name] = new CTORS[spec.type](buffer, base + spec.offset, spec.length);
  }
  return { meta: header as M, arrays };
}
