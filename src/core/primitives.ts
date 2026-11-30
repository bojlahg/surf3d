import type { Vec3 } from './model.ts';

export type PrimitiveShape =
  | { kind: 'circle'; radius: number; segments: number }
  | { kind: 'ellipse'; width: number; height: number; segments: number }
  | { kind: 'rectangle'; width: number; height: number }
  | { kind: 'polygon'; radius: number; sides: number }
  | { kind: 'star'; radius: number; innerRatio: number; points: number };

export interface PrimitivePlacement {
  shape: PrimitiveShape;
  center: Vec3;
  normalAxis: 0 | 1 | 2;
  angleDegrees: number;
}

interface PrimitiveSide {
  start: Vec3;
  controls?: readonly [Vec3, Vec3];
}

function dimension(value: number) {
  if (!Number.isFinite(value) || value <= 0) throw new Error('Enter positive, finite primitive dimensions.');
  return value;
}

function sideCount(value: number, maximum: number) {
  if (!Number.isInteger(value) || value < 3 || value > maximum) throw new Error(`Enter a whole number from 3 to ${maximum}.`);
  return value;
}

export function primitiveContour({ shape, center, normalAxis, angleDegrees }: PrimitivePlacement): PrimitiveSide[] {
  if (!center.every(Number.isFinite) || !Number.isFinite(angleDegrees)) throw new Error('Enter a finite center and angle.');
  const [uAxis, vAxis] = ([[1, 2], [0, 2], [0, 1]] as const)[normalAxis];
  const angle = (angleDegrees % 360) * Math.PI / 180;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const place = (u: number, v: number): Vec3 => {
    const point: [number, number, number] = [...center];
    point[uAxis] += u * cos - v * sin;
    point[vAxis] += u * sin + v * cos;
    if (!point.every(value => Number.isFinite(Math.fround(value)))) throw new Error('The primitive exceeds the displayable coordinate range.');
    return point;
  };

  if (shape.kind === 'rectangle') {
    const u = dimension(shape.width) / 2, v = dimension(shape.height) / 2;
    return [[-u, -v], [u, -v], [u, v], [-u, v]].map(([x, y]) => ({ start: place(x, y) }));
  }
  if (shape.kind === 'circle' || shape.kind === 'ellipse') {
    const count = sideCount(shape.segments, 128);
    const u = shape.kind === 'circle' ? dimension(shape.radius) : dimension(shape.width) / 2;
    const v = shape.kind === 'circle' ? u : dimension(shape.height) / 2;
    const step = 2 * Math.PI / count;
    // Cubic arc handles are tangent to the ellipse at both endpoints.
    const handle = 4 / 3 * Math.tan(step / 4);
    return Array.from({ length: count }, (_, i) => {
      const a = i * step, b = ((i + 1) % count) * step;
      return {
        start: place(u * Math.cos(a), v * Math.sin(a)),
        controls: [
          place(u * (Math.cos(a) - handle * Math.sin(a)), v * (Math.sin(a) + handle * Math.cos(a))),
          place(u * (Math.cos(b) + handle * Math.sin(b)), v * (Math.sin(b) - handle * Math.cos(b))),
        ],
      };
    });
  }

  const radius = dimension(shape.radius);
  const count = shape.kind === 'star' ? 2 * sideCount(shape.points, 64) : sideCount(shape.sides, 128);
  if (shape.kind === 'star' && !(shape.innerRatio > 0 && shape.innerRatio < 1)) {
    throw new Error('Enter an inner radius between 0 and 100 percent.');
  }
  return Array.from({ length: count }, (_, i) => {
    const angle = 2 * Math.PI * i / count;
    const r = shape.kind === 'star' && i % 2 === 1 ? radius * shape.innerRatio : radius;
    return { start: place(r * Math.cos(angle), r * Math.sin(angle)) };
  });
}
