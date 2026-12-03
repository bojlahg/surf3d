import type { Vec3 } from '../core/model.ts';
import { objectTransformFunctions } from '../core/objects.ts';
import { bounds } from '../core/surface-intersections.ts';
import { add, cross, dot, magnitude, normalize, sub } from '../core/vector.ts';
import { ambientOcclusion, geometryTriangle } from './ao-rays.ts';
import type { AoTriangle } from './ao-rays.ts';
import { dilateBakePixels } from './bake-data.ts';
import type { StudioPart } from './model.ts';

export interface GeometryBakeOptions {
  readonly size: number;
  readonly padding: number;
  readonly radius: number;
  readonly rays: number;
  readonly sampling?: 'interpolated' | 'full';
}

export interface GeometryMaps {
  readonly ao: Uint8Array<ArrayBuffer>;
  readonly curvature: Uint8Array<ArrayBuffer>;
}

type Corners = readonly [number, number, number];
interface Face {
  readonly triangle: AoTriangle;
  readonly corners: Corners;
  readonly bends: [number, number, number];
}

const cap = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

function prepare(part: StudioPart, origin: Vec3, target: boolean) {
  const { positions, indices, normals } = part.geometry;
  const transform = objectTransformFunctions([0, 0, 0], { translation: sub(part.position, origin),
    quaternion: part.rotation ?? [0, 0, 0, 1], scale: part.scale ?? 1 });
  const points = Array.from({ length: positions.length / 3 }, (_, i) => transform.point([positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]]));
  const faces: Face[] = [];
  const sampleNormals: Vec3[] = target ? points.map(() => [0, 0, 0]) : [];
  for (let i = 0; i < indices.length; i += 3) {
    const corners = [indices[i], indices[i + 1], indices[i + 2]] as const;
    const [a, b, c] = corners;
    const triangle = geometryTriangle(points[a], points[b], points[c]);
    if (triangle.doubleArea === 0) continue;
    faces.push({ triangle, corners, bends: [0, 0, 0] });
    if (target && !normals) {
      const area = cross(triangle.ab, triangle.ac);
      for (const vertex of corners) sampleNormals[vertex] = add(sampleNormals[vertex], area);
    }
  }
  for (let i = 0; i < sampleNormals.length; i++) {
    sampleNormals[i] = normalize(normals ? transform.vector([normals[3 * i], normals[3 * i + 1], normals[3 * i + 2]]) : sampleNormals[i]);
  }
  return { part, points, faces, normals: sampleNormals, target };
}

function curvatureField(points: readonly Vec3[], faces: readonly Face[]) {
  const { min, max } = bounds(points);
  const width = Math.max(magnitude(sub(max, min)) * 0.038, 1e-10);
  const epsilon = Math.max(width * 2e-5, 1e-12);
  const welded = new Map<string, number>();
  const ids = points.map(point => {
    const key = sub(point, min).map(value => Math.round(value / epsilon)).join(',');
    const previous = welded.get(key);
    if (previous !== undefined) return previous;
    const id = welded.size;
    welded.set(key, id);
    return id;
  });
  const area = new Float64Array(welded.size), curve = new Float64Array(welded.size);
  type EdgeSide = { face: Face; side: number; start: number; end: number };
  const edges = new Map<string, EdgeSide[]>();
  for (const face of faces) for (let side = 0; side < 3; side++) {
    const start = ids[face.corners[side]], end = ids[face.corners[(side + 1) % 3]];
    area[start] += face.triangle.doubleArea / 6;
    if (start === end) continue;
    const key = start < end ? `${start}:${end}` : `${end}:${start}`;
    const entry = { face, side, start, end };
    const sides = edges.get(key);
    if (sides) sides.push(entry);
    else edges.set(key, [entry]);
  }
  for (const sides of edges.values()) {
    if (sides.length !== 2 || sides[0].start !== sides[1].end) continue;
    const [first, second] = sides;
    const na = first.face.triangle.normal, nb = second.face.triangle.normal;
    const direction = sub(points[first.face.corners[(first.side + 1) % 3]], points[first.face.corners[first.side]]);
    const length = magnitude(direction);
    const angle = Math.atan2(dot(cross(na, nb), normalize(direction)), dot(na, nb));
    if (Math.abs(angle) < 1e-5) continue;
    if (Math.abs(angle) > 0.53) {
      // Hard creases get a distance falloff inside their incident faces.
      first.face.bends[first.side] = second.face.bends[second.side] = angle;
    } else {
      // Integrated signed curvature at welded vertices keeps smooth bends continuous across UV seams.
      curve[first.start] += angle * length;
      curve[first.end] += angle * length;
    }
  }
  return { width, values: ids.map(id => area[id] ? cap(curve[id] * width / (4 * area[id]), -1, 1) : 0) };
}

function sceneCurvature(scene: readonly ReturnType<typeof prepare>[]) {
  const bySource = new Map<string, ReturnType<typeof prepare>[]>();
  for (const item of scene) {
    const id = item.part.sourceId ?? item.part.id;
    const regions = bySource.get(id) ?? [];
    regions.push(item);
    bySource.set(id, regions);
  }
  const fields = new Map<string, ReturnType<typeof curvatureField>>();
  for (const regions of bySource.values()) {
    if (!regions.some(region => region.target)) continue;
    if (regions.length === 1) {
      const [region] = regions;
      fields.set(region.part.id, curvatureField(region.points, region.faces));
      continue;
    }
    // Polygon assignments partition materials. Geometry fields still see the entire source object.
    const points: Vec3[] = [], faces: Face[] = [], offsets: number[] = [];
    for (const region of regions) {
      const offset = points.length;
      offsets.push(offset);
      for (const point of region.points) points.push(point);
      for (const face of region.faces) {
        const [a, b, c] = face.corners;
        faces.push({ ...face, corners: [a + offset, b + offset, c + offset] });
      }
    }
    const { width, values } = curvatureField(points, faces);
    for (const [index, region] of regions.entries()) if (region.target) {
      fields.set(region.part.id, { width, values: values.slice(offsets[index], offsets[index] + region.points.length) });
    }
  }
  return fields;
}

function mixPoint(a: Vec3, b: Vec3, c: Vec3, x: number, y: number, z: number): Vec3 {
  return [a[0] * x + b[0] * y + c[0] * z, a[1] * x + b[1] * y + c[1] * z, a[2] * x + b[2] * y + c[2] * z];
}

export function createAoGrid(size: number, stride: number) {
  let lower = new Float32Array(Math.ceil(size / stride) + 1), upper = new Float32Array(lower.length);
  let activeRow = -2, first = 0, last = lower.length;
  let sample: (x: number, y: number) => number;
  const value = (row: Float32Array, i: number, y: number) => row[i] >= 0 ? row[i] : (row[i] = sample(i * stride, y));
  return {
    // The caller supplies a per-triangle sampler, so interpolation cannot pull values across UV seams.
    begin(left: number, right: number, sampler: (x: number, y: number) => number) {
      first = Math.floor(left / stride);
      last = Math.floor(right / stride) + 2;
      activeRow = -2;
      sample = sampler;
    },
    at(x: number, y: number) {
      const row = Math.floor(y / stride), column = Math.floor(x / stride);
      if (row !== activeRow) {
        if (row === activeRow + 1) [lower, upper] = [upper, lower];
        else lower.fill(-1, first, last);
        upper.fill(-1, first, last);
        activeRow = row;
      }
      const u = x / stride - column, v = y / stride - row;
      const a = value(lower, column, row * stride);
      const bottom = u ? a + u * (value(lower, column + 1, row * stride) - a) : a;
      if (!v) return bottom;
      const b = value(upper, column, (row + 1) * stride);
      const top = u ? b + u * (value(upper, column + 1, (row + 1) * stride) - b) : b;
      return bottom + v * (top - bottom);
    },
  };
}

export function bakeGeometryMaps(parts: readonly StudioPart[], targets: readonly string[], options: GeometryBakeOptions,
  progress: (ratio: number) => void = () => {}): GeometryMaps {
  const { size, padding, radius, rays } = options;
  const selected = new Set(targets);
  const origin = parts[0].position;
  const scene = parts.map(part => prepare(part, origin, selected.has(part.id)));
  const curvatureFields = sceneCurvature(scene);
  const extent = bounds(scene.flatMap(({ points }) => points));
  const diagonal = magnitude(sub(extent.max, extent.min));
  const distance = radius || Math.max(diagonal * 0.15, 1e-8);
  const sampleAo = ambientOcclusion(scene.flatMap(({ faces }) => faces.map(face => face.triangle)), distance, rays,
    Math.max(1e-10, Math.min(diagonal * 1e-6, distance * 1e-3)));
  const ao = new Uint8Array(size * size * 4), curvature = new Uint8Array(ao.length);
  const total = scene.reduce((sum, part) => sum + (part.target ? part.faces.length : 0), 0);
  if (!total) throw new Error('The bake target has no non-degenerate geometry.');
  let completed = 0;
  const stride = options.sampling === 'full' ? 1 : Math.ceil(size / 512);
  const grid = stride > 1 ? createAoGrid(size, stride) : undefined;

  for (const { part, normals, faces, target } of scene) {
    if (!target) continue;
    const uv = part.geometry.uv!;
    const field = curvatureFields.get(part.id)!;
    for (const face of faces) {
      const { corners: [ia, ib, ic], triangle, bends } = face;
      const ax = uv[ia * 2] * size - 0.5, ay = uv[ia * 2 + 1] * size - 0.5;
      const bx = uv[ib * 2] * size - 0.5, by = uv[ib * 2 + 1] * size - 0.5;
      const cx = uv[ic * 2] * size - 0.5, cy = uv[ic * 2 + 1] * size - 0.5;
      const determinant = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
      const x0 = cap(Math.ceil(Math.min(ax, bx, cx)), 0, size - 1), x1 = cap(Math.floor(Math.max(ax, bx, cx)), 0, size - 1);
      const y0 = cap(Math.ceil(Math.min(ay, by, cy)), 0, size - 1), y1 = cap(Math.floor(Math.max(ay, by, cy)), 0, size - 1);
      const { a, b, c, normal, doubleArea } = triangle;
      const heights = [doubleArea / magnitude(triangle.ab), doubleArea / magnitude(sub(c, b)), doubleArea / magnitude(triangle.ac)];
      const values = [field.values[ia], field.values[ib], field.values[ic]];
      const vAt = (x: number, y: number) => ((x - ax) * (cy - ay) - (y - ay) * (cx - ax)) / determinant;
      const wAt = (x: number, y: number) => ((bx - ax) * (y - ay) - (by - ay) * (x - ax)) / determinant;
      const visibilityAt = (u: number, v: number, w: number) => {
        const shading = normalize(mixPoint(normals[ia], normals[ib], normals[ic], u, v, w));
        return sampleAo(mixPoint(a, b, c, u, v, w), dot(shading, normal) > 0.15 ? shading : normal, triangle);
      };
      grid?.begin(x0, x1, (x, y) => {
        const v = vAt(x, y), w = wAt(x, y);
        const uClamped = Math.max(0, 1 - v - w), vClamped = Math.max(0, v), wClamped = Math.max(0, w);
        const sum = uClamped + vClamped + wClamped;
        return visibilityAt(uClamped / sum, vClamped / sum, wClamped / sum);
      });
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const v = vAt(x, y), w = wAt(x, y);
          const u = 1 - v - w;
          if (Math.min(u, v, w) < -1e-9) continue;
          const weights = [w, u, v];
          let convex = 0, concave = 0;
          for (let side = 0; side < 3; side++) if (bends[side]) {
            const t = cap(1 - weights[side] * heights[side] / field.width, 0, 1);
            const bend = bends[side] * (2 / Math.PI) * t * t * (3 - 2 * t);
            convex = Math.max(convex, bend);
            concave = Math.min(concave, bend);
          }
          const k = cap(u * values[0] + v * values[1] + w * values[2] + convex + concave, -1, 1);
          const offset = 4 * (y * size + x);
          const visibility = Math.round((grid ? grid.at(x, y) : visibilityAt(u, v, w)) * 255);
          const curvatureByte = Math.round((0.5 + 0.5 * k) * 255);
          ao[offset] = ao[offset + 1] = ao[offset + 2] = visibility;
          curvature[offset] = curvature[offset + 1] = curvature[offset + 2] = curvatureByte;
          ao[offset + 3] = curvature[offset + 3] = 255;
        }
      }
      if (++completed % 48 === 0) progress(completed / total);
    }
  }
  dilateBakePixels(ao, size, padding);
  dilateBakePixels(curvature, size, padding);
  progress(1);
  return { ao, curvature };
}
