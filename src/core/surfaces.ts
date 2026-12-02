import { evaluateCurve, interpolate } from './curves.ts';
import type { CurvePoints } from './curves.ts';
import { edgeCurve, geometryEpsilon, sampledEdge } from './graph.ts';
import type { ConstructionGraph, DirectedEdge, EntityRef, GuideT, Id, Quad, Refinement, Surface, SurfaceTopology, Vec3 } from './model.ts';
import { buildPatchMesh } from './surface-mesh.ts';
import type { PatchSide } from './surface-mesh.ts';
import { centroid, planeAxes } from './surface-topology.ts';
import { intersectingSurfaces } from './surface-intersections.ts';
import type { SurfaceState } from './surface-intersections.ts';
import { add, cross, dot, magnitude, normalize, scale, sub } from './vector.ts';

export interface SurfaceGuideView {
  edgeId: Id;
  t: GuideT;
  base: Vec3;
  position: Vec3;
  offset: Vec3;
  direction: Vec3;
  custom: boolean;
  transverse: number;
}

export interface SurfaceMesh {
  vertices: readonly Vec3[];
  quads: readonly Quad[];
  origin: Vec3;
  normal: Vec3;
  guides: readonly SurfaceGuideView[];
  guideMidpoints: ReadonlyMap<Id, Vec3>;
  boundarySamples: ReadonlyMap<Id, readonly Vec3[]>;
  poleValence?: number;
  warning?: string;
  minimalPartition?: readonly Quad[] | null;
}

const parameters = [0, 0.5, 1] as const;
const axisIndices = [0, 1, 2] as const;
const zero: Vec3 = [0, 0, 0];

function edgeEnds(graph: ConstructionGraph, entry: DirectedEdge): readonly [Id, Id] {
  const edge = graph.edges.get(entry.edgeId);
  if (!edge) throw new Error(`Boundary edge ${entry.edgeId} no longer exists.`);
  return entry.reversed ? [edge.endVertexId, edge.startVertexId] : [edge.startVertexId, edge.endVertexId];
}

export function surfaceAdjacency(graph: ConstructionGraph) {
  const users = new Map<Id, Surface[]>();
  for (const surface of graph.surfaces.values()) {
    for (const { edgeId } of surface.boundary) {
      const adjacent = users.get(edgeId);
      if (adjacent) adjacent.push(surface);
      else users.set(edgeId, [surface]);
    }
  }
  return users;
}

export function surfaceComponent(graph: ConstructionGraph, id: Id, adjacency = surfaceAdjacency(graph)): Surface[] {
  const first = graph.surfaces.get(id);
  if (!first) return [];
  const component = new Map([[id, first]]);
  const queue = [first];
  for (const surface of queue) {
    for (const { edgeId } of surface.boundary) {
      for (const neighbor of adjacency.get(edgeId) ?? []) {
        if (component.has(neighbor.id)) continue;
        component.set(neighbor.id, neighbor);
        queue.push(neighbor);
      }
    }
  }
  return queue;
}

export function surfaceComponents(graph: ConstructionGraph): Surface[][] {
  const adjacency = surfaceAdjacency(graph);
  const remaining = new Set(graph.surfaces.keys());
  const components: Surface[][] = [];
  for (const id of remaining) {
    const component = surfaceComponent(graph, id, adjacency);
    for (const surface of component) remaining.delete(surface.id);
    components.push(component);
  }
  return components;
}

export function vertexSurfaceInfo(graph: ConstructionGraph, vertexId: Id) {
  const incident = new Map<Id, Id[]>();
  for (const surface of graph.surfaces.values()) {
    const edges = surface.boundary.filter(entry => edgeEnds(graph, entry).includes(vertexId));
    for (const { edgeId } of edges) {
      const neighbors = incident.get(edgeId) ?? [];
      neighbors.push(surface.id);
      incident.set(edgeId, neighbors);
    }
  }
  const groups = new Map<Id, Set<Id>>();
  for (const owners of incident.values()) {
    const combined = new Set(owners.flatMap(id => [...(groups.get(id) ?? [id])]));
    for (const id of combined) groups.set(id, combined);
  }
  return { incident: groups.size, fans: new Set(groups.values()).size };
}

export function defaultTopology(edgeCount: number): SurfaceTopology {
  return edgeCount === 4 ? 'grid' : 'radial';
}

export function dependentSurfaces(graph: ConstructionGraph, entity: EntityRef): Surface[] {
  if (entity.kind === 'surface') return [];
  return [...graph.surfaces.values()].filter(surface => surface.boundary.some(entry => entity.kind === 'edge' ? entry.edgeId === entity.id : edgeEnds(graph, entry).includes(entity.id)));
}

function reverseBoundary(boundary: readonly DirectedEdge[]): DirectedEdge[] {
  return [...boundary].reverse().map(entry => ({ edgeId: entry.edgeId, reversed: !entry.reversed }));
}

export function orderBoundary(graph: ConstructionGraph, edgeIds: readonly Id[]): DirectedEdge[] {
  if (edgeIds.length < 3 || edgeIds.length > 6) throw new Error(`Select 3–6 boundary edges (${edgeIds.length} selected).`);
  if (new Set(edgeIds).size !== edgeIds.length) throw new Error('Each boundary edge can be used only once.');
  const adjacency = surfaceAdjacency(graph);
  for (const id of edgeIds) {
    const surfaces = adjacency.get(id) ?? [];
    if (surfaces.length >= 2) throw new Error(`Edge ${id} already belongs to two surfaces (${surfaces.map(s => s.id).join(', ')}).`);
  }
  if ([...graph.surfaces.values()].some(surface => surface.boundary.length === edgeIds.length && surface.boundary.every(entry => edgeIds.includes(entry.edgeId)))) {
    throw new Error('This contour already has a surface.');
  }

  // Start with a stable edge and its stored direction so clicks cannot change the default winding.
  const [first, ...remaining] = [...edgeIds].sort().map(edgeId => ({
    edgeId,
    ends: edgeEnds(graph, { edgeId, reversed: false }),
  }));
  const boundary: DirectedEdge[] = [{ edgeId: first.edgeId, reversed: false }];
  const [start, second] = first.ends;
  let last = second;
  while (remaining.length) {
    const next = remaining.findIndex(edge => edge.ends.includes(last));
    if (next === -1) break;
    const [{ edgeId, ends: [a, b] }] = remaining.splice(next, 1);
    const reversed = b === last;
    boundary.push({ edgeId, reversed });
    last = reversed ? a : b;
  }
  if (remaining.length || last !== start) {
    throw new Error('The selected edges must form one closed contour. Join their endpoints using shared vertices.');
  }
  validateCycle(graph, boundary);
  const winding = boundary.reduce((score, entry) => {
    const neighbor = adjacency.get(entry.edgeId)?.[0];
    if (!neighbor) return score;
    const previous = neighbor.boundary.find(item => item.edgeId === entry.edgeId)!;
    const direction = previous.reversed !== neighbor.normalFlipped;
    return score + (entry.reversed === direction ? -1 : 1);
  }, 0);
  return winding < 0 ? reverseBoundary(boundary) : boundary;
}

function validateCycle(graph: ConstructionGraph, boundary: readonly DirectedEdge[]) {
  if (boundary.length < 3 || boundary.length > 6 || new Set(boundary.map(entry => entry.edgeId)).size !== boundary.length) {
    throw new Error('A surface needs 3–6 distinct boundary edges.');
  }
  const endpoints = boundary.map(entry => edgeEnds(graph, entry));
  if (new Set(endpoints.map(([start]) => start)).size !== boundary.length || endpoints.some(([, end], i) => end !== endpoints[(i + 1) % endpoints.length][0])) {
    throw new Error('The boundary must close through distinct shared vertices.');
  }
}

interface EdgeSamples {
  curve: CurvePoints;
  points: readonly Vec3[];
  samples: readonly Vec3[];
  at: (t: number) => Vec3;
  subdivide: (refinement: Refinement) => readonly Vec3[];
}

export function sharedEdgeSamples(graph: ConstructionGraph) {
  const cache = new Map<Id, EdgeSamples>();
  return (id: Id) => {
    let result = cache.get(id);
    if (!result) {
      const edge = graph.edges.get(id);
      if (!edge) throw new Error(`Boundary edge ${id} no longer exists.`);
      const curve = edgeCurve(graph, edge);
      const positions = new Map<number, Vec3>();
      const at = (t: number) => {
        let point = positions.get(t);
        if (!point) {
          point = evaluateCurve(curve, t);
          positions.set(t, point);
        }
        return point;
      };
      const levels = new Map<Refinement, readonly Vec3[]>();
      const subdivide = (refinement: Refinement) => {
        let points = levels.get(refinement);
        if (!points) {
          const segments = 2 << refinement;
          points = Array.from({ length: segments + 1 }, (_, i) => at(i / segments));
          levels.set(refinement, points);
        }
        return points;
      };
      result = { curve, points: subdivide(0), samples: sampledEdge(graph, graph.edges.get(id)!), at, subdivide };
      cache.set(id, result);
    }
    return result;
  };
}

function fitPlane(points: readonly Vec3[], winding: Vec3, span: number) {
  const center = centroid(points);
  const matrix = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const point of points) {
    const d = scale(sub(point, center), 1 / span);
    for (const i of axisIndices) for (const j of axisIndices) matrix[i][j] += d[i] * d[j];
  }
  const vectors = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  // Jacobi rotations diagonalize the symmetric covariance in three dimensions.
  for (let iteration = 0; iteration < 12; iteration++) {
    for (const [p, q] of [[0, 1], [0, 2], [1, 2]] as const) {
      const pq = matrix[p][q];
      if (Math.abs(pq) <= Number.EPSILON * (Math.abs(matrix[p][p]) + Math.abs(matrix[q][q]))) continue;
      const pp = matrix[p][p], qq = matrix[q][q];
      const angle = 0.5 * Math.atan2(2 * pq, qq - pp);
      const c = Math.cos(angle), s = Math.sin(angle);
      matrix[p][p] = c * c * pp - 2 * s * c * pq + s * s * qq;
      matrix[q][q] = s * s * pp + 2 * s * c * pq + c * c * qq;
      matrix[p][q] = matrix[q][p] = 0;
      for (const axis of axisIndices) {
        if (axis !== p && axis !== q) {
          const a = matrix[axis][p], b = matrix[axis][q];
          matrix[axis][p] = matrix[p][axis] = c * a - s * b;
          matrix[axis][q] = matrix[q][axis] = s * a + c * b;
        }
        const a = vectors[axis][p], b = vectors[axis][q];
        vectors[axis][p] = c * a - s * b;
        vectors[axis][q] = s * a + c * b;
      }
    }
  }
  const minor = axisIndices.reduce((a, b) => matrix[b][b] < matrix[a][a] ? b : a);
  const axis: Vec3 = [vectors[0][minor], vectors[1][minor], vectors[2][minor]];
  const normal = dot(axis, winding) < 0 ? scale(axis, -1) : axis;
  return { normal, deviation: Math.max(...points.map(point => Math.abs(dot(sub(point, center), normal)))) };
}

function validateCrossings(points: readonly Vec3[], normal: Vec3, epsilon: number) {
  const [x, y] = planeAxes(normal);
  const center = centroid(points);
  const projected = points.map(point => {
    const relative = sub(point, center);
    return [dot(relative, x), dot(relative, y)];
  });
  function orientation(a: number[], b: number[], c: number[]) {
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const value = dx * (c[1] - a[1]) - dy * (c[0] - a[0]);
    return Math.abs(value) <= epsilon * Math.hypot(dx, dy) ? 0 : Math.sign(value);
  }
  for (let i = 0; i < projected.length; i++) {
    const a = projected[i], b = projected[(i + 1) % projected.length];
    for (let j = i + 2; j < projected.length; j++) {
      if (i === 0 && j === projected.length - 1) continue;
      const c = projected[j], d = projected[(j + 1) % projected.length];
      const overlaps = [0, 1].every(axis => Math.max(Math.min(a[axis], b[axis]), Math.min(c[axis], d[axis])) <= Math.min(Math.max(a[axis], b[axis]), Math.max(c[axis], d[axis])) + epsilon);
      if (overlaps && orientation(a, b, c) * orientation(a, b, d) <= 0 && orientation(c, d, a) * orientation(c, d, b) <= 0) {
        throw new Error('The contour crosses or overlaps itself in the patch plane.');
      }
    }
  }
}

export function buildSurface(graph: ConstructionGraph, surface: Surface, sampleEdge = sharedEdgeSamples(graph), epsilon = geometryEpsilon(graph)): SurfaceMesh {
  validateCycle(graph, surface.boundary);
  const { topology, refinement, shape } = surface;
  if (!['grid', 'radial', 'minimal'].includes(topology)) throw new Error('Choose Grid, Radial, or Minimal topology.');
  if (topology === 'grid' && surface.boundary.length !== 4) throw new Error('Grid requires four boundary edges. Choose Radial or Minimal.');
  if (![0, 1, 2].includes(refinement)) throw new Error('Choose refinement level 0, 1, or 2.');
  if (!['flat', 'guided', 'convex', 'concave'].includes(shape)) throw new Error('Choose a supported surface shape.');
  if (!Number.isFinite(surface.bulge) || surface.bulge < 0) throw new Error('Enter a finite, nonnegative bulge height.');

  const boundarySamples = new Map<Id, readonly Vec3[]>();
  const sides = surface.boundary.map(entry => {
    const edge = sampleEdge(entry.edgeId);
    const points = edge.subdivide(refinement);
    boundarySamples.set(entry.edgeId, points);
    return {
      entry,
      curve: edge.curve,
      at: (t: number) => edge.at(entry.reversed ? 1 - t : t),
      points: entry.reversed ? [...points].reverse() : points,
      outline: entry.reversed ? [...edge.samples].reverse() : edge.samples,
    } satisfies PatchSide & { entry: DirectedEdge; curve: CurvePoints };
  });
  const outline = sides.flatMap(side => side.outline.slice(0, -1));
  const bounds = [...outline, ...sides.flatMap(side => side.curve.length === 4 ? [side.curve[1], side.curve[2]] : [])];
  const center = centroid(outline);
  const winding = outline.reduce((sum, point, i) => add(sum, cross(sub(point, center), sub(outline[(i + 1) % outline.length], center))), zero);
  const span = Math.max(...bounds.map(point => magnitude(sub(point, center))));
  const area = magnitude(winding);
  if (!Number.isFinite(span) || !Number.isFinite(area) || area <= epsilon * span) throw new Error('The contour crosses itself or has no usable area.');
  const plane = fitPlane(bounds, winding, span);
  validateCrossings(outline, plane.normal, epsilon);
  validateCrossings(sides.flatMap(side => [side.at(0), side.at(0.5)]), plane.normal, epsilon);
  if (refinement > 0) validateCrossings(sides.flatMap(side => side.points.slice(0, -1)), plane.normal, epsilon);
  if (shape === 'flat' && plane.deviation > epsilon) {
    throw new Error(`Flat requires a coplanar boundary. Maximum deviation ${plane.deviation.toPrecision(4)} m. Choose Guided.`);
  }

  const patch = buildPatchMesh(sides, topology, refinement, outline, plane.normal, span, epsilon, surface.minimalPartition);
  const guides: SurfaceGuideView[] = [];
  const guideMidpoints = new Map<Id, Vec3>();

  const profiles = sides.map((side, i) => {
    const profile = side.entry.surfaceGuide;
    if (profile && (profile.length < 2 || profile.length > 3 || profile.some(sample => !parameters.includes(sample.t)) ||
      new Set(profile.map(sample => sample.t)).size !== profile.length || !profile.some(sample => sample.t === 0) || !profile.some(sample => sample.t === 1))) {
      throw new Error(`Edge ${side.entry.edgeId} needs distinct start and end direction guides.`);
    }
    function tangent(t: number): Vec3 {
      const step = 1e-4;
      const direction = sub(side.at(Math.min(1, t + step)), side.at(Math.max(0, t - step)));
      if (magnitude(direction) <= epsilon * step) throw new Error(`Boundary edge ${side.entry.edgeId} has a degenerate tangent.`);
      return normalize(direction);
    }
    const normals: [Vec3 | null, Vec3 | null] = [null, null];
    const deltas = new Map<GuideT, Vec3>();
    for (const t of parameters) {
      const sample = profile?.find(item => item.t === t);
      if (t === 0.5 && !sample) continue;
      const direction = tangent(t);
      const automatic = transverse(patch.automatic(i, t), direction);
      const offset = sample?.offset ?? automatic;
      const across = magnitude(cross(direction, offset));
      const base = side.at(t);
      const position = add(base, offset);
      if (!position.every(Number.isFinite) || !Number.isFinite(across) || across <= epsilon) {
        throw new Error(`Edge ${side.entry.edgeId} needs a finite transverse guide direction.`);
      }
      if (shape === 'flat' && Math.abs(dot(offset, plane.normal)) > epsilon) {
        throw new Error(`Edge ${side.entry.edgeId} has a guide outside the Flat plane. Choose Guided.`);
      }
      if (sample) {
        if (t !== 0.5) normals[t] = normalize(cross(direction, offset));
        const delta = sub(transverse(offset, direction), automatic);
        deltas.set(t, delta);
      }
      guides.push({
        edgeId: side.entry.edgeId, t, base, offset, position,
        direction: normalize(transverse(offset, direction)), transverse: across, custom: !!sample,
      });
    }
    const correction = (t: number) => {
      if (!deltas.size) return zero;
      const from = deltas.get(0)!, to = deltas.get(1)!;
      const mid = deltas.get(0.5);
      return mid ? t < 0.5 ? interpolate(from, mid, t * 2) : interpolate(mid, to, t * 2 - 1) : interpolate(from, to, t);
    };
    const middleTangent = tangent(0.5);
    const automaticMidpoint = transverse(patch.automatic(i, 0.5), middleTangent);
    const midpoint = profile?.find(sample => sample.t === 0.5)?.offset ?? add(automaticMidpoint, correction(0.5));
    if (magnitude(transverse(midpoint, middleTangent)) <= epsilon) {
      throw new Error(`Edge ${side.entry.edgeId} has conflicting guide directions at its midpoint.`);
    }
    guideMidpoints.set(side.entry.edgeId, midpoint);
    return { correction, normals, edited: [...deltas.values()].some(delta => magnitude(delta) > epsilon) };
  });
  for (const [i, profile] of profiles.entries()) {
    const next = (i + 1) % sides.length;
    const end = profile.normals[1], start = profiles[next].normals[0];
    if (end && start && Math.abs(dot(end, start)) < Math.cos(Math.PI / 6)) {
      throw new Error(`Direction guides conflict at the corner of ${sides[i].entry.edgeId} and ${sides[next].entry.edgeId}.`);
    }
  }

  const bulgeSign = (shape === 'convex' ? 1 : shape === 'concave' ? -1 : 0) * (surface.normalFlipped ? -1 : 1);
  const bulge = surface.bulge * bulgeSign;
  if (!patch.hasInterior && (profiles.some(profile => profile.edited) || bulge !== 0)) {
    throw new Error('This Minimal layout needs interior samples for bulge or custom guides. Increase Refinement or choose Radial.');
  }
  const represented = new Set<number>();
  const corrections = profiles.map(({ correction, edited }, side) => (t: number, weight: number) => {
    if (!edited) return zero;
    const offset = scale(correction(t), weight);
    if (magnitude(offset) > epsilon) represented.add(side);
    return offset;
  });
  const { vertices, quads } = patch.mesh(corrections, bulge);
  if (profiles.some((profile, i) => profile.edited && !represented.has(i))) {
    throw new Error('A custom direction guide has no effect at this density. Increase Refinement or try a different topology.');
  }
  if (vertices.some(point => point.some(value => !Number.isFinite(Math.fround(value))))) {
    throw new Error('The generated surface exceeds the displayable coordinate range. Reduce the bulge or guide offsets.');
  }
  for (const [a, b, c, d] of quads) {
    const start = vertices[a];
    const first = cross(sub(vertices[b], start), sub(vertices[c], start));
    const second = cross(sub(vertices[c], start), sub(vertices[d], start));
    if (!Number.isFinite(magnitude(first)) || !Number.isFinite(magnitude(second)) ||
        !(dot(first, plane.normal) > epsilon * span && dot(second, plane.normal) > epsilon * span)) {
      throw new Error('A generated quad is inverted or degenerate. Adjust the contour, bulge, or direction guides.');
    }
  }
  return {
    vertices, origin: vertices[0], normal: plane.normal, guides, guideMidpoints, boundarySamples,
    quads: surface.normalFlipped ? quads.map(([a, b, c, d]) => [a, d, c, b]) : quads,
    poleValence: patch.poleValence,
    warning: patch.warning,
    minimalPartition: patch.minimalPartition,
  };
}

function transverse(offset: Vec3, tangent: Vec3): Vec3 {
  return sub(offset, scale(tangent, dot(tangent, offset)));
}

function hasValidPackedTriangles(mesh: SurfaceMesh) {
  const packed = mesh.vertices.map(point => {
    const [x, y, z] = sub(point, mesh.origin);
    return [Math.fround(x), Math.fround(y), Math.fround(z)] as const;
  });
  return mesh.quads.every(([a, b, c, d]) => [[a, b, c], [a, c, d]].every(([i, j, k]) => {
    const sourceNormal = cross(sub(mesh.vertices[j], mesh.vertices[i]), sub(mesh.vertices[k], mesh.vertices[i]));
    const packedNormal = cross(sub(packed[j], packed[i]), sub(packed[k], packed[i]));
    const alignment = dot(sourceNormal, packedNormal);
    return Number.isFinite(alignment) && alignment > 0;
  }));
}

const validatedProjectMeshes = new WeakMap<ConstructionGraph, ReadonlyMap<Id, SurfaceMesh>>();

export function rememberValidatedProjectMeshes(graph: ConstructionGraph, meshes: ReadonlyMap<Id, SurfaceMesh>) {
  validatedProjectMeshes.set(graph, meshes);
}

export function generateSurfaceMeshes(graph: ConstructionGraph, previous?: SurfaceState) {
  const validated = previous ? undefined : validatedProjectMeshes.get(graph);
  // Export can extend its mesh map with instances. Keep the cached project meshes intact.
  if (validated) return new Map(validated);
  const errors: string[] = [];
  for (const [edgeId, surfaces] of surfaceAdjacency(graph)) {
    const ids = [...new Set(surfaces.map(surface => surface.id))];
    if (ids.length > 2) {
      errors.push(`Edge ${edgeId} already has two adjacent surfaces and cannot accept another (${ids.join(', ')}).`);
    } else if (new Set(surfaces.map(surface => surface.refinement)).size > 1) {
      errors.push(`Surfaces sharing edge ${edgeId} need matching refinement.`);
    }
  }
  const signatures = new Set<string>();
  const meshes = new Map<Id, SurfaceMesh>();
  const sampleEdge = sharedEdgeSamples(graph);
  const epsilon = geometryEpsilon(graph);
  for (const surface of graph.surfaces.values()) {
    const signature = JSON.stringify(surface.boundary.map(entry => entry.edgeId).sort());
    if (signatures.has(signature)) errors.push(`Surface ${surface.id}: This contour already has a surface.`);
    signatures.add(signature);
    try { meshes.set(surface.id, buildSurface(graph, surface, sampleEdge, epsilon)); }
    catch (error) {
      errors.push(`Surface ${surface.id}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (!errors.length) errors.push(...intersectingSurfaces(graph, meshes, epsilon, previous));
  if (!errors.length) for (const component of surfaceComponents(graph)) {
    // Shared seams must use the same origin before conversion to Float32.
    const origin = meshes.get(component[0].id)!.origin;
    for (const { id } of component) {
      const mesh = { ...meshes.get(id)!, origin };
      if (!hasValidPackedTriangles(mesh)) errors.push(`Surface ${id} loses triangle precision at the scale of its connected component.`);
      meshes.set(id, mesh);
    }
  }
  if (errors.length) throw new Error(errors.join('\n'));
  return meshes;
}

export function surfacePartitions(graph: ConstructionGraph, meshes: ReadonlyMap<Id, SurfaceMesh>) {
  const partitions = new Map<Id, readonly Quad[] | null | undefined>();
  for (const [id, mesh] of meshes) {
    const surface = graph.surfaces.get(id)!;
    if (mesh.minimalPartition !== surface.minimalPartition) partitions.set(surface.id, mesh.minimalPartition);
  }
  return partitions;
}
