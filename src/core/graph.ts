import type { ConstructionGraph, Edge, Id, Vec3 } from './model.ts';

export function vertexPosition(graph: ConstructionGraph, id: Id): Vec3 {
  const vertex = graph.vertices.get(id);
  if (!vertex) throw new Error('The vertex no longer exists.');
  return vertex.position;
}

export function edgePositions(graph: ConstructionGraph, edge: Edge): [Vec3, Vec3] {
  return [vertexPosition(graph, edge.startVertexId), vertexPosition(graph, edge.endVertexId)];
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
  }
}
