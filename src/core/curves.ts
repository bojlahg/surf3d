import type { Vec3 } from './model.ts';

export type CurvePoints = readonly [Vec3, Vec3] | readonly [Vec3, Vec3, Vec3, Vec3];

export function interpolate(a: Vec3, b: Vec3, t: number): Vec3 {
  const u = 1 - t;
  return [u * a[0] + t * b[0], u * a[1] + t * b[1], u * a[2] + t * b[2]];
}

export function evaluateCurve(points: CurvePoints, t: number): Vec3 {
  if (points.length === 2) return interpolate(points[0], points[1], t);
  const a = interpolate(points[0], points[1], t);
  const b = interpolate(points[1], points[2], t);
  const c = interpolate(points[2], points[3], t);
  return interpolate(interpolate(a, b, t), interpolate(b, c, t), t);
}

export function sampleCurve(points: CurvePoints): readonly Vec3[] {
  if (points.length === 2) return points;
  return Array.from({ length: 33 }, (_, i) => evaluateCurve(points, i / 32));
}

export function curveLength(points: CurvePoints): number {
  const samples = sampleCurve(points);
  let length = 0;
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1];
    const b = samples[i];
    length += Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  }
  return length;
}
