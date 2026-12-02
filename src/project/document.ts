import { distance, edgePositions, geometryEpsilon, validateGraph, vertexPosition } from '../core/graph.ts';
import { buildSurface, defaultTopology, dependentSurfaces, generateSurfaceMeshes, orderBoundary, sharedEdgeSamples, surfaceComponent, surfacePartitions } from '../core/surfaces.ts';
import type { SurfaceMesh } from '../core/surfaces.ts';
import type { ConstructionGraph, DirectedEdge, Edge, Endpoint, EntityRef, GuideT, Handle, Id, ObjectInstance, ObjectMaterial, ObjectTransform, Refinement, Surface, SurfaceShape, SurfaceTopology, UvSettings, Vec3, Vertex } from '../core/model.ts';
import { readObjectMaterial, readObjectMaterials } from '../core/materials.ts';
import type { ObjectMaterialUpdate } from '../core/materials.ts';
import { add } from '../core/vector.ts';
import { primitiveContour } from '../core/primitives.ts';
import type { PrimitivePlacement } from '../core/primitives.ts';
import { composeObjectTransforms, constructionObjects, identityTransform, invalidObjectParent, invertObjectTransform, objectTarget, objectTransformFunctions, remapObjectMetadata, validateInstances, validateObjectParents, validateObjectTransform } from '../core/objects.ts';
import type { ObjectNameConflict } from '../core/objects.ts';
import { documentUvAtlas } from '../core/uv.ts';
import { validateSharpAngle } from '../core/uv-charts.ts';
import { validateUvEdits } from '../core/uv-edit.ts';
import type { RadialArraySettings } from '../core/radial-array.ts';
import { applyRadialArray } from './radial-array.ts';
import { planRadialArray } from '../core/radial-array.ts';
import { makeInstanceUnique, mirrorObject, removeInstance } from './copy-commands.ts';

type SurfaceSettings = {
  shape: SurfaceShape;
  normalFlipped: boolean;
  topology?: SurfaceTopology;
  bulge?: number;
  refinement?: Refinement;
};

export interface EntityCounters { vertex: number; edge: number; surface: number; group?: number; instance?: number }

export function emptyGraph(): ConstructionGraph {
  return { vertices: new Map(), edges: new Map(), surfaces: new Map() };
}

export function nextEntityCounters(graph: ConstructionGraph, saved?: EntityCounters): EntityCounters {
  function next(ids: Iterable<Id>, stored?: number) {
    let minimum = 1;
    for (const id of ids) minimum = Math.max(minimum, Number(id.slice(1)) + 1);
    const value = stored ?? minimum;
    if (!Number.isSafeInteger(value) || value < minimum) throw new Error('Project entity counters must follow the existing IDs.');
    return value;
  }
  return {
    vertex: next(graph.vertices.keys(), saved?.vertex),
    edge: next(graph.edges.keys(), saved?.edge),
    surface: next(graph.surfaces.keys(), saved?.surface),
    ...(graph.objectGroups?.size || saved?.group !== undefined ? { group: next(graph.objectGroups ?? [], saved?.group) } : {}),
    ...(graph.instances?.size || saved?.instance !== undefined ? { instance: next(graph.instances?.keys() ?? [], saved?.instance) } : {}),
  };
}

export type Command =
  | { type: 'add-vertex'; position: Vec3 }
  | { type: 'move-vertex'; id: Id; position: Vec3 }
  | { type: 'translate-vertices'; ids: readonly Id[]; delta: Vec3 }
  | { type: 'transform-objects'; ids: readonly Id[]; transform: ObjectTransform }
  | { type: 'radial-array'; settings: RadialArraySettings }
  | { type: 'mirror-object'; id: Id; axis: 'x' | 'y' | 'z'; offset: number; weld: boolean }
  | { type: 'create-instance'; id: Id; offset: Vec3 }
  | { type: 'make-instance-unique' | 'delete-instance'; id: Id }
  | { type: 'rename-object'; id: Id; name: string }
  | { type: 'set-object-material'; id: Id; material: ObjectMaterial | null }
  | { type: 'set-object-material'; ids: readonly Id[]; material: ObjectMaterialUpdate }
  | { type: 'create-object-group' }
  | { type: 'dissolve-object-group'; id: Id }
  | { type: 'reparent-object'; id: Id; parent: Id | null }
  | { type: 'set-uv'; settings: UvSettings }
  | { type: 'add-edge'; start: Endpoint; end: Endpoint; controls?: readonly [Vec3, Vec3] }
  | ({ type: 'add-primitive' } & PrimitivePlacement)
  | { type: 'edit-bezier-handle'; id: Id; handle: Handle; position: Vec3 }
  | { type: 'set-edge-length'; id: Id; length: number }
  | { type: 'merge-vertices'; sourceId: Id; targetId: Id }
  | ({ type: 'create-surface'; edges: readonly Id[] } & SurfaceSettings)
  | ({ type: 'update-surface'; id: Id } & SurfaceSettings)
  | { type: 'edit-guide'; id: Id; edgeId: Id; t: GuideT; offset: Vec3 }
  | { type: 'add-mid-guide' | 'reset-guide'; id: Id; edgeId: Id }
  | { type: 'delete'; entity: EntityRef; cascade?: boolean };

export type MotionCommand = Extract<Command, { type: 'move-vertex' | 'translate-vertices' | 'edit-bezier-handle' | 'edit-guide' }>;

interface DraftGraph {
  vertices: Map<Id, Vertex>;
  edges: Map<Id, Edge>;
  surfaces: Map<Id, Surface>;
  objectNames: Map<Id, string>;
  objectGroups: Set<Id>;
  objectParents: Map<Id, Id>;
  objectMaterials: Map<Id, ObjectMaterial>;
  instances: Map<Id, ObjectInstance>;
  uv?: UvSettings;
  nextVertex: number;
  nextEdge: number;
  nextSurface: number;
  nextGroup: number;
  nextInstance: number;
}

function allocateId(draft: DraftGraph, counter: 'nextVertex' | 'nextEdge' | 'nextSurface' | 'nextGroup' | 'nextInstance', prefix: 'v' | 'e' | 's' | 'g' | 'i'): Id {
  if (draft[counter] >= Number.MAX_SAFE_INTEGER) throw new Error('This project has exhausted its entity IDs.');
  return `${prefix}${draft[counter]++}`;
}

const idCounters = { v: 'nextVertex', e: 'nextEdge', s: 'nextSurface', g: 'nextGroup' } as const;

function addInstance(draft: DraftGraph, source: Id, transform: ObjectTransform, name: string, parent?: Id) {
  validateObjectTransform([0, 0, 0], transform);
  const id = allocateId(draft, 'nextInstance', 'i');
  draft.instances.set(id, { source, transform });
  draft.objectNames.set(id, name);
  if (parent) draft.objectParents.set(id, parent);
}

function addVertex(draft: DraftGraph, position: Vec3): Id {
  const id = allocateId(draft, 'nextVertex', 'v');
  draft.vertices.set(id, { id, position: [...position] });
  return id;
}

function resolveEndpoint(draft: DraftGraph, endpoint: Endpoint): Id {
  if (endpoint.kind === 'point') return addVertex(draft, endpoint.position);
  vertexPosition(draft, endpoint.id);
  return endpoint.id;
}

function controlOffset(draft: DraftGraph, id: Id, position: Vec3): Vec3 {
  const base = vertexPosition(draft, id);
  return [position[0] - base[0], position[1] - base[1], position[2] - base[2]];
}

function addEdge(draft: DraftGraph, startVertexId: Id, endVertexId: Id, controls?: readonly [Vec3, Vec3]): Id {
  const id = allocateId(draft, 'nextEdge', 'e');
  const endpoints = { id, startVertexId, endVertexId };
  const edge: Edge = controls ? {
    ...endpoints,
    curve: 'cubicBezier',
    controlFromStart: controlOffset(draft, startVertexId, controls[0]),
    controlFromEnd: controlOffset(draft, endVertexId, controls[1]),
  } : { ...endpoints, curve: 'line' };
  draft.edges.set(id, edge);
  return id;
}

function setComponentRefinement(draft: DraftGraph, id: Id, requested?: Refinement) {
  const component = surfaceComponent(draft, id);
  // A new patch joining components inherits the finest level unless the user chose one.
  const level = requested ?? component.reduce<Refinement>((max, patch) => patch.refinement > max ? patch.refinement : max, 0);
  for (const patch of component) {
    if (patch.refinement !== level) draft.surfaces.set(patch.id, { ...patch, refinement: level });
  }
}

function updateGuide(draft: DraftGraph, command: Extract<Command, { type: 'edit-guide' | 'add-mid-guide' | 'reset-guide' }>): EntityRef {
  const surface = draft.surfaces.get(command.id);
  const boundary = surface?.boundary.find(entry => entry.edgeId === command.edgeId);
  if (!surface || !boundary) throw new Error('Select an existing surface boundary to edit its direction guides.');
  let updated: DirectedEdge = { edgeId: boundary.edgeId, reversed: boundary.reversed };
  if (command.type !== 'reset-guide') {
    const mesh = buildSurface(draft, surface);
    const guides = mesh.guides.filter(guide => guide.edgeId === command.edgeId);
    const samples = guides.map(guide => ({ t: guide.t, offset: guide.offset }));
    if (command.type === 'edit-guide') {
      const sample = samples.find(sample => sample.t === command.t);
      if (!sample) throw new Error('Add the midpoint guide before editing it.');
      sample.offset = [...command.offset];
    } else {
      if (samples.some(sample => sample.t === 0.5)) throw new Error('This boundary already has a midpoint guide.');
      samples.splice(1, 0, { t: 0.5, offset: mesh.guideMidpoints.get(command.edgeId)! });
    }
    updated = { ...updated, surfaceGuide: samples };
  }
  draft.surfaces.set(surface.id, { ...surface, boundary: surface.boundary.map(entry => entry === boundary ? updated : entry) });
  return { kind: 'surface', id: surface.id };
}

function edit(draft: DraftGraph, command: Command): EntityRef | null {
  switch (command.type) {
    case 'set-uv':
      if ([...command.settings.seams].some(id => !draft.edges.has(id))) throw new Error('A UV seam references a missing edge.');
      if (command.settings.sharpAngle !== undefined) validateSharpAngle(command.settings.sharpAngle);
      if (command.settings.edits) validateUvEdits(command.settings.edits, draft.surfaces);
      draft.uv = { ...command.settings, seams: new Set(command.settings.seams),
        ...(command.settings.packing ? { packing: { ...command.settings.packing } } : {}) };
      return null;
    case 'add-vertex':
      return { kind: 'vertex', id: addVertex(draft, command.position) };
    case 'move-vertex': {
      vertexPosition(draft, command.id);
      draft.vertices.set(command.id, { id: command.id, position: [...command.position] });
      return { kind: 'vertex', id: command.id };
    }
    case 'translate-vertices': {
      if (!command.ids.length) throw new Error('Select vertices to move.');
      for (const id of new Set(command.ids)) {
        const position = add(vertexPosition(draft, id), command.delta);
        draft.vertices.set(id, { id, position });
      }
      return null;
    }
    case 'transform-objects': {
      const target = objectTarget(draft, new Set(command.ids));
      if (!target) throw new Error('Select an object to transform.');
      validateObjectTransform(target.pivot, command.transform);
      const { point, vector } = objectTransformFunctions(target.pivot, command.transform);
      if (draft.instances.size) {
        const { owners } = constructionObjects(draft);
        const transformedSources = new Set([...target.vertices].map(id => owners.get(id)));
        const delta = { ...command.transform, translation: point([0, 0, 0]) };
        const inverse = invertObjectTransform(delta);
        for (const [id, instance] of draft.instances) {
          let { transform } = instance;
          // Moving a scene node must not move other placements that share its editable geometry.
          if (transformedSources.has(instance.source)) transform = composeObjectTransforms(transform, inverse);
          if (target.instances.has(id)) transform = composeObjectTransforms(delta, transform);
          if (transform !== instance.transform) draft.instances.set(id, { ...instance, transform });
        }
      }
      const positions = [...target.vertices].map(id => ({ id, position: point(vertexPosition(draft, id)) }));
      if (positions.some(({ position }) => position.some(value => !Number.isFinite(Math.fround(value))))) {
        throw new Error('The transformed object exceeds the displayable coordinate range.');
      }
      for (const vertex of positions) draft.vertices.set(vertex.id, vertex);
      const [x, y, z] = command.transform.quaternion;
      if (x === 0 && y === 0 && z === 0 && command.transform.scale === 1) return null;
      for (const id of target.edges) {
        const edge = draft.edges.get(id)!;
        if (edge.curve === 'cubicBezier') draft.edges.set(id, { ...edge, controlFromStart: vector(edge.controlFromStart), controlFromEnd: vector(edge.controlFromEnd) });
      }
      for (const id of target.surfaces) {
        const surface = draft.surfaces.get(id)!;
        const boundary = surface.boundary.map(side => side.surfaceGuide ? {
          ...side, surfaceGuide: side.surfaceGuide.map(sample => ({ ...sample, offset: vector(sample.offset) })),
        } : side);
        draft.surfaces.set(id, { ...surface, boundary, bulge: surface.bulge * command.transform.scale });
      }
      return null;
    }
    case 'radial-array': {
      if (!command.settings.linked) {
        applyRadialArray(draft, command.settings, kind => allocateId(draft, idCounters[kind], kind));
        return null;
      }
      const { part, transforms } = planRadialArray(draft, command.settings);
      const group = allocateId(draft, 'nextGroup', 'g');
      draft.objectGroups.add(group);
      draft.objectNames.set(group, 'Linked Radial Array');
      const parent = draft.objectParents.get(part.id);
      if (parent) draft.objectParents.set(group, parent);
      draft.objectParents.set(part.id, group);
      for (let i = 1; i < transforms.length; i++) {
        const placement = transforms[i];
        const translation = objectTransformFunctions(command.settings.center, placement).point([0, 0, 0]);
        addInstance(draft, part.id, { ...placement, translation }, `${part.name.slice(0, 110)} ${i + 1}`, group);
      }
      return null;
    }
    case 'mirror-object':
      mirrorObject(draft, command.id, command.axis, command.offset, command.weld, kind => allocateId(draft, idCounters[kind], kind));
      return null;
    case 'create-instance': {
      const part = constructionObjects(draft).objects.get(command.id);
      if (!part || part.group) throw new Error('Select one object or instance to link.');
      const transform = { ...identityTransform(), translation: command.offset };
      const linked = part.instance ? composeObjectTransforms(transform, part.instance.transform) : transform;
      addInstance(draft, part.instance?.source ?? part.id, linked, `${part.name.slice(0, 105)} Instance`, draft.objectParents.get(part.id));
      return null;
    }
    case 'make-instance-unique':
      makeInstanceUnique(draft, command.id, kind => allocateId(draft, idCounters[kind], kind));
      return null;
    case 'delete-instance':
      removeInstance(draft, command.id);
      return null;
    case 'rename-object': {
      if (!constructionObjects(draft).objects.has(command.id)) throw new Error('The object no longer exists.');
      const name = command.name.trim();
      if (!name || name.length > 120) throw new Error('Enter an object name of up to 120 characters.');
      draft.objectNames.set(command.id, name);
      return null;
    }
    case 'set-object-material': {
      const patch = 'ids' in command;
      const ids = patch ? command.ids : [command.id];
      const { material } = command;
      const { objects } = constructionObjects(draft);
      if (!ids.length || ids.some(id => {
        const part = objects.get(id);
        return !part || part.group || part.instance;
      })) throw new Error('Select construction objects to edit their materials.');
      const update = material && (material.texture !== null || material.color !== undefined)
        ? readObjectMaterial({ ...material, texture: material.texture ?? undefined }) : undefined;
      for (const id of new Set(ids)) {
        const before = draft.objectMaterials.get(id);
        // A selection edit changes only the supplied fields. The single-object setter replaces its material.
        const current = patch ? before : undefined;
        const color = material ? update?.color ?? current?.color : undefined;
        const texture = material && material.texture !== null ? update?.texture ?? current?.texture : undefined;
        if (color === before?.color && texture === before?.texture) continue;
        if (color || texture) draft.objectMaterials.set(id, { ...(color ? { color } : {}), ...(texture ? { texture } : {}) });
        else draft.objectMaterials.delete(id);
      }
      return null;
    }
    case 'create-object-group':
      draft.objectGroups.add(allocateId(draft, 'nextGroup', 'g'));
      return null;
    case 'dissolve-object-group': {
      if (!draft.objectGroups.delete(command.id)) throw new Error('Select an object group to ungroup it.');
      const parent = draft.objectParents.get(command.id);
      for (const [child, current] of draft.objectParents) {
        if (current !== command.id) continue;
        if (parent !== undefined) draft.objectParents.set(child, parent);
        else draft.objectParents.delete(child);
      }
      draft.objectParents.delete(command.id);
      draft.objectNames.delete(command.id);
      return null;
    }
    case 'reparent-object': {
      const error = invalidObjectParent(draft, command.id, command.parent);
      if (error) throw new Error(error);
      if (command.parent === null) draft.objectParents.delete(command.id);
      else draft.objectParents.set(command.id, command.parent);
      return null;
    }
    case 'add-edge': {
      const startVertexId = resolveEndpoint(draft, command.start);
      const endVertexId = resolveEndpoint(draft, command.end);
      return { kind: 'edge', id: addEdge(draft, startVertexId, endVertexId, command.controls) };
    }
    case 'add-primitive': {
      const sides = primitiveContour(command);
      const vertices = sides.map(({ start }) => addVertex(draft, start));
      const edges = sides.map(({ controls }, i) => addEdge(draft, vertices[i], vertices[(i + 1) % vertices.length], controls));
      return { kind: 'edge', id: edges[0] };
    }
    case 'edit-bezier-handle': {
      const edge = draft.edges.get(command.id);
      if (edge?.curve !== 'cubicBezier') throw new Error('Select a Bézier edge to edit its handles.');
      const vertex = command.handle === 'start' ? edge.startVertexId : edge.endVertexId;
      const key = command.handle === 'start' ? 'controlFromStart' : 'controlFromEnd';
      draft.edges.set(edge.id, { ...edge, [key]: controlOffset(draft, vertex, command.position) });
      return { kind: 'edge', id: edge.id };
    }
    case 'set-edge-length': {
      const edge = draft.edges.get(command.id);
      if (!edge) throw new Error('The edge no longer exists.');
      if (edge.curve !== 'line') throw new Error('Only straight edges can be set to an exact length.');
      if (!Number.isFinite(command.length) || command.length <= 0) throw new Error('Enter a positive edge length.');
      const [start, end] = edgePositions(draft, edge);
      const factor = command.length / distance(start, end);
      const position: Vec3 = [
        start[0] + (end[0] - start[0]) * factor,
        start[1] + (end[1] - start[1]) * factor,
        start[2] + (end[2] - start[2]) * factor,
      ];
      draft.vertices.set(edge.endVertexId, { id: edge.endVertexId, position });
      return { kind: 'edge', id: edge.id };
    }
    case 'merge-vertices': {
      if (command.sourceId === command.targetId) throw new Error('Select two distinct vertices to merge.');
      vertexPosition(draft, command.sourceId);
      vertexPosition(draft, command.targetId);
      for (const edge of draft.edges.values()) {
        if (edge.startVertexId === command.sourceId || edge.endVertexId === command.sourceId) {
          draft.edges.set(edge.id, {
            ...edge,
            startVertexId: edge.startVertexId === command.sourceId ? command.targetId : edge.startVertexId,
            endVertexId: edge.endVertexId === command.sourceId ? command.targetId : edge.endVertexId,
          });
        }
      }
      draft.vertices.delete(command.sourceId);
      return { kind: 'vertex', id: command.targetId };
    }
    case 'create-surface': {
      const boundary = orderBoundary(draft, command.edges);
      const id = allocateId(draft, 'nextSurface', 's');
      draft.surfaces.set(id, {
        id, boundary, shape: command.shape, normalFlipped: command.normalFlipped,
        topology: command.topology ?? defaultTopology(boundary.length), bulge: command.bulge ?? 0, refinement: 0,
      });
      setComponentRefinement(draft, id, command.refinement);
      return { kind: 'surface', id };
    }
    case 'update-surface': {
      const surface = draft.surfaces.get(command.id);
      if (!surface) throw new Error('The surface no longer exists.');
      draft.surfaces.set(surface.id, {
        ...surface, shape: command.shape, normalFlipped: command.normalFlipped,
        topology: command.topology ?? surface.topology, bulge: command.bulge ?? surface.bulge,
      });
      if (command.refinement !== undefined) setComponentRefinement(draft, surface.id, command.refinement);
      return { kind: 'surface', id: surface.id };
    }
    case 'edit-guide':
    case 'add-mid-guide':
    case 'reset-guide':
      return updateGuide(draft, command);
    case 'delete': {
      const { kind, id } = command.entity;
      const affected = dependentSurfaces(draft, command.entity);
      if (affected.length && !command.cascade) throw new Error('Confirm deletion of the dependent surfaces.');
      for (const surface of affected) draft.surfaces.delete(surface.id);
      if (kind === 'surface') {
        if (!draft.surfaces.delete(id)) throw new Error('The surface no longer exists.');
      } else if (kind === 'edge') {
        if (!draft.edges.delete(id)) throw new Error('The edge no longer exists.');
      } else {
        if (!draft.vertices.delete(id)) throw new Error('The vertex no longer exists.');
        for (const edge of draft.edges.values()) {
          if (edge.startVertexId === id || edge.endVertexId === id) draft.edges.delete(edge.id);
        }
      }
      return null;
    }
  }
}

export function createDocument() {
  let graph = emptyGraph();
  let nextVertex = 1;
  let nextEdge = 1;
  let nextSurface = 1;
  let nextGroup = 1;
  let nextInstance = 1;
  let objectNameConflicts: readonly ObjectNameConflict[] = [];
  const past: ConstructionGraph[] = [];
  const future: ConstructionGraph[] = [];
  const meshCache = new WeakMap<ConstructionGraph, ReadonlyMap<Id, SurfaceMesh>>();

  function surfaceMeshes(source: ConstructionGraph = graph): ReadonlyMap<Id, SurfaceMesh> {
    let meshes = meshCache.get(source);
    if (!meshes) {
      meshes = generateSurfaceMeshes(source);
      meshCache.set(source, meshes);
    }
    return meshes;
  }

  function makeDraft(): DraftGraph {
    return {
      vertices: new Map(graph.vertices), edges: new Map(graph.edges), surfaces: new Map(graph.surfaces),
      objectNames: new Map(graph.objectNames), objectGroups: new Set(graph.objectGroups), objectParents: new Map(graph.objectParents),
      objectMaterials: new Map(graph.objectMaterials),
      instances: new Map(graph.instances),
      uv: graph.uv,
      nextVertex, nextEdge, nextSurface, nextGroup, nextInstance,
    };
  }

  function prepare(command: Command) {
    const draft = makeDraft();
    const selection = edit(draft, command);
    const sceneOnly = command.type === 'rename-object' || command.type === 'create-object-group' ||
      command.type === 'dissolve-object-group' || command.type === 'reparent-object' || command.type === 'set-uv' || command.type === 'set-object-material' ||
      command.type === 'create-instance' || command.type === 'delete-instance' || (command.type === 'radial-array' && !!command.settings.linked) ||
      (command.type === 'transform-objects' && !objectTarget(graph, new Set(command.ids))?.vertices.size);
    if (!sceneOnly) validateGraph(draft);
    // Whole-object placements can overlap. Geometry edits still reject new crossings between parts.
    const meshes = sceneOnly ? surfaceMeshes() : generateSurfaceMeshes(draft,
      command.type === 'transform-objects' ? undefined : { graph, meshes: surfaceMeshes() });
    let conflicts: readonly ObjectNameConflict[] = [];
    if (!sceneOnly) {
      for (const [id, minimalPartition] of surfacePartitions(draft, meshes)) {
        draft.surfaces.set(id, { ...draft.surfaces.get(id)!, minimalPartition });
      }
      const changesConnectivity = command.type === 'add-edge' || command.type === 'merge-vertices' ||
        (command.type === 'delete' && command.entity.kind !== 'surface');
      if (changesConnectivity && (draft.objectNames.size || draft.objectParents.size || draft.instances.size || draft.objectMaterials.size)) {
        const metadata = remapObjectMetadata(graph, draft, command.type === 'merge-vertices' ? command : undefined);
        draft.objectNames = metadata.names;
        draft.objectParents = metadata.parents;
        draft.objectMaterials = metadata.materials;
        conflicts = metadata.conflicts;
        for (const [id, instance] of draft.instances) {
          const source = metadata.successors.get(instance.source);
          if (!source) throw new Error('Remove linked instances or make them unique before deleting their source.');
          if (source !== instance.source) draft.instances.set(id, { ...instance, source });
        }
      }
    }
    const geometry = sceneOnly ? graph : draft;
    let uv = draft.uv && [...draft.uv.seams].some(id => !draft.edges.has(id))
      ? { ...draft.uv, seams: new Set([...draft.uv.seams].filter(id => draft.edges.has(id))) } : draft.uv;
    if (!sceneOnly && uv?.edits?.length) {
      const edits = uv.edits.filter(chart => [...chart.keys()].every(id => {
        const before = graph.surfaces.get(id), after = draft.surfaces.get(id);
        if (!before || !after || before.topology !== after.topology || before.refinement !== after.refinement) return false;
        if (before.boundary.length !== after.boundary.length || !before.boundary.every((side, i) =>
          side.edgeId === after.boundary[i].edgeId && side.reversed === after.boundary[i].reversed)) return false;
        if (before.minimalPartition === after.minimalPartition) return true;
        return JSON.stringify(before.minimalPartition) === JSON.stringify(after.minimalPartition);
      }));
      if (edits.length !== uv.edits.length) uv = { ...uv, edits };
    }
    const materials = draft.objectMaterials.size === (graph.objectMaterials?.size ?? 0) &&
      [...draft.objectMaterials].every(([id, material]) => graph.objectMaterials?.get(id) === material)
      ? graph.objectMaterials : draft.objectMaterials;
    const snapshot = { vertices: geometry.vertices, edges: geometry.edges, surfaces: geometry.surfaces,
      ...(draft.objectNames.size ? { objectNames: draft.objectNames } : {}),
      ...(draft.objectGroups.size ? { objectGroups: draft.objectGroups } : {}),
      ...(draft.objectParents.size ? { objectParents: draft.objectParents } : {}),
      ...(materials?.size ? { objectMaterials: materials } : {}),
      ...(draft.instances.size ? { instances: draft.instances } : {}), ...(uv ? { uv } : {}) };
    validateInstances(snapshot);
    if (command.type === 'set-uv' && command.settings.packing) {
      const { packingError } = documentUvAtlas(snapshot, meshes);
      if (packingError) throw new Error(packingError);
    }
    meshCache.set(snapshot, meshes);
    return { draft, selection, snapshot, conflicts };
  }

  return {
    get graph() { return graph; },
    get objectNameConflicts() { return objectNameConflicts; },
    get nextIds(): EntityCounters {
      return { vertex: nextVertex, edge: nextEdge, surface: nextSurface, ...(nextGroup > 1 ? { group: nextGroup } : {}),
        ...(nextInstance > 1 ? { instance: nextInstance } : {}) };
    },
    get canUndo() { return past.length > 0; },
    get canRedo() { return future.length > 0; },
    surfaceMeshes,
    replace(source: ConstructionGraph, counters?: EntityCounters, options?: { validateNewContacts: boolean }) {
      const next = nextEntityCounters(source, counters);
      validateGraph(source);
      validateObjectParents(source);
      validateInstances(source);
      const objectMaterials = source.objectMaterials?.size ? readObjectMaterials(source, source.objectMaterials) : undefined;
      const surfaces = new Map(source.surfaces);
      const meshes = generateSurfaceMeshes(source, options?.validateNewContacts ? { graph, meshes: surfaceMeshes() } : undefined);
      for (const [id, minimalPartition] of surfacePartitions(source, meshes)) {
        surfaces.set(id, { ...surfaces.get(id)!, minimalPartition });
      }
      graph = { vertices: new Map(source.vertices), edges: new Map(source.edges), surfaces,
        ...(source.objectNames?.size ? { objectNames: new Map(source.objectNames) } : {}),
        ...(source.objectGroups?.size ? { objectGroups: new Set(source.objectGroups) } : {}),
        ...(source.objectParents?.size ? { objectParents: new Map(source.objectParents) } : {}),
        ...(objectMaterials ? { objectMaterials } : {}),
        ...(source.instances?.size ? { instances: new Map(source.instances) } : {}),
        ...(source.uv ? { uv: { ...source.uv, seams: new Set(source.uv.seams) } } : {}) };
      meshCache.set(graph, meshes);
      nextVertex = next.vertex;
      nextEdge = next.edge;
      nextSurface = next.surface;
      nextGroup = next.group ?? 1;
      nextInstance = next.instance ?? 1;
      objectNameConflicts = [];
      past.length = 0;
      future.length = 0;
    },
    preview(command: Command) {
      const { snapshot, selection } = prepare(command);
      return { graph: snapshot, selection };
    },
    previewMotion(command: MotionCommand) {
      const draft = makeDraft();
      edit(draft, command);
      const dirtyEdges = new Set<Id>();
      for (const [id, edge] of draft.edges) {
        if (edge !== graph.edges.get(id) || draft.vertices.get(edge.startVertexId) !== graph.vertices.get(edge.startVertexId) ||
            draft.vertices.get(edge.endVertexId) !== graph.vertices.get(edge.endVertexId)) dirtyEdges.add(id);
      }
      const original = surfaceMeshes();
      const changed = new Map<Id, SurfaceMesh>();
      const sample = sharedEdgeSamples(draft), epsilon = geometryEpsilon(draft);
      for (const surface of draft.surfaces.values()) {
        if (surface === graph.surfaces.get(surface.id) && !surface.boundary.some(side => dirtyEdges.has(side.edgeId))) continue;
        // Retain the committed component's origin so adjacent preview buffers stay aligned.
        changed.set(surface.id, { ...buildSurface(draft, surface, sample, epsilon), origin: original.get(surface.id)!.origin });
      }
      // Cross-surface validation runs when the actual command commits.
      const meshes = changed.size ? new Map([...original, ...changed]) : original;
      return { graph: draft, meshes };
    },
    dispatch(command: Command) {
      const { draft, selection, snapshot, conflicts } = prepare(command);

      past.push(graph);
      future.length = 0;
      graph = snapshot;
      nextVertex = draft.nextVertex;
      nextEdge = draft.nextEdge;
      nextSurface = draft.nextSurface;
      nextGroup = draft.nextGroup;
      nextInstance = draft.nextInstance;
      objectNameConflicts = conflicts;
      return selection;
    },
    undo() {
      const previous = past.pop();
      if (!previous) return false;
      future.push(graph);
      graph = previous;
      objectNameConflicts = [];
      return true;
    },
    redo() {
      const next = future.pop();
      if (!next) return false;
      past.push(graph);
      graph = next;
      objectNameConflicts = [];
      return true;
    },
  };
}
