import type { Vec3 } from '../core/model.ts';
import { cross, dot, magnitude, normalize, sub } from '../core/vector.ts';

const axes = [0, 1, 2] as const;

export function geometryTriangle(a: Vec3, b: Vec3, c: Vec3) {
  const ab = sub(b, a), ac = sub(c, a), signedArea = cross(ab, ac);
  const doubleArea = magnitude(signedArea);
  const normal = doubleArea > 0 ? normalize(signedArea) : [0, 0, 0] as const;
  const min: Vec3 = [Math.min(a[0], b[0], c[0]), Math.min(a[1], b[1], c[1]), Math.min(a[2], b[2], c[2])];
  const max: Vec3 = [Math.max(a[0], b[0], c[0]), Math.max(a[1], b[1], c[1]), Math.max(a[2], b[2], c[2])];
  return { a, b, c, ab, ac, normal, doubleArea, min, max };
}

export type AoTriangle = ReturnType<typeof geometryTriangle>;
type Tree = { min: Vec3; max: Vec3 } & ({ faces: AoTriangle[] } | { left: Tree; right: Tree });
type Ray = { origin: Vec3; direction: Vec3; inverse: Vec3 };

function tree(faces: AoTriangle[]): Tree {
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const face of faces) for (const axis of axes) {
    min[axis] = Math.min(min[axis], face.min[axis]);
    max[axis] = Math.max(max[axis], face.max[axis]);
  }
  if (faces.length <= 8) return { min, max, faces };
  const size = sub(max, min);
  const axis = axes.reduce((best, i) => size[i] > size[best] ? i : best);
  faces.sort((a, b) => a.min[axis] - b.min[axis] + (a.max[axis] - b.max[axis]));
  const center = faces.length >> 1;
  return { min, max, left: tree(faces.slice(0, center)), right: tree(faces.slice(center)) };
}

function reaches(ray: Ray, box: Tree, closest: number) {
  let near = 0, far = closest;
  for (const axis of axes) {
    const lo = box.min[axis] - ray.origin[axis], hi = box.max[axis] - ray.origin[axis];
    if (Math.abs(ray.direction[axis]) < 1e-15) {
      if (lo > 0 || hi < 0) return false;
      continue;
    }
    const a = lo * ray.inverse[axis], b = hi * ray.inverse[axis];
    near = Math.max(near, Math.min(a, b));
    far = Math.min(far, Math.max(a, b));
    if (far < near) return false;
  }
  return true;
}

function distance({ origin, direction }: Ray, face: AoTriangle, closest: number, bias: number) {
  const [dx, dy, dz] = direction, [e1x, e1y, e1z] = face.ab, [e2x, e2y, e2z] = face.ac;
  const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x;
  const determinant = e1x * px + e1y * py + e1z * pz;
  if (Math.abs(determinant) < face.doubleArea * 1e-10) return closest;
  const inverse = 1 / determinant;
  const tx = origin[0] - face.a[0], ty = origin[1] - face.a[1], tz = origin[2] - face.a[2];
  const u = (tx * px + ty * py + tz * pz) * inverse;
  if (u < 0 || u > 1) return closest;
  const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x;
  const v = (dx * qx + dy * qy + dz * qz) * inverse;
  if (v < 0 || u + v > 1) return closest;
  const length = (e2x * qx + e2y * qy + e2z * qz) * inverse;
  return length > bias && length < closest ? length : closest;
}

function nearest(ray: Ray, node: Tree, closest: number, source: AoTriangle, bias: number): number {
  if (!reaches(ray, node, closest)) return closest;
  if ('left' in node) return nearest(ray, node.right, nearest(ray, node.left, closest, source, bias), source, bias);
  for (const face of node.faces) if (face !== source) closest = distance(ray, face, closest, bias);
  return closest;
}

export function ambientOcclusion(faces: readonly AoTriangle[], radius: number, samples: number, bias: number) {
  if (!faces.length) return () => 1;
  const index = tree([...faces]);
  const directions = Array.from({ length: samples }, (_, i): Vec3 => {
    const area = (i + 0.5) / samples;
    const phi = i * Math.PI * (3 - Math.sqrt(5));
    return [Math.cos(phi) * Math.sqrt(area), Math.sin(phi) * Math.sqrt(area), Math.sqrt(1 - area)];
  });
  const direction: [number, number, number] = [0, 0, 0], inverse: [number, number, number] = [0, 0, 0];
  return (point: Vec3, normal: Vec3, face: AoTriangle) => {
    const tangent = normalize(cross(Math.abs(normal[2]) > 0.9 ? [0, 1, 0] : [0, 0, 1], normal));
    const bitangent = cross(normal, tangent);
    const origin: Vec3 = [point[0] + bias * face.normal[0], point[1] + bias * face.normal[1], point[2] + bias * face.normal[2]];
    const ray: Ray = { origin, direction, inverse };
    let occluded = 0, count = 0;
    for (const [x, y, z] of directions) {
      for (const i of axes) {
        direction[i] = x * tangent[i] + y * bitangent[i] + z * normal[i];
        inverse[i] = 1 / direction[i];
      }
      if (dot(direction, face.normal) <= 0) continue;
      const hit = nearest(ray, index, radius, face, bias);
      const falloff = 1 - hit / radius;
      occluded += falloff * (2 - falloff);
      count++;
    }
    return count ? 1 - occluded / count : 1;
  };
}
