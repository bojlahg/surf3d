import type { Vec2, Vec3 } from '../core/model.ts';
import { uvBounds } from '../core/uv-overlap.ts';
import { packUvBounds } from '../core/uv-packing.ts';
import { relaxUv } from '../core/uv-relax.ts';
import type { TriangleIndices } from '../core/uv-relax.ts';
import { add, cross, dot, magnitude, normalize, scale, sub } from '../core/vector.ts';
import { validateBakeUv } from './bake-data.ts';
import { meshTopology } from './edge-fields.ts';
import { sourceNormals } from './face-groups.ts';
import type { StudioModel, StudioPart } from './model.ts';

export interface AutoUvSettings { readonly resolution: number; readonly padding: number }

const axes: Vec3[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
const seedLimit = Math.cos(55 * Math.PI / 180);

function partCharts(part: StudioPart) {
  const { geometry } = part;
  const { indices } = geometry;
  const { incident, normals, vertices, point } = meshTopology(geometry);
  const pending = new Set(normals.keys());
  const charts: { faces: readonly number[]; coordinates: readonly Vec2[]; size: Vec2 }[] = [];

  function flatten(faces: readonly number[]) {
    const mapped = new Map<number, number>(), positions: Vec3[] = [], triangles: TriangleIndices[] = [];
    const sides = new Map<string, { a: number; b: number; count: number }>();
    let normal: Vec3 = [0, 0, 0];
    for (const face of faces) {
      function mapCorner(corner: number) {
        const vertex = indices[3 * face + corner], id = vertices[vertex];
        let local = mapped.get(id);
        if (local === undefined) { local = positions.push(scale(point(vertex), part.scale ?? 1)) - 1; mapped.set(id, local); }
        return local;
      }
      const corners: TriangleIndices = [mapCorner(0), mapCorner(1), mapCorner(2)];
      const [a, b, c] = corners.map(index => positions[index]);
      normal = add(normal, cross(sub(b, a), sub(c, a)));
      triangles.push(corners);
      for (const [i, start] of corners.entries()) {
        const end = corners[(i + 1) % 3], key = start < end ? `${start}:${end}` : `${end}:${start}`;
        const edge = sides.get(key);
        if (edge) edge.count++;
        else sides.set(key, { a: start, b: end, count: 1 });
      }
    }
    const boundary = new Set<number>();
    for (const side of sides.values()) if (side.count === 1) { boundary.add(side.a); boundary.add(side.b); }
    const n = magnitude(normal) > 0 ? normalize(normal) : normals[faces[0]];
    const axis = axes.reduce((a, b) => Math.abs(dot(a, n)) <= Math.abs(dot(b, n)) ? a : b);
    const tangent = normalize(cross(axis, n)), bitangent = cross(n, tangent), origin = positions[0];
    const flat = positions.map((p): Vec2 => [dot(sub(p, origin), tangent), dot(sub(p, origin), bitangent)]);
    const relaxed = relaxUv(positions, triangles, flat, [...boundary]);
    if (!relaxed) return false;
    const { low, high } = uvBounds(relaxed);
    const coordinates = triangles.flatMap(triangle => triangle.map((local): Vec2 => [relaxed[local][0] - low[0], relaxed[local][1] - low[1]]));
    charts.push({ faces, coordinates, size: [high[0] - low[0], high[1] - low[1]] });
    return true;
  }

  for (const seed of pending) {
    const faces = [seed];
    pending.delete(seed);
    for (let i = 0; i < faces.length; i++) for (const edge of incident[faces[i]]) {
      if (edge.sides.length !== 2 || edge.kind === 'nonManifold' || Math.abs(edge.angle) > 45) continue;
      const next = edge.sides[edge.sides[0].face === faces[i] ? 1 : 0].face;
      if (dot(normals[seed], normals[next]) >= seedLimit && pending.delete(next)) faces.push(next);
    }
    if (flatten(faces)) continue;
    // A folded or closed chart falls back to independent triangles with the same source face IDs.
    for (const face of faces) if (!flatten([face])) throw new Error(`${part.name} contains a degenerate triangle. Repair it before generating UVs.`);
  }
  return charts;
}

export function unwrapStudioModel(model: StudioModel, { resolution, padding }: AutoUvSettings, progress: (ratio: number) => void = () => {}): StudioModel {
  const charts = model.parts.flatMap((part, index) => {
    const charts = partCharts(part).map(chart => ({ ...chart, part: index }));
    progress(0.65 * (index + 1) / model.parts.length);
    return charts;
  });
  const packing = packUvBounds(charts.map(({ size }) => size), { resolution, padding: 2 * padding + 1, rotate: true });
  if (!packing) throw new Error('The UV charts do not fit. Increase the atlas resolution or reduce its padding.');
  const byPart = model.parts.map((): number[] => []);
  for (const [i, chart] of charts.entries()) byPart[chart.part].push(i);
  const parts = model.parts.map((part, index) => {
    const { geometry } = part;
    const positions: number[] = [], normals: number[] = [], uv: number[] = [];
    const indices = new Uint32Array(geometry.indices.length);
    const originalNormals = sourceNormals(geometry);
    for (const i of byPart[index]) {
      const chart = charts[i], placement = packing.placements[i], remap = new Map<number, number>();
      for (const [faceIndex, face] of chart.faces.entries()) for (let corner = 0; corner < 3; corner++) {
        const old = geometry.indices[face * 3 + corner];
        let vertex = remap.get(old);
        if (vertex === undefined) {
          vertex = positions.length / 3;
          remap.set(old, vertex);
          positions.push(...geometry.positions.subarray(old * 3, old * 3 + 3));
          normals.push(...originalNormals.subarray(old * 3, old * 3 + 3));
          const [u, v] = chart.coordinates[faceIndex * 3 + corner];
          uv.push(placement.x + (placement.rotated ? chart.size[1] - v : u) * packing.scale,
            placement.y + (placement.rotated ? u : v) * packing.scale);
        }
        indices[face * 3 + corner] = vertex;
      }
    }
    progress(0.65 + 0.25 * (index + 1) / model.parts.length);
    return { ...part, projectionPositions: part.projectionPositions ?? geometry.positions,
      geometry: { positions: Float32Array.from(positions), normals: Float32Array.from(normals), uv: Float32Array.from(uv), indices } };
  });
  validateBakeUv(parts);
  progress(1);
  return { ...model, parts, uvIssue: undefined };
}
