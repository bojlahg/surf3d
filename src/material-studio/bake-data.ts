import type { Vec2, Vec3 } from '../core/model.ts';
import { orientUv, uvBounds, visitUvOverlaps } from '../core/uv-overlap.ts';
import { cross, dot, magnitude, sub } from '../core/vector.ts';
import type { StudioPart } from './model.ts';

export interface BakePartUv {
  readonly name: string;
  readonly geometry: Pick<StudioPart['geometry'], 'uv' | 'indices'>;
}

export interface BakeUvGeometry extends BakePartUv {
  readonly scale?: number;
  readonly geometry: BakePartUv['geometry'] & Pick<StudioPart['geometry'], 'positions'>;
}

export type BakeScope = 'scene' | 'object' | 'region';

export function bakeTargetParts(parts: readonly StudioPart[], scope: BakeScope, selected?: string) {
  if (scope === 'scene') return parts;
  const region = parts.find(part => part.id === selected);
  if (!region) return [];
  if (scope === 'region') return [region];
  const source = region.sourceId ?? region.id;
  return parts.filter(part => (part.sourceId ?? part.id) === source);
}

export class BakeUvError extends Error {}

export function measureBakeUv(parts: readonly BakeUvGeometry[]) {
  let uvArea = 0, surfaceArea = 0, stretchedArea = 0;
  for (const { geometry: { indices, positions, uv }, scale = 1 } of parts) {
    const point = (i: number): Vec3 => [positions[3 * i], positions[3 * i + 1], positions[3 * i + 2]];
    for (let i = 0; i < indices.length; i += 3) {
      const a = indices[i], b = indices[i + 1], c = indices[i + 2];
      const du1 = uv![2 * b] - uv![2 * a], dv1 = uv![2 * b + 1] - uv![2 * a + 1];
      const du2 = uv![2 * c] - uv![2 * a], dv2 = uv![2 * c + 1] - uv![2 * a + 1];
      const doubleUv = Math.abs(du1 * dv2 - du2 * dv1);
      uvArea += doubleUv * 0.5;
      const p = point(a), e1 = sub(point(b), p), e2 = sub(point(c), p);
      const doubleSurface = magnitude(cross(e1, e2));
      if (!(doubleSurface > 0) || !(doubleUv > 0)) continue;
      const area = doubleSurface * scale * scale * 0.5;
      surfaceArea += area;
      const x = magnitude(e1), along = dot(e1, e2) / x, across = doubleSurface / x;
      const ux = du1 / x, vx = dv1 / x;
      const uy = (du2 - ux * along) / across, vy = (dv2 - vx * along) / across;
      // The squared Frobenius norm divided by |det J| equals r + 1/r for the directional stretch ratio r.
      const ratio = (ux * ux + uy * uy + vx * vx + vy * vy) / (doubleUv / doubleSurface);
      if (ratio > 4.25) stretchedArea += area;
    }
  }
  return { uvArea, surfaceArea, stretchedFraction: surfaceArea ? stretchedArea / surfaceArea : 0 };
}

export type BakeUvValidation = { readonly uv: ReturnType<typeof measureBakeUv> } | { readonly error: string };

export function validateBakeUv(parts: readonly BakePartUv[]) {
  const triangles: { name: string; points: Vec2[]; low: Vec2; high: Vec2 }[] = [];
  for (const { name, geometry: { uv, indices } } of parts) {
    if (!uv) throw new BakeUvError(`${name} has no UV0 layout.`);
    if (uv.some(value => !Number.isFinite(value) || value < 0 || value > 1)) throw new BakeUvError(`${name} has UVs outside the 0–1 atlas.`);
    for (let i = 0; i < indices.length; i += 3) {
      const points = Array.from({ length: 3 }, (_, corner): Vec2 => {
        const offset = indices[i + corner] * 2;
        return [uv[offset], uv[offset + 1]];
      });
      if (!points.every(point => point.every(Number.isFinite)) || Math.abs(orientUv(points[0], points[1], points[2])) <= 1e-14) {
        throw new BakeUvError(`${name} has a degenerate UV triangle.`);
      }
      triangles.push({ name, points, ...uvBounds(points) });
    }
  }
  visitUvOverlaps(triangles, (a, b) => {
    const where = a.name === b.name ? a.name : `${a.name} and ${b.name}`;
    throw new BakeUvError(`Overlapping UV triangles in ${where}.`);
  });
}

export function dilateBakePixels(pixels: Uint8Array, size: number, padding: number) {
  if (!padding) return pixels;
  const queue = new Uint32Array(size * size);
  let length = 0;
  const alpha = (p: number) => pixels[4 * p + 3];
  const adjacent = (p: number, visit: (q: number) => void) => {
    if (p % size > 0) visit(p - 1);
    if (p % size < size - 1) visit(p + 1);
    if (p >= size) visit(p - size);
    if (p + size < queue.length) visit(p + size);
  };
  for (let p = 0; p < queue.length; p++) if (alpha(p)) {
    let boundary = false;
    adjacent(p, q => { boundary ||= !alpha(q); });
    if (boundary) queue[length++] = p;
  }
  if (!length && !pixels.some((value, i) => i % 4 === 3 && value > 0)) throw new Error('No UV texels were covered at this resolution.');
  // Grow all island borders together. A texel already claimed by an island is never overwritten.
  for (let radius = 0, start = 0; radius < padding && start < length; radius++) {
    const end = length;
    for (; start < end; start++) {
      const source = queue[start];
      adjacent(source, q => {
        if (alpha(q)) return;
        pixels.copyWithin(4 * q, 4 * source, 4 * source + 4);
        queue[length++] = q;
      });
    }
  }
  return pixels;
}
