import type { LayoutPlane } from './catalog.ts';

const planes = new WeakMap<Float32Array, LayoutPlane>();

export function automaticLayoutPlane(positions: Float32Array): LayoutPlane {
  const cached = planes.get(positions);
  if (cached !== undefined) return cached;
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    for (let axis = 0; axis < 3; axis++) {
      const coordinate = positions[i + axis];
      min[axis] = Math.min(min[axis], coordinate);
      max[axis] = Math.max(max[axis], coordinate);
    }
  }
  const [x, y, z] = max.map((upper, axis) => upper - min[axis]);
  // Use the broadest plane once per part so facets and UV splits share one coordinate frame.
  const plane = z <= x && z <= y ? 'xy' : y <= x ? 'xz' : 'zy';
  planes.set(positions, plane);
  return plane;
}
