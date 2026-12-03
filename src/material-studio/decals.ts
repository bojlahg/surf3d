import type { Vec3 } from '../core/model.ts';
import { add, cross, normalize, scale, sub } from '../core/vector.ts';
import type { PartGeometry } from './model.ts';
import { trianglePoints } from './orientation.ts';

export const maxDecals = 4;
export const decalChannels = ['color', 'height', 'roughness', 'metallic'] as const;

export interface Decal {
  readonly id: string;
  readonly name: string;
  readonly face: number;
  readonly barycentric: Vec3;
  readonly image?: string;
  readonly channel: typeof decalChannels[number];
  readonly size: number;
  readonly aspect: number;
  readonly depth: number;
  readonly angle: number;
  readonly roll: number;
  readonly opacity: number;
  readonly tint: string;
  readonly offset: Vec3;
}

export function decalFrame(geometry: PartGeometry, face: number, decal: Decal) {
  const [a, b, c] = trianglePoints(geometry, face);
  const [wa, wb, wc] = decal.barycentric;
  const anchor = add(add(scale(a, wa), scale(b, wb)), scale(c, wc));
  const n = normalize(cross(sub(b, a), sub(c, a)));
  const reference: Vec3 = Math.abs(n[1]) < 0.93 ? [0, 1, 0] : [0, 0, 1];
  const basisU = normalize(cross(reference, n)), basisV = cross(n, basisU);
  const angle = decal.roll * Math.PI / 180;
  const u = add(scale(basisU, Math.cos(angle)), scale(basisV, Math.sin(angle))), v = cross(n, u);
  const [x, y, z] = decal.offset;
  const origin = add(anchor, add(add(scale(basisU, x), scale(basisV, y)), scale(n, z)));
  return { origin, n, u: scale(u, 1 / decal.size), v: scale(v, decal.aspect / decal.size) };
}
