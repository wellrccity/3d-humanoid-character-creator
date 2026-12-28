/** MakeHuman .mhclo style binding: items follow the body through every morph and inherit its skinning. */
export interface ItemBinding {
  refs: ArrayLike<number>; // 3 body vertices per item vertex
  weights: ArrayLike<number>; // barycentric weights
  offsets: ArrayLike<number>; // metres, in reference space
  scale: ([a: number, b: number, referenceDistance: number] | null)[];
}

export function refit(binding: ItemBinding, body: Float32Array): Float32Array {
  const count = binding.refs.length / 3;
  const out = new Float32Array(count * 3);
  const s = [0, 1, 2].map((axis) => {
    const spec = binding.scale[axis];
    return spec ? Math.abs(body[spec[0] * 3 + axis] - body[spec[1] * 3 + axis]) / spec[2] : 1;
  });
  for (let i = 0; i < count; i++) {
    for (let axis = 0; axis < 3; axis++) {
      let p = binding.offsets[i * 3 + axis] * s[axis];
      for (let k = 0; k < 3; k++) p += body[binding.refs[i * 3 + k] * 3 + axis] * binding.weights[i * 3 + k];
      out[i * 3 + axis] = p;
    }
  }
  return out;
}

/** Transfer skin weights through the barycentric binding, keeping the 4 strongest bones. */
export function transferSkin(refs: ArrayLike<number>, weights: ArrayLike<number>, skinIndex: ArrayLike<number>, skinWeight: ArrayLike<number>) {
  const count = refs.length / 3;
  const index = new Uint16Array(count * 4);
  const weight = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    const acc = new Map<number, number>();
    for (let k = 0; k < 3; k++) {
      const v = refs[i * 3 + k];
      const w = Math.max(0, weights[i * 3 + k]);
      for (let j = 0; j < 4; j++) {
        const value = w * skinWeight[v * 4 + j];
        if (value > 0) acc.set(skinIndex[v * 4 + j], (acc.get(skinIndex[v * 4 + j]) ?? 0) + value);
      }
    }
    const top = [...acc].sort((a, b) => b[1] - a[1]).slice(0, 4);
    const total = top.reduce((sum, [, w]) => sum + w, 0);
    if (!total) weight[i * 4] = 1;
    top.forEach(([bone, w], j) => {
      index[i * 4 + j] = bone;
      weight[i * 4 + j] = w / total;
    });
  }
  return { index, weight };
}
