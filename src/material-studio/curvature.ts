import type { Vec3 } from '../core/model.ts';
import type { Bounds } from '../core/surface-intersections.ts';
import { cross, dot, magnitude, scale, sub } from '../core/vector.ts';
import type { AoTriangle } from './ao-rays.ts';
import { buildBoundsTree } from './bounds-tree.ts';
import type { BoundsTree } from './bounds-tree.ts';

const axes = [0, 1, 2] as const;
const radiusFraction = 0.038;
type MutableBounds = { min: [number, number, number]; max: [number, number, number] };
type Side = { face: number; start: number; end: number; a: Vec3; b: Vec3 };
type Hinge = Bounds & { start: Vec3; direction: Vec3; length: number; strength: number };

function emptyBounds(): MutableBounds {
  return { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
}

function extend(box: MutableBounds, item: Bounds) {
  for (const axis of axes) {
    box.min[axis] = Math.min(box.min[axis], item.min[axis]);
    box.max[axis] = Math.max(box.max[axis], item.max[axis]);
  }
}

function kernelIntegral(s: number, radial: number) {
  const square = s * s;
  return s * (radial * radial - (2 / 3) * radial * square + (1 / 5) * square * square);
}

function contribution(hinge: Hinge, x: number, y: number, z: number, inverse: number) {
  const [a, b, c] = hinge.start, [dx, dy, dz] = hinge.direction;
  const px = (x - a) * inverse, py = (y - b) * inverse, pz = (z - c) * inverse;
  const along = px * dx + py * dy + pz * dz;
  const ex = px - along * dx, ey = py - along * dy, ez = pz - along * dz;
  const radial = 1 - (ex * ex + ey * ey + ez * ez);
  if (radial <= 0) return 0;
  const reach = Math.sqrt(radial);
  const lower = Math.max(-reach, -along), upper = Math.min(reach, hinge.length * inverse - along);
  if (upper <= lower) return 0;
  // Integrate the compact radial kernel over edge length so splitting an edge preserves its contribution.
  return hinge.strength * (kernelIntegral(upper, radial) - kernelIntegral(lower, radial));
}

function evaluate(tree: BoundsTree<Hinge>, x: number, y: number, z: number, radius2: number, inverse: number): number {
  const dx = Math.max(tree.min[0] - x, x - tree.max[0], 0);
  const dy = Math.max(tree.min[1] - y, y - tree.max[1], 0);
  const dz = Math.max(tree.min[2] - z, z - tree.max[2], 0);
  if (dx * dx + dy * dy + dz * dz >= radius2) return 0;
  if ('left' in tree) return evaluate(tree.left, x, y, z, radius2, inverse) + evaluate(tree.right, x, y, z, radius2, inverse);
  let value = 0;
  for (const hinge of tree.items) value += contribution(hinge, x, y, z, inverse);
  return value;
}

type Sample = (x: number, y: number, z: number) => number;

export function createCurvatureField(faces: readonly AoTriangle[]) {
  const extent = emptyBounds();
  for (const face of faces) extend(extent, face);
  const epsilon = Math.max(magnitude(sub(extent.max, extent.min)) * radiusFraction * 2e-5, 1e-12);
  const vertices = new Map<string, number>(), edges = new Map<string, Side[]>();
  const parents = Int32Array.from(faces, (_, index) => index);
  const ranks = new Uint8Array(faces.length);

  function component(face: number) {
    while (parents[face] !== face) {
      parents[face] = parents[parents[face]];
      face = parents[face];
    }
    return face;
  }

  for (const [face, { a, b, c }] of faces.entries()) {
    const points = [a, b, c];
    const ids = points.map(point => {
      const key = point.map((value, axis) => Math.round((value - extent.min[axis]) / epsilon)).join(',');
      let id = vertices.get(key);
      if (id === undefined) { id = vertices.size; vertices.set(key, id); }
      return id;
    });
    for (let side = 0; side < 3; side++) {
      const next = (side + 1) % 3, start = ids[side], end = ids[next];
      if (start === end) continue;
      const key = start < end ? `${start}:${end}` : `${end}:${start}`;
      const entry = { face, start, end, a: points[side], b: points[next] };
      const sides = edges.get(key);
      if (sides) sides.push(entry);
      else edges.set(key, [entry]);
    }
  }

  const hinges: { face: number; hinge: Hinge }[] = [];
  for (const sides of edges.values()) {
    if (sides.length !== 2 || sides[0].start !== sides[1].end) continue;
    const [first, second] = sides;
    let root = component(first.face), other = component(second.face);
    if (root !== other) {
      if (ranks[root] < ranks[other]) [root, other] = [other, root];
      parents[other] = root;
      if (ranks[root] === ranks[other]) ranks[root]++;
    }
    const { a, b } = first, delta = sub(b, a), length = magnitude(delta);
    const direction = scale(delta, 1 / length);
    const left = faces[first.face].normal, right = faces[second.face].normal;
    const angle = Math.atan2(dot(cross(left, right), direction), dot(left, right));
    if (Math.abs(angle) < 1e-5) continue;
    const min: Vec3 = [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.min(a[2], b[2])];
    const max: Vec3 = [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.max(a[2], b[2])];
    // A full straight right angle maps to one at its center.
    hinges.push({ face: first.face, hinge: { min, max, start: a, direction, length, strength: angle * (2 / Math.PI) * (15 / 16) } });
  }

  const components = new Map<number, { edges: Hinge[]; extent: MutableBounds }>();
  for (const { face, hinge } of hinges) {
    const id = component(face);
    let entry = components.get(id);
    if (!entry) { entry = { edges: [], extent: emptyBounds() }; components.set(id, entry); }
    entry.edges.push(hinge);
  }
  for (const [index, face] of faces.entries()) {
    const entry = components.get(component(index));
    if (entry) extend(entry.extent, face);
  }

  const samplers = new Map<number, Sample>();
  for (const [id, { edges, extent }] of components) {
    const radius = Math.max(magnitude(sub(extent.max, extent.min)) * radiusFraction, 1e-10);
    const radius2 = radius * radius, inverse = 1 / radius, tree = buildBoundsTree(edges);
    samplers.set(id, (x, y, z) => evaluate(tree, x, y, z, radius2, inverse));
  }
  const perFace = new Map(faces.map((face, index) => [face, samplers.get(component(index))]));
  return (face: AoTriangle) => perFace.get(face);
}
