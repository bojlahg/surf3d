import type { ConstructionGraph, Id, Quad, Vec3 } from './model.ts';
import type { SurfaceMesh } from './surfaces.ts';

export interface AssembledFace { readonly surface: Id; readonly quad: Quad; readonly local: Quad }

export function assembleMesh(graph: ConstructionGraph, meshes: ReadonlyMap<Id, SurfaceMesh>) {
  const positions: Vec3[] = [], entities: (Id | undefined)[] = [], faces: AssembledFace[] = [];
  const indices = new Map<Id, readonly number[]>();
  const shared = new Map<string, number>();
  const pointKey = (point: Vec3) => point.join(',');
  for (const [id, mesh] of meshes) {
    const boundary = new Map<string, { key: string; entity: Id }>();
    for (const [edgeId, samples] of mesh.boundarySamples) {
      const edge = graph.edges.get(edgeId)!;
      for (const [i, sample] of samples.entries()) {
        const endpoint = i === 0 ? edge.startVertexId : i === samples.length - 1 ? edge.endVertexId : undefined;
        boundary.set(pointKey(sample), { key: endpoint ?? `${edgeId}:${i}`, entity: endpoint ?? edgeId });
      }
    }
    // Stitch only the topology shared by the authored framework. Nearby parts retain separate vertices.
    const patch = mesh.vertices.map(point => {
      const seam = boundary.get(pointKey(point));
      const previous = seam && shared.get(seam.key);
      if (previous !== undefined) return previous;
      const index = positions.push(point) - 1;
      entities.push(seam?.entity);
      if (seam) shared.set(seam.key, index);
      return index;
    });
    indices.set(id, patch);
    for (const local of mesh.quads) {
      const [a, b, c, d] = local;
      faces.push({ surface: id, quad: [patch[a], patch[b], patch[c], patch[d]], local });
    }
  }
  return { positions, entities, faces, indices };
}

export type AssembledMesh = ReturnType<typeof assembleMesh>;
