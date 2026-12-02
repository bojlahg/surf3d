import type { BufferAttribute, InterleavedBufferAttribute } from 'three';
import type { Id, Vec3 } from '../core/model.ts';
import type { SurfaceMesh } from '../core/surfaces.ts';
import { add, cross, dot, normalize, sub } from '../core/vector.ts';

interface SeamNormal { index: number; normal: Vec3 }
const cache = new WeakMap<ReadonlyMap<Id, SurfaceMesh>, ReadonlyMap<Id, readonly SeamNormal[]>>();
const smoothLimit = Math.cos(40 * Math.PI / 180);
const zero: Vec3 = [0, 0, 0];
const pointKey = (point: Vec3) => point.join(',');

export function studioNormals(meshes: ReadonlyMap<Id, SurfaceMesh>): ReadonlyMap<Id, readonly SeamNormal[]> {
  const known = cache.get(meshes);
  if (known) return known;
  const components = new Map<Vec3, Map<string, (SeamNormal & { id: Id })[]>>();
  for (const [id, mesh] of meshes) {
    // The mesh generator assigns one shared origin per connected shell.
    let component = components.get(mesh.origin);
    if (!component) components.set(mesh.origin, component = new Map());
    const boundary = new Set<string>();
    for (const points of mesh.boundarySamples.values()) for (const point of points) boundary.add(pointKey(point));
    const normals = mesh.vertices.map(() => zero);
    function triangle(a: number, b: number, c: number) {
      const face = cross(sub(mesh.vertices[b], mesh.vertices[a]), sub(mesh.vertices[c], mesh.vertices[a]));
      for (const i of [a, b, c]) normals[i] = add(normals[i], face);
    }
    for (const [a, b, c, d] of mesh.quads) {
      triangle(a, b, c);
      triangle(a, c, d);
    }
    for (const [index, point] of mesh.vertices.entries()) {
      const key = pointKey(point);
      if (!boundary.has(key) || dot(normals[index], normals[index]) === 0) continue;
      let entries = component.get(key);
      if (!entries) component.set(key, entries = []);
      entries.push({ id, index, normal: normalize(normals[index]) });
    }
  }

  const result = new Map<Id, SeamNormal[]>();
  for (const component of components.values()) for (const entries of component.values()) {
    if (entries.length < 2) continue;
    for (const { id, index, normal } of entries) {
      // Blend neighboring normals only across shallow angles to hold creases.
      let sum = normal;
      for (const other of entries) {
        if (other.id !== id && dot(normal, other.normal) > smoothLimit) sum = add(sum, other.normal);
      }
      if (sum === normal) continue;
      let patch = result.get(id);
      if (!patch) result.set(id, patch = []);
      patch.push({ index, normal: normalize(sum) });
    }
  }
  cache.set(meshes, result);
  return result;
}

export function writeStudioNormals(target: BufferAttribute | InterleavedBufferAttribute, normals: readonly SeamNormal[] | undefined, offset: number) {
  if (normals) for (const { index, normal } of normals) target.setXYZ(offset + index, ...normal);
}
