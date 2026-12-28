/** Dual-quaternion skinning: GLSL used by the renderer plus a CPU reference used by the tests. */
import { Quaternion, Vector3 } from "three";

export interface Rigid {
  rotation: Quaternion;
  translation: Vector3;
}

export function skinDualQuat(point: Vector3, bones: Rigid[], weights: number[]): Vector3 {
  const real = [0, 0, 0, 0];
  const dual = [0, 0, 0, 0];
  const pivot = bones[0].rotation;
  bones.forEach((bone, i) => {
    const q = bone.rotation;
    const sign = pivot.dot(q) < 0 ? -1 : 1;
    const t = bone.translation;
    const d = new Quaternion(t.x, t.y, t.z, 0).multiply(q);
    [q.x, q.y, q.z, q.w].forEach((v, k) => (real[k] += v * sign * weights[i]));
    [d.x, d.y, d.z, d.w].forEach((v, k) => (dual[k] += v * sign * weights[i] * 0.5));
  });
  const len = Math.hypot(...real);
  const r = new Quaternion(real[0] / len, real[1] / len, real[2] / len, real[3] / len);
  const d = new Quaternion(dual[0] / len, dual[1] / len, dual[2] / len, dual[3] / len);
  const t = d.multiply(r.clone().conjugate());
  return point.clone().applyQuaternion(r).add(new Vector3(t.x, t.y, t.z).multiplyScalar(2));
}

export function skinLinear(point: Vector3, bones: Rigid[], weights: number[]): Vector3 {
  const out = new Vector3();
  bones.forEach((b, i) => out.addScaledVector(point.clone().applyQuaternion(b.rotation).add(b.translation), weights[i]));
  return out;
}

/** Appended after <skinning_pars_vertex>. Assumes rigid (unscaled) bone matrices. */
export const DQS_PARS = /* glsl */ `
#ifdef USE_SKINNING
uniform float uDqs;
vec4 dqsQuat(mat4 m) {
  float t = m[0][0] + m[1][1] + m[2][2];
  vec4 q;
  if (t > 0.0) { float s = sqrt(t + 1.0) * 2.0; q = vec4(m[1][2] - m[2][1], m[2][0] - m[0][2], m[0][1] - m[1][0], 0.25 * s * s) / s; }
  else if (m[0][0] > m[1][1] && m[0][0] > m[2][2]) { float s = sqrt(1.0 + m[0][0] - m[1][1] - m[2][2]) * 2.0; q = vec4(0.25 * s * s, m[1][0] + m[0][1], m[2][0] + m[0][2], m[1][2] - m[2][1]) / s; }
  else if (m[1][1] > m[2][2]) { float s = sqrt(1.0 + m[1][1] - m[0][0] - m[2][2]) * 2.0; q = vec4(m[1][0] + m[0][1], 0.25 * s * s, m[2][1] + m[1][2], m[2][0] - m[0][2]) / s; }
  else { float s = sqrt(1.0 + m[2][2] - m[0][0] - m[1][1]) * 2.0; q = vec4(m[2][0] + m[0][2], m[2][1] + m[1][2], 0.25 * s * s, m[0][1] - m[1][0]) / s; }
  return q;
}
vec4 dqsMul(vec4 a, vec4 b) {
  return vec4(a.w * b.xyz + b.w * a.xyz + cross(a.xyz, b.xyz), a.w * b.w - dot(a.xyz, b.xyz));
}
mat4 dqsBlend(mat4 m0, mat4 m1, mat4 m2, mat4 m3, vec4 w) {
  vec4 r0 = dqsQuat(m0);
  vec4 real = vec4(0.0), dual = vec4(0.0);
  mat4 ms[4] = mat4[4](m0, m1, m2, m3);
  for (int i = 0; i < 4; i++) {
    vec4 q = i == 0 ? r0 : dqsQuat(ms[i]);
    float s = dot(r0, q) < 0.0 ? -w[i] : w[i];
    real += q * s;
    dual += dqsMul(vec4(ms[i][3].xyz, 0.0), q) * (0.5 * s);
  }
  float len = length(real);
  real /= len; dual /= len;
  vec3 t = 2.0 * (real.w * dual.xyz - dual.w * real.xyz + cross(real.xyz, dual.xyz));
  float x = real.x, y = real.y, z = real.z, v = real.w;
  return mat4(
    1.0 - 2.0 * (y * y + z * z), 2.0 * (x * y + z * v), 2.0 * (x * z - y * v), 0.0,
    2.0 * (x * y - z * v), 1.0 - 2.0 * (x * x + z * z), 2.0 * (y * z + x * v), 0.0,
    2.0 * (x * z + y * v), 2.0 * (y * z - x * v), 1.0 - 2.0 * (x * x + y * y), 0.0,
    t, 1.0);
}
#endif
`;

export const DQS_BASE = /* glsl */ `
#ifdef USE_SKINNING
  mat4 boneMatX = getBoneMatrix( skinIndex.x );
  mat4 boneMatY = getBoneMatrix( skinIndex.y );
  mat4 boneMatZ = getBoneMatrix( skinIndex.z );
  mat4 boneMatW = getBoneMatrix( skinIndex.w );
  mat4 blendedSkin = uDqs > 0.5
    ? dqsBlend(boneMatX, boneMatY, boneMatZ, boneMatW, skinWeight)
    : skinWeight.x * boneMatX + skinWeight.y * boneMatY + skinWeight.z * boneMatZ + skinWeight.w * boneMatW;
#endif
`;

export const DQS_NORMAL = /* glsl */ `
#ifdef USE_SKINNING
  mat4 skinMatrix = bindMatrixInverse * blendedSkin * bindMatrix;
  objectNormal = vec4( skinMatrix * vec4( objectNormal, 0.0 ) ).xyz;
  #ifdef USE_TANGENT
    objectTangent = vec4( skinMatrix * vec4( objectTangent, 0.0 ) ).xyz;
  #endif
#endif
`;

export const DQS_POSITION = /* glsl */ `
#ifdef USE_SKINNING
  transformed = ( bindMatrixInverse * ( blendedSkin * ( bindMatrix * vec4( transformed, 1.0 ) ) ) ).xyz;
#endif
`;
