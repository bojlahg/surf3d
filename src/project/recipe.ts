import type { ConstructionGraph, DirectedEdge, Edge, Id, Refinement, Surface, UvSettings, Vec3, Vertex } from '../core/model.ts';
import { primitiveContour } from '../core/primitives.ts';
import type { PrimitiveShape } from '../core/primitives.ts';
import { constructionObjects } from '../core/objects.ts';
import { defaultTopology, orderBoundary, surfaceComponents } from '../core/surfaces.ts';
import type { SurfaceMesh } from '../core/surfaces.ts';
import { add, cross, dot, normalize, scale, sub } from '../core/vector.ts';
import { defaultUvPacking, validateUvPacking } from '../core/uv-packing.ts';
import { documentUvAtlas } from '../core/uv.ts';
import { validateSharpAngle } from '../core/uv-charts.ts';
import { createDocument } from './document.ts';
import type { ProjectFile } from './file.ts';

type Alias = { kind: 'vertex' | 'edge' | 'surface' | 'part' | 'group'; id: Id } | { kind: 'ring'; ids: Id[] };
type Fields = Record<string, unknown>;

function fields(value: unknown): Fields {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected an object.');
  return value as Fields;
}

function only(input: Fields, allowed: string) {
  const names = new Set(allowed.split(' '));
  for (const key of Object.keys(input)) if (!names.has(key)) throw new Error(`Unknown field ${key}.`);
}

function literal<T extends string | number>(value: unknown, choices: readonly T[], key: string): T {
  const match = choices.find(choice => value === choice);
  if (match === undefined) throw new Error(`${key} must be one of ${choices.join(', ')}.`);
  return match;
}

function text(value: unknown, key: string): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 120) throw new Error(`${key} must be nonempty text of up to 120 characters.`);
  return value.trim();
}

function number(value: unknown, key: string, minimum = -Infinity): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= minimum) throw new Error(`${key} must be finite${minimum === -Infinity ? '' : ` and greater than ${minimum}`}.`);
  return value;
}

function whole(value: unknown, key: string, min: number, max: number): number {
  const n = number(value, key);
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${key} must be an integer from ${min} to ${max}.`);
  return n;
}

function list(value: unknown, key: string): unknown[] {
  if (!Array.isArray(value)) throw new Error(`${key} must be an array.`);
  return value;
}

function vector(value: unknown, key: string): Vec3 {
  const items = list(value, key);
  if (items.length !== 3) throw new Error(`${key} needs three coordinates.`);
  return [number(items[0], key), number(items[1], key), number(items[2], key)];
}

function bool(value: unknown, key: string): boolean {
  if (typeof value !== 'boolean') throw new Error(`${key} must be a boolean.`);
  return value;
}

const origin: Vec3 = [0, 0, 0];
const axes: Vec3[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];

export function buildRecipe(value: unknown): { project: ProjectFile; meshes: ReadonlyMap<Id, SurfaceMesh>; references: Readonly<Record<string, Id | Id[]>> } {
  const recipe = fields(value);
  only(recipe, 'version name units operations uv');
  literal(recipe.version, [1], 'version');
  const name = text(recipe.name, 'name');
  const units = literal(recipe.units ?? 'm', ['m', 'cm', 'mm'], 'units');
  const operations = list(recipe.operations, 'operations');
  const vertices = new Map<Id, Vertex>(), edges = new Map<Id, Edge>(), surfaces = new Map<Id, Surface>();
  const objectNames = new Map<Id, string>(), objectGroups = new Set<Id>(), objectParents = new Map<Id, Id>();
  const graph = { vertices, edges, surfaces, objectNames, objectGroups, objectParents } satisfies ConstructionGraph;
  const aliases = new Map<string, Alias>();
  const links: { group: Id; children: unknown[]; operation: number }[] = [];
  const source = new Map<Id, number>();
  const sides = new Map<string, Id>();
  let operation = 0;

  function bind(key: string, alias: Alias) {
    if (aliases.has(key)) throw new Error(`Duplicate reference ${key}.`);
    aliases.set(key, alias);
  }
  function get(value: unknown): Alias {
    const key = text(value, 'reference');
    const result = aliases.get(key);
    if (!result) throw new Error(`Unknown reference ${key}.`);
    return result;
  }
  function ref(value: unknown, kind: 'vertex' | 'edge'): Id {
    const result = get(value);
    if (result.kind !== kind) throw new Error(`${value} must refer to a ${kind}.`);
    return result.id;
  }
  function ringRef(value: unknown): Id[] {
    if (Array.isArray(value)) {
      const ids = value.map(key => ref(key, 'vertex'));
      if (ids.length < 3 || new Set(ids).size !== ids.length) throw new Error('A ring needs at least three distinct vertex references.');
      return ids;
    }
    const result = get(value);
    if (result.kind !== 'ring') throw new Error(`${value} must refer to a ring.`);
    return result.ids;
  }
  function vertex(position: Vec3): Id {
    const id = `v${vertices.size + 1}`;
    vertices.set(id, { id, position });
    source.set(id, operation);
    return id;
  }
  function side(from: Id, to: Id, offsets?: readonly [Vec3, Vec3], reuse = true): DirectedEdge {
    const key = [from, to].sort().join(':');
    const existing = sides.get(key);
    if (existing) {
      if (!reuse) throw new Error(`Edge ${existing} already connects ${from} and ${to}.`);
      return { edgeId: existing, reversed: edges.get(existing)!.startVertexId !== from };
    }
    if (from === to) throw new Error('An edge needs two distinct vertices.');
    const id = `e${edges.size + 1}`;
    const endPoints = { id, startVertexId: from, endVertexId: to };
    edges.set(id, offsets ? { ...endPoints, curve: 'cubicBezier', controlFromStart: offsets[0], controlFromEnd: offsets[1] } : { ...endPoints, curve: 'line' });
    source.set(id, operation);
    sides.set(key, id);
    return { edgeId: id, reversed: false };
  }
  function patch(boundary: DirectedEdge[], shape: Surface['shape'], refinement: Refinement, options: Partial<Pick<Surface, 'bulge' | 'normalFlipped' | 'topology'>> = {}): Id {
    const id = `s${surfaces.size + 1}`;
    surfaces.set(id, { id, boundary, shape, refinement, topology: defaultTopology(boundary.length), bulge: 0, normalFlipped: false, ...options });
    source.set(id, operation);
    return id;
  }
  function face(ids: readonly Id[], shape: Surface['shape'], refinement: Refinement, flip = false) {
    return patch(ids.map((id, i) => side(id, ids[(i + 1) % ids.length])), shape, refinement, { normalFlipped: flip });
  }
  function contour(shape: PrimitiveShape, center: Vec3, axis: 0 | 1 | 2, rotation: number): Id[] {
    const path = primitiveContour({ shape, center, normalAxis: axis, angleDegrees: rotation });
    const ids = path.map(item => vertex(item.start));
    path.forEach(({ start, controls }, i) => {
      const j = (i + 1) % ids.length;
      side(ids[i], ids[j], controls && [sub(controls[0], start), sub(controls[1], path[j].start)]);
    });
    return ids;
  }
  function loft(from: Id[], to: Id[], refinement: Refinement, flip: boolean) {
    if (from.length !== to.length) throw new Error('Loft rings need the same number of vertices.');
    for (let i = 0; i < from.length; i++) {
      const j = (i + 1) % from.length;
      face([from[i], to[i], to[j], from[j]], 'guided', refinement, flip);
    }
  }
  function cap(outer: Id[], inner: Id[] | undefined, refinement: Refinement, flip: boolean) {
    if (inner && inner.length !== outer.length) throw new Error('Annular cap rings need the same number of vertices.');
    const middle = inner ? undefined : vertex(scale(outer.reduce((sum, id) => add(sum, vertices.get(id)!.position), origin), 1 / outer.length));
    for (let i = 0; i < outer.length; i++) {
      const j = (i + 1) % outer.length;
      face(inner ? [outer[i], inner[i], inner[j], outer[j]] : [outer[i], middle!, outer[j]], 'flat', refinement, flip);
    }
  }
  function sphere(center: Vec3, radius: number, divisions: number, refinement: Refinement) {
    const ids = new Map<string, Id>();
    for (const [axis, basis] of axes.entries()) for (const sign of [-1, 1]) {
      const normal = scale(basis, sign), u = axes[(axis + 1) % 3], v = cross(normal, u);
      function point(i: number, j: number): Id {
        const cube = add(scale(normal, divisions), add(scale(u, 2 * i - divisions), scale(v, 2 * j - divisions)));
        const key = cube.join(',');
        const previous = ids.get(key);
        if (previous) return previous;
        const mapped = normalize(cube.map(coord => Math.tan(coord * Math.PI / (4 * divisions))) as [number, number, number]);
        const id = vertex(add(center, scale(mapped, radius)));
        ids.set(key, id);
        return id;
      }
      for (let i = 0; i < divisions; i++) for (let j = 0; j < divisions; j++) {
        const corners = [point(i, j), point(i + 1, j), point(i + 1, j + 1), point(i, j + 1)];
        for (const [k, from] of corners.entries()) {
          const to = corners[(k + 1) % 4];
          const a = normalize(sub(vertices.get(from)!.position, center)), b = normalize(sub(vertices.get(to)!.position, center));
          const cosine = Math.min(1, Math.max(-1, dot(a, b)));
          const handle = radius * 4 / 3 * Math.tan(Math.acos(cosine) / 4);
          side(from, to, [scale(normalize(sub(b, scale(a, cosine))), handle), scale(normalize(sub(a, scale(b, cosine))), handle)]);
        }
        face(corners, 'guided', refinement);
      }
    }
    return ids.values().next().value!;
  }

  for (const [index, entry] of operations.entries()) {
    operation = index + 1;
    try {
      const input = fields(entry);
      const { op } = input;
      const key = input.id === undefined ? undefined : text(input.id, 'id');
      const refinement = (): Refinement => literal(input.refinement ?? 1, [0, 1, 2], 'refinement');
      const registerPart = (id: Id) => { if (key) bind(key, { kind: 'part', id }); };
      const flip = () => bool(input.flip ?? false, 'flip');
      const center = () => vector(input.center ?? origin, 'center');
      switch (op) {
        case 'vertex':
          only(input, 'op id position');
          bind(text(key, 'id'), { kind: 'vertex', id: vertex(vector(input.position, 'position')) });
          break;
        case 'edge': {
          only(input, 'op id from to controls');
          const from = ref(input.from, 'vertex'), to = ref(input.to, 'vertex');
          const controls = input.controls === undefined ? undefined : list(input.controls, 'controls');
          if (controls && controls.length !== 2) throw new Error('controls needs two absolute handle positions.');
          const offsets = controls && [sub(vector(controls[0], 'controls'), vertices.get(from)!.position), sub(vector(controls[1], 'controls'), vertices.get(to)!.position)] as const;
          bind(text(key, 'id'), { kind: 'edge', id: side(from, to, offsets, false).edgeId });
          break;
        }
        case 'surface': {
          only(input, 'op id edges shape refinement topology bulge flip');
          const boundary = orderBoundary(graph, list(input.edges, 'edges').map(edge => ref(edge, 'edge')));
          const topology = literal(input.topology ?? defaultTopology(boundary.length), ['grid', 'radial', 'minimal'], 'topology');
          const shape = literal(input.shape ?? 'guided', ['flat', 'guided', 'convex', 'concave'], 'shape');
          const id = patch(boundary, shape, refinement(), { topology, normalFlipped: flip(), bulge: number(input.bulge ?? 0, 'bulge') });
          if (key) bind(key, { kind: 'surface', id });
          break;
        }
        case 'ring': {
          only(input, 'op id radius center segments axis rotation curved');
          const radius = number(input.radius, 'radius', 0), segments = whole(input.segments ?? 12, 'segments', 3, 128);
          const axis = literal(input.axis ?? 'y', ['x', 'y', 'z'], 'axis');
          const circular = bool(input.curved ?? true, 'curved');
          const ids = contour(circular ? { kind: 'circle', radius, segments } : { kind: 'polygon', radius, sides: segments }, center(), axis === 'x' ? 0 : axis === 'y' ? 1 : 2, number(input.rotation ?? 0, 'rotation'));
          bind(text(key, 'id'), { kind: 'ring', ids });
          break;
        }
        case 'loft': {
          only(input, 'op id from to refinement flip');
          const from = ringRef(input.from);
          loft(from, ringRef(input.to), refinement(), flip());
          registerPart(from[0]);
          break;
        }
        case 'cap': {
          only(input, 'op id outer inner refinement flip');
          const outer = ringRef(input.outer);
          const inner = input.inner === undefined ? undefined : ringRef(input.inner);
          cap(outer, inner, refinement(), flip());
          if (key) bind(key, { kind: 'surface', id: `s${surfaces.size - outer.length + 1}` });
          break;
        }
        case 'box': {
          only(input, 'op id size center refinement');
          const size = vector(input.size, 'size');
          if (size.some(n => n <= 0)) throw new Error('Box dimensions must be positive.');
          const at = center();
          const ids = Array.from({ length: 8 }, (_, i) => vertex(add(at, [size[0] * (i & 1 ? .5 : -.5), size[1] * (i & 2 ? .5 : -.5), size[2] * (i & 4 ? .5 : -.5)])));
          for (const corners of [[0, 4, 6, 2], [1, 3, 7, 5], [0, 1, 5, 4], [2, 6, 7, 3], [0, 2, 3, 1], [4, 5, 7, 6]]) face(corners.map(i => ids[i]), 'flat', refinement());
          registerPart(ids[0]);
          break;
        }
        case 'sphere':
          only(input, 'op id radius center divisions refinement');
          registerPart(sphere(center(), number(input.radius, 'radius', 0), whole(input.divisions ?? 4, 'divisions', 2, 10), refinement()));
          break;
        case 'cylinder': {
          only(input, 'op id radius innerRadius height center segments refinement caps');
          const radius = number(input.radius, 'radius', 0), height = number(input.height, 'height', 0);
          const innerRadius = number(input.innerRadius ?? 0, 'innerRadius');
          if (innerRadius < 0 || innerRadius >= radius) throw new Error('innerRadius must be nonnegative and smaller than radius.');
          const segments = whole(input.segments ?? 16, 'segments', 4, 128), at = center(), level = refinement();
          const caps = literal(input.caps ?? 'both', ['both', 'top', 'bottom', 'none'], 'caps');
          const ring = (r: number, y: number) => contour({ kind: 'circle', radius: r, segments }, add(at, [0, y, 0]), 1, 0);
          const bottom = ring(radius, -height / 2), top = ring(radius, height / 2);
          loft(bottom, top, level, false);
          const insideBottom = innerRadius ? ring(innerRadius, -height / 2) : undefined;
          const insideTop = innerRadius ? ring(innerRadius, height / 2) : undefined;
          if (insideBottom && insideTop) loft(insideBottom, insideTop, level, true);
          if (caps === 'both' || caps === 'top') cap(top, insideTop, level, false);
          if (caps === 'both' || caps === 'bottom') cap(bottom, insideBottom, level, true);
          registerPart(bottom[0]);
          break;
        }
        case 'group': {
          only(input, 'op id children');
          const id = `g${objectGroups.size + 1}`;
          objectGroups.add(id);
          bind(text(key, 'id'), { kind: 'group', id });
          links.push({ group: id, children: list(input.children, 'children'), operation });
          break;
        }
        default: throw new Error(`Unknown operation ${String(op)}.`);
      }
    } catch (error) { throw new RecipeError('INVALID_OPERATION', `Operation ${operation}: ${message(error)}`, [operation]); }
  }

  for (const component of surfaceComponents(graph)) {
    const level = component.reduce<Refinement>((max, surface) => surface.refinement > max ? surface.refinement : max, 0);
    for (const surface of component) if (surface.refinement !== level) surfaces.set(surface.id, { ...surface, refinement: level });
  }
  const { owners } = constructionObjects(graph);
  const node = (alias: Alias): Id | undefined => alias.kind === 'group' ? alias.id : alias.kind === 'ring' ? owners.get(alias.ids[0]) : owners.get(alias.id);
  for (const [key, alias] of aliases) {
    if (alias.kind !== 'part' && alias.kind !== 'group') continue;
    const id = node(alias)!;
    if (!objectNames.has(id)) objectNames.set(id, key);
  }
  for (const { group, children, operation } of links) {
    try {
      for (const child of children) {
        const id = node(get(child))!;
        if (objectParents.has(id) && objectParents.get(id) !== group) throw new Error(`${String(child)} has more than one parent group.`);
        for (let ancestor: Id | undefined = group; ancestor; ancestor = objectParents.get(ancestor)) if (ancestor === id) throw new Error('Groups cannot form a cycle.');
        objectParents.set(id, group);
      }
    } catch (error) { throw new RecipeError('INVALID_GROUP', `Operation ${operation}: ${message(error)}`, [operation]); }
  }
  let uv: UvSettings | undefined;
  if (recipe.uv !== undefined) {
    const input = fields(recipe.uv);
    only(input, 'layout projection axis seams packing sharpAngle');
    const options = input.packing === undefined ? undefined : fields(input.packing);
    if (options) only(options, 'resolution padding rotate method');
    const packing = options && { resolution: number(options.resolution ?? defaultUvPacking.resolution, 'resolution'),
      padding: number(options.padding ?? defaultUvPacking.padding, 'padding'), rotate: bool(options.rotate ?? defaultUvPacking.rotate, 'rotate'),
      ...(options.method === undefined ? {} : { method: literal(options.method, ['bounds', 'polygons'], 'packing.method') }) };
    if (packing) validateUvPacking(packing);
    const sharpAngle = input.sharpAngle === undefined ? undefined : number(input.sharpAngle, 'sharpAngle');
    if (sharpAngle !== undefined) validateSharpAngle(sharpAngle);
    uv = { projection: literal(input.projection ?? 'planar', ['planar', 'cylindrical', 'spherical'], 'projection'), axis: literal(input.axis ?? 'y', ['x', 'y', 'z'], 'axis'),
      layout: literal(input.layout ?? 'patches', ['relaxed', 'patches', 'joined'] as const, 'layout'), seams: new Set(list(input.seams ?? [], 'seams').map(edge => ref(edge, 'edge'))),
      ...(sharpAngle === undefined ? {} : { sharpAngle }),
      ...(packing ? { packing } : {}) };
  }
  const doc = createDocument();
  try { doc.replace({ ...graph, uv }, undefined, { validateNewContacts: true }); }
  catch (error) {
    const detail = message(error);
    const entities = [...new Set(detail.match(/\b[ves][1-9]\d*\b/g) ?? [])];
    const operations = [...new Set(entities.flatMap(id => source.get(id) ?? []))].sort((a, b) => a - b);
    throw new RecipeError('INVALID_GEOMETRY', detail, operations, entities);
  }
  if (uv?.packing) {
    const { packingError } = documentUvAtlas(doc.graph, doc.surfaceMeshes());
    if (packingError) throw new RecipeError('UV_PACKING_FAILED', packingError, []);
  }
  const references = Object.fromEntries([...aliases].map(([key, alias]) => [key, alias.kind === 'ring' ? alias.ids : alias.kind === 'part' ? node(alias)! : alias.id]));
  return { project: { projectId: `recipe-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'model'}`, name, units, graph: doc.graph, nextIds: doc.nextIds },
    meshes: doc.surfaceMeshes(), references };
}

function message(error: unknown) { return error instanceof Error ? error.message : String(error); }

export class RecipeError extends Error {
  readonly code: string;
  readonly operations: number[];
  readonly entities: Id[];
  constructor(code: string, message: string, operations: number[], entities: Id[] = []) {
    super(message);
    this.code = code;
    this.operations = operations;
    this.entities = entities;
  }
}
