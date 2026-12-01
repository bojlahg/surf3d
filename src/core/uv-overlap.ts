import type { Vec2 } from './model.ts';

export const orientUv = (a: Vec2, b: Vec2, p: Vec2) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);

export function uvBounds(points: Iterable<Vec2>): { low: Vec2; high: Vec2 } {
  const low = [Infinity, Infinity] as [number, number], high = [-Infinity, -Infinity] as [number, number];
  for (const p of points) for (const i of [0, 1] as const) {
    low[i] = Math.min(low[i], p[i]);
    high[i] = Math.max(high[i], p[i]);
  }
  return { low, high };
}

interface Triangle { points: readonly Vec2[]; low: Vec2; high: Vec2 }

function overlap(a: readonly Vec2[], b: readonly Vec2[]) {
  let polygon = [...a];
  const sign = Math.sign(orientUv(b[0], b[1], b[2]));
  for (const [i, from] of b.entries()) {
    const to = b[(i + 1) % 3];
    const input = polygon;
    polygon = [];
    for (const [j, p] of input.entries()) {
      const q = input[(j + 1) % input.length];
      const dp = sign * orientUv(from, to, p), dq = sign * orientUv(from, to, q);
      if (dp >= 0) polygon.push(p);
      if ((dp < 0) !== (dq < 0)) {
        const t = dp / (dp - dq);
        polygon.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
      }
    }
    if (polygon.length < 3) return false;
  }
  let area = 0;
  for (let i = 1; i + 1 < polygon.length; i++) area += orientUv(polygon[0], polygon[i], polygon[i + 1]);
  return Math.abs(area) > 1e-12;
}

// Input is in the unit square. Returning true from the visitor stops the search.
export function visitUvOverlaps<T extends Triangle>(triangles: readonly T[], visit: (a: T, b: T) => boolean | void): boolean {
  const resolution = Math.max(1, Math.ceil(Math.sqrt(triangles.length / 4)));
  const cells = new Map<number, number[]>();
  const grid = (value: number) => Math.max(0, Math.min(resolution - 1, Math.floor(value * resolution)));
  for (const [index, triangle] of triangles.entries()) {
    const checked = new Set<number>();
    for (let u = grid(triangle.low[0]); u <= grid(triangle.high[0]); u++) for (let v = grid(triangle.low[1]); v <= grid(triangle.high[1]); v++) {
      const cell = u * resolution + v;
      const previous = cells.get(cell) ?? [];
      for (const other of previous) {
        if (checked.has(other)) continue;
        checked.add(other);
        const test = triangles[other];
        if (triangle.low[0] >= test.high[0] || test.low[0] >= triangle.high[0] || triangle.low[1] >= test.high[1] || test.low[1] >= triangle.high[1]) continue;
        if (overlap(triangle.points, test.points) && visit(triangle, test)) return true;
      }
      previous.push(index);
      cells.set(cell, previous);
    }
  }
  return false;
}
