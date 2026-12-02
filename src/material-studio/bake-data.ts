import type { Vec2 } from '../core/model.ts';
import { orientUv, uvBounds, visitUvOverlaps } from '../core/uv-overlap.ts';
import type { StudioPart } from './model.ts';

export interface BakePartUv {
  readonly name: string;
  readonly geometry: Pick<StudioPart['geometry'], 'uv' | 'indices'>;
}

export function validateBakeUv(parts: readonly BakePartUv[]) {
  const triangles: { name: string; points: Vec2[]; low: Vec2; high: Vec2 }[] = [];
  for (const { name, geometry: { uv, indices } } of parts) {
    if (!uv) throw new Error(`${name} has no UV0 layout.`);
    if (uv.some(value => !Number.isFinite(value) || value < 0 || value > 1)) throw new Error(`${name} has UVs outside the 0–1 atlas.`);
    for (let i = 0; i < indices.length; i += 3) {
      const points = Array.from({ length: 3 }, (_, corner): Vec2 => {
        const offset = indices[i + corner] * 2;
        return [uv[offset], uv[offset + 1]];
      });
      if (!points.every(point => point.every(Number.isFinite)) || Math.abs(orientUv(points[0], points[1], points[2])) <= 1e-14) {
        throw new Error(`${name} has a degenerate UV triangle.`);
      }
      triangles.push({ name, points, ...uvBounds(points) });
    }
  }
  visitUvOverlaps(triangles, (a, b) => {
    const where = a.name === b.name ? a.name : `${a.name} and ${b.name}`;
    throw new Error(`Overlapping UV triangles in ${where}. Bake linked copies individually, or separate overlapping charts in the source UV layout.`);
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
