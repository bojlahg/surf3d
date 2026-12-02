import type { ConstructionGraph, Id, Vec3 } from './model.ts';
import { constructionObjects } from './objects.ts';
import { assembleMesh } from './assembled-mesh.ts';
import type { AssembledMesh } from './assembled-mesh.ts';
import { generateSurfaceMeshes, surfaceAdjacency } from './surfaces.ts';
import type { SurfaceMesh } from './surfaces.ts';
import { cross, dot, magnitude, sub } from './vector.ts';

export interface MeshIssue {
  readonly code: 'OPEN_LOOP' | 'OPEN_BOUNDARY' | 'INCONSISTENT_WINDING' | 'NON_MANIFOLD_EDGE' | 'NON_MANIFOLD_VERTEX' |
    'DEGENERATE_FACE' | 'UNSTITCHED_MESH' | 'NONPOSITIVE_VOLUME' | 'NO_SURFACES';
  readonly message: string;
  readonly entities: readonly Id[];
}

interface EdgeUse { from: number; to: number; face: number }

function checkObject(mesh: AssembledMesh, faces: readonly AssembledMesh['faces'][number][], meshIssues: MeshIssue[], expectedBoundaryEdges: number) {
  const edgeUses = new Map<string, EdgeUse[]>();
  const vertexFaces = new Map<number, Map<number, number[]>>();
  const degenerate = new Set<Id>();
  let open = 0;
  let volume = 0;
  let shells = 0;
  const root = mesh.positions[faces[0].quad[0]];
  const volumes: number[] = [];

  function triangle(a: Vec3, b: Vec3, c: Vec3, id: Id) {
    const ab = sub(b, a), ac = sub(c, a);
    if (magnitude(cross(ab, ac)) <= Math.max(dot(ab, ab), dot(ac, ac)) * 1e-12) degenerate.add(id);
    return dot(sub(a, root), cross(sub(b, root), sub(c, root))) / 6;
  }
  for (const [face, { quad, surface }] of faces.entries()) {
    const [a, b, c, d] = quad.map(index => mesh.positions[index]);
    volumes.push(triangle(a, b, c, surface) + triangle(a, c, d, surface));
    for (const [i, from] of quad.entries()) {
      const to = quad[(i + 1) % quad.length];
      const key = from < to ? `${from}:${to}` : `${to}:${from}`;
      if (!edgeUses.has(key)) edgeUses.set(key, []);
      edgeUses.get(key)!.push({ from, to, face });
      if (!vertexFaces.has(from)) vertexFaces.set(from, new Map());
      vertexFaces.get(from)!.set(face, []);
    }
  }
  if (degenerate.size) meshIssues.push({ code: 'DEGENERATE_FACE', message: 'The generated mesh contains degenerate triangles.', entities: [...degenerate] });
  const neighbors = faces.map(() => [] as number[]);
  const opened: EdgeUse[] = [];
  const badEdges = new Map<MeshIssue['code'], Set<Id>>();
  const record = (code: MeshIssue['code'], uses: EdgeUse[]) => {
    const ids = badEdges.get(code) ?? new Set<Id>();
    for (const { face, from, to } of uses) {
      ids.add(faces[face].surface);
      for (const id of [mesh.entities[from], mesh.entities[to]]) if (id) ids.add(id);
    }
    badEdges.set(code, ids);
  };
  for (const uses of edgeUses.values()) {
    if (uses.length === 1) { open++; opened.push(uses[0]); }
    if (uses.length > 2) record('NON_MANIFOLD_EDGE', uses);
    if (uses.length === 2 && uses[0].from === uses[1].from) record('INCONSISTENT_WINDING', uses);
    const [first, ...others] = uses;
    for (const other of others) {
      neighbors[first.face].push(other.face);
      neighbors[other.face].push(first.face);
      for (const index of [first.from, first.to]) {
        const incident = vertexFaces.get(index)!;
        incident.get(first.face)!.push(other.face);
        incident.get(other.face)!.push(first.face);
      }
    }
  }
  if (open !== expectedBoundaryEdges) {
    record('UNSTITCHED_MESH', opened);
    if (!opened.length) badEdges.get('UNSTITCHED_MESH')!.add(faces[0].surface);
  }
  for (const [code, entities] of badEdges) {
    const messages = { UNSTITCHED_MESH: 'The generated mesh boundary does not match the authored boundary.',
      NON_MANIFOLD_EDGE: 'A mesh edge belongs to more than two faces.', INCONSISTENT_WINDING: 'Adjacent faces use a shared edge in the same direction.' };
    meshIssues.push({ code, message: messages[code as keyof typeof messages], entities: [...entities] });
  }
  const badVertices = new Set<Id>();
  for (const [index, incident] of vertexFaces) {
    const first = incident.keys().next().value!;
    const reachable = new Set([first]);
    for (const face of reachable) for (const neighbor of incident.get(face)!) reachable.add(neighbor);
    if (reachable.size !== incident.size) badVertices.add(mesh.entities[index] ?? faces[first].surface);
  }
  if (badVertices.size) meshIssues.push({ code: 'NON_MANIFOLD_VERTEX', message: 'One or more vertices join separate face fans.', entities: [...badVertices] });

  const seen = new Set<number>();
  for (const [i] of faces.entries()) {
    if (seen.has(i)) continue;
    shells++;
    const shell = new Set([i]);
    let signed = 0;
    for (const index of shell) {
      seen.add(index);
      signed += volumes[index];
      for (const neighbor of neighbors[index]) shell.add(neighbor);
    }
    volume += signed;
    if (!open && !badEdges.size && !(signed > 0)) {
      meshIssues.push({ code: 'NONPOSITIVE_VOLUME', message: 'A closed shell has zero or negative signed volume. Check its normal orientation.', entities: [faces[i].surface] });
    }
  }
  return { meshBoundaryEdges: open, volumeM3: open || badEdges.size ? null : volume, shells };
}

export function isClosedMeshShell(graph: ConstructionGraph, patches: ReadonlyMap<Id, SurfaceMesh>) {
  const mesh = assembleMesh(graph, patches);
  if (!mesh.faces.length) return false;
  const issues: MeshIssue[] = [];
  const result = checkObject(mesh, mesh.faces, issues, 0);
  return result.shells === 1 && !issues.length;
}

export function inspectSolids(graph: ConstructionGraph, meshes: ReadonlyMap<Id, SurfaceMesh> = generateSurfaceMeshes(graph)) {
  const { objects, owners } = constructionObjects(graph);
  const adjacent = surfaceAdjacency(graph);
  const assembled = assembleMesh(graph, meshes);
  const byObject = new Map<Id, AssembledMesh['faces'][number][]>();
  for (const face of assembled.faces) {
    const id = owners.get(face.surface)!;
    if (!byObject.has(id)) byObject.set(id, []);
    byObject.get(id)!.push(face);
  }
  const reports = [...objects.values()].filter(part => !part.group && !part.instance).map(part => {
    const issues: MeshIssue[] = [];
    const boundary = new Set([...part.edges].filter(id => adjacent.get(id)?.length === 1));
    const boundaryEdges = boundary.size;
    let expectedMeshBoundary = 0;
    const links = new Map<Id, Id[]>();
    for (const id of boundary) {
      const edge = graph.edges.get(id)!;
      const samples = meshes.get(adjacent.get(id)![0].id)?.boundarySamples.get(id);
      if (samples) expectedMeshBoundary += samples.length - 1;
      for (const v of [edge.startVertexId, edge.endVertexId]) {
        if (!links.has(v)) links.set(v, []);
        links.get(v)!.push(id);
      }
    }
    for (const first of boundary) {
      const chain = new Set([first]);
      let closed = true;
      for (const id of chain) {
        boundary.delete(id);
        const edge = graph.edges.get(id)!;
        for (const v of [edge.startVertexId, edge.endVertexId]) {
          const edges = links.get(v)!;
          closed &&= edges.length === 2;
          for (const other of edges) chain.add(other);
        }
      }
      issues.push({ code: closed ? 'OPEN_LOOP' : 'OPEN_BOUNDARY',
        message: `${closed ? 'Open boundary loop' : 'Open or branched boundary'} with ${chain.size} construction edges.`, entities: [...chain] });
    }
    const faces = byObject.get(part.id) ?? [];
    if (!faces.length) issues.push({ code: 'NO_SURFACES', message: 'This object contains no surfaces.', entities: [] });
    const { meshBoundaryEdges, volumeM3 } = faces.length ? checkObject(assembled, faces, issues, expectedMeshBoundary) :
      { meshBoundaryEdges: 0, volumeM3: null };
    return { id: part.id, name: part.name, solid: !issues.length, boundaryEdges, quads: faces.length, meshBoundaryEdges, volumeM3, issues };
  });
  if (!graph.instances?.size) return reports;
  const sources = new Map(reports.map(report => [report.id, report]));
  for (const [id, instance] of graph.instances) {
    const source = sources.get(instance.source)!;
    reports.push({ ...source, id, name: objects.get(id)!.name,
      volumeM3: source.volumeM3 === null ? null : source.volumeM3 * instance.transform.scale ** 3 });
  }
  return reports;
}
