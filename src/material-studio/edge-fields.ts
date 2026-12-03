import type { Vec3 } from '../core/model.ts';
import { cross, dot, magnitude, normalize, sub } from '../core/vector.ts';
import { projectionGeometry } from './layout-plane.ts';
import type { PartGeometry } from './model.ts';

export const edgesPerFace = 6;
export const edgeTableFaceLimit = 300_000;

type Side = { face: number; a: number; b: number; start: number; end: number };
type Edge = { sides: Side[]; angle: number; kind: 'flat' | 'convex' | 'concave' | 'boundary' | 'nonManifold' };

export interface EdgeField {
  readonly width: number;
  readonly height: number;
  readonly values: Float32Array<ArrayBuffer>;
  readonly openEdges: number;
  readonly ambiguousEdges: number;
}

function buildTopology(geometry: PartGeometry) {
  const { positions, indices } = geometry;
  const extent = Math.max(...projectionGeometry(positions).size, 1e-6);
  const epsilon = extent * 1e-6;
  const point = (vertex: number): Vec3 => [positions[vertex * 3], positions[vertex * 3 + 1], positions[vertex * 3 + 2]];
  const welded = new Map<string, number>(), vertices = new Uint32Array(positions.length / 3);
  for (let vertex = 0; vertex < vertices.length; vertex++) {
    const key = point(vertex).map(value => Math.round(value / epsilon)).join(',');
    if (!welded.has(key)) welded.set(key, welded.size);
    vertices[vertex] = welded.get(key)!;
  }
  const edges = new Map<string, Edge>(), incident: Edge[][] = [], normals: Vec3[] = [];
  for (let face = 0; face < indices.length / 3; face++) {
    const corners = indices.subarray(face * 3, face * 3 + 3), [a, b, c] = corners;
    const area = cross(sub(point(b), point(a)), sub(point(c), point(a)));
    normals.push(magnitude(area) > 0 ? normalize(area) : [0, 0, 0]);
    const list: Edge[] = [];
    incident.push(list);
    if (magnitude(area) <= epsilon * epsilon) continue;
    for (let side = 0; side < 3; side++) {
      const a = corners[side], b = corners[(side + 1) % 3], start = vertices[a], end = vertices[b];
      if (start === end) continue;
      const key = start < end ? `${start}:${end}` : `${end}:${start}`;
      let edge = edges.get(key);
      if (!edge) {
        edge = { sides: [], kind: 'flat', angle: 0 };
        edges.set(key, edge);
      }
      edge.sides.push({ face, a, b, start, end });
      list.push(edge);
    }
  }
  let openEdges = 0, ambiguousEdges = 0;
  for (const edge of edges.values()) {
    const [first, second] = edge.sides;
    if (!second) { edge.kind = 'boundary'; openEdges++; continue; }
    if (edge.sides.length !== 2 || first.start !== second.end) { edge.kind = 'nonManifold'; ambiguousEdges++; continue; }
    const a = normals[first.face], b = normals[second.face], direction = normalize(sub(point(first.b), point(first.a)));
    const angle = Math.atan2(dot(cross(a, b), direction), dot(a, b));
    if (Math.abs(angle) <= 1e-4) continue;
    edge.kind = angle > 0 ? 'convex' : 'concave';
    edge.angle = angle * 180 / Math.PI;
  }
  return { point, incident, normals, vertices, openEdges, ambiguousEdges };
}

const topologies = new WeakMap<PartGeometry, ReturnType<typeof buildTopology>>();

export function meshTopology(geometry: PartGeometry) {
  const cached = topologies.get(geometry);
  if (cached) return cached;
  const topology = buildTopology(geometry);
  topologies.set(geometry, topology);
  return topology;
}

export function buildEdgeField(geometry: PartGeometry): EdgeField {
  const faceCount = geometry.indices.length / 3;
  if (faceCount > edgeTableFaceLimit) throw new Error('Edge masks support up to 300,000 triangles per source object.');
  const { point, incident, openEdges, ambiguousEdges } = meshTopology(geometry);
  const texels = Math.max(1, faceCount * edgesPerFace * 2);
  const width = Math.ceil(Math.sqrt(texels)), height = Math.ceil(texels / width);
  const values = new Float32Array(width * height * 4);
  const structural = (edge: Edge) => edge.kind === 'convex' || edge.kind === 'concave' || edge.kind === 'boundary';
  for (const [face, own] of incident.entries()) {
    const adjacent = new Set<Edge>();
    for (const edge of own) if (edge.kind === 'flat' && edge.sides.length === 2) {
      const neighbor = edge.sides.find(side => side.face !== face);
      if (neighbor) for (const candidate of incident[neighbor.face]) if (structural(candidate)) adjacent.add(candidate);
    }
    // Flat neighbors share the structural edges of their polygon, including across a quad diagonal.
    // Never use nearest edges from a different sheet or disconnected component.
    const candidates = [...new Set([...own.filter(structural), ...adjacent])].slice(0, edgesPerFace);
    for (const [index, edge] of candidates.entries()) {
      const [side] = edge.sides;
      const i = (face * edgesPerFace + index) * 8;
      values.set([...point(side.a), edge.angle, ...point(side.b), edge.kind === 'boundary' ? 1 : 0], i);
    }
  }
  return { width, height, values, openEdges, ambiguousEdges };
}
