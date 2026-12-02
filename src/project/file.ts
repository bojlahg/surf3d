import { validateGraph } from '../core/graph.ts';
import type { ConstructionGraph, DirectedEdge, Edge, GuideSample, Id, ObjectInstance, Quad, Refinement, Surface, Unit, UvSettings, Vec2, Vec3, Vertex } from '../core/model.ts';
import { generateSurfaceMeshes, rememberValidatedProjectMeshes, surfaceComponents, surfacePartitions } from '../core/surfaces.ts';
import { nextEntityCounters } from './document.ts';
import type { EntityCounters } from './document.ts';
import { constructionObjects, validateInstances, validateObjectParents } from '../core/objects.ts';
import { validateUvPacking } from '../core/uv-packing.ts';
import { validateSharpAngle } from '../core/uv-charts.ts';
import { validateUvEdits } from '../core/uv-edit.ts';
import { readObjectMaterials } from '../core/materials.ts';

export const projectExtension = 's3d';
const format = 'Surfer3D';
const version = 1;
const legacyVersion = 3;

export interface ProjectFile {
  readonly projectId: Id;
  readonly name: string;
  readonly units: Unit;
  readonly graph: ConstructionGraph;
  readonly nextIds: EntityCounters;
}

function record(value: unknown, field: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error(`${field} must be an object.`);
  return value as Record<string, unknown>;
}

function list(value: unknown, field: string): unknown[] {
  if (!Array.isArray(value)) throw new Error(`${field} must be an array.`);
  return value;
}

function text(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${field} must be nonempty text.`);
  return value;
}

function choice<T extends string | number | boolean>(value: unknown, options: readonly T[], field: string): T {
  const option = options.find(candidate => candidate === value);
  if (option === undefined) throw new Error(`${field} must be one of ${options.join(', ')}.`);
  return option;
}

function finite(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`${field} must be a finite number.`);
  return value;
}

function vector(value: unknown, field: string): Vec3 {
  const coordinates = list(value, field);
  if (coordinates.length !== 3) throw new Error(`${field} must contain three coordinates.`);
  const [x, y, z] = coordinates.map(item => finite(item, field));
  return [x, y, z];
}

function entityId(value: unknown, kind: 'v' | 'e' | 's' | 'o' | 'g' | 'i', field: string): Id {
  const id = text(value, field);
  const number = id.slice(1);
  if (id[0] !== kind || !/^[1-9][0-9]*$/.test(number) || !Number.isSafeInteger(Number(number))) {
    throw new Error(`${field} must be a ${kind}-prefixed entity ID with a positive safe integer.`);
  }
  return id;
}

function sceneNodeId(value: unknown, field: string): Id {
  const prefix = typeof value === 'string' && value[0];
  return entityId(value, prefix === 'g' || prefix === 'i' ? prefix : 'o', field);
}

function entities<T extends { id: Id }>(value: unknown, field: string, parse: (item: Record<string, unknown>) => T) {
  const result = new Map<Id, T>();
  for (const [index, raw] of list(value, field).entries()) {
    const entity = parse(record(raw, `${field}[${index}]`));
    if (result.has(entity.id)) throw new Error(`Duplicate entity ID ${entity.id}.`);
    result.set(entity.id, entity);
  }
  return result;
}

function readVertex(raw: Record<string, unknown>): Vertex {
  const id = entityId(raw.id, 'v', 'Vertex ID');
  return { id, position: vector(raw.position, `Vertex ${id} position`) };
}

function readEdge(raw: Record<string, unknown>, vertices: ReadonlyMap<Id, Vertex>): Edge {
  const id = entityId(raw.id, 'e', 'Edge ID');
  const startVertexId = entityId(raw.startVertexId, 'v', `Edge ${id} start vertex`);
  const endVertexId = entityId(raw.endVertexId, 'v', `Edge ${id} end vertex`);
  for (const vertex of [startVertexId, endVertexId]) {
    if (!vertices.has(vertex)) throw new Error(`Edge ${id} refers to missing vertex ${vertex}.`);
  }
  const curve = choice(raw.curve, ['line', 'cubicBezier'], `Edge ${id} curve`);
  const endpoints = { id, startVertexId, endVertexId };
  if (curve === 'line') {
    if (raw.controlFromStart !== undefined || raw.controlFromEnd !== undefined) throw new Error(`Line ${id} cannot have Bézier handles.`);
    return { ...endpoints, curve };
  }
  return {
    ...endpoints, curve,
    controlFromStart: vector(raw.controlFromStart, `Edge ${id} start handle`),
    controlFromEnd: vector(raw.controlFromEnd, `Edge ${id} end handle`),
  };
}

function readBoundary(value: unknown, id: Id, edges: ReadonlyMap<Id, Edge>): DirectedEdge[] {
  return list(value, `Surface ${id} boundary`).map(item => {
    const raw = record(item, `Surface ${id} boundary entry`);
    const edgeId = entityId(raw.edgeId, 'e', `Surface ${id} boundary edge`);
    if (!edges.has(edgeId)) throw new Error(`Surface ${id} refers to missing edge ${edgeId}.`);
    const entry = { edgeId, reversed: choice(raw.reversed, [true, false], `Surface ${id}, edge ${edgeId} reversed`) };
    if (raw.surfaceGuide === undefined) return entry;
    const field = `Surface ${id}, edge ${edgeId} guide`;
    const guide = record(raw.surfaceGuide, field);
    const surfaceGuide: GuideSample[] = list(guide.samples, `${field} samples`).map(sample => {
      const point = record(sample, field);
      return { t: choice(point.t, [0, 0.5, 1], `${field} parameter`), offset: vector(point.offset, `${field} offset`) };
    });
    return { ...entry, surfaceGuide };
  });
}

function readPartition(value: unknown, surface: Surface): readonly Quad[] | null {
  const field = `Surface ${surface.id} Minimal partition`;
  if (surface.topology !== 'minimal') throw new Error(`${field} requires Minimal topology.`);
  if (value === null && surface.boundary.length === 3) return null;
  return list(value, field).map(quad => {
    const indices = list(quad, field);
    if (indices.length !== 4 || new Set(indices).size !== 4) throw new Error(`${field} needs four distinct sample indices per quad.`);
    const [a, b, c, d] = indices.map(index => {
      if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= surface.boundary.length * 2) {
        throw new Error(`${field} refers to an invalid boundary sample index.`);
      }
      return index;
    });
    return [a, b, c, d];
  });
}

function readSurface(raw: Record<string, unknown>, edges: ReadonlyMap<Id, Edge>): Surface {
  const id = entityId(raw.id, 's', 'Surface ID');
  const shape = record(raw.shape, `Surface ${id} shape`);
  const surface: Surface = {
    id, boundary: readBoundary(raw.boundary, id, edges), refinement: 0,
    topology: choice(raw.topology, ['minimal', 'radial', 'grid'], `Surface ${id} topology`),
    shape: choice(shape.mode, ['flat', 'guided', 'convex', 'concave'], `Surface ${id} shape mode`),
    bulge: finite(shape.bulgeMeters, `Surface ${id} bulge`),
    normalFlipped: choice(raw.normalFlipped, [true, false], `Surface ${id} normalFlipped`),
  };
  return raw.minimalPartition === undefined ? surface : { ...surface, minimalPartition: readPartition(raw.minimalPartition, surface) };
}

function applyRefinement(graph: ConstructionGraph, surfaces: Map<Id, Surface>, value: unknown) {
  const levels = new Map<Id, Refinement>();
  for (const [id, raw] of Object.entries(record(value, 'Component refinement'))) {
    if (!surfaces.has(id)) throw new Error(`Component refinement refers to missing surface ${id}.`);
    levels.set(id, choice(raw, [0, 1, 2], `Component ${id} refinement`));
  }
  for (const component of surfaceComponents(graph)) {
    const keys = component.filter(surface => levels.has(surface.id));
    if (keys.length !== 1) throw new Error(`The component containing ${component[0].id} needs exactly one refinement level.`);
    const refinement = levels.get(keys[0].id)!;
    for (const surface of component) surfaces.set(surface.id, { ...surface, refinement });
  }
}

export function parseProject(source: string): ProjectFile {
  let value: unknown;
  try { value = JSON.parse(source.replace(/^\uFEFF/, '')); }
  catch { throw new Error('The project file is not valid JSON.'); }
  const file = record(value, 'Project');
  let raw = file;
  if (file.format !== undefined) {
    if (file.format !== format) throw new Error('Unrecognized project format. Open a Surfer3D project file.');
    if (file.version !== version) throw new Error(`Unsupported S3D project version. Expected version ${version}.`);
    const project = record(file.project, 'Project metadata');
    const construction = record(file.construction, 'Construction');
    raw = { ...file, projectId: project.id, name: project.name, units: project.units, vertices: construction.vertices, edges: construction.edges };
  } else if (file.schemaVersion !== legacyVersion) {
    throw new Error(`Unsupported project version. Open an S3D version ${version} or a legacy .surfer3d version ${legacyVersion} file.`);
  }
  const projectId = text(raw.projectId, 'Project ID');
  const name = text(raw.name, 'Project name');
  const units = choice(raw.units, ['m', 'cm', 'mm'], 'Display units');
  const vertices = entities(raw.vertices, 'Vertices', readVertex);
  const edges = entities(raw.edges, 'Edges', item => readEdge(item, vertices));
  const surfaces = entities(raw.surfaces, 'Surfaces', item => readSurface(item, edges));
  const objectGroups = new Set<Id>();
  if (raw.objectGroups !== undefined) {
    for (const value of list(raw.objectGroups, 'Object groups')) {
      const id = entityId(value, 'g', 'Object group ID');
      if (objectGroups.has(id)) throw new Error(`Duplicate object group ${id}.`);
      objectGroups.add(id);
    }
  }
  const instances = new Map<Id, ObjectInstance>();
  if (raw.instances !== undefined) for (const [key, value] of Object.entries(record(raw.instances, 'Instances'))) {
    const id = entityId(key, 'i', 'Instance ID');
    const instance = record(value, `Instance ${id}`);
    const transform = record(instance.transform, `Instance ${id} transform`);
    const rotation = list(transform.quaternion, 'Instance rotation');
    if (rotation.length !== 4) throw new Error('Instance rotation needs four quaternion coordinates.');
    const [x, y, z, w] = rotation.map(value => finite(value, 'Instance rotation'));
    instances.set(id, { source: entityId(instance.source, 'o', 'Instance source'), transform: {
      quaternion: [x, y, z, w], translation: vector(transform.translation, 'Instance translation'), scale: finite(transform.scale, 'Instance scale'),
    } });
  }
  const graph = { vertices, edges, surfaces, ...(objectGroups.size ? { objectGroups } : {}), ...(instances.size ? { instances } : {}) };
  applyRefinement(graph, surfaces, raw.componentRefinement);
  validateGraph(graph);
  const meshes = generateSurfaceMeshes(graph);
  for (const [id, minimalPartition] of surfacePartitions(graph, meshes)) {
    const surface = surfaces.get(id)!;
    if (surface.minimalPartition !== undefined) throw new Error(`Surface ${id} has an invalid saved Minimal partition.`);
    surfaces.set(id, { ...surface, minimalPartition });
  }
  const counters = raw.nextIds === undefined ? undefined : record(raw.nextIds, 'Entity counters');
  const nextIds = nextEntityCounters(graph, counters && {
    vertex: finite(counters.vertex, 'Next vertex ID'),
    edge: finite(counters.edge, 'Next edge ID'),
    surface: finite(counters.surface, 'Next surface ID'),
    ...(counters.group === undefined ? {} : { group: finite(counters.group, 'Next group ID') }),
    ...(counters.instance === undefined ? {} : { instance: finite(counters.instance, 'Next instance ID') }),
  });
  const objectNames = new Map<Id, string>();
  if (raw.objectNames !== undefined) {
    const { objects } = constructionObjects(graph);
    for (const [key, value] of Object.entries(record(raw.objectNames, 'Object names'))) {
      const id = sceneNodeId(key, 'Object ID');
      const name = text(value, `Object name for ${id}`).trim();
      if (!objects.has(id) || name.length > 120) throw new Error(`Invalid object name entry for ${id}.`);
      objectNames.set(id, name);
    }
  }
  const objectParents = new Map<Id, Id>();
  if (raw.objectParents !== undefined) {
    for (const [key, value] of Object.entries(record(raw.objectParents, 'Object parents'))) {
      objectParents.set(sceneNodeId(key, 'Child ID'), sceneNodeId(value, `Parent of ${key}`));
    }
  }
  let uv: UvSettings | undefined;
  if (raw.uv !== undefined) {
    const settings = record(raw.uv, 'UV settings');
    const seams = new Set(list(settings.seams, 'UV seams').map(value => entityId(value, 'e', 'UV seam')));
    for (const id of seams) if (!edges.has(id)) throw new Error(`UV seam ${id} references a missing edge.`);
    const packingInput = settings.packing === undefined ? undefined : record(settings.packing, 'UV packing');
    const packing = packingInput && { resolution: finite(packingInput.resolution, 'Atlas resolution'), padding: finite(packingInput.padding, 'Atlas padding'),
      rotate: choice(packingInput.rotate, [true, false], 'Atlas rotation'),
      ...(packingInput.method === undefined ? {} : { method: choice(packingInput.method, ['bounds', 'polygons'], 'UV packing method') }) };
    if (packing) validateUvPacking(packing);
    const sharpAngle = settings.sharpAngle === undefined ? undefined : finite(settings.sharpAngle, 'Sharp seam angle');
    if (sharpAngle !== undefined) validateSharpAngle(sharpAngle);
    const edits = settings.edits === undefined ? undefined : list(settings.edits, 'Edited UV islands').map(chart => new Map(
      Object.entries(record(chart, 'Edited UV island')).map(([key, points]) => [entityId(key, 's', 'Edited UV surface'), list(points, 'UV points').map((point): Vec2 => {
        const coordinates = list(point, 'UV point');
        if (coordinates.length !== 2) throw new Error('A UV point needs two coordinates.');
        return [finite(coordinates[0], 'U coordinate'), finite(coordinates[1], 'V coordinate')];
      })]),
    ));
    if (edits) validateUvEdits(edits, surfaces);
    uv = { projection: choice(settings.projection, ['planar', 'cylindrical', 'spherical'], 'UV projection'),
      axis: choice(settings.axis, ['x', 'y', 'z'], 'UV axis'), seams,
      ...(settings.layout === undefined ? {} : { layout: choice(settings.layout, ['relaxed', 'patches', 'joined'] as const, 'UV layout') }),
      ...(sharpAngle === undefined ? {} : { sharpAngle }),
      ...(edits?.length ? { edits } : {}),
      ...(packing ? { packing } : {}) };
  }
  const objectMaterials = raw.objectMaterials === undefined ? undefined :
    readObjectMaterials(graph, Object.entries(record(raw.objectMaterials, 'Object materials')));
  const scene = { ...graph, ...(objectNames.size ? { objectNames } : {}), ...(objectParents.size ? { objectParents } : {}),
    ...(objectMaterials?.size ? { objectMaterials } : {}), ...(uv ? { uv } : {}) };
  validateObjectParents(scene);
  validateInstances(scene);
  rememberValidatedProjectMeshes(scene, meshes);
  return { projectId, name, units, graph: scene, nextIds };
}

export function serializeUvSettings({ edits, seams, ...settings }: UvSettings) {
  return { ...settings, seams: [...seams], ...(edits?.length ? { edits: edits.map(chart => Object.fromEntries(chart)) } : {}) };
}

export function serializeProject(project: ProjectFile): string {
  const { projectId, name, units, graph, nextIds } = project;
  const componentRefinement = Object.fromEntries(surfaceComponents(graph).map(component => [
    component.map(surface => surface.id).sort()[0], component[0].refinement,
  ]));
  const surfaces = [...graph.surfaces.values()].map(surface => ({
    id: surface.id,
    boundary: surface.boundary.map(({ edgeId, reversed, surfaceGuide }) => ({
      edgeId, reversed, surfaceGuide: surfaceGuide && { samples: surfaceGuide },
    })),
    shape: { mode: surface.shape, bulgeMeters: surface.bulge },
    topology: surface.topology, normalFlipped: surface.normalFlipped, minimalPartition: surface.minimalPartition,
  }));
  const value = {
    format, version, project: { id: projectId, name, units },
    construction: { vertices: [...graph.vertices.values()], edges: [...graph.edges.values()] },
    surfaces, componentRefinement, nextIds,
    ...(graph.objectNames?.size ? { objectNames: Object.fromEntries(graph.objectNames) } : {}),
    ...(graph.objectGroups?.size ? { objectGroups: [...graph.objectGroups] } : {}),
    ...(graph.objectParents?.size ? { objectParents: Object.fromEntries(graph.objectParents) } : {}),
    ...(graph.objectMaterials?.size ? { objectMaterials: Object.fromEntries(graph.objectMaterials) } : {}),
    ...(graph.instances?.size ? { instances: Object.fromEntries(graph.instances) } : {}),
    ...(graph.uv ? { uv: serializeUvSettings(graph.uv) } : {}),
  };
  return `${JSON.stringify(value, null, 2)}\n`;
}
