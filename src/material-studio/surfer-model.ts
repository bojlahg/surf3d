import type { Vec3 } from '../core/model.ts';
import { constructionObjects, objectTransformFunctions } from '../core/objects.ts';
import { bounds } from '../core/surface-intersections.ts';
import { generateSurfaceMeshes } from '../core/surfaces.ts';
import { documentUvAtlas } from '../core/uv.ts';
import { sub } from '../core/vector.ts';
import { vertexNormals } from '../io/mesh-data.ts';
import { parseProject } from '../project/file.ts';
import { studioNormals } from '../view/studio-normals.ts';
import type { StudioModel, StudioPart } from './model.ts';

export function loadSurferModel(text: string): StudioModel {
  const { name, graph } = parseProject(text);
  const meshes = generateSurfaceMeshes(graph);
  let vertexCount = 0, indexCount = 0;
  for (const mesh of meshes.values()) {
    vertexCount += mesh.vertices.length;
    indexCount += mesh.quads.length * 6;
    if (vertexCount > 1_000_000 || indexCount > 3_000_000) throw new Error('This model exceeds the studio geometry limit.');
  }
  const seamNormals = studioNormals(meshes);
  const atlas = graph.uv && documentUvAtlas(graph, meshes);
  const parts: StudioPart[] = [];
  const sources = new Map<string, StudioPart>();
  const { objects } = constructionObjects(graph);
  for (const object of objects.values()) {
    if (!object.surfaces.size) continue;
    const patches = [...object.surfaces].map(id => meshes.get(id)!);
    function* points() { for (const patch of patches) yield* patch.vertices; }
    const extent = bounds(points());
    const center = (axis: number) => extent.min[axis] + (extent.max[axis] - extent.min[axis]) / 2;
    const position: Vec3 = [center(0), center(1), center(2)];
    const positions: number[] = [], indices: number[] = [], uv: number[] = [];
    const normals = new Float32Array(3 * patches.reduce((count, patch) => count + patch.vertices.length, 0));
    for (const id of object.surfaces) {
      const mesh = meshes.get(id)!;
      const offset = positions.length / 3;
      const patchNormals = vertexNormals(mesh);
      // Share the Studio shading across shallow joins while retaining separate vertices for UVs.
      for (const { index, normal } of seamNormals.get(id) ?? []) patchNormals[index] = normal;
      for (const [index, normal] of patchNormals.entries()) normals.set(normal, 3 * (offset + index));
      for (const vertex of mesh.vertices) positions.push(...sub(vertex, position));
      for (const [a, b, c, d] of mesh.quads) indices.push(offset + a, offset + b, offset + c, offset + a, offset + c, offset + d);
      if (atlas) for (const point of atlas.uv.get(id)!) uv.push(...point);
    }
    const part = { id: object.id, name: object.name, position, geometry: { positions: new Float32Array(positions),
      indices: new Uint32Array(indices), normals, uv: atlas ? new Float32Array(uv) : undefined } };
    parts.push(part);
    sources.set(part.id, part);
  }
  for (const [id, { source, transform }] of graph.instances ?? []) {
    const part = sources.get(source);
    if (!part) continue;
    parts.push({ id, name: objects.get(id)!.name, geometry: part.geometry,
      position: objectTransformFunctions([0, 0, 0], transform).point(part.position), rotation: transform.quaternion, scale: transform.scale });
  }
  if (!parts.length) throw new Error('The project has no generated surfaces.');
  return { name, parts, uvIssue: atlas?.packingError ?? (atlas ? undefined : 'Generate and apply a UV layout in Surfer3D before baking this model.') };
}
