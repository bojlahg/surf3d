import type { ConstructionGraph, Edge, Id, ObjectMaterial, Refinement, Surface, UvSettings, Vertex } from '../core/model.ts';
import { objectTransformFunctions } from '../core/objects.ts';
import { planRadialArray } from '../core/radial-array.ts';
import type { RadialArraySettings } from '../core/radial-array.ts';
import { surfaceComponents } from '../core/surfaces.ts';

interface ArrayDraft extends ConstructionGraph {
  vertices: Map<Id, Vertex>;
  edges: Map<Id, Edge>;
  surfaces: Map<Id, Surface>;
  objectNames: Map<Id, string>;
  objectParents: Map<Id, Id>;
  objectGroups: Set<Id>;
  objectMaterials: Map<Id, ObjectMaterial>;
  uv?: UvSettings;
}

function sharedIds() {
  const links = new Map<Id, Id>();
  function root(id: Id) {
    let result = id;
    while (links.has(result)) result = links.get(result)!;
    while (links.has(id) && links.get(id) !== result) {
      const next = links.get(id)!;
      links.set(id, result);
      id = next;
    }
    return result;
  }
  return {
    root,
    join(a: Id, b: Id) {
      a = root(a);
      b = root(b);
      if (a === b) return;
      // Retain the original ID and coordinates wherever the seam reaches the seed.
      if (Number(a.slice(1)) < Number(b.slice(1))) links.set(b, a);
      else links.set(a, b);
    },
  };
}

export function applyRadialArray(draft: ArrayDraft, settings: RadialArraySettings, allocate: (kind: 'v' | 'e' | 's' | 'g') => Id) {
  const { part, transforms, full, seam } = planRadialArray(draft, settings);
  if (seam && seam.maximum > seam.tolerance) {
    throw new Error(`The largest seam gap is ${seam.maximum.toPrecision(4)} m, above the selected tolerance.`);
  }
  const copies = transforms.map((transform, i) => {
    const ids = (source: ReadonlySet<Id>, prefix: 'v' | 'e' | 's') =>
      new Map([...source].map(id => [id, i === 0 ? id : allocate(prefix)]));
    return {
      vertices: ids(part.vertices, 'v'), edges: ids(part.edges, 'e'), surfaces: ids(part.surfaces, 's'),
      ...objectTransformFunctions(settings.center, transform),
    };
  });
  const vertexIds = sharedIds(), edgeIds = sharedIds();
  if (seam) for (let i = 0; i < (full ? copies.length : copies.length - 1); i++) {
    const current = copies[i], next = copies[(i + 1) % copies.length];
    for (const pair of seam.vertices) vertexIds.join(current.vertices.get(pair.end)!, next.vertices.get(pair.start)!);
    for (const pair of seam.pairs) edgeIds.join(current.edges.get(pair.end)!, next.edges.get(pair.start)!);
  }

  const sourceVertices = [...part.vertices].map(id => draft.vertices.get(id)!);
  const sourceEdges = [...part.edges].map(id => draft.edges.get(id)!);
  const sourceEdgesById = new Map(sourceEdges.map(edge => [edge.id, edge]));
  const sourceSurfaces = [...part.surfaces].map(id => draft.surfaces.get(id)!);
  const uvSeams = draft.uv && new Set(draft.uv.seams);
  const copiedSurfaces = new Set<Id>();

  for (const [i, copy] of copies.entries()) {
    for (const vertex of sourceVertices) {
      const id = copy.vertices.get(vertex.id)!;
      if (vertexIds.root(id) !== id) draft.vertices.delete(id);
      else if (i !== 0) draft.vertices.set(id, { id, position: copy.point(vertex.position) });
    }
    for (const edge of sourceEdges) {
      const id = copy.edges.get(edge.id)!;
      const common = edgeIds.root(id);
      if (draft.uv?.seams.has(edge.id)) uvSeams!.add(common);
      if (id !== common) {
        draft.edges.delete(id);
        continue;
      }
      const startVertexId = vertexIds.root(copy.vertices.get(edge.startVertexId)!);
      const endVertexId = vertexIds.root(copy.vertices.get(edge.endVertexId)!);
      if (i === 0 && startVertexId === edge.startVertexId && endVertexId === edge.endVertexId) continue;
      draft.edges.set(id, edge.curve === 'line' ? { ...edge, id, startVertexId, endVertexId } : {
        ...edge, id, startVertexId, endVertexId,
        controlFromStart: copy.vector(edge.controlFromStart), controlFromEnd: copy.vector(edge.controlFromEnd),
      });
    }
  }
  for (const [i, copy] of copies.entries()) {
    for (const surface of sourceSurfaces) {
      const id = copy.surfaces.get(surface.id)!;
      copiedSurfaces.add(id);
      const boundary = surface.boundary.map(side => {
        const edgeId = edgeIds.root(copy.edges.get(side.edgeId)!);
        const original = draft.edges.get(edgeId)!;
        const sourceEdge = sourceEdgesById.get(side.edgeId)!;
        const start = vertexIds.root(copy.vertices.get(sourceEdge.startVertexId)!);
        const reversed = side.reversed !== (original.startVertexId !== start);
        if (i === 0 && side.edgeId === edgeId && side.reversed === reversed) return side;
        return { edgeId, reversed,
          ...(side.surfaceGuide ? { surfaceGuide: side.surfaceGuide.map(guide => ({ ...guide, offset: copy.vector(guide.offset) })) } : {}) };
      });
      draft.surfaces.set(id, { ...surface, id, boundary });
    }
  }
  if (draft.uv && uvSeams) draft.uv = { ...draft.uv, seams: new Set([...uvSeams].filter(id => draft.edges.has(id))) };
  if (seam) {
    for (const component of surfaceComponents(draft)) {
      if (!component.some(surface => copiedSurfaces.has(surface.id))) continue;
      const level = component.reduce<Refinement>((max, surface) => surface.refinement > max ? surface.refinement : max, 0);
      for (const surface of component) if (surface.refinement !== level) {
        draft.surfaces.set(surface.id, { ...surface, refinement: level, minimalPartition: undefined });
      }
    }
    return;
  }
  const group = allocate('g');
  draft.objectGroups.add(group);
  draft.objectNames.set(group, 'Radial Array');
  const parent = draft.objectParents.get(part.id);
  if (parent) draft.objectParents.set(group, parent);
  draft.objectParents.set(part.id, group);
  const anchor = `v${part.id.slice(1)}`;
  const material = draft.objectMaterials.get(part.id);
  for (const [i, copy] of copies.entries()) if (i !== 0) {
    const copyAnchor = [...copy.vertices.values()].reduce((a, b) => Number(a.slice(1)) < Number(b.slice(1)) ? a : b, copy.vertices.get(anchor)!);
    const id = `o${copyAnchor.slice(1)}`;
    draft.objectParents.set(id, group);
    draft.objectNames.set(id, `${part.name.slice(0, 115)} ${i + 1}`);
    if (material) draft.objectMaterials.set(id, material);
  }
}
