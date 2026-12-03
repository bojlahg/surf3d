import type { Vec3 } from '../core/model.ts';
import { add, cross, dot, magnitude, normalize, scale, sub } from '../core/vector.ts';
import type { PartGeometry } from './model.ts';

export function trianglePoints(geometry: PartGeometry, face: number): readonly [Vec3, Vec3, Vec3] {
  const point = (corner: number): Vec3 => {
    const vertex = geometry.indices[face * 3 + corner] * 3;
    return [geometry.positions[vertex], geometry.positions[vertex + 1], geometry.positions[vertex + 2]];
  };
  return [point(0), point(1), point(2)];
}

export function pickedEdge(points: readonly [Vec3, Vec3, Vec3], weights: Vec3): Vec3 {
  const pick = add(add(scale(points[0], weights[0]), scale(points[1], weights[1])), scale(points[2], weights[2]));
  let direction: Vec3 = [0, 0, 0], shortest = Infinity;
  for (const [i, start] of points.entries()) {
    const edge = sub(points[(i + 1) % 3], start), length = dot(edge, edge);
    if (!length) continue;
    const offset = sub(pick, start), ratio = Math.max(0, Math.min(1, dot(offset, edge) / length));
    const distance = magnitude(sub(offset, scale(edge, ratio)));
    if (distance < shortest) { shortest = distance; direction = edge; }
  }
  return direction;
}

const axes: Vec3[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];

export function principalAxis(geometry: PartGeometry): Vec3 | undefined {
  let total = 0, moment: Vec3 = [0, 0, 0];
  for (let i = 0; i < geometry.indices.length / 3; i++) {
    const [a, b, c] = trianglePoints(geometry, i);
    const weight = magnitude(cross(sub(b, a), sub(c, a)));
    total += weight;
    moment = add(moment, scale(add(add(a, b), c), weight));
  }
  if (total === 0) return;
  const center = scale(moment, 1 / (3 * total));
  const covariance = [0, 0, 0, 0, 0, 0];
  const coordinates = [[0, 0], [0, 1], [0, 2], [1, 1], [1, 2], [2, 2]] as const;
  for (let i = 0; i < geometry.indices.length / 3; i++) {
    const [a, b, c] = trianglePoints(geometry, i).map(point => sub(point, center));
    const weight = magnitude(cross(sub(b, a), sub(c, a)));
    const sum = add(add(a, b), c);
    // Integrate each triangle's second moment over its surface area.
    for (const [j, [r, s]] of coordinates.entries()) covariance[j] += weight * (a[r] * a[s] + b[r] * b[s] + c[r] * c[s] + sum[r] * sum[s]);
  }
  const [xx, xy, xz, yy, yz, zz] = covariance;
  const apply = ([x, y, z]: Vec3): Vec3 => [xx * x + xy * y + xz * z, xy * x + yy * y + yz * z, xz * x + yz * y + zz * z];
  let best: Vec3 | undefined, bestValue = 0;
  for (const axis of axes) {
    let estimate = axis;
    for (let i = 0; i < 36; i++) {
      const next = apply(estimate);
      if (magnitude(next) === 0) break;
      estimate = normalize(next);
    }
    const value = dot(estimate, apply(estimate));
    if (value > bestValue * (1 + 1e-9)) { best = estimate; bestValue = value; }
  }
  if (!best) return;
  const dominant = best.reduce((j, value, i) => Math.abs(value) > Math.abs(best![j]) ? i : j, 0);
  return best[dominant] < 0 ? scale(best, -1) : best;
}
