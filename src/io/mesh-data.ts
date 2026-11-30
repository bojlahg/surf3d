import { validateGraph } from '../core/graph.ts';
import type { ConstructionGraph, Vec3 } from '../core/model.ts';
import { generateSurfaceMeshes } from '../core/surfaces.ts';
import type { SurfaceMesh } from '../core/surfaces.ts';
import { add, cross, magnitude, normalize, sub } from '../core/vector.ts';

export function exportSurfaces(graph: ConstructionGraph) {
  validateGraph(graph);
  const patches = generateSurfaceMeshes(graph);
  if (!patches.size) throw new Error('Create at least one surface before exporting a mesh.');
  return patches;
}

export function vertexNormals(mesh: SurfaceMesh): Vec3[] {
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
