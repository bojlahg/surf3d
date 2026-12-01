import { assembleMesh } from './assembled-mesh.ts';
import type { ConstructionGraph, Id, Vec2, Vec3 } from './model.ts';
import { surfaceAdjacency } from './surfaces.ts';
import type { SurfaceMesh } from './surfaces.ts';
import { relaxUv } from './uv-relax.ts';
import type { TriangleIndices } from './uv-relax.ts';
import { add, cross, dot, magnitude, normalize, scale, sub } from './vector.ts';

export const defaultSharpAngle = 45;
export function validateSharpAngle(angle: number) {
  if (!Number.isFinite(angle) || angle < 5 || angle > 120) throw new Error('Sharp seam angle must be from 5 to 120 degrees.');
}

const edgeKey = (a: number, b: number) => a < b ? `${a}:${b}` : `${b}:${a}`;
const pointKey = (point: Vec3) => point.join(',');
const axes: Vec3[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];

export function relaxedUvCharts(graph: ConstructionGraph, meshes: ReadonlyMap<Id, SurfaceMesh>, seams: ReadonlySet<Id>, angle: number) {
  validateSharpAngle(angle);
  const assembly = assembleMesh(graph, meshes);
  const cos = Math.cos(angle * Math.PI / 180);
  const wrapLimit = Math.cos(70 * Math.PI / 180);
  const adjacent = surfaceAdjacency(graph);
  const projected = new Map<Id, Vec2[]>(), charts: Id[][] = [], fallback: Id[] = [];
  const info = new Map<Id, { triangles: TriangleIndices[]; normal: Vec3; samples: Map<string, number>; segmentNormals: Map<string, Vec3> }>();
  const neighbors = new Map<Id, Id[]>(), cuts = new Map<Id, Id[]>();

  for (const [id, mesh] of meshes) {
    const indices = assembly.indices.get(id)!;
    const triangles: TriangleIndices[] = [];
    const samples = new Map(mesh.vertices.map((point, index) => [pointKey(point), indices[index]]));
    const boundary = new Set<string>();
    for (const edge of mesh.boundarySamples.values()) for (let i = 1; i < edge.length; i++) {
      const a = samples.get(pointKey(edge[i - 1])), b = samples.get(pointKey(edge[i]));
      if (a !== undefined && b !== undefined) boundary.add(edgeKey(a, b));
    }
    const segmentNormals = new Map<string, Vec3>();
    let normal: Vec3 = [0, 0, 0];
    for (const [a, b, c, d] of mesh.quads) for (const face of [[indices[a], indices[b], indices[c]], [indices[a], indices[c], indices[d]]] as const) {
      triangles.push(face);
      const [x, y, z] = face.map(i => assembly.positions[i]);
      const weighted = cross(sub(y, x), sub(z, x));
      const direction = normalize(weighted);
      normal = add(normal, weighted);
      for (const [i, start] of face.entries()) {
        const key = edgeKey(start, face[(i + 1) % 3]);
        if (boundary.has(key)) segmentNormals.set(key, direction);
      }
    }
    const plane = graph.surfaces.get(id)?.normalFlipped ? scale(mesh.normal, -1) : mesh.normal;
    info.set(id, { triangles, normal: magnitude(normal) > 0 ? normalize(normal) : plane, samples, segmentNormals });
  }

  function connect(links: Map<Id, Id[]>, a: Id, b: Id) {
    if (!links.has(a)) links.set(a, []);
    if (!links.has(b)) links.set(b, []);
    links.get(a)!.push(b);
    links.get(b)!.push(a);
  }

  for (const [edge, [first, second]] of adjacent) {
    if (!second) continue;
    const a = info.get(first.id), b = info.get(second.id);
    if (!a || !b) continue;
    let sharp = seams.has(edge);
    const samples = meshes.get(first.id)!.boundarySamples.get(edge)!;
    for (let i = 1; i < samples.length && !sharp; i++) {
      const from = a.samples.get(pointKey(samples[i - 1])), to = a.samples.get(pointKey(samples[i]));
      if (from === undefined || to === undefined) { sharp = true; continue; }
      const key = edgeKey(from, to);
      const left = a.segmentNormals.get(key), right = b.segmentNormals.get(key);
      sharp = !left || !right || dot(left, right) < cos - 1e-9;
    }
    connect(sharp ? cuts : neighbors, first.id, second.id);
  }

  function flatten(patches: Id[]) {
    const local = new Map<number, number>(), positions: Vec3[] = [], triangles: TriangleIndices[] = [];
    const boundary = new Map<string, readonly [number, number]>();
    const visitedEdges = new Set<string>();
    let average: Vec3 = [0, 0, 0];
    function addVertex(global: number) {
      const existing = local.get(global);
      if (existing !== undefined) return existing;
      const index = positions.push(assembly.positions[global]) - 1;
      local.set(global, index);
      return index;
    }
    for (const id of patches) {
      const patch = info.get(id)!;
      average = add(average, patch.normal);
      for (const global of assembly.indices.get(id)!) addVertex(global);
      for (const [x, y, z] of patch.triangles) {
        const indices = [addVertex(x), addVertex(y), addVertex(z)] as const;
        triangles.push(indices);
        for (const [i, start] of indices.entries()) {
          const end = indices[(i + 1) % 3], key = edgeKey(start, end);
          if (visitedEdges.has(key)) boundary.delete(key);
          else { visitedEdges.add(key); boundary.set(key, [start, end]); }
        }
      }
    }
    if (!boundary.size || !positions.length) return;
    const normal = magnitude(average) > 1e-12 ? normalize(average) : info.get(patches[0])!.normal;
    const axis = axes.reduce((best, candidate) => Math.abs(dot(candidate, normal)) < Math.abs(dot(best, normal)) - 1e-12 ? candidate : best);
    const u = normalize(cross(axis, normal)), v = cross(normal, u);
    const origin = positions[0];
    const flat = positions.map((p): Vec2 => {
      const local = sub(p, origin);
      return [dot(local, u), dot(local, v)];
    });
    const boundaryVertices = [...new Set([...boundary.values()].flat())];
    const relaxed = relaxUv(positions, triangles, flat, boundaryVertices);
    if (!relaxed) return;
    for (const id of patches) projected.set(id, assembly.indices.get(id)!.map(global => relaxed[local.get(global)!]));
    charts.push(patches);
    return true;
  }

  function flattenOrSplit(patches: Id[]) {
    if (flatten(patches)) return;
    if (patches.length === 1) { fallback.push(patches[0]); return; }
    // Split a folded chart into smaller connected charts and try each projection again.
    const mid = Math.floor(patches.length / 2);
    for (const half of [patches.slice(0, mid), patches.slice(mid)]) {
      const remaining = new Set(half);
      for (const id of remaining) {
        const component = new Set([id]);
        for (const candidate of component) {
          remaining.delete(candidate);
          for (const neighbor of neighbors.get(candidate) ?? []) if (remaining.has(neighbor)) component.add(neighbor);
        }
        flattenOrSplit([...component]);
      }
    }
  }

  const pending = new Set(info.keys());
  for (const seed of pending) {
    const chart = new Set([seed]), normal = info.get(seed)!.normal;
    for (const id of chart) {
      pending.delete(id);
      for (const neighbor of neighbors.get(id) ?? []) {
        if (!pending.has(neighbor) || dot(normal, info.get(neighbor)!.normal) < wrapLimit || cuts.get(neighbor)?.some(cut => chart.has(cut))) continue;
        chart.add(neighbor);
      }
    }
    flattenOrSplit([...chart]);
  }
  return { projected, charts, fallback };
}
