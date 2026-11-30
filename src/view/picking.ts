import { edgePositions } from '../core/graph.ts';
import type { ConstructionGraph, Id, Vec3 } from '../core/model.ts';
import type { ScreenPoint } from '../tools/plane-snap.ts';

function segmentDistance(point: ScreenPoint, start: ScreenPoint, end: ScreenPoint): number {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const squared = dx * dx + dy * dy;
  const fraction = squared === 0 ? 0 : Math.min(1, Math.max(0, ((point.x - start.x) * dx + (point.y - start.y) * dy) / squared));
  return Math.hypot(point.x - start.x - dx * fraction, point.y - start.y - dy * fraction);
}

export function pickEdge(graph: ConstructionGraph, pointer: ScreenPoint, project: (start: Vec3, end: Vec3) => [ScreenPoint, ScreenPoint] | null): Id | null {
  let closest: Id | null = null;
  let best = 7;
  for (const edge of graph.edges.values()) {
    const segment = project(...edgePositions(graph, edge));
    if (!segment) continue;
    const distance = segmentDistance(pointer, ...segment);
    if (distance < best || (distance === best && (closest === null || edge.id < closest))) {
      closest = edge.id;
      best = distance;
    }
  }
  return closest;
}
