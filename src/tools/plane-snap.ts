import type { Id, Vec3, Vertex } from '../core/model.ts';

export type Workplane = 'XY' | 'XZ' | 'YZ';
export type Axis = 0 | 1 | 2;
export interface ScreenPoint { x: number; y: number }

interface ViewDirection {
  x: number;
  y: number;
  z: number;
}

const planeNormals = {
  XZ: 'y',
  XY: 'z',
  YZ: 'x',
} as const;

const planePriority = ['XZ', 'XY', 'YZ'] as const;
const switchMargin = 0.10;
export const workplaneAxis: Record<Workplane, Axis> = { XY: 2, XZ: 1, YZ: 0 };

export function chooseWorkplane(direction: ViewDirection, current?: Workplane): Workplane {
  const score = (plane: Workplane) => Math.abs(direction[planeNormals[plane]]);
  const best = planePriority.reduce((winner, plane) => score(plane) > score(winner) ? plane : winner);

  if (current && score(best) < score(current) + switchMargin) return current;
  return best;
}

export function intersectWorkplane(origin: Vec3, direction: Vec3, plane: Workplane, offset: number): Vec3 | null {
  const axis = workplaneAxis[plane];
  if (Math.abs(direction[axis]) < 1e-8) return null;
  const alongRay = (offset - origin[axis]) / direction[axis];
  if (!Number.isFinite(alongRay) || alongRay < 0) return null;
  const point: [number, number, number] = [
    origin[0] + alongRay * direction[0],
    origin[1] + alongRay * direction[1],
    origin[2] + alongRay * direction[2],
  ];
  point[axis] = offset;
  return point.every(Number.isFinite) ? point : null;
}

export function snapToGrid(point: Vec3, plane: Workplane, step: number): Vec3 {
  const normal = workplaneAxis[plane];
  const rounded: [number, number, number] = [...point];
  for (const axis of [0, 1, 2] as const) {
    if (axis === normal) continue;
    const ticks = Math.round(point[axis] / step);
    rounded[axis] = ticks === 0 ? 0 : ticks * step;
  }
  return rounded;
}

export function onPlaneVertices(vertices: Iterable<Vertex>, plane: Workplane, offset: number, step: number, documentEpsilon: number): Vertex[] {
  const axis = workplaneAxis[plane];
  const tolerance = Math.max(documentEpsilon, Math.min(step * 1e-4, 1e-3));
  return Array.from(vertices).filter(vertex => Math.abs(vertex.position[axis] - offset) <= tolerance);
}

export function pickVertex(vertices: Iterable<Vertex>, point: ScreenPoint, project: (position: Vec3) => ScreenPoint | null, radius = 10): Id | null {
  let closest: Id | null = null;
  let bestDistance = radius;
  for (const vertex of vertices) {
    const projected = project(vertex.position);
    if (!projected) continue;
    const distance = Math.hypot(point.x - projected.x, point.y - projected.y);
    if (distance < bestDistance || (distance === bestDistance && (closest === null || vertex.id < closest))) {
      closest = vertex.id;
      bestDistance = distance;
    }
  }
  return closest;
}

export function wheelTicks(delta: number, mode: number): number {
  if (!Number.isFinite(delta)) return 0;
  const perTick = mode === 1 ? 3 : mode === 2 ? 1 : 100;
  return Math.max(-10, Math.min(10, delta / perTick));
}
