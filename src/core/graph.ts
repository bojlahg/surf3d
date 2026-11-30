import type { ConstructionGraph, Edge, Id, Vec3 } from './model.ts';
import { curveLength, sampleCurve } from './curves.ts';
import type { CurvePoints } from './curves.ts';

export function vertexPosition(graph: ConstructionGraph, id: Id): Vec3 {
  const vertex = graph.vertices.get(id);
  if (!vertex) throw new Error('The vertex no longer exists.');
  return vertex.position;
}

export function edgePositions(graph: ConstructionGraph, edge: Edge): [Vec3, Vec3] {
  return [vertexPosition(graph, edge.startVertexId), vertexPosition(graph, edge.endVertexId)];
}

export function edgeCurve(graph: ConstructionGraph, edge: Edge, positionOf = (id: Id) => vertexPosition(graph, id)): CurvePoints {
  const start = positionOf(edge.startVertexId);
  const end = positionOf(edge.endVertexId);
  if (edge.curve === 'line') return [start, end];
  const a = edge.controlFromStart;
  const b = edge.controlFromEnd;
  return [start, [start[0] + a[0], start[1] + a[1], start[2] + a[2]], [end[0] + b[0], end[1] + b[1], end[2] + b[2]], end];
}

const edgeSamples = new WeakMap<Edge, { start: Vec3; end: Vec3; points: readonly Vec3[] }>();

export function sampledEdge(graph: ConstructionGraph, edge: Edge): readonly Vec3[] {
  const [start, end] = edgePositions(graph, edge);
  const cached = edgeSamples.get(edge);
  if (cached?.start === start && cached.end === end) return cached.points;
  const points = sampleCurve(edgeCurve(graph, edge));
  edgeSamples.set(edge, { start, end, points });
  return points;
}

export function distance(start: Vec3, end: Vec3): number {
  return Math.hypot(end[0] - start[0], end[1] - start[1], end[2] - start[2]);
}

export function geometryEpsilon(graph: ConstructionGraph): number {
  if (graph.vertices.size === 0) return 1e-8;
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const { position } of graph.vertices.values()) {
    for (const axis of [0, 1, 2] as const) {
      min[axis] = Math.min(min[axis], position[axis]);
      max[axis] = Math.max(max[axis], position[axis]);
    }
  }
  return Math.max(1e-8, Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) * 1e-7);
}

export function validateGraph(graph: ConstructionGraph) {
  for (const { position } of graph.vertices.values()) {
    if (!position.every(Number.isFinite)) throw new Error('Enter finite X, Y, and Z coordinates.');
  }
  const epsilon = geometryEpsilon(graph);
  for (const edge of graph.edges.values()) {
    const length = distance(...edgePositions(graph, edge));
    if (!Number.isFinite(length) || length <= epsilon) throw new Error('An edge must have two distinct endpoints and a positive length.');
    if (edge.curve === 'cubicBezier') {
      const curve = edgeCurve(graph, edge);
      if (!curve.every(point => point.every(Number.isFinite)) || !Number.isFinite(curveLength(curve))) {
        throw new Error('Enter finite Bézier handle coordinates and length.');
      }
    }
  }
}
