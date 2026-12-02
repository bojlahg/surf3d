import { validateGraph } from '../core/graph.ts';
import type { ConstructionGraph, Id, Vec3 } from '../core/model.ts';
import { generateSurfaceMeshes } from '../core/surfaces.ts';
import type { SurfaceMesh } from '../core/surfaces.ts';
import { add, cross, magnitude, normalize, sub } from '../core/vector.ts';
import { assembleMesh } from '../core/assembled-mesh.ts';
import { documentUvAtlas } from '../core/uv.ts';
import { constructionObjects, objectTransformFunctions, validateInstances } from '../core/objects.ts';
import { copyConstruction } from '../core/object-copy.ts';
import { nextEntityCounters } from '../project/document.ts';

export function exportScene(source: ConstructionGraph, includeUv = true) {
  validateGraph(source);
  validateInstances(source);
  const meshes = generateSurfaceMeshes(source);
  if (!meshes.size) throw new Error('Create at least one surface before exporting a mesh.');
  const atlas = includeUv && source.uv ? documentUvAtlas(source, meshes) : undefined;
  if (atlas?.packingError) throw new Error(atlas.packingError);
  if (!source.instances?.size) return { graph: source, meshes, atlas };
  const graph = { vertices: new Map(source.vertices), edges: new Map(source.edges), surfaces: new Map(source.surfaces) };
  const uv = atlas && new Map(atlas.uv);
  const { vertex, edge, surface } = nextEntityCounters(source);
  const counters = { v: vertex, e: edge, s: surface };
  const { objects } = constructionObjects(source);
  for (const instance of source.instances.values()) {
    const part = objects.get(instance.source)!;
    const transform = objectTransformFunctions([0, 0, 0], instance.transform);
    const copy = copyConstruction(source, graph, part, kind => `${kind}${counters[kind]++}`, { ...transform, scale: instance.transform.scale });
    const origins = new Map<Vec3, Vec3>();
    for (const [original, id] of copy.surfaces) {
      const mesh = meshes.get(original)!;
      if (!origins.has(mesh.origin)) origins.set(mesh.origin, transform.point(mesh.origin));
      meshes.set(id, {
        ...mesh, origin: origins.get(mesh.origin)!, normal: normalize(transform.vector(mesh.normal)),
        vertices: mesh.vertices.map(transform.point), guides: [], guideMidpoints: new Map(),
        boundarySamples: new Map([...mesh.boundarySamples].map(([edge, points]) => [copy.edges.get(edge)!, points.map(transform.point)])),
      });
      if (atlas && uv) uv.set(id, atlas.uv.get(original)!);
    }
  }
  return { graph, meshes, atlas: atlas && { ...atlas, uv: uv! } };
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
