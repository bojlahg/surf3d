import { distance, edgeCurve, geometryEpsilon, vertexPosition } from './graph.ts';
import type { ConstructionGraph, Edge, Id, Vec3 } from './model.ts';
import { constructionObjects, identityTransform, objectRotation, objectTransformFunctions } from './objects.ts';
import { surfaceAdjacency } from './surfaces.ts';

export interface RadialArraySettings {
  readonly source: Id;
  readonly center: Vec3;
  readonly axis: 'x' | 'y' | 'z';
  readonly count: number;
  readonly sweep: number;
  readonly linked?: boolean;
  readonly seam?: { readonly start: readonly Id[]; readonly end: readonly Id[]; readonly tolerance: number };
}

interface Boundary {
  readonly vertices: readonly Id[];
  readonly edges: readonly Edge[];
  readonly closed: boolean;
}

function walkBoundary(count: number, neighbors: ReadonlyMap<Id, readonly Edge[]>, start: Id, first?: Edge): Boundary {
  const vertices = [start];
  const visited = new Set<Id>();
  const ordered: Edge[] = [];
  while (ordered.length < count) {
    const previous = vertices.at(-1)!;
    const edge = ordered.length === 0 && first ? first :
      neighbors.get(previous)?.find(edge => !visited.has(edge.id));
    if (!edge) throw new Error('Each seam must be one continuous chain or loop.');
    visited.add(edge.id);
    ordered.push(edge);
    vertices.push(edge.startVertexId === previous ? edge.endVertexId : edge.startVertexId);
  }
  return { vertices, edges: ordered, closed: start === vertices.at(-1) };
}

function boundaryOptions(edges: readonly Edge[], all: boolean): Boundary[] {
  const neighbors = new Map<Id, Edge[]>();
  for (const edge of edges) for (const id of [edge.startVertexId, edge.endVertexId]) {
    if (!neighbors.has(id)) neighbors.set(id, []);
    neighbors.get(id)!.push(edge);
  }
  const ends = [...neighbors].filter(([, adjacent]) => adjacent.length === 1).map(([id]) => id);
  if (edges.length === 0 || (ends.length !== 0 && ends.length !== 2) || [...neighbors.values()].some(adjacent => adjacent.length > 2)) {
    throw new Error('Each seam must be a non-branching chain or loop.');
  }
  if (!all) return [walkBoundary(edges.length, neighbors, ends[0] ?? edges[0].startVertexId)];
  if (ends.length) return ends.map(id => walkBoundary(edges.length, neighbors, id));
  return edges.flatMap(edge => [edge.startVertexId, edge.endVertexId].map(id => walkBoundary(edges.length, neighbors, id, edge)));
}

function orientedCurve(graph: ConstructionGraph, edge: Edge, from: Id) {
  const points = edgeCurve(graph, edge);
  return edge.startVertexId === from ? points : [...points].reverse();
}

export function planRadialArray(graph: ConstructionGraph, settings: RadialArraySettings) {
  const { source, center, axis, count, sweep, seam } = settings;
  if (settings.linked && seam) throw new Error('Apply a stitched array as construction geometry.');
  const part = constructionObjects(graph).objects.get(source);
  if (!part || part.group || part.instance) throw new Error('Select one construction object for the radial array.');
  if (!center.every(Number.isFinite) || !Number.isInteger(count) || count < 2 || count > 128 ||
      !Number.isFinite(sweep) || sweep === 0 || Math.abs(sweep) > 360) {
    throw new Error('Enter a finite center, 2–128 placements and a nonzero sweep up to 360°.');
  }
  const full = Math.abs(sweep) === 360;
  const step = sweep / (full ? count : count - 1);
  const transformAt = (index: number) => {
    const angle = step * index;
    return { ...identityTransform(), quaternion: objectRotation([axis === 'x' ? angle : 0, axis === 'y' ? angle : 0, axis === 'z' ? angle : 0]) };
  };
  const transforms = Array.from({ length: count }, (_, i) => transformAt(i));
  const rotation = objectTransformFunctions(center, transforms[1]);
  if (!seam) return { part, transforms, full };

  const { start, end, tolerance } = seam;
  if (!Number.isFinite(tolerance) || tolerance <= 0) throw new Error('Enter a positive seam tolerance.');
  if (new Set([...start, ...end]).size !== start.length + end.length || start.length !== end.length || !start.length) {
    throw new Error('Use two distinct seam boundaries with the same number of edges.');
  }
  const adjacency = surfaceAdjacency(graph);
  const edges = (ids: readonly Id[]) => ids.map(id => {
    if (!part.edges.has(id) || adjacency.get(id)?.length !== 1) {
      throw new Error(`Edge ${id} must be an open surface boundary of the selected object.`);
    }
    return graph.edges.get(id)!;
  });
  const a = boundaryOptions(edges(start), false)[0];
  const candidates = boundaryOptions(edges(end), true).filter(boundary => boundary.closed === a.closed);
  const epsilon = geometryEpsilon(graph);
  const shared = new Set(candidates[0]?.vertices);
  const axisIndex = axis === 'x' ? 0 : axis === 'y' ? 1 : 2;
  for (const id of a.vertices) {
    if (!shared.has(id)) continue;
    const offset = vertexPosition(graph, id).map((value, i) => i === axisIndex ? 0 : value - center[i]);
    if (Math.hypot(...offset) > epsilon) {
      throw new Error(`Seam boundaries may share a vertex only on the rotation axis (${id}).`);
    }
  }
  const common = new Set(a.vertices.filter(id => shared.has(id)));
  const scores = candidates.flatMap(b => {
    if (a.edges.some((edge, i) => edge.curve !== b.edges[i].curve)) return [];
    if (a.vertices.some((id, i) => id !== b.vertices[i] && (common.has(id) || common.has(b.vertices[i])))) return [];
    const gaps = a.edges.map((edge, i) => {
      const pa = orientedCurve(graph, edge, a.vertices[i]);
      const pb = orientedCurve(graph, b.edges[i], b.vertices[i]);
      return Math.max(...pa.map((point, j) => distance(rotation.point(point), pb[j])));
    });
    return [{ b, gaps, maximum: Math.max(...gaps), total: gaps.reduce((sum, gap) => sum + gap, 0) }];
  }).sort((a, b) => a.maximum - b.maximum || a.total - b.total);
  const best = scores[0];
  if (!best) throw new Error('Seam boundaries need matching chains or loops, curve types, and shared axis vertices.');
  if (scores.length > 1 && best.maximum <= tolerance && scores[1].maximum <= tolerance) {
    throw new Error('More than one seam correspondence is within tolerance. Reduce the tolerance.');
  }
  const pairs = a.edges.map((edge, i) => ({ start: edge.id, end: best.b.edges[i].id, gap: best.gaps[i] }));
  const vertices = a.vertices.map((id, i) => ({ start: id, end: best.b.vertices[i] }));
  if (best.maximum <= tolerance) pairs.forEach(({ start, end }, i) => {
    const direction = (edge: Edge, vertex: Id) => {
      const surface = adjacency.get(edge.id)![0];
      const side = surface.boundary.find(side => side.edgeId === edge.id)!;
      return (side.reversed !== surface.normalFlipped) !== (edge.startVertexId !== vertex);
    };
    if (direction(a.edges[i], a.vertices[i]) === direction(best.b.edges[i], best.b.vertices[i])) {
      throw new Error(`Seam surfaces along ${start} and ${end} face in the same seam direction. Check their normals.`);
    }
  });
  return { part, transforms, full, seam: { pairs, vertices, maximum: best.maximum, tolerance } };
}
