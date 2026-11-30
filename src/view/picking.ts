import { sampledEdge } from '../core/graph.ts';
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

const hitRadius = 7;
const cellSize = 32;
type ProjectSegment = (start: Vec3, end: Vec3) => [ScreenPoint, ScreenPoint] | null;

function segmentDistance(point: ScreenPoint, start: ScreenPoint, end: ScreenPoint): number {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const squared = dx * dx + dy * dy;
  const fraction = squared === 0 ? 0 : Math.min(1, Math.max(0, ((point.x - start.x) * dx + (point.y - start.y) * dy) / squared));
  return Math.hypot(point.x - start.x - dx * fraction, point.y - start.y - dy * fraction);
}

export function indexEdges(graph: ConstructionGraph, width: number, height: number, project: (point: Vec3) => ScreenPoint | null, projectSegment: ProjectSegment) {
  type IndexedSegment = { id: Id; start: ScreenPoint; end: ScreenPoint };
  const columns = Math.max(1, Math.ceil(width / cellSize));
  const rows = Math.max(1, Math.ceil(height / cellSize));
  const cells = new Map<number, IndexedSegment[]>();
  const column = (x: number) => Math.min(columns - 1, Math.max(0, Math.floor(x / cellSize)));
  const row = (y: number) => Math.min(rows - 1, Math.max(0, Math.floor(y / cellSize)));

  for (const edge of graph.edges.values()) {
    const samples = sampledEdge(graph, edge);
    let start = project(samples[0]);
    for (let i = 1; i < samples.length; i++) {
      const end = project(samples[i]);
      const projected = start && end ? [start, end] as const : projectSegment(samples[i - 1], samples[i]);
      start = end;
      if (!projected) continue;
      const [a, b] = projected;
      const left = Math.min(a.x, b.x) - hitRadius, right = Math.max(a.x, b.x) + hitRadius;
      const top = Math.min(a.y, b.y) - hitRadius, bottom = Math.max(a.y, b.y) + hitRadius;
      if (right < 0 || bottom < 0 || left > width || top > height) continue;
      const segment = { id: edge.id, start: a, end: b };
      const lastColumn = column(right), lastRow = row(bottom);
      for (let iy = row(top); iy <= lastRow; iy++) for (let ix = column(left); ix <= lastColumn; ix++) {
        const key = iy * columns + ix;
        const cell = cells.get(key);
        if (cell) cell.push(segment);
        else cells.set(key, [segment]);
      }
    }
  }

  return (point: ScreenPoint, hidden: ReadonlySet<Id>): Id | null => {
    if (point.x < 0 || point.y < 0 || point.x > width || point.y > height) return null;
    let closest: Id | null = null, best = hitRadius;
    for (const { id, start, end } of cells.get(row(point.y) * columns + column(point.x)) ?? []) {
      if (hidden.has(id)) continue;
      const distance = segmentDistance(point, start, end);
      if (distance < best || (distance === best && (closest === null || id < closest))) {
        closest = id;
        best = distance;
      }
    }
    return closest;
  };
}
