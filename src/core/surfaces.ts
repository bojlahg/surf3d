import { evaluateCurve, interpolate, sampleCurve } from './curves.ts';
import type { CurvePoints } from './curves.ts';
import { edgeCurve, geometryEpsilon } from './graph.ts';
import type { ConstructionGraph, DirectedEdge, EntityRef, GuideT, Id, Surface, Vec3 } from './model.ts';
import { add, cross, dot, magnitude, normalize, scale, sub } from './vector.ts';

export interface SurfaceGuideView {
  edgeId: Id;
  t: GuideT;
  base: Vec3;
  position: Vec3;
  offset: Vec3;
  custom: boolean;
  transverse: number;
}

export interface SurfaceMesh {
  vertices: readonly Vec3[];
  quads: ReadonlyArray<readonly [number, number, number, number]>;
  guides: readonly SurfaceGuideView[];
  guideMidpoints: ReadonlyMap<Id, Vec3>;
}

const parameters = [0, 0.5, 1] as const;
const baseQuads = [[0, 1, 4, 3], [1, 2, 5, 4], [3, 4, 7, 6], [4, 5, 8, 7]] as const;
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

export function dependentSurfaces(graph: ConstructionGraph, entity: EntityRef): Surface[] {
  if (entity.kind === 'surface') return [];
  return [...graph.surfaces.values()].filter(surface => surface.boundary.some(entry => entity.kind === 'edge' ? entry.edgeId === entity.id : edgeEnds(graph, entry).includes(entity.id)));
}

function reverseBoundary(boundary: readonly DirectedEdge[]): DirectedEdge[] {
  return [...boundary].reverse().map(entry => ({ edgeId: entry.edgeId, reversed: !entry.reversed }));
}

export function orderBoundary(graph: ConstructionGraph, edgeIds: readonly Id[]): DirectedEdge[] {
  if (edgeIds.length !== 4) throw new Error(`Select four boundary edges for Grid (${edgeIds.length}/4 selected).`);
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
  if (boundary.length !== 4 || new Set(boundary.map(entry => entry.edgeId)).size !== 4) {
    throw new Error('A Grid surface needs four distinct boundary edges.');
  }
  const endpoints = boundary.map(entry => edgeEnds(graph, entry));
  if (new Set(endpoints.map(([start]) => start)).size !== 4 || endpoints.some(([, end], i) => end !== endpoints[(i + 1) % 4][0])) {
    throw new Error('The boundary must close through four distinct vertex IDs.');
  }
}

interface EdgeSamples { curve: CurvePoints; points: readonly Vec3[]; samples: readonly Vec3[] }

export function sharedEdgeSamples(graph: ConstructionGraph) {
  const cache = new Map<Id, EdgeSamples>();
  return (id: Id) => {
    let result = cache.get(id);
    if (!result) {
      const edge = graph.edges.get(id);
      if (!edge) throw new Error(`Boundary edge ${id} no longer exists.`);
      const curve = edgeCurve(graph, edge);
      result = { curve, points: parameters.map(t => evaluateCurve(curve, t)), samples: sampleCurve(curve) };
      cache.set(id, result);
    }
    return result;
  };
}

function centroid(points: readonly Vec3[]): Vec3 {
  return points.reduce((sum, point) => add(sum, scale(point, 1 / points.length)), zero);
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
  const x = normalize(cross(Math.abs(normal[0]) > 0.9 ? [0, 1, 0] : [1, 0, 0], normal));
  const y = cross(normal, x);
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

export function buildSurface(graph: ConstructionGraph, surface: Surface, sampleEdge = sharedEdgeSamples(graph)): SurfaceMesh {
  validateCycle(graph, surface.boundary);
  const epsilon = geometryEpsilon(graph);
  const sides = surface.boundary.map(entry => {
    const edge = sampleEdge(entry.edgeId);
    return {
      entry,
      at: (t: number) => evaluateCurve(edge.curve, entry.reversed ? 1 - t : t),
      grid: entry.reversed ? [...edge.points].reverse() : edge.points,
      curve: edge.curve,
      outline: (entry.reversed ? [...edge.samples].reverse() : edge.samples).slice(0, -1),
    };
  });
  const outline = sides.flatMap(side => side.outline);
  const bounds = [...outline, ...sides.flatMap(side => side.curve.length === 4 ? [side.curve[1], side.curve[2]] : [])];
  const center = centroid(outline);
  const winding = outline.reduce((sum, point, i) => add(sum, cross(sub(point, center), sub(outline[(i + 1) % outline.length], center))), zero);
  const span = Math.max(...bounds.map(point => magnitude(sub(point, center))));
  const area = magnitude(winding);
  if (!Number.isFinite(span) || !Number.isFinite(area) || area <= epsilon * span) throw new Error('The contour crosses itself or has no usable area.');
  const plane = fitPlane(bounds, winding, span);
  validateCrossings(outline, plane.normal, epsilon);
  if (surface.shape === 'flat' && plane.deviation > epsilon) {
    throw new Error(`Flat requires a coplanar boundary. Maximum deviation ${plane.deviation.toPrecision(4)} m. Choose Guided.`);
  }

  const [a, b, c, d] = sides.map(side => side.grid[0]);
  function coons(u: number, v: number): Vec3 {
    const blendU = interpolate(sides[3].at(1 - v), sides[1].at(v), u);
    const blendV = interpolate(sides[0].at(u), sides[2].at(1 - u), v);
    return sub(add(blendU, blendV), interpolate(interpolate(a, b, u), interpolate(d, c, u), v));
  }

  function tangent(i: number, t: number): Vec3 {
    const step = 1e-4;
    const direction = sub(sides[i].at(Math.min(1, t + step)), sides[i].at(Math.max(0, t - step)));
    if (magnitude(direction) <= epsilon * step) throw new Error(`Boundary edge ${sides[i].entry.edgeId} has a degenerate tangent.`);
    return normalize(direction);
  }

  function automatic(i: number, t: number, direction: Vec3): Vec3 {
    const h = 1e-4;
    const near = i === 0 ? coons(t, h) : i === 1 ? coons(1 - h, t) : i === 2 ? coons(1 - t, 1 - h) : coons(h, 1 - t);
    const offset = scale(sub(near, sides[i].at(t)), 0.25 / h);
    return sub(offset, scale(direction, dot(direction, offset)));
  }

  const guides: SurfaceGuideView[] = [];
  const guideMidpoints = new Map<Id, Vec3>();
  const corrections: Vec3[] = [];
  const cornerNormals: Array<[Vec3 | null, Vec3 | null]> = [];
  for (const [i, side] of sides.entries()) {
    const profile = side.entry.surfaceGuide;
    if (profile && (profile.length < 2 || profile.length > 3 || profile.some(sample => !parameters.includes(sample.t)) ||
      new Set(profile.map(sample => sample.t)).size !== profile.length || !profile.some(sample => sample.t === 0) || !profile.some(sample => sample.t === 1))) {
      throw new Error(`Edge ${side.entry.edgeId} needs distinct start and end direction guides.`);
    }
    const normals: [Vec3 | null, Vec3 | null] = [null, null];
    for (const t of parameters) {
      const sample = profile?.find(item => item.t === t);
      if (t === 0.5 && !sample) continue;
      const direction = tangent(i, t);
      const offset = sample?.offset ?? automatic(i, t, direction);
      const transverse = magnitude(cross(direction, offset));
      const base = side.grid[t * 2];
      const position = add(base, offset);
      if (!position.every(Number.isFinite) || !Number.isFinite(transverse) || transverse <= epsilon) throw new Error(`Edge ${side.entry.edgeId} needs a finite transverse guide direction.`);
      if (surface.shape === 'flat' && Math.abs(dot(offset, plane.normal)) > epsilon) throw new Error(`Edge ${side.entry.edgeId} has a guide outside the Flat plane. Choose Guided.`);
      if (sample && t !== 0.5) normals[t] = normalize(cross(direction, offset));
      guides.push({ edgeId: side.entry.edgeId, t, base, offset, position, transverse, custom: !!sample });
    }
    cornerNormals.push(normals);
    const direction = tangent(i, 0.5);
    const defaultMidpoint = automatic(i, 0.5, direction);
    if (!profile) {
      guideMidpoints.set(side.entry.edgeId, defaultMidpoint);
      continue;
    }
    const from = profile.find(sample => sample.t === 0)!.offset;
    const to = profile.find(sample => sample.t === 1)!.offset;
    const desired = profile.find(sample => sample.t === 0.5)?.offset ?? interpolate(from, to, 0.5);
    guideMidpoints.set(side.entry.edgeId, desired);
    const transverse = sub(desired, scale(direction, dot(desired, direction)));
    if (magnitude(transverse) <= epsilon) throw new Error(`Edge ${side.entry.edgeId} has conflicting guide directions at its midpoint.`);
    // At the sole interior sample, the Hermite inward weight is 1/8 and the along-edge taper is 1.
    // Guides display one quarter of the derivative length, yielding a net scale of 1/2.
    corrections.push(scale(sub(transverse, defaultMidpoint), 0.5));
  }
  for (let i = 0; i < 4; i++) {
    const end = cornerNormals[i][1], start = cornerNormals[(i + 1) % 4][0];
    if (end && start && Math.abs(dot(end, start)) < Math.cos(Math.PI / 6)) {
      throw new Error(`Direction guides conflict at the corner of ${sides[i].entry.edgeId} and ${sides[(i + 1) % 4].entry.edgeId}.`);
    }
  }

  const middle = corrections.reduce(add, coons(0.5, 0.5));
  const vertices = [a, sides[0].grid[1], b, sides[3].grid[1], middle, sides[1].grid[1], d, sides[2].grid[1], c];
  for (const [ia, ib, ic, id] of baseQuads) {
    const start = vertices[ia];
    const first = cross(sub(vertices[ib], start), sub(vertices[ic], start));
    const second = cross(sub(vertices[ic], start), sub(vertices[id], start));
    if (!(dot(first, plane.normal) > epsilon * span && dot(second, plane.normal) > epsilon * span)) {
      throw new Error('A Grid face is inverted or degenerate. Adjust the contour or direction guides.');
    }
  }
  const quads = surface.normalFlipped ? baseQuads.map(([a, b, c, d]) => [a, d, c, b] as const) : baseQuads;
  return { vertices, quads, guides, guideMidpoints };
}

export function validateSurfaces(graph: ConstructionGraph) {
  for (const [edgeId, surfaces] of surfaceAdjacency(graph)) {
    if (surfaces.length > 2) throw new Error(`Edge ${edgeId} already has two adjacent surfaces.`);
  }
  const signatures = new Set<string>();
  const sampleEdge = sharedEdgeSamples(graph);
  for (const surface of graph.surfaces.values()) {
    const signature = JSON.stringify(surface.boundary.map(entry => entry.edgeId).sort());
    if (signatures.has(signature)) throw new Error('This contour already has a surface.');
    signatures.add(signature);
    buildSurface(graph, surface, sampleEdge);
  }
}
