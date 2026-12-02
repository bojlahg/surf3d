import type { ConstructionGraph, Id, ObjectInstance, ObjectMaterial, ObjectTransform, Vec3 } from './model.ts';
import { add, cross, scale, sub } from './vector.ts';

export interface ConstructionObject {
  readonly id: Id;
  readonly name: string;
  readonly group: boolean;
  readonly instance?: ObjectInstance;
  readonly vertices: ReadonlySet<Id>;
  readonly edges: ReadonlySet<Id>;
  readonly surfaces: ReadonlySet<Id>;
}

export interface ObjectTarget {
  readonly vertices: ReadonlySet<Id>;
  readonly edges: ReadonlySet<Id>;
  readonly surfaces: ReadonlySet<Id>;
  readonly instances: ReadonlySet<Id>;
  readonly pivot: Vec3;
}

export interface ObjectMotion { readonly target: ObjectTarget; readonly transform: ObjectTransform }

interface ObjectIndex {
  readonly objects: ReadonlyMap<Id, ConstructionObject>;
  readonly owners: ReadonlyMap<Id, Id>;
  readonly children: ReadonlyMap<Id | null, readonly Id[]>;
}

const cache = new WeakMap<ConstructionGraph, ObjectIndex>();

export function constructionObjects(graph: ConstructionGraph): ObjectIndex {
  const cached = cache.get(graph);
  if (cached) return cached;
  const parents = new Map([...graph.vertices.keys()].map(id => [id, id]));
  function root(id: Id) {
    while (parents.get(id) !== id) {
      const parent = parents.get(id)!;
      parents.set(id, parents.get(parent)!);
      id = parent;
    }
    return id;
  }
  // The lowest vertex ID anchors each connected framework, including wire-only parts.
  for (const { startVertexId, endVertexId } of graph.edges.values()) {
    const a = root(startVertexId), b = root(endVertexId);
    if (Number(a.slice(1)) < Number(b.slice(1))) parents.set(b, a);
    else parents.set(a, b);
  }
  const objects = new Map<Id, ConstructionObject & { vertices: Set<Id>; edges: Set<Id>; surfaces: Set<Id> }>();
  const addObject = (id: Id, group: boolean, instance?: ObjectInstance) => objects.set(id, {
    id, group, ...(instance ? { instance } : {}), name: graph.objectNames?.get(id) ?? `${instance ? 'Instance' : group ? 'Group' : 'Object'} ${id.slice(1)}`,
    vertices: new Set(), edges: new Set(), surfaces: new Set(),
  });
  const owners = new Map<Id, Id>();
  for (const vertex of graph.vertices.keys()) {
    const id = `o${root(vertex).slice(1)}`;
    if (!objects.has(id)) addObject(id, false);
    objects.get(id)!.vertices.add(vertex);
    owners.set(vertex, id);
  }
  for (const edge of graph.edges.values()) {
    const id = owners.get(edge.startVertexId)!;
    objects.get(id)!.edges.add(edge.id);
    owners.set(edge.id, id);
  }
  for (const surface of graph.surfaces.values()) {
    const id = owners.get(surface.boundary[0].edgeId)!;
    objects.get(id)!.surfaces.add(surface.id);
    owners.set(surface.id, id);
  }
  for (const id of graph.objectGroups ?? []) addObject(id, true);
  for (const [id, instance] of graph.instances ?? []) addObject(id, false, instance);
  const children = new Map<Id | null, Id[]>();
  for (const id of objects.keys()) {
    const parent = graph.objectParents?.get(id) ?? null;
    const siblings = children.get(parent);
    if (siblings) siblings.push(id);
    else children.set(parent, [id]);
  }
  const index = { objects, owners, children };
  cache.set(graph, index);
  return index;
}

export interface ObjectNameConflict {
  readonly kept: string;
  readonly dropped: readonly string[];
}

const objectNumber = (id: Id) => Number(id.slice(1));

export function remapObjectMetadata(
  before: ConstructionGraph, after: ConstructionGraph, mergedVertex?: { sourceId: Id; targetId: Id },
) {
  const previous = constructionObjects(before);
  const current = constructionObjects(after);
  const successors = new Map<Id, Id>();
  for (const { id, group, instance, vertices } of previous.objects.values()) {
    // On a split, the component with the original anchor keeps the scene node.
    const anchorOwner = group || instance ? (current.objects.has(id) ? id : undefined) : current.owners.get(`v${id.slice(1)}`);
    if (anchorOwner) {
      successors.set(id, anchorOwner);
      continue;
    }
    const counts = new Map<Id, number>();
    for (const vertex of vertices) {
      const owner = current.owners.get(vertex);
      if (owner) counts.set(owner, (counts.get(owner) ?? 0) + 1);
    }
    const largest = [...counts].sort(([a, aCount], [b, bCount]) =>
      bCount - aCount || objectNumber(a) - objectNumber(b))[0]?.[0];
    const replacement = mergedVertex && vertices.has(mergedVertex.sourceId)
      ? current.owners.get(mergedVertex.targetId) : undefined;
    const successor = largest ?? replacement;
    if (successor) successors.set(id, successor);
  }

  const names = new Map<Id, string>();
  const discarded = new Map<Id, Set<string>>();
  function priority(id: Id) { return id === successors.get(id) ? 0 : 1; }
  for (const [id, name] of [...before.objectNames ?? []].sort(([a], [b]) =>
    priority(a) - priority(b) || objectNumber(a) - objectNumber(b))) {
    const successor = successors.get(id);
    if (!successor) continue;
    const kept = names.get(successor);
    if (kept === undefined) names.set(successor, name);
    else if (kept !== name) {
      if (!discarded.has(successor)) discarded.set(successor, new Set());
      discarded.get(successor)!.add(name);
    }
  }

  const parents = new Map<Id, Id>();
  const links: { child: Id; parent: Id; priority: number; original: Id }[] = [];
  for (const [id, previousParent] of before.objectParents ?? []) {
    const child = successors.get(id);
    if (!child) continue;
    let ancestor: Id | undefined = previousParent;
    let parent = successors.get(ancestor);
    // A merge can collapse a child and its ancestors into the same component.
    while (ancestor !== undefined && child === parent) {
      ancestor = before.objectParents?.get(ancestor);
      parent = ancestor === undefined ? undefined : successors.get(ancestor);
    }
    if (parent) links.push({ child, parent, priority: priority(id) * 2 + Number(previousParent !== parent), original: id });
  }
  links.sort((a, b) => a.priority - b.priority || objectNumber(a.original) - objectNumber(b.original));
  for (const { child, parent } of links) {
    if (parents.has(child)) continue;
    let ancestor: Id | undefined = parent;
    while (ancestor !== undefined && ancestor !== child) ancestor = parents.get(ancestor);
    if (ancestor === undefined) parents.set(child, parent);
  }

  const conflicts: ObjectNameConflict[] = [...discarded].map(([id, dropped]) => ({ kept: names.get(id)!, dropped: [...dropped] }));
  const materials = new Map<Id, ObjectMaterial>();
  for (const [id, material] of [...before.objectMaterials ?? []].sort(([a], [b]) =>
    priority(a) - priority(b) || objectNumber(a) - objectNumber(b))) {
    const successor = successors.get(id);
    if (successor && !materials.has(successor)) materials.set(successor, material);
  }
  return { names, parents, materials, conflicts, successors };
}

export function validateObjectParents(graph: ConstructionGraph) {
  for (const [, parent] of graph.objectParents ?? []) {
    if (graph.instances?.has(parent)) throw new Error('Instances cannot contain scene nodes.');
  }
  const links = graph.objectParents;
  if (!links?.size) return;
  const { objects } = constructionObjects(graph);
  const visited = new Set<Id>();
  for (const id of links.keys()) {
    const path = new Set<Id>();
    for (let next: Id | undefined = id; next !== undefined && !visited.has(next); next = links.get(next)) {
      if (!objects.has(next)) throw new Error(`Unknown scene node ${next}.`);
      if (path.has(next)) throw new Error('Object hierarchy cannot contain a cycle.');
      path.add(next);
    }
    for (const node of path) visited.add(node);
  }
}

export function invalidObjectParent(graph: ConstructionGraph, id: Id, parent: Id | null): string | undefined {
  const { objects } = constructionObjects(graph);
  if (!objects.has(id) || (parent !== null && !objects.has(parent))) return 'The object no longer exists.';
  if (parent !== null && graph.instances?.has(parent)) return 'Instances cannot contain scene nodes.';
  for (let node = parent; node !== null; node = graph.objectParents?.get(node) ?? null) {
    if (node === id) return 'An object cannot be parented to itself or its descendants.';
  }
}

export function sceneParts(graph: ConstructionGraph, roots: Iterable<Id>) {
  const { objects, children } = constructionObjects(graph);
  const included = new Set(roots);
  const parts = new Set<Id>();
  for (const id of included) {
    const object = objects.get(id);
    if (!object) throw new Error(`Object ${id} was not found.`);
    if (object.group) for (const child of children.get(id) ?? []) included.add(child);
    else parts.add(id);
  }
  return parts;
}

export function objectTarget(graph: ConstructionGraph, ids: ReadonlySet<Id>): ObjectTarget | undefined {
  const vertices = new Set<Id>(), edges = new Set<Id>(), surfaces = new Set<Id>();
  const instances = new Set<Id>();
  const { objects, children } = constructionObjects(graph);
  const included = new Set(ids);
  // Set iteration also visits descendants appended during iteration and deduplicates overlapping selections.
  for (const id of included) {
    const object = objects.get(id);
    if (!object) throw new Error('The object no longer exists.');
    if (object.instance) instances.add(id);
    for (const vertex of object.vertices) vertices.add(vertex);
    for (const edge of object.edges) edges.add(edge);
    for (const surface of object.surfaces) surfaces.add(surface);
    for (const child of children.get(id) ?? []) included.add(child);
  }
  if (!vertices.size && !instances.size) return;
  const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
  function include(point: Vec3) {
    for (const axis of [0, 1, 2] as const) {
      low[axis] = Math.min(low[axis], point[axis]);
      high[axis] = Math.max(high[axis], point[axis]);
    }
  }
  for (const id of vertices) include(graph.vertices.get(id)!.position);
  for (const id of instances) {
    const instance = graph.instances!.get(id)!;
    const { point } = objectTransformFunctions([0, 0, 0], instance.transform);
    for (const vertex of objects.get(instance.source)!.vertices) include(point(graph.vertices.get(vertex)!.position));
  }
  const middle = (axis: number) => low[axis] * 0.5 + high[axis] * 0.5;
  return { vertices, edges, surfaces, instances, pivot: [middle(0), middle(1), middle(2)] };
}

export function objectRotation([x, y, z]: Vec3): ObjectTransform['quaternion'] {
  const half = (degrees: number) => (degrees % 360) * Math.PI / 360;
  const [a, b, c] = [Math.cos(half(x)), Math.cos(half(y)), Math.cos(half(z))];
  const [i, j, k] = [Math.sin(half(x)), Math.sin(half(y)), Math.sin(half(z))];
  return [i * b * c + a * j * k, a * j * c - i * b * k, a * b * k + i * j * c, a * b * c - i * j * k];
}

export function objectTransformFunctions(pivot: Vec3, transform: ObjectTransform) {
  const [x, y, z, w] = transform.quaternion;
  const axis: Vec3 = [x, y, z];
  const vector = (value: Vec3) => {
    const twice = scale(cross(axis, value), 2);
    return scale(add(value, add(scale(twice, w), cross(axis, twice))), transform.scale);
  };
  const point = (value: Vec3) => add(add(pivot, transform.translation), vector(sub(value, pivot)));
  return { point, vector };
}

export function validateObjectTransform(pivot: Vec3, transform: ObjectTransform) {
  if (!pivot.every(Number.isFinite) || !transform.translation.every(Number.isFinite) ||
      Math.abs(Math.hypot(...transform.quaternion) - 1) > 1e-8 || !transform.quaternion.every(Number.isFinite) ||
      !Number.isFinite(transform.scale) || transform.scale <= 0) throw new Error('Enter a finite transform and a positive scale.');
}

export function validateInstances(graph: ConstructionGraph) {
  if (!graph.instances?.size) return;
  const { objects } = constructionObjects(graph);
  const bounds = new Map<Id, Vec3[]>();
  for (const [id, instance] of graph.instances) {
    const source = objects.get(instance.source);
    if (!source || source.group || source.instance) throw new Error(`Instance ${id} needs a construction object as its source.`);
    validateObjectTransform([0, 0, 0], instance.transform);
    if (!Math.fround(instance.transform.scale) || !Number.isFinite(Math.fround(instance.transform.scale))) {
      throw new Error(`Instance ${id} exceeds the displayable scale range.`);
    }
    if (!bounds.has(source.id)) {
      const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
      for (const vertex of source.vertices) graph.vertices.get(vertex)!.position.forEach((value, i) => {
        low[i] = Math.min(low[i], value);
        high[i] = Math.max(high[i], value);
      });
      bounds.set(source.id, Array.from({ length: 8 }, (_, i): Vec3 =>
        [i & 1 ? high[0] : low[0], i & 2 ? high[1] : low[1], i & 4 ? high[2] : low[2]]));
    }
    const { point } = objectTransformFunctions([0, 0, 0], instance.transform);
    if (bounds.get(source.id)!.some(corner => point(corner).some(value => !Number.isFinite(Math.fround(value))))) {
      throw new Error(`Instance ${id} exceeds the displayable coordinate range.`);
    }
  }
}

export function identityTransform(): ObjectTransform {
  return { translation: [0, 0, 0], quaternion: [0, 0, 0, 1], scale: 1 };
}

export function composeObjectTransforms(outer: ObjectTransform, inner: ObjectTransform): ObjectTransform {
  const [x, y, z, w] = outer.quaternion, [a, b, c, d] = inner.quaternion;
  const axis: Vec3 = [x, y, z], local: Vec3 = [a, b, c];
  const imaginary = add(add(scale(axis, d), scale(local, w)), cross(axis, local));
  const scalar = w * d - (x * a + y * b + z * c);
  const length = Math.hypot(...imaginary, scalar);
  return { translation: objectTransformFunctions([0, 0, 0], outer).point(inner.translation),
    quaternion: [imaginary[0] / length, imaginary[1] / length, imaginary[2] / length, scalar / length], scale: outer.scale * inner.scale };
}

export function invertObjectTransform(transform: ObjectTransform): ObjectTransform {
  const [x, y, z, w] = transform.quaternion;
  const inverse: ObjectTransform = { quaternion: [-x, -y, -z, w], translation: [0, 0, 0], scale: 1 / transform.scale };
  return { ...inverse, translation: objectTransformFunctions([0, 0, 0], inverse).vector(scale(transform.translation, -1)) };
}

export function isIdentityTransform({ translation, quaternion, scale }: ObjectTransform) {
  return scale === 1 && translation.every(value => value === 0) && quaternion.slice(0, 3).every(value => Math.abs(value) < 1e-15);
}
