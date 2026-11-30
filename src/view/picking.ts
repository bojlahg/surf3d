import { sampleCurve } from '../core/curves.ts';
import { edgeCurve } from '../core/graph.ts';
import type { ConstructionGraph, Id, Vec3 } from '../core/model.ts';
import type { ScreenPoint } from '../tools/plane-snap.ts';

export interface ScreenRectangle { left: number; top: number; right: number; bottom: number }

export function screenRectangle(start: ScreenPoint, end: ScreenPoint, width: number, height: number): ScreenRectangle {
  const clamp = (value: number, limit: number) => Math.max(0, Math.min(limit, value));
  return {
    left: clamp(Math.min(start.x, end.x), width), top: clamp(Math.min(start.y, end.y), height),
    right: clamp(Math.max(start.x, end.x), width), bottom: clamp(Math.max(start.y, end.y), height),
  };
}

export function insideRectangle(point: ScreenPoint | null, box: ScreenRectangle): boolean {
  return point !== null && point.x >= box.left && point.x <= box.right && point.y >= box.top && point.y <= box.bottom;
}

function segmentDistance(point: ScreenPoint, start: ScreenPoint, end: ScreenPoint): number {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const squared = dx * dx + dy * dy;
  const fraction = squared === 0 ? 0 : Math.min(1, Math.max(0, ((point.x - start.x) * dx + (point.y - start.y) * dy) / squared));
  return Math.hypot(point.x - start.x - dx * fraction, point.y - start.y - dy * fraction);
}

export function pickEdge(graph: ConstructionGraph, pointer: ScreenPoint, project: (start: Vec3, end: Vec3) => [ScreenPoint, ScreenPoint] | null, hidden?: ReadonlySet<Id>): Id | null {
  let closest: Id | null = null;
  let best = 7;
  for (const edge of graph.edges.values()) {
    if (hidden?.has(edge.id)) continue;
    const points = sampleCurve(edgeCurve(graph, edge));
    for (let i = 1; i < points.length; i++) {
      const segment = project(points[i - 1], points[i]);
      if (!segment) continue;
      const distance = segmentDistance(pointer, ...segment);
      if (distance < best || (distance === best && (closest === null || edge.id < closest))) {
        closest = edge.id;
        best = distance;
      }
    }
  }
  return closest;
}
