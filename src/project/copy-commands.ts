import { edgeCurve, geometryEpsilon } from '../core/graph.ts';
import type { ConstructionGraph, Id, ObjectInstance, ObjectMaterial, UvSettings, Vec3 } from '../core/model.ts';
import { constructionObjects, objectTransformFunctions } from '../core/objects.ts';
import { copyConstruction } from '../core/object-copy.ts';
import type { ConstructionCopy, CopyId } from '../core/object-copy.ts';

interface CopyDraft extends ConstructionGraph, ConstructionCopy {
  vertices: ConstructionCopy['vertices'];
  edges: ConstructionCopy['edges'];
  surfaces: ConstructionCopy['surfaces'];
  objectNames: Map<Id, string>;
  objectParents: Map<Id, Id>;
  objectMaterials: Map<Id, ObjectMaterial>;
  instances: Map<Id, ObjectInstance>;
  uv?: UvSettings;
}

function copyUvSeams(draft: CopyDraft, edges: ReadonlyMap<Id, Id>) {
  if (!draft.uv) return;
  const seams = new Set(draft.uv.seams);
  for (const [source, copy] of edges) if (seams.has(source)) seams.add(copy);
  draft.uv = { ...draft.uv, seams };
}

export function mirrorObject(draft: CopyDraft, source: Id, axis: 'x' | 'y' | 'z', offset: number, weld: boolean, allocate: CopyId) {
  const part = constructionObjects(draft).objects.get(source);
  if (!part || part.group || part.instance) throw new Error('Select one construction object to mirror.');
  if (!Number.isFinite(offset)) throw new Error('Enter a finite mirror plane offset.');
  const index = { x: 0, y: 1, z: 2 }[axis];
  const epsilon = geometryEpsilon(draft);
  const onPlane = (position: Vec3) => Math.abs(position[index] - offset) <= epsilon;
  const sharedVertices = new Set(weld ? [...part.vertices].filter(id => onPlane(draft.vertices.get(id)!.position)) : []);
  const sharedEdges = new Set(weld ? [...part.edges].filter(id => edgeCurve(draft, draft.edges.get(id)!).every(onPlane)) : []);
  const vector = (position: Vec3): Vec3 => {
    const result: [number, number, number] = [...position];
    result[index] = -result[index];
    return result;
  };
  const point = (position: Vec3): Vec3 => {
    const result: [number, number, number] = [...position];
    result[index] = offset + (offset - position[index]);
    return result;
  };
  if (sharedVertices.size === part.vertices.size && sharedEdges.size === part.edges.size && !part.surfaces.size) {
    throw new Error('The selected framework is already on the mirror plane.');
  }
  const copy = copyConstruction(draft, draft, part, allocate, { point, vector, reflect: true, sharedVertices, sharedEdges });
  copyUvSeams(draft, copy.edges);
  if (!sharedVertices.size) {
    draft.objectNames.set(copy.object, `${part.name.slice(0, 110)} Mirror`);
    const material = draft.objectMaterials.get(source);
    if (material) draft.objectMaterials.set(copy.object, material);
    const parent = draft.objectParents.get(source);
    if (parent) draft.objectParents.set(copy.object, parent);
  }
}

export function makeInstanceUnique(draft: CopyDraft, id: Id, allocate: CopyId) {
  const instance = draft.instances.get(id);
  if (!instance) throw new Error('Select a linked instance to make unique.');
  const { objects } = constructionObjects(draft);
  const part = objects.get(instance.source)!;
  const transform = objectTransformFunctions([0, 0, 0], instance.transform);
  const copy = copyConstruction(draft, draft, part, allocate, { ...transform, scale: instance.transform.scale });
  copyUvSeams(draft, copy.edges);
  draft.objectNames.set(copy.object, objects.get(id)!.name);
  const material = draft.objectMaterials.get(part.id);
  if (material) draft.objectMaterials.set(copy.object, material);
  const parent = draft.objectParents.get(id);
  if (parent) draft.objectParents.set(copy.object, parent);
  removeInstance(draft, id);
}

export function removeInstance(draft: CopyDraft, id: Id) {
  if (!draft.instances.delete(id)) throw new Error('The instance no longer exists.');
  draft.objectNames.delete(id);
  draft.objectParents.delete(id);
}
