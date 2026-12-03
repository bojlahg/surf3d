import type { PartGeometry, StudioModel, StudioPart } from './model.ts';
import type { Vec3 } from '../core/model.ts';
import { cross, dot, normalize, sub } from '../core/vector.ts';
import { projectionGeometry } from './layout-plane.ts';

export interface FaceGroup {
  readonly id: string;
  readonly partId: string;
  readonly name: string;
  readonly faces: readonly number[];
}

export interface FaceSelection {
  readonly partId: string;
  readonly faces: ReadonlySet<number>;
}

export type SelectionAction = 'replace' | 'add' | 'toggle' | 'subtract';

export function selectFaces(selection: FaceSelection | undefined, partId: string, faces: Iterable<number>,
  action: SelectionAction): FaceSelection | undefined {
  if (selection && selection.partId !== partId && action !== 'replace') return selection;
  if (!selection && action === 'subtract') return undefined;
  const next = new Set(action === 'replace' ? [] : selection?.faces);
  for (const face of faces) {
    if (action === 'subtract' || action === 'toggle' && next.has(face)) next.delete(face);
    else next.add(face);
  }
  return next.size ? { partId, faces: next } : undefined;
}

export function faceNeighborhood(geometry: PartGeometry, seeds: ReadonlySet<number>, angle = 180) {
  const { positions, indices } = geometry;
  const count = indices.length / 3;
  const epsilon = Math.max(...projectionGeometry(positions).size, 1e-6) * 1e-6;
  const point = (vertex: number): Vec3 => [positions[vertex * 3], positions[vertex * 3 + 1], positions[vertex * 3 + 2]];
  const welded = new Map<string, number>(), vertices = new Uint32Array(positions.length / 3);
  for (let vertex = 0; vertex < vertices.length; vertex++) {
    const key = point(vertex).map(value => Math.round(value / epsilon)).join(',');
    if (!welded.has(key)) welded.set(key, welded.size);
    vertices[vertex] = welded.get(key)!;
  }
  const byEdge = new Map<string, number[]>(), edges: string[][] = [], normals: Vec3[] = [];
  for (let face = 0; face < count; face++) {
    const [a, b, c] = indices.subarray(face * 3, face * 3 + 3);
    if (angle < 180) normals.push(normalize(cross(sub(point(b), point(a)), sub(point(c), point(a)))));
    const keys: string[] = [];
    for (const [start, end] of [[vertices[a], vertices[b]], [vertices[b], vertices[c]], [vertices[c], vertices[a]]]) {
      if (start === end) continue;
      const key = start < end ? `${start}:${end}` : `${end}:${start}`;
      keys.push(key);
      const neighbors = byEdge.get(key);
      if (neighbors) neighbors.push(face);
      else byEdge.set(key, [face]);
    }
    edges.push(keys);
  }
  const threshold = Math.cos(angle * Math.PI / 180);
  const selected = new Set<number>();
  for (const seed of seeds) {
    if (selected.has(seed)) continue;
    const queue = [seed];
    selected.add(seed);
    for (let i = 0; i < queue.length; i++) for (const key of edges[queue[i]]) for (const face of byEdge.get(key)!) {
      if (selected.has(face) || angle < 180 && dot(normals[seed], normals[face]) < threshold) continue;
      selected.add(face);
      queue.push(face);
    }
  }
  return selected;
}

const computedNormals = new WeakMap<PartGeometry, Float32Array>();

export function sourceNormals(source: PartGeometry) {
  const cached = source.normals ?? computedNormals.get(source);
  if (cached) return cached;
  const { positions, indices } = source;
  const normals = new Float32Array(positions.length);
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i] * 3, b = indices[i + 1] * 3, c = indices[i + 2] * 3;
    const ux = positions[b] - positions[a], uy = positions[b + 1] - positions[a + 1], uz = positions[b + 2] - positions[a + 2];
    const vx = positions[c] - positions[a], vy = positions[c + 1] - positions[a + 1], vz = positions[c + 2] - positions[a + 2];
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
    for (const vertex of [a, b, c]) {
      normals[vertex] += x;
      normals[vertex + 1] += y;
      normals[vertex + 2] += z;
    }
  }
  for (let i = 0; i < normals.length; i += 3) {
    const length = Math.hypot(normals[i], normals[i + 1], normals[i + 2]) || 1;
    normals[i] /= length;
    normals[i + 1] /= length;
    normals[i + 2] /= length;
  }
  computedNormals.set(source, normals);
  return normals;
}

export function faceGeometry(source: PartGeometry, faces: Uint32Array): PartGeometry {
  if (faces.length * 3 === source.indices.length) return source;
  const indices = new Uint32Array(faces.length * 3);
  const remap = new Map<number, number>();
  for (const [i, face] of faces.entries()) for (let corner = 0; corner < 3; corner++) {
    const vertex = source.indices[face * 3 + corner];
    if (!remap.has(vertex)) remap.set(vertex, remap.size);
    indices[i * 3 + corner] = remap.get(vertex)!;
  }
  const positions = new Float32Array(remap.size * 3), normals = new Float32Array(remap.size * 3);
  const uv = source.uv && new Float32Array(remap.size * 2);
  const originalNormals = sourceNormals(source);
  for (const [vertex, index] of remap) {
    positions.set(source.positions.subarray(vertex * 3, vertex * 3 + 3), index * 3);
    normals.set(originalNormals.subarray(vertex * 3, vertex * 3 + 3), index * 3);
    if (uv) uv.set(source.uv!.subarray(vertex * 2, vertex * 2 + 2), index * 2);
  }
  return { indices, positions, normals, uv };
}

export function studioRegions(model: StudioModel, groups: readonly FaceGroup[]): StudioModel {
  if (!groups.length) return model;
  const ids = new Set(model.parts.map(part => part.id));
  const byPart = new Map<string, FaceGroup[]>();
  for (const group of groups) {
    if (!group.id || ids.has(group.id) || !group.name.trim() || !group.faces.length) throw new Error('Invalid polygon group.');
    ids.add(group.id);
    const siblings = byPart.get(group.partId) ?? [];
    siblings.push(group);
    byPart.set(group.partId, siblings);
  }
  const parts: StudioPart[] = [];
  for (const part of model.parts) {
    const siblings = byPart.get(part.id);
    if (!siblings) { parts.push(part); continue; }
    byPart.delete(part.id);
    const used = new Uint8Array(part.geometry.indices.length / 3);
    const region = (id: string, name: string, faces: Uint32Array): StudioPart => ({ ...part, id, name,
      sourceId: part.id, sourceFaces: faces, projectionPositions: part.projectionPositions ?? part.geometry.positions,
      geometry: faceGeometry(part.geometry, faces) });
    const children: StudioPart[] = [];
    for (const group of siblings) {
      const sorted = [...group.faces].sort((a, b) => a - b);
      for (const face of sorted) {
        if (!Number.isInteger(face) || face < 0 || face >= used.length) throw new Error('A polygon group points outside its source mesh.');
        if (used[face]) throw new Error('A polygon already belongs to a group. Remove its current group before assigning it again.');
        used[face] = 1;
      }
      children.push(region(group.id, group.name, Uint32Array.from(sorted)));
    }
    const remaining = new Uint32Array(used.length - children.reduce((sum, child) => sum + child.sourceFaces!.length, 0));
    for (let i = 0, j = 0; i < used.length; i++) if (!used[i]) remaining[j++] = i;
    if (remaining.length) parts.push(region(part.id, part.name, remaining));
    parts.push(...children);
  }
  if (byPart.size) throw new Error('A polygon group references a missing object.');
  return { ...model, parts };
}
