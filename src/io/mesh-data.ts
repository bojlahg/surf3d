import { validateGraph } from '../core/graph.ts';
import type { ConstructionGraph, Id, Vec3 } from '../core/model.ts';
import { generateSurfaceMeshes } from '../core/surfaces.ts';
import type { SurfaceMesh } from '../core/surfaces.ts';
import { add, cross, magnitude, normalize, sub } from '../core/vector.ts';
import { assembleMesh } from '../core/assembled-mesh.ts';
import { documentUvAtlas } from '../core/uv.ts';

export function exportSurfaces(graph: ConstructionGraph) {
  validateGraph(graph);
  const patches = generateSurfaceMeshes(graph);
  if (!patches.size) throw new Error('Create at least one surface before exporting a mesh.');
  return patches;
}

export function exportUvAtlas(graph: ConstructionGraph, meshes: ReadonlyMap<Id, SurfaceMesh>) {
  if (!graph.uv) return;
  const atlas = documentUvAtlas(graph, meshes);
  if (atlas.packingError) throw new Error(atlas.packingError);
  return atlas;
}

export function meshComponents(graph: ConstructionGraph, meshes: ReadonlyMap<Id, SurfaceMesh>) {
  const groups = new Map<Vec3, Map<Id, SurfaceMesh>>();
  for (const [id, mesh] of meshes) {
    if (!groups.has(mesh.origin)) groups.set(mesh.origin, new Map());
    groups.get(mesh.origin)!.set(id, mesh);
  }
  return [...groups].map(([origin, patches]) => ({ origin, id: patches.keys().next().value!, mesh: assembleMesh(graph, patches) }));
}

export function vertexNormals(mesh: Pick<SurfaceMesh, 'vertices' | 'quads' | 'normal'>): Vec3[] {
  const normals: Vec3[] = mesh.vertices.map(() => [0, 0, 0]);
  const vertices = mesh.vertices;
  for (const [a, b, c, d] of mesh.quads) {
    const first = cross(sub(vertices[b], vertices[a]), sub(vertices[c], vertices[a]));
    const second = cross(sub(vertices[c], vertices[a]), sub(vertices[d], vertices[a]));
    const diagonal = add(first, second);
    normals[a] = add(normals[a], diagonal);
    normals[b] = add(normals[b], first);
    normals[c] = add(normals[c], diagonal);
    normals[d] = add(normals[d], second);
  }
  return normals.map(normal => magnitude(normal) > 0 ? normalize(normal) : mesh.normal);
}
