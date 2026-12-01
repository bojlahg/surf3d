import type { ConstructionGraph, Id, ObjectTransform, Vec3 } from './model.ts';
import { add, cross, scale, sub } from './vector.ts';

export interface ConstructionObject {
  readonly id: Id;
  readonly name: string;
  readonly group: boolean;
  readonly vertices: ReadonlySet<Id>;
  readonly edges: ReadonlySet<Id>;
  readonly surfaces: ReadonlySet<Id>;
}

export interface ObjectTarget {
  readonly vertices: ReadonlySet<Id>;
  readonly edges: ReadonlySet<Id>;
  readonly surfaces: ReadonlySet<Id>;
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
  const objects = new Map<Id, { id: Id; name: string; group: boolean; vertices: Set<Id>; edges: Set<Id>; surfaces: Set<Id> }>();
  const addObject = (id: Id, group: boolean) => objects.set(id, {
    id, group, name: graph.objectNames?.get(id) ?? `${group ? 'Group' : 'Object'} ${id.slice(1)}`,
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

export function validateObjectParents(graph: ConstructionGraph) {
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
  for (let node = parent; node !== null; node = graph.objectParents?.get(node) ?? null) {
    if (node === id) return 'An object cannot be parented to itself or its descendants.';
  }
}

export function objectTarget(graph: ConstructionGraph, ids: ReadonlySet<Id>): ObjectTarget | undefined {
  const vertices = new Set<Id>(), edges = new Set<Id>(), surfaces = new Set<Id>();
  const { objects, children } = constructionObjects(graph);
  const included = new Set(ids);
  // Set iteration also visits descendants appended during iteration and deduplicates overlapping selections.
  for (const id of included) {
    const object = objects.get(id);
    if (!object) throw new Error('The object no longer exists.');
    for (const vertex of object.vertices) vertices.add(vertex);
    for (const edge of object.edges) edges.add(edge);
    for (const surface of object.surfaces) surfaces.add(surface);
    for (const child of children.get(id) ?? []) included.add(child);
  }
  if (!vertices.size) return;
  const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
  for (const id of vertices) for (const axis of [0, 1, 2] as const) {
    const value = graph.vertices.get(id)!.position[axis];
    low[axis] = Math.min(low[axis], value);
    high[axis] = Math.max(high[axis], value);
  }
  const middle = (axis: number) => low[axis] * 0.5 + high[axis] * 0.5;
  return { vertices, edges, surfaces, pivot: [middle(0), middle(1), middle(2)] };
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

export function identityTransform(): ObjectTransform {
  return { translation: [0, 0, 0], quaternion: [0, 0, 0, 1], scale: 1 };
}

export function isIdentityTransform({ translation, quaternion, scale }: ObjectTransform) {
  return scale === 1 && translation.every(value => value === 0) && quaternion.slice(0, 3).every(value => Math.abs(value) < 1e-15);
}
