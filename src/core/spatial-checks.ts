import { isClosedMeshShell } from './check-mesh.ts';
import type { ConstructionGraph, Id, Vec3 } from './model.ts';
import { constructionObjects, objectTransformFunctions } from './objects.ts';
import { bounds, overlaps, surfaceTriangles, trianglesTouch } from './surface-intersections.ts';
import type { Bounds, Triangle } from './surface-intersections.ts';
import { surfaceComponents } from './surfaces.ts';
import type { SurfaceMesh } from './surfaces.ts';
import { cross, dot, magnitude, normalize, sub } from './vector.ts';

const axes = [0, 1, 2] as const;

interface PatchPlacement {
  id: Id;
  bounds: Bounds;
  vertices: readonly Vec3[];
  quads: SurfaceMesh['quads'];
}

interface Placement {
  object: Id;
  name: string;
  source?: Id;
}

interface ShellPlacement {
  label: Placement;
  point?: (p: Vec3) => Vec3;
}

interface ShellReport extends Placement {
  surface: Id;
  surfaceCount: number;
  solid: boolean;
  bounds: Bounds;
}

interface Shell {
  report: ShellReport;
  patches: PatchPlacement[];
  epsilon: number;
}

type Tree = { bounds: Bounds } & ({ triangles: Triangle[] } | { left: Tree; right: Tree });

function enclosingBounds(entries: readonly { bounds: Bounds }[]) {
  return bounds(entries.flatMap(entry => [entry.bounds.min, entry.bounds.max]));
}

function shellPlacements(graph: ConstructionGraph, meshes: ReadonlyMap<Id, SurfaceMesh>): Shell[] {
  const { objects, owners } = constructionObjects(graph);
  const placements = new Map<Id, ShellPlacement[]>();
  for (const [id, instance] of graph.instances ?? []) {
    let copies = placements.get(instance.source);
    if (!copies) placements.set(instance.source, copies = []);
    copies.push({
      label: { object: id, name: objects.get(id)!.name, source: instance.source },
      point: objectTransformFunctions([0, 0, 0], instance.transform).point,
    });
  }
  const shells: Shell[] = [];
  for (const component of surfaceComponents(graph)) {
    const surface = component[0].id;
    const object = owners.get(surface)!;
    const sourcePatches = new Map(component.map(({ id }) => [id, meshes.get(id)!]));
    const solid = isClosedMeshShell(graph, sourcePatches);
    const original: ShellPlacement = { label: { object, name: objects.get(object)!.name } };
    for (const { label, point } of [original, ...(placements.get(object) ?? [])]) {
      const patches = [...sourcePatches].map(([id, mesh]) => {
        const vertices = point ? mesh.vertices.map(point) : mesh.vertices;
        return { id, vertices, quads: mesh.quads, bounds: bounds(vertices) };
      });
      const box = enclosingBounds(patches);
      const coordinateScale = Math.max(...box.min.map(Math.abs), ...box.max.map(Math.abs));
      const epsilon = Math.max(1e-8, magnitude(sub(box.max, box.min)) * 1e-7, coordinateScale * Number.EPSILON * 16);
      shells.push({ report: { ...label, surface, surfaceCount: patches.length, solid, bounds: box }, patches, epsilon });
    }
  }
  return shells;
}

function splitTriangles(triangles: Triangle[]): Tree {
  const box = bounds(triangles.flatMap(triangle => [triangle.box.min, triangle.box.max]));
  if (triangles.length <= 12) return { bounds: box, triangles };
  const size = sub(box.max, box.min);
  const axis = axes.reduce((best, i) => size[i] > size[best] ? i : best);
  const center = ({ box }: Triangle) => box.min[axis] * 0.5 + box.max[axis] * 0.5;
  triangles.sort((a, b) => center(a) - center(b));
  const middle = triangles.length >> 1;
  return { bounds: box, left: splitTriangles(triangles.slice(0, middle)), right: splitTriangles(triangles.slice(middle)) };
}

function* query(tree: Tree, visits: (box: Bounds) => boolean): Generator<Triangle> {
  if (!visits(tree.bounds)) return;
  if ('triangles' in tree) yield* tree.triangles;
  else {
    yield* query(tree.left, visits);
    yield* query(tree.right, visits);
  }
}

function insideShell(point: Vec3, tree: Tree, triangles: readonly Triangle[], epsilon: number) {
  function rayReaches(box: Bounds) {
    return box.max[0] >= point[0] - epsilon && ([1, 2] as const).every(axis =>
      point[axis] >= box.min[axis] - epsilon && point[axis] <= box.max[axis] + epsilon);
  }
  let crossings = 0;
  for (const face of query(tree, rayReaches)) {
    if (!rayReaches(face.box)) continue;
    const planeDistance = dot(face.normal, sub(face.points[0], point));
    let ambiguous = false;
    if (Math.abs(face.normal[0]) < 1e-12) ambiguous = Math.abs(planeDistance) <= epsilon;
    else {
      const t = planeDistance / face.normal[0];
      if (t < -epsilon) continue;
      const hit: Vec3 = [point[0] + t, point[1], point[2]];
      const edgeDistance = Math.min(...face.sides.map(side => dot(side.inward, sub(hit, side.start))));
      if (edgeDistance < -epsilon) continue;
      ambiguous = t <= epsilon || edgeDistance <= epsilon;
      if (!ambiguous) crossings++;
    }
    if (!ambiguous) continue;
    // A ray along a face or through a seam has no reliable parity. Use the
    // solid-angle winding of the closed mesh for that point instead.
    let halfAngle = 0;
    for (const { points } of triangles) {
      const [a, b, c] = points.map(p => normalize(sub(p, point)));
      halfAngle += Math.atan2(dot(a, cross(b, c)), 1 + dot(a, b) + dot(b, c) + dot(c, a));
    }
    return Math.abs(halfAngle) > Math.PI;
  }
  return crossings % 2 === 1;
}

function findInternalSurfaces(shells: readonly Shell[]) {
  const solids = shells.filter(shell => shell.report.solid);
  const indexes = new Map<Shell, { tree: Tree; triangles: Triangle[] }>();
  const contained: (Placement & { surface: Id; enclosedBy: ShellReport })[] = [];
  for (const shell of shells) {
    const { object, name, source } = shell.report;
    for (const patch of shell.patches) {
      const hosts = solids.filter(host => host !== shell && axes.every(axis =>
        patch.bounds.min[axis] > host.report.bounds.min[axis] + host.epsilon &&
        patch.bounds.max[axis] < host.report.bounds.max[axis] - host.epsilon));
      if (!hosts.length) continue;
      const faces = surfaceTriangles(patch.vertices, patch.quads);
      for (const host of hosts) {
        let index = indexes.get(host);
        if (!index) {
          const triangles = host.patches.flatMap(patch => surfaceTriangles(patch.vertices, patch.quads));
          index = { tree: splitTriangles(triangles), triangles };
          indexes.set(host, index);
        }
        const { tree, triangles } = index;
        const epsilon = host.epsilon;
        const touches = faces.some(face => {
          for (const other of query(tree, box => overlaps(box, face.box, epsilon))) {
            if (trianglesTouch(face, other, epsilon)) return true;
          }
          return false;
        });
        // A connected tessellated patch cannot leave the volume once all its
        // triangles are clear of the boundary and one point is in the interior.
        if (touches || !insideShell(faces[0].points[0], tree, triangles, epsilon)) continue;
        contained.push({ object, name, ...(source ? { source } : {}), surface: patch.id, enclosedBy: host.report });
        break;
      }
    }
  }
  return contained;
}

export function inspectSpatialMesh(graph: ConstructionGraph, meshes: ReadonlyMap<Id, SurfaceMesh>,
  targets: readonly { selector: string; objects?: ReadonlySet<Id> }[], checkInternal: boolean) {
  const shells = shellPlacements(graph, meshes);
  const monolithic = targets.map(({ selector, objects }) => {
    const components = shells.filter(shell => !objects || objects.has(shell.report.object)).map(shell => shell.report);
    const issue = components.length === 0 ? 'NO_SURFACES' : components.length > 1 ? 'MULTIPLE_SHELLS' :
      components[0].solid ? undefined : 'OPEN_OR_INVALID_SHELL';
    return { selector, ok: !issue, componentCount: components.length, components, ...(issue ? { issue } : {}) };
  });
  return { ...(monolithic.length ? { monolithic } : {}), ...(checkInternal ? { internalSurfaces: findInternalSurfaces(shells) } : {}) };
}
