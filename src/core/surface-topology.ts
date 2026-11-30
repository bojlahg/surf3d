import { interpolate } from './curves.ts';
import type { Quad, Vec3 } from './model.ts';
import { add, cross, dot, magnitude, normalize, scale, sub } from './vector.ts';

export function centroid(points: readonly Vec3[]): Vec3 {
  return points.reduce<Vec3>((sum, point) => add(sum, scale(point, 1 / points.length)), [0, 0, 0]);
}

export function planeAxes(normal: Vec3): readonly [Vec3, Vec3] {
  const x = normalize(cross(Math.abs(normal[0]) > 0.9 ? [0, 1, 0] : [1, 0, 0], normal));
  return [x, cross(normal, x)];
}

function signedArea(a: Vec3, b: Vec3, p: Vec3, normal: Vec3) {
  return dot(cross(sub(b, a), sub(p, a)), normal);
}

export function radialCenter(corners: readonly Vec3[], outline: readonly Vec3[], normal: Vec3, span: number, epsilon: number): Vec3 {
  const origin = centroid(corners);
  const halfPlanes = outline.map((a, i) => {
    const b = outline[(i + 1) % outline.length];
    const margin = magnitude(sub(b, a)) * epsilon;
    return (point: Vec3) => signedArea(a, b, point, normal) - margin;
  });
  if (halfPlanes.every(distance => distance(origin) > 0)) return origin;

  // Intersect the inward half-planes in projection to find the contour's visibility kernel.
  const [x, y] = planeAxes(normal);
  let kernel = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) =>
    add(origin, add(scale(x, u * 2 * span), scale(y, v * 2 * span))));
  for (const distance of halfPlanes) {
    const clipped: Vec3[] = [];
    for (const [i, a] of kernel.entries()) {
      const b = kernel[(i + 1) % kernel.length];
      const da = distance(a), db = distance(b);
      if (da >= 0) clipped.push(a);
      if ((da >= 0) !== (db >= 0)) clipped.push(interpolate(a, b, da / (da - db)));
    }
    kernel = clipped;
    if (kernel.length < 3) break;
  }
  if (kernel.length >= 3) {
    const point = centroid(kernel);
    if (halfPlanes.every(distance => distance(point) > 0)) return point;
  }
  throw new Error('Radial needs an interior point visible from the whole boundary. Adjust the contour or try Minimal.');
}

export function minimalQuads(points: readonly Vec3[], normal: Vec3, epsilon: number, previous?: readonly Quad[]): readonly Quad[] | undefined {
  // Base contours have at most 12 samples. Memoize subpolygons and cap the search independently.
  type Layout = { quads: readonly Quad[]; score: number };
  const memo = new Map<string, Layout | null>();
  let remaining = 2048;

  function quality([a, b, c, d]: Quad) {
    const corners = [a, b, c, d].map(index => points[index]);
    const edges = corners.map((point, i) => {
      const edge = sub(corners[(i + 1) % 4], point);
      return sub(edge, scale(normal, dot(edge, normal)));
    });
    const lengths = edges.map(magnitude);
    if (Math.min(...lengths) <= epsilon) return -Infinity;
    const turns = edges.map((edge, i) => dot(cross(edge, edges[(i + 1) % 4]), normal) / (lengths[i] * lengths[(i + 1) % 4]));
    const angle = Math.min(...turns);
    const aspect = Math.max(...lengths) / Math.min(...lengths);
    return angle > Math.sin(Math.PI / 36) && aspect <= 24 ? angle / aspect : -Infinity;
  }

  function clip(polygon: readonly number[], i: number) {
    const rotated = [...polygon.slice(i), ...polygon.slice(0, i)];
    const [a, b, c, d, ...rest] = rotated;
    const quad: Quad = [a, b, c, d];
    const score = quality(quad);
    if (!Number.isFinite(score)) return;
    if (rest.some(index => quad.every((from, j) => {
      const to = quad[(j + 1) % 4];
      return signedArea(points[from], points[to], points[index], normal) >= -epsilon * magnitude(sub(points[to], points[from]));
    }))) return;
    return { quad, score, remainder: rest.length ? [a, d, ...rest] : [] };
  }

  function partition(polygon: readonly number[]): Layout | null {
    const key = polygon.join(',');
    if (memo.has(key)) return memo.get(key)!;
    if (--remaining < 0) return null;
    let best: Layout | null = null;
    const count = polygon.length === 4 ? 1 : polygon.length;
    for (let i = 0; i < count; i++) {
      const ear = clip(polygon, i);
      if (!ear) continue;
      const tail = ear.remainder.length ? partition(ear.remainder) : { quads: [], score: Infinity };
      if (!tail) continue;
      const candidate = Math.min(ear.score, tail.score);
      if (!best || candidate > best.score) best = { quads: [ear.quad, ...tail.quads], score: candidate };
    }
    memo.set(key, best);
    return best;
  }

  const boundary = points.map((_, i) => i);
  if (previous?.length === boundary.length / 2 - 1) {
    let polygon = boundary;
    for (const quad of previous) {
      const i = polygon.indexOf(quad[0]);
      const ear = i < 0 ? undefined : clip(polygon, i);
      if (!ear || ear.quad.some((vertex, j) => vertex !== quad[j])) break;
      polygon = ear.remainder;
    }
    if (!polygon.length) return previous;
  }
  return partition(boundary)?.quads;
}
