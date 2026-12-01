import type { Vec2, Vec3 } from './model.ts';
import { orientUv, uvBounds, visitUvOverlaps } from './uv-overlap.ts';
import { cross, dot, magnitude, sub } from './vector.ts';

export type TriangleIndices = readonly [number, number, number];

function checkCoordinates(points: readonly Vec2[], triangles: readonly TriangleIndices[]) {
  const { low, high } = uvBounds(points);
  const span = Math.max(high[0] - low[0], high[1] - low[1]);
  if (!(span > 0) || !Number.isFinite(span)) return;
  const normalized = points.map(([u, v]): Vec2 => [(u - low[0]) / span, (v - low[1]) / span]);
  const primitives = [];
  let doubleArea = 0;
  for (const [a, b, c] of triangles) {
    const points = [normalized[a], normalized[b], normalized[c]];
    const area = orientUv(points[0], points[1], points[2]);
    if (!(area > 1e-14)) return;
    doubleArea += area;
    primitives.push({ points, ...uvBounds(points) });
  }
  if (visitUvOverlaps(primitives, () => true)) return;
  return doubleArea * span * span;
}

function conformal(positions: readonly Vec3[], triangles: readonly TriangleIndices[], initial: readonly Vec2[], pins: readonly number[]) {
  const size = positions.length * 2;
  const gradient = new Float64Array(triangles.length * 6);
  const ids = Int32Array.from(triangles.flatMap(triangle => [...triangle].map(vertex => vertex * 2)));
  const diagonal = new Float64Array(size);
  let area3d = 0;
  for (const [index, [a, b, c]] of triangles.entries()) {
    const second = sub(positions[b], positions[a]), third = sub(positions[c], positions[a]);
    const length = magnitude(second), twiceArea = magnitude(cross(second, third));
    if (!(twiceArea > 0) || !(length > 0)) return;
    const x = dot(second, third) / length, y = twiceArea / length;
    const weight = 1 / Math.sqrt(twiceArea);
    const k = index * 6;
    // Gradient of the linear basis in the triangle's tangent plane, weighted by area.
    gradient.set([-y * weight, (x - length) * weight, y * weight, -x * weight, 0, length * weight], k);
    for (let j = 0; j < 3; j++) {
      const v = ids[index * 3 + j], g = k + j * 2;
      const sum = gradient[g] ** 2 + gradient[g + 1] ** 2;
      diagonal[v] += sum;
      diagonal[v + 1] += sum;
    }
    area3d += twiceArea;
  }

  function multiply(source: Float64Array, out: Float64Array) {
    out.fill(0);
    for (let triangle = 0, k = 0; triangle < ids.length; triangle += 3, k += 6) {
      let real = 0, imaginary = 0;
      for (let j = 0; j < 3; j++) {
        const v = ids[triangle + j], x = gradient[k + j * 2], y = gradient[k + j * 2 + 1];
        real += x * source[v] - y * source[v + 1];
        imaginary += y * source[v] + x * source[v + 1];
      }
      for (let j = 0; j < 3; j++) {
        const v = ids[triangle + j], x = gradient[k + j * 2], y = gradient[k + j * 2 + 1];
        out[v] += x * real + y * imaginary;
        out[v + 1] += x * imaginary - y * real;
      }
    }
  }

  const solution = Float64Array.from(initial.flat());
  const residue = new Float64Array(size), direction = new Float64Array(size), product = new Float64Array(size);
  const fixed = new Uint8Array(size);
  for (const pin of pins) fixed[pin * 2] = fixed[pin * 2 + 1] = 1;
  multiply(solution, product);
  let error = 0;
  for (let i = 0; i < size; i++) if (!fixed[i] && diagonal[i] > 0) {
    residue[i] = -product[i];
    direction[i] = residue[i] / diagonal[i];
    error += residue[i] * direction[i];
  }
  const tolerance = Math.max(error * 1e-13, area3d * 1e-18);
  for (let iteration = 0; error > tolerance && iteration < Math.min(360, 16 + 7 * Math.sqrt(positions.length)); iteration++) {
    multiply(direction, product);
    let denominator = 0;
    for (let i = 0; i < size; i++) denominator += direction[i] * product[i];
    if (!Number.isFinite(denominator) || denominator <= 0) break;
    const step = error / denominator;
    let next = 0;
    for (let i = 0; i < size; i++) if (!fixed[i] && diagonal[i] > 0) {
      solution[i] += step * direction[i];
      residue[i] -= step * product[i];
      next += residue[i] ** 2 / diagonal[i];
    }
    const beta = next / error;
    for (let i = 0; i < size; i++) if (!fixed[i] && diagonal[i] > 0) direction[i] = residue[i] / diagonal[i] + beta * direction[i];
    error = next;
  }
  const points = positions.map((_, i): Vec2 => [solution[i * 2], solution[i * 2 + 1]]);
  return { points, area3d };
}

export function relaxUv(positions: readonly Vec3[], triangles: readonly TriangleIndices[], projection: readonly Vec2[], boundary: readonly number[]): Vec2[] | undefined {
  if (boundary.length < 3) return;
  function furthest(from: number) {
    const point = projection[from];
    let best = from, distance = 0;
    for (const i of boundary) {
      const measure = Math.hypot(projection[i][0] - point[0], projection[i][1] - point[1]);
      if (measure > distance * (1 + 1e-12)) { best = i; distance = measure; }
    }
    return best;
  }
  const a = furthest(boundary[0]), b = furthest(a);
  if (a === b) return;
  const result = conformal(positions, triangles, projection, [a, b]);
  if (!result) return;
  const relaxedArea = checkCoordinates(result.points, triangles);
  const valid = relaxedArea ? result.points : projection;
  const area = relaxedArea ?? checkCoordinates(projection, triangles);
  if (!area) return;
  // Match 3D area before the common packing scale, so the solve cannot change relative texel density.
  const scale = Math.sqrt(result.area3d / area);
  return valid.map(([u, v]) => [u * scale, v * scale]);
}
