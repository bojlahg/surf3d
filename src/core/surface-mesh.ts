import { interpolate } from './curves.ts';
import type { Quad, Refinement, SurfaceTopology, Vec3 } from './model.ts';
import { centroid, minimalQuads, radialCenter } from './surface-topology.ts';
import { add, dot, magnitude, scale, sub } from './vector.ts';

export interface PatchSide {
  at: (t: number) => Vec3;
  points: readonly Vec3[];
  outline: readonly Vec3[];
}

type Curve = PatchSide['at'];
type Patch = (u: number, v: number) => Vec3;
type GuideCorrection = (t: number, weight: number) => Vec3;
interface QuadMesh { vertices: Vec3[]; quads: Quad[] }

export function preserveBulgeBoundary(base: QuadMesh, displaced: QuadMesh): QuadMesh {
  const vertices = displaced.vertices;
  const stride = vertices.length;
  const edgeKey = (a: number, b: number) => Math.min(a, b) * stride + Math.max(a, b);
  const rim = new Set<number>();
  for (const quad of base.quads) {
    quad.forEach((a, i) => {
      const key = edgeKey(a, quad[(i + 1) % 4]);
      if (!rim.delete(key)) rim.add(key);
    });
  }

  const quads: Quad[] = [];
  for (const quad of base.quads) {
    const exterior = quad.map((a, i) => rim.has(edgeKey(a, quad[(i + 1) % 4])));
    if (!exterior.some(Boolean)) {
      quads.push(quad);
      continue;
    }
    const [a, , c] = quad;
    const flatCenter = interpolate(base.vertices[a], base.vertices[c], 0.5);
    const bulgedCenter = interpolate(vertices[a], vertices[c], 0.5);
    // Inset towards the triangulation diagonal so each rim quad retains its original triangle's plane.
    const [e, f, g, h] = quad.map((index, i) => {
      const keepSlope = exterior[i] || exterior[(i + 3) % 4];
      const point = keepSlope ? interpolate(base.vertices[index], flatCenter, 0.28)
        : interpolate(vertices[index], bulgedCenter, 0.28);
      return vertices.push(point) - 1;
    });
    const inner = [e, f, g, h];
    quad.forEach((from, i) => {
      const j = (i + 1) % 4;
      quads.push([from, quad[j], inner[j], inner[i]]);
    });
    quads.push([e, f, g, h]);
  }
  return { vertices, quads };
}

function coons(sides: readonly Curve[]): Patch {
  const [a, b, c, d] = sides.map(at => at(0));
  return (u, v) => {
    const blendU = interpolate(sides[3](1 - v), sides[1](v), u);
    const blendV = interpolate(sides[0](u), sides[2](1 - u), v);
    return sub(add(blendU, blendV), interpolate(interpolate(a, b, u), interpolate(d, c, u), v));
  };
}

function automaticOffset(patch: Patch, side: number, t: number) {
  const h = 1e-4;
  const [u, v] = side === 0 ? [t, 0] : side === 1 ? [1, t] : side === 2 ? [1 - t, 1] : [0, 1 - t];
  const inside = side === 0 ? patch(u, h) : side === 1 ? patch(1 - h, v) : side === 2 ? patch(u, 1 - h) : patch(h, v);
  return scale(sub(inside, patch(u, v)), 0.25 / h);
}

function emitGrid(quads: Quad[], n: number, indexAt: (i: number, j: number) => number) {
  const rows = Array.from({ length: n + 1 }, (_, j) => Array.from({ length: n + 1 }, (_, i) => indexAt(i, j)));
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) quads.push([rows[j][i], rows[j][i + 1], rows[j + 1][i + 1], rows[j + 1][i]]);
  }
}

function boundaryIndex(i: number, j: number, n: number): readonly [number, number] | undefined {
  if (j === 0) return [0, i];
  if (i === n) return [1, j];
  if (j === n) return [2, n - i];
  if (i === 0) return [3, n - j];
}

function guideInfluence(t: number, inward: number) {
  // Hermite inward weight, scaled for a handle that displays one quarter of the derivative.
  return 16 * t * (1 - t) * inward * (1 - inward) ** 2;
}

export function bulgeFalloff(t: number) {
  return 16 * (t * (1 - t)) ** 2;
}

export function distanceBulgeFalloff(distance: number, reference: number) {
  const ratio = Math.min(1, distance / reference);
  return ratio * ratio * (3 - 2 * ratio);
}

function gridPatch(sides: readonly PatchSide[], n: number, normal: Vec3) {
  const patch = coons(sides.map(side => side.at));
  return {
    automatic: (side: number, t: number) => automaticOffset(patch, side, t),
    hasInterior: true,
    poleValence: undefined,
    warning: undefined,
    minimalPartition: undefined,
    mesh(corrections: readonly GuideCorrection[], bulge: number) {
      const vertices: Vec3[] = [];
      const quads: Quad[] = [];
      emitGrid(quads, n, (i, j) => {
        const boundary = boundaryIndex(i, j, n);
        const u = i / n, v = j / n;
        let point: Vec3;
        if (boundary) {
          const [side, k] = boundary;
          point = sides[side].points[k];
        } else {
          point = patch(u, v);
          const locations = [[u, v], [v, 1 - u], [1 - u, 1 - v], [1 - v, u]];
          for (const [side, [t, inward]] of locations.entries()) {
            point = add(point, corrections[side](t, guideInfluence(t, inward)));
          }
          point = add(point, scale(normal, bulge * bulgeFalloff(u) * bulgeFalloff(v)));
        }
        return vertices.push(point) - 1;
      });
      return { vertices, quads };
    },
  };
}

function distanceToSide(point: Vec3, line: readonly Vec3[], normal: Vec3) {
  let best = { t: 0, distance: Infinity };
  for (let i = 0; i + 1 < line.length; i++) {
    const relative = sub(point, line[i]);
    const edge = sub(line[i + 1], line[i]);
    const along = sub(edge, scale(normal, dot(edge, normal)));
    const length2 = dot(along, along);
    if (!length2) continue;
    const start = sub(relative, scale(normal, dot(relative, normal)));
    const u = Math.max(0, Math.min(1, dot(start, along) / length2));
    const distance = magnitude(sub(start, scale(along, u)));
    if (distance < best.distance) best = { t: (i + u) / (line.length - 1), distance };
  }
  return best;
}

function interiorDistance(distances: readonly number[]) {
  return 1 / Math.sqrt(distances.reduce((sum, distance) => sum + 1 / distance ** 2, 0));
}

function polygonPatch(sides: readonly PatchSide[], topology: 'radial' | 'minimal', n: number, outline: readonly Vec3[], normal: Vec3, span: number, epsilon: number, previous?: readonly Quad[] | null) {
  const perimeter = sides.flatMap(side => [side.points[0], side.points[n]]);
  const count = perimeter.length;
  const minimum = topology === 'minimal' && previous !== null ? minimalQuads(perimeter, normal, epsilon, previous) : undefined;
  const triangularFallback = topology === 'minimal' && !minimum && sides.length === 3;
  const radial = topology === 'radial' || triangularFallback;
  if (!radial && !minimum) {
    const alternative = sides.length === 4 ? 'Radial or Grid' : 'Radial';
    throw new Error(`Minimal cannot use the shared boundary samples without poor quad angles or crossings. Choose ${alternative}.`);
  }
  const center = radial ? radialCenter(sides.map(side => side.points[0]), outline, normal, span, epsilon) : undefined;
  const points = center ? [...perimeter, center] : perimeter;
  const faces: readonly Quad[] = radial
    ? sides.map((_, side) => [2 * side, 2 * side + 1, count, (2 * side + count - 1) % count])
    : minimum!;
  const uses = new Map<number, { patch: Patch; side: number }>();
  const isOuter = (a: number, b: number) => a < count && (a + 1) % count === b;
  const outerPoint = (a: number, t: number) => sides[Math.floor(a / 2)].at((a % 2 + t) / 2);
  const layouts = faces.map(face => {
    const patch = coons(face.map((a, i) => {
      const b = face[(i + 1) % 4];
      return isOuter(a, b) ? t => outerPoint(a, t) : t => interpolate(points[a], points[b], t);
    }));
    face.forEach((a, i) => {
      if (isOuter(a, face[(i + 1) % 4])) uses.set(a, { patch, side: i });
    });
    return { face, patch };
  });
  const locations = (point: Vec3) => sides.map(side => distanceToSide(point, side.outline, normal));
  const referenceDistance = Math.max(epsilon, ...[...(center ? [center] : []), ...faces.map(face => centroid(face.map(i => points[i])))].map(
    point => interiorDistance(locations(point).map(entry => entry.distance)),
  ));

  return {
    automatic(side: number, t: number) {
      const half = t > 0.5 ? 1 : 0;
      const use = uses.get(2 * side + half)!;
      return automaticOffset(use.patch, use.side, 2 * t - half);
    },
    hasInterior: radial || n > 1,
    poleValence: radial ? sides.length : undefined,
    warning: triangularFallback ? 'This Minimal layout uses three base quads with an interior pole to preserve the shared boundary samples.' : undefined,
    minimalPartition: triangularFallback ? null : minimum,
    mesh(corrections: readonly GuideCorrection[], bulge: number) {
      function displace(base: Vec3) {
        const nearby = locations(base);
        const distances = nearby.map(entry => entry.distance);
        let point = base;
        for (const [side, { t, distance }] of nearby.entries()) {
          const other = Math.min(...distances.filter((_, i) => i !== side));
          const width = distance + other;
          if (width > epsilon) point = add(point, corrections[side](t, guideInfluence(t, distance / width)));
        }
        // Distance to any boundary enters quadratically, preserving its cross-boundary derivative.
        const height = bulge * distanceBulgeFalloff(interiorDistance(distances), referenceDistance);
        return add(point, scale(normal, height));
      }

      const vertices = points.map((point, i) => i < count ? point : displace(point));
      const quads: Quad[] = [];
      const seamIndices = new Map<string, number>();
      for (const { face, patch } of layouts) {
        emitGrid(quads, n, (i, j) => {
          const boundary = boundaryIndex(i, j, n);
          if (!boundary) return vertices.push(displace(patch(i / n, j / n))) - 1;
          const [side, step] = boundary;
          const a = face[side], b = face[(side + 1) % 4];
          if (step === 0) return a;
          if (step === n) return b;
          const key = a < b ? `${a}:${b}:${step}` : `${b}:${a}:${n - step}`;
          let index = seamIndices.get(key);
          if (index === undefined) {
            const base = isOuter(a, b) ? sides[Math.floor(a / 2)].points[(a % 2) * n + step]
              : displace(interpolate(points[a], points[b], step / n));
            index = vertices.push(base) - 1;
            seamIndices.set(key, index);
          }
          return index;
        });
      }
      return { vertices, quads };
    },
  };
}

export function buildPatchMesh(sides: readonly PatchSide[], topology: SurfaceTopology, refinement: Refinement, outline: readonly Vec3[], normal: Vec3, span: number, epsilon: number, previous?: readonly Quad[] | null) {
  const multiplier = 1 << refinement;
  return topology === 'grid' ? gridPatch(sides, 2 * multiplier, normal)
    : polygonPatch(sides, topology, multiplier, outline, normal, span, epsilon, previous);
}
