import type { Bounds } from '../core/surface-intersections.ts';

const axes = [0, 1, 2] as const;
export type BoundsTree<T> = Bounds & ({ items: T[] } | { left: BoundsTree<T>; right: BoundsTree<T> });

export function buildBoundsTree<T extends Bounds>(items: T[]): BoundsTree<T> {
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const item of items) for (const axis of axes) {
    min[axis] = Math.min(min[axis], item.min[axis]);
    max[axis] = Math.max(max[axis], item.max[axis]);
  }
  if (items.length <= 8) return { min, max, items };
  const size = max.map((value, i) => value - min[i]);
  const axis = axes.reduce((best, i) => size[i] > size[best] ? i : best);
  items.sort((a, b) => a.min[axis] - b.min[axis] + (a.max[axis] - b.max[axis]));
  const center = items.length >> 1;
  return { min, max, left: buildBoundsTree(items.slice(0, center)), right: buildBoundsTree(items.slice(center)) };
}
