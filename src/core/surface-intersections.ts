import { interpolate } from './curves.ts';
import type { ConstructionGraph, Id, Vec3 } from './model.ts';
import type { SurfaceMesh } from './surfaces.ts';
import { cross, dot, magnitude, normalize, sub } from './vector.ts';

const axes = [0, 1, 2] as const;
type Segment = readonly [Vec3, Vec3];
type Bounds = { min: Vec3; max: Vec3 };
type Corners = readonly [Vec3, Vec3, Vec3];

function bounds(points: readonly Vec3[]): Bounds {
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const point of points) for (const i of axes) {
    min[i] = Math.min(min[i], point[i]);
    max[i] = Math.max(max[i], point[i]);
  }
  return { min, max };
}

function overlaps(a: Bounds, b: Bounds, epsilon: number) {
  return axes.every(i => a.min[i] <= b.max[i] + epsilon && b.min[i] <= a.max[i] + epsilon);
}

function triangle(points: Corners) {
  const normal = normalize(cross(sub(points[1], points[0]), sub(points[2], points[0])));
  const sides = points.map((start, i) => {
    const end = points[(i + 1) % 3];
    return { start, end, inward: normalize(cross(normal, sub(end, start))) };
  });
  return { points, normal, sides, box: bounds(points) };
}

type Triangle = ReturnType<typeof triangle>;

function clampRatio(value: number) { return Math.max(0, Math.min(1, value)); }

function edgeContacts(start: Vec3, end: Vec3, face: Triangle, epsilon: number): Vec3[] {
  const distance = (point: Vec3) => dot(face.normal, sub(point, face.points[0]));
  const a = distance(start), b = distance(end);
  if (a > epsilon && b > epsilon || a < -epsilon && b < -epsilon) return [];

  if (Math.abs(a) > epsilon || Math.abs(b) > epsilon) {
    const point = interpolate(start, end, clampRatio(a / (a - b)));
    return face.sides.every(side => dot(side.inward, sub(point, side.start)) >= -epsilon) ? [point] : [];
  }

  // Clip a coplanar segment against the three inward half-planes of the triangle.
  let lower = 0, upper = 1;
  for (const { start: side, inward } of face.sides) {
    const from = dot(inward, sub(start, side)), to = dot(inward, sub(end, side));
    if (from < -epsilon && to < -epsilon) return [];
    if (from < -epsilon) lower = Math.max(lower, clampRatio(from / (from - to)));
    if (to < -epsilon) upper = Math.min(upper, clampRatio(from / (from - to)));
    if (upper < lower) return [];
  }
  return [interpolate(start, end, lower), interpolate(start, end, upper)];
}

function segmentDistance(point: Vec3, [start, end]: Segment) {
  const along = sub(end, start);
  const t = clampRatio(dot(sub(point, start), along) / dot(along, along));
  return magnitude(sub(point, interpolate(start, end, t)));
}

function crosses(a: Triangle, b: Triangle, permitted: (point: Vec3) => boolean, epsilon: number) {
  if (!overlaps(a.box, b.box, epsilon)) return false;
  const contacts = a.sides.flatMap(side => edgeContacts(side.start, side.end, b, epsilon))
    .concat(b.sides.flatMap(side => edgeContacts(side.start, side.end, a, epsilon)));
  if (contacts.some(point => !permitted(point))) return true;
  // The intersection of two triangles is convex. Its interior must also stay on an authorized seam.
  return contacts.some((point, i) => contacts.slice(0, i).some(other => !permitted(interpolate(other, point, 0.5))));
}

export function intersectingSurfaces(graph: ConstructionGraph, meshes: ReadonlyMap<Id, SurfaceMesh>, epsilon: number): string[] {
  if (meshes.size < 2) return [];
  const entries = [...meshes].map(([id, mesh]) => {
    const vertexIds = new Set<Id>();
    for (const edgeId of mesh.boundarySamples.keys()) {
      const edge = graph.edges.get(edgeId)!;
      vertexIds.add(edge.startVertexId);
      vertexIds.add(edge.endVertexId);
    }
    const triangles = mesh.quads.flatMap(([a, b, c, d]) => [
      triangle([mesh.vertices[a], mesh.vertices[b], mesh.vertices[c]]),
      triangle([mesh.vertices[a], mesh.vertices[c], mesh.vertices[d]]),
    ]);
    return { id, mesh, vertexIds, triangles, box: bounds(mesh.vertices) };
  });
  const errors: string[] = [];
  for (const [i, a] of entries.entries()) for (const b of entries.slice(i + 1)) {
    if (!overlaps(a.box, b.box, epsilon)) continue;
    const sharedPoints = [...a.vertexIds].filter(id => b.vertexIds.has(id)).map(id => graph.vertices.get(id)!.position);
    const sharedSegments: Segment[] = [];
    for (const [id, samples] of a.mesh.boundarySamples) {
      if (b.mesh.boundarySamples.has(id)) samples.slice(1).forEach((point, k) => sharedSegments.push([samples[k], point]));
    }
    const permitted = (point: Vec3) => sharedPoints.some(vertex => magnitude(sub(point, vertex)) <= epsilon)
      || sharedSegments.some(segment => segmentDistance(point, segment) <= epsilon);
    if (a.triangles.some(first => b.triangles.some(second => crosses(first, second, permitted, epsilon)))) {
      errors.push(`Surfaces ${a.id} and ${b.id} intersect outside their shared boundary. Adjust the contour, bulge, or direction guides.`);
    }
  }
  return errors;
}
