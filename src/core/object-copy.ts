import type { ConstructionGraph, Edge, Id, Surface, Vec3, Vertex } from './model.ts';
import type { ConstructionObject } from './objects.ts';

export interface ConstructionCopy {
  readonly vertices: Map<Id, Vertex>;
  readonly edges: Map<Id, Edge>;
  readonly surfaces: Map<Id, Surface>;
}

export type CopyId = (kind: 'v' | 'e' | 's') => Id;

export function copyConstruction(graph: ConstructionGraph, draft: ConstructionCopy, part: ConstructionObject, allocate: CopyId, options: {
  point(position: Vec3): Vec3;
  vector(direction: Vec3): Vec3;
  scale?: number;
  reflect?: boolean;
  sharedVertices?: ReadonlySet<Id>;
  sharedEdges?: ReadonlySet<Id>;
}) {
  const { point, vector, reflect = false, scale = 1, sharedVertices, sharedEdges } = options;
  const vertices = new Map<Id, Id>(), edges = new Map<Id, Id>(), surfaces = new Map<Id, Id>();
  for (const id of part.vertices) {
    const copy = sharedVertices?.has(id) ? id : allocate('v');
    vertices.set(id, copy);
    if (copy !== id) draft.vertices.set(copy, { id: copy, position: point(graph.vertices.get(id)!.position) });
  }
  for (const id of part.edges) {
    const copy = sharedEdges?.has(id) ? id : allocate('e');
    edges.set(id, copy);
    if (copy === id) continue;
    const edge = graph.edges.get(id)!;
    const endpoints = { id: copy, startVertexId: vertices.get(edge.startVertexId)!, endVertexId: vertices.get(edge.endVertexId)! };
    draft.edges.set(copy, edge.curve === 'line' ? { ...endpoints, curve: 'line' } : {
      ...endpoints, curve: 'cubicBezier', controlFromStart: vector(edge.controlFromStart), controlFromEnd: vector(edge.controlFromEnd),
    });
  }
  for (const id of part.surfaces) {
    const surface = graph.surfaces.get(id)!;
    const boundary = surface.boundary.map(side => ({
      ...side, edgeId: edges.get(side.edgeId)!,
      ...(side.surfaceGuide ? { surfaceGuide: side.surfaceGuide.map(guide => ({ ...guide, offset: vector(guide.offset) })) } : {}),
    }));
    if (reflect && boundary.every((side, i) => side.edgeId === surface.boundary[i].edgeId)) {
      throw new Error(`Surface ${id} lies on the mirror plane. Remove the cap before welding.`);
    }
    const copy = allocate('s');
    surfaces.set(id, copy);
    draft.surfaces.set(copy, { ...surface, id: copy, boundary, normalFlipped: reflect !== surface.normalFlipped, bulge: surface.bulge * scale });
  }
  return { vertices, edges, surfaces, object: `o${vertices.values().next().value!.slice(1)}` };
}
