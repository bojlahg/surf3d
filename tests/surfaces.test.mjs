import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { evaluateCurve, interpolate } from '../src/core/curves.ts';
import { edgeCurve } from '../src/core/graph.ts';
import { bulgeFalloff, distanceBulgeFalloff } from '../src/core/surface-mesh.ts';
import { buildSurface, sharedEdgeSamples, surfaceAdjacency, vertexSurfaceInfo } from '../src/core/surfaces.ts';
import { createDocument } from '../src/project/document.ts';
import { parseProject } from '../src/project/file.ts';

const vertex = id => ({ kind: 'vertex', id });
const addVertex = (document, position) => document.dispatch({ type: 'add-vertex', position }).id;
const edgeKey = (a, b) => `${Math.min(a, b)}:${Math.max(a, b)}`;

function fixture(points) {
  const document = createDocument();
  const vertices = points.map(point => addVertex(document, point));
  const edges = new Map();
  function edge(a, b, controls) {
    const key = edgeKey(a, b);
    if (!edges.has(key)) edges.set(key, document.dispatch({ type: 'add-edge', start: vertex(vertices[a]), end: vertex(vertices[b]), controls }).id);
    return edges.get(key);
  }
  const cycle = ids => ids.map((id, i) => edge(id, ids[(i + 1) % ids.length]));
  const create = (edges, shape = 'flat', settings = {}) => document.dispatch({ type: 'create-surface', edges, shape, normalFlipped: false, ...settings }).id;
  return { document, vertices, edge, cycle, create };
}

function regularContour(count, bend = 0) {
  const points = Array.from({ length: count }, (_, i) => [2 * Math.cos(2 * Math.PI * i / count), 2 * Math.sin(2 * Math.PI * i / count), 0]);
  const f = fixture(points);
  const edges = points.map((a, i) => {
    const j = (i + 1) % count;
    if (!bend) return f.edge(i, j);
    const b = points[j];
    const outward = [a[0] + b[0], a[1] + b[1]];
    const length = Math.hypot(...outward);
    const controls = [1 / 3, 2 / 3].map(t => interpolate(a, b, t).map((p, axis) => p + (outward[axis] ?? 0) * bend / length));
    return f.edge(i, j, controls);
  });
  return { ...f, edges };
}

function meshOf(document, id) {
  return buildSurface(document.graph, document.graph.surfaces.get(id));
}

function assertCompleteBoundary(mesh) {
  const endpoints = (a, b) => [JSON.stringify(a), JSON.stringify(b)].sort().join(':');
  const expected = [...mesh.boundarySamples.values()].flatMap(points =>
    points.slice(1).map((point, i) => endpoints(point, points[i])));
  const sides = new Map();
  for (const quad of mesh.quads) {
    assert.equal(new Set(quad).size, 4);
    for (const [i, a] of quad.entries()) {
      const b = quad[(i + 1) % 4];
      const key = Math.min(a, b) + ':' + Math.max(a, b);
      const entry = sides.get(key);
      if (entry) entry.count++;
      else sides.set(key, { count: 1, a, b });
    }
  }
  const actual = [];
  for (const { count, a, b } of sides.values()) {
    assert.ok(count <= 2);
    if (count === 1) actual.push(endpoints(mesh.vertices[a], mesh.vertices[b]));
  }
  assert.deepEqual(actual.sort(), expected.sort());
}

test('preview and apply infer the same directed boundary from edges selected in any order', () => {
  const f = fixture([[0, 0, 0], [2, 0, 0], [2, 2, 0], [0, 2, 0]]);
  const a = f.edge(0, 1), b = f.edge(2, 1), c = f.edge(2, 3), d = f.edge(0, 3);
  const expected = [
    { edgeId: a, reversed: false }, { edgeId: b, reversed: true },
    { edgeId: c, reversed: false }, { edgeId: d, reversed: true },
  ];
  for (const edges of [[a, b, c, d], [a, c, b, d], [c, a, d, b], [d, c, b, a]]) {
    const preview = f.document.preview({ type: 'create-surface', edges, shape: 'flat', normalFlipped: false });
    assert.deepEqual(preview.graph.surfaces.get(preview.selection.id).boundary, expected);
  }
  assert.equal(f.document.graph.surfaces.size, 0);
  const id = f.create([c, a, d, b]);
  assert.deepEqual(f.document.graph.surfaces.get(id).boundary, expected);
});

test('six four-edge faces close a box with matching shared samples and winding', () => {
  const f = fixture(Array.from({ length: 8 }, (_, i) => [i & 1 ? 2 : 0, i & 2 ? 1 : 0, i & 4 ? 0.5 : 0]));
  const cycles = [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]];
  for (const contour of cycles) {
    const [a, b, c, d] = f.cycle(contour);
    f.create([c, a, d, b]);
  }
  const graph = f.document.graph;
  assert.equal(graph.surfaces.size, 6);
  assert.equal(graph.edges.size, 12);
  const samples = sharedEdgeSamples(graph);
  const derived = new Map([...graph.surfaces].map(([id, surface]) => [id, buildSurface(graph, surface, samples)]));
  for (const mesh of derived.values()) {
    assert.equal(mesh.quads.length, 4);
    assert.equal(mesh.vertices.length, 9);
  }
  for (const [edgeId, [first, second, ...extra]] of surfaceAdjacency(graph)) {
    assert.equal(extra.length, 0);
    assert.ok(second);
    assert.notEqual(first.boundary.find(entry => entry.edgeId === edgeId).reversed, second.boundary.find(entry => entry.edgeId === edgeId).reversed);
    for (const point of samples(edgeId).points) {
      for (const surface of [first, second]) assert.ok(derived.get(surface.id).vertices.some(position => JSON.stringify(position) === JSON.stringify(point)));
    }
  }
});

test('a guided edit moves only the owning interior and its shared curved boundary stays exact', () => {
  const f = fixture([[0, 0, 0], [2, 0, 0], [2, 2, 0], [0, 2, 0], [0, -2, 0], [2, -2, 0]]);
  const shared = f.edge(0, 1, [[0.5, 0.1, 0], [1.5, 0.1, 0]]);
  const a = f.create(f.cycle([0, 1, 2, 3]));
  const b = f.create(f.cycle([1, 0, 4, 5]));
  const get = id => buildSurface(f.document.graph, f.document.graph.surfaces.get(id));
  const initial = get(a);
  const neighbor = get(b);
  f.document.dispatch({ type: 'add-mid-guide', id: a, edgeId: shared });
  assert.deepEqual(get(a).vertices, initial.vertices);
  f.document.undo();
  const guide = initial.guides.find(entry => entry.edgeId === shared && entry.t === 0);
  const offset = [guide.offset[0], guide.offset[1], 0.3];
  const edit = { type: 'edit-guide', id: a, edgeId: shared, t: 0, offset };
  assert.throws(() => f.document.dispatch(edit), /outside the Flat plane/);
  f.document.dispatch({ type: 'update-surface', id: a, shape: 'guided', normalFlipped: false });
  const before = f.document.graph;
  assert.throws(() => f.document.dispatch({ ...edit, offset: [0, -50, 0] }), /inverted or degenerate/);
  assert.equal(f.document.graph, before);
  const candidate = f.document.preview(edit);
  assert.equal(f.document.graph, before);
  assert.ok(buildSurface(candidate.graph, candidate.graph.surfaces.get(a)).vertices[4][2] > 0);
  f.document.dispatch(edit);
  const changed = get(a);
  assert.deepEqual(changed.vertices.filter((_, i) => i !== 4), initial.vertices.filter((_, i) => i !== 4));
  assert.deepEqual(get(b), neighbor);
  const sharedMidpoint = sharedEdgeSamples(f.document.graph)(shared).points[1];
  assert.ok(changed.vertices.some(point => JSON.stringify(point) === JSON.stringify(sharedMidpoint)));
  f.document.dispatch({ type: 'add-mid-guide', id: a, edgeId: shared });
  assert.ok(get(a).guides.some(guide => guide.edgeId === shared && guide.t === 0.5));
  f.document.dispatch({ type: 'reset-guide', id: a, edgeId: shared });
  assert.deepEqual(get(a), initial);
  assert.equal(f.document.undo(), true);
  assert.ok(get(a).guides.some(guide => guide.edgeId === shared && guide.t === 0.5));
  f.document.dispatch({ type: 'edit-bezier-handle', id: shared, handle: 'start', position: [0.5, 0.2, 0] });
  const newMidpoint = sharedEdgeSamples(f.document.graph)(shared).points[1];
  assert.notDeepEqual(newMidpoint, sharedMidpoint);
  for (const id of [a, b]) assert.ok(get(id).vertices.some(point => JSON.stringify(point) === JSON.stringify(newMidpoint)));
});

test('invalid contours, duplicate boundaries, and third occupants never alter a document', () => {
  const f = fixture([[0, 0, 0], [2, 0, 0], [2, 2, 0], [0, 2, 0], [0, -2, 0], [2, -2, 0], [2, 0, 2], [0, 0, 2]]);
  const first = f.cycle([0, 1, 2, 3]);
  const branch = f.edge(0, 4);
  const disconnected = f.edge(6, 7);
  const before = f.document.graph;
  assert.throws(() => f.create(first.slice(0, 2)), /3–6/);
  assert.throws(() => f.create(first.slice(0, 3)), /one closed contour/);
  assert.throws(() => f.create([first[0], branch, first[1], first[3]]), /one closed contour/);
  assert.throws(() => f.create([first[0], disconnected, first[1], first[2]]), /one closed contour/);
  assert.equal(f.document.graph, before);
  const a = f.create(first);
  assert.throws(() => f.create([...first].reverse()), /already has a surface/);
  const b = f.create(f.cycle([1, 0, 4, 5]));
  const third = f.cycle([0, 1, 6, 7]);
  const occupied = f.document.graph;
  assert.throws(() => f.create(third), /already belongs to two surfaces/);
  assert.equal(f.document.graph, occupied);
  assert.throws(() => f.document.dispatch({ type: 'delete', entity: { kind: 'edge', id: first[0] } }), /Confirm/);
  assert.equal(f.document.graph, occupied);
  f.document.dispatch({ type: 'delete', entity: { kind: 'surface', id: b } });
  assert.equal(f.create(third), 's3');
  assert.ok(f.document.graph.surfaces.has(a));
  f.document.dispatch({ type: 'delete', entity: { kind: 'edge', id: first[0] }, cascade: true });
  assert.equal(f.document.graph.surfaces.size, 0);
  f.document.undo();
  assert.equal(f.document.graph.surfaces.size, 2);
});

test('Flat checks curved controls for planarity and Guided can span a nonplanar contour', () => {
  const f = fixture([[0, 0, 0], [2, 0, 0], [2, 2, 0], [0, 2, 0]]);
  f.edge(0, 1, [[0.5, 0.1, 0.1], [1.5, 0.1, 0.1]]);
  const outline = f.cycle([0, 1, 2, 3]);
  assert.throws(() => f.create(outline), /Maximum deviation.+Choose Guided/);
  assert.equal(f.create(outline, 'guided'), 's1');
  const crossing = fixture([[0, 0, 0], [2, 2, 0], [0, 2, 0], [2, 0, 0]]);
  assert.throws(() => crossing.create(crossing.cycle([0, 1, 2, 3])), /crosses/);
});

test('Radial produces one base quad per corner and finds an interior pole for a concave contour', () => {
  for (const count of [3, 5, 6]) {
    const f = regularContour(count);
    const id = f.create([...f.edges].reverse());
    const mesh = meshOf(f.document, id);
    assert.equal(mesh.quads.length, count);
    assert.equal(mesh.poleValence, count);
    assertCompleteBoundary(mesh);
  }
  const f = fixture([[0, 0, 0], [4, 0, 0], [4, 1, 0], [1, 1, 0], [1, 4, 0], [0, 4, 0]]);
  const id = f.create(f.cycle([0, 1, 2, 3, 4, 5]));
  const mesh = meshOf(f.document, id);
  const [x, y] = mesh.vertices[12];
  assert.ok(x > 0 && x < 1 && y > 0 && y < 1);
  assertCompleteBoundary(mesh);
});

test('Minimal keeps exact shared samples and a valid partition, with diagnostics for poor angles', () => {
  const f = regularContour(5, 0.3);
  const id = f.create(f.edges);
  const before = f.document.graph;
  const radial = meshOf(f.document, id);
  const settings = { type: 'update-surface', id, topology: 'minimal', shape: 'flat', normalFlipped: false };
  f.document.dispatch(settings);
  const minimal = meshOf(f.document, id);
  assert.equal(minimal.quads.length, 4);
  assert.deepEqual(minimal.boundarySamples, radial.boundarySamples);
  assert.deepEqual(f.document.graph.vertices, before.vertices);
  assert.deepEqual(f.document.graph.edges, before.edges);
  assertCompleteBoundary(minimal);
  const partition = f.document.graph.surfaces.get(id).minimalPartition;
  const edge = f.document.graph.edges.get(f.edges[0]);
  const control = edgeCurve(f.document.graph, edge)[1];
  f.document.dispatch({ type: 'edit-bezier-handle', id: edge.id, handle: 'start', position: [control[0], control[1] + 0.01, control[2]] });
  assert.equal(f.document.graph.surfaces.get(id).minimalPartition, partition);
  const bulged = { ...settings, shape: 'convex', bulge: 0.2 };
  const base = f.document.graph;
  assert.throws(() => f.document.dispatch(bulged), /needs interior samples/);
  assert.equal(f.document.graph, base);
  f.document.dispatch({ ...bulged, refinement: 1 });
  const refined = meshOf(f.document, id);
  assert.equal(refined.quads.length, 16);
  assert.ok(refined.vertices.some(point => point[2] > 0.1));
  assertCompleteBoundary(refined);

  const triangle = regularContour(3);
  const triangular = meshOf(triangle.document, triangle.create(triangle.edges, 'flat', { topology: 'minimal' }));
  assert.equal(triangular.quads.length, 3);
  assert.match(triangular.warning, /interior pole/);
  const straight = regularContour(5);
  assert.throws(() => straight.create(straight.edges, 'flat', { topology: 'minimal' }), /poor quad angles.+Radial/);
  assert.throws(() => straight.create(straight.edges, 'flat', { topology: 'grid' }), /Grid requires four/);
  const heptagon = regularContour(7);
  assert.throws(() => heptagon.create(heptagon.edges), /3–6.*7 selected/);
});

test('bulge follows the shape and normal with fixed quad layout, boundaries, and guides', () => {
  for (const [count, topology, bend] of [[4, 'grid', 0], [5, 'radial', 0], [5, 'minimal', 0.3]]) {
    const f = regularContour(count, bend);
    const id = f.create(f.edges, 'guided', { topology, refinement: 1 });
    const guided = meshOf(f.document, id);
    const settings = { type: 'update-surface', id, bulge: 0.4, normalFlipped: false };
    const results = [];
    for (const [shape, normalFlipped] of [['convex', false], ['concave', false], ['convex', true]]) {
      f.document.dispatch({ ...settings, shape, normalFlipped });
      const mesh = meshOf(f.document, id);
      assert.deepEqual(mesh.boundarySamples, guided.boundarySamples);
      assert.deepEqual(mesh.guides, guided.guides);
      assert.equal(mesh.vertices.length, guided.vertices.length);
      assertCompleteBoundary(mesh);
      results.push(mesh);
    }
    const [convex, concave, flipped] = results;
    assert.deepEqual(convex.quads, guided.quads);
    assert.deepEqual(concave.quads, guided.quads);
    assert.ok(Math.max(...convex.vertices.map(point => point[2])) > 0.3);
    assert.ok(Math.min(...concave.vertices.map(point => point[2])) < -0.3);
    assert.deepEqual(concave.vertices, flipped.vertices);
    const [a, b, c, d] = convex.quads[0];
    assert.deepEqual(flipped.quads[0], [a, d, c, b]);
    const before = f.document.graph;
    assert.throws(() => f.document.dispatch({ ...settings, shape: 'convex', bulge: Number.MAX_VALUE }), /coordinate range/);
    assert.equal(f.document.graph, before);
  }
});

test('continuous bulge displacement and its first derivative vanish at the rim', () => {
  assert.equal(bulgeFalloff(0), 0);
  assert.equal(bulgeFalloff(1), 0);
  assert.equal(bulgeFalloff(0.5), 1);
  const h = 1e-7;
  assert.ok(bulgeFalloff(h) / h < 2e-6);
  assert.ok(bulgeFalloff(1 - h) / h < 2e-6);
  const reference = 0.8;
  assert.equal(distanceBulgeFalloff(0, reference), 0);
  assert.equal(distanceBulgeFalloff(reference, reference), 1);
  assert.ok(distanceBulgeFalloff(h, reference) / h < 1e-6);
});

test('a coarse Grid patch keeps its authored guide and layout when bulged', () => {
  const f = fixture([[0, 0, 0], [2, 0, 0], [2, 2, 0], [0, 2, 0]]);
  const edges = f.cycle([0, 1, 2, 3]);
  const id = f.create(edges, 'guided');
  const { offset } = meshOf(f.document, id).guides.find(guide => guide.edgeId === edges[0] && guide.t === 0);
  f.document.dispatch({ type: 'edit-guide', id, edgeId: edges[0], t: 0, offset: [offset[0], offset[1], 0.12] });
  const guided = meshOf(f.document, id);
  assert.ok(guided.vertices[4][2] > 0);
  f.document.dispatch({ type: 'update-surface', id, shape: 'convex', bulge: 0.5, normalFlipped: false });
  const bulged = meshOf(f.document, id);
  assert.ok(Math.abs(bulged.vertices[4][2] - guided.vertices[4][2] - 0.5) < 1e-9);
  assert.deepEqual(bulged.guides, guided.guides);
  assert.deepEqual(bulged.quads, guided.quads);
  assert.deepEqual(bulged.boundarySamples, guided.boundarySamples);
  assertCompleteBoundary(bulged);
});

test('Split Seed Pod keeps three regular quad sectors per half along its curved rim and seams', () => {
  const source = readFileSync(new URL('../examples/10-split-seed-pod.s3d', import.meta.url), 'utf8');
  const { graph } = parseProject(source);
  assert.equal(graph.surfaces.size, 6);
  const samples = sharedEdgeSamples(graph);
  for (const surface of graph.surfaces.values()) {
    const mesh = buildSurface(graph, surface, samples);
    const guided = buildSurface(graph, { ...surface, shape: 'guided', bulge: 0 }, samples);
    assert.equal(mesh.quads.length, 48);
    assert.deepEqual(mesh.quads, guided.quads);
    assert.deepEqual(mesh.boundarySamples, guided.boundarySamples);
    assertCompleteBoundary(mesh);
  }
});

test('preview and apply reject patch crossings and coplanar overlaps atomically', () => {
  const f = fixture([
    [0, 0, 0], [2, 0, 0], [2, 2, 0], [0, 2, 0],
    [0, 0, 0.25], [2, 0, 0.25], [2, 2, 0.25], [0, 2, 0.25],
    [0.5, 0.5, 0.25], [1.5, 0.5, 0.25], [1.5, 1.5, 0.25], [0.5, 1.5, 0.25],
  ]);
  const lower = f.create(f.cycle([0, 1, 2, 3]));
  f.create(f.cycle([4, 5, 6, 7]));
  const outline = f.cycle([8, 9, 10, 11]);
  const before = f.document.graph;
  const bulge = { type: 'update-surface', id: lower, shape: 'convex', normalFlipped: false, bulge: 0.5 };
  assert.throws(() => f.document.preview(bulge), /Surfaces s1 and s2 intersect/);
  assert.throws(() => f.document.dispatch(bulge), /Surfaces s1 and s2 intersect/);
  assert.throws(() => f.create(outline), /Surfaces s2 and s3 intersect/);
  assert.equal(f.document.graph, before);
  assert.ok(f.document.preview({ ...bulge, bulge: 0.2 }).graph.surfaces.get(lower).bulge);
});

test('motion preview reuses unaffected tessellation and the commit still rejects an intersection', () => {
  const f = fixture([
    [0, 0, 0], [2, 0, 0], [2, 2, 0], [0, 2, 0],
    [0, 0, 1], [2, 0, 1], [2, 2, 1], [0, 2, 1],
  ]);
  const a = f.create(f.cycle([0, 1, 2, 3]));
  const b = f.create(f.cycle([4, 5, 6, 7]));
  const original = f.document.graph;
  const meshes = f.document.surfaceMeshes();
  const command = { type: 'translate-vertices', ids: f.vertices.slice(0, 4), delta: [0, 0, 1] };
  const preview = f.document.previewMotion(command);
  assert.equal(preview.meshes.get(b), meshes.get(b));
  assert.equal(preview.meshes.get(a).origin, meshes.get(a).origin);
  assert.ok(preview.meshes.get(a).vertices.every(point => point[2] === 1));
  assert.equal(f.document.graph, original);
  assert.throws(() => f.document.dispatch(command), /Surfaces s1 and s2 intersect/);
  assert.equal(f.document.surfaceMeshes(), meshes);
});

test('Grid and Radial share exact refined Bézier segments and maintain independent guides', () => {
  const f = fixture([[0, 0, 0], [2, 0, 0], [1, 1.6, 0], [0, -2, 0], [2, -2, 0]]);
  const shared = f.edge(0, 1, [[0.5, 0.1, 0], [1.5, 0.1, 0]]);
  const a = f.create(f.cycle([0, 1, 2]), 'guided', { refinement: 1 });
  const b = f.create(f.cycle([1, 0, 3, 4]), 'guided');
  assert.equal(f.document.graph.surfaces.get(b).refinement, 1);
  f.document.dispatch({ type: 'update-surface', id: b, shape: 'guided', normalFlipped: false, refinement: 2 });
  assert.equal(f.document.graph.surfaces.get(a).refinement, 2);
  const radial = meshOf(f.document, a), grid = meshOf(f.document, b);
  assert.equal(radial.quads.length, 48);
  assert.equal(grid.quads.length, 64);

  const guide = radial.guides.find(item => item.edgeId === shared && item.t === 0);
  f.document.dispatch({ type: 'edit-guide', id: a, edgeId: shared, t: 0, offset: [guide.offset[0], guide.offset[1], 0.18] });
  const edited = meshOf(f.document, a);
  assert.notDeepEqual(edited.vertices, radial.vertices);
  assert.deepEqual(meshOf(f.document, b), grid);
  const second = grid.guides.find(item => item.edgeId === shared && item.t === 0);
  f.document.dispatch({ type: 'edit-guide', id: b, edgeId: shared, t: 0, offset: [second.offset[0], second.offset[1], -0.15] });
  assert.deepEqual(meshOf(f.document, a), edited);

  f.document.dispatch({ type: 'edit-bezier-handle', id: shared, handle: 'start', position: [0.5, 0.17, 0] });
  const graph = f.document.graph;
  const curve = edgeCurve(graph, graph.edges.get(shared));
  const points = Array.from({ length: 9 }, (_, i) => evaluateCurve(curve, i / 8));
  const samples = sharedEdgeSamples(graph);
  for (const id of [a, b]) {
    const mesh = buildSurface(graph, graph.surfaces.get(id), samples);
    assert.equal(mesh.boundarySamples.get(shared), samples(shared).subdivide(2));
    assert.deepEqual(mesh.boundarySamples.get(shared), points);
    assertCompleteBoundary(mesh);
  }
  assert.notDeepEqual(points, radial.boundarySamples.get(shared));
});

test('joining and splitting patch components updates refinement as one undoable edit', () => {
  const f = fixture(Array.from({ length: 8 }, (_, i) => [i % 4, Math.floor(i / 4), 0]));
  const left = f.create(f.cycle([0, 1, 5, 4]), 'flat', { refinement: 1 });
  const right = f.create(f.cycle([2, 3, 7, 6]), 'flat', { refinement: 2 });
  const middle = f.create(f.cycle([1, 2, 6, 5]));
  const level = id => f.document.graph.surfaces.get(id).refinement;
  assert.deepEqual([left, middle, right].map(level), [2, 2, 2]);
  assert.ok(f.document.undo());
  assert.deepEqual([left, right].map(level), [1, 2]);
  assert.ok(f.document.redo());
  f.document.dispatch({ type: 'delete', entity: { kind: 'surface', id: middle } });
  f.document.dispatch({ type: 'update-surface', id: left, shape: 'flat', normalFlipped: false, refinement: 0 });
  assert.deepEqual([left, right].map(level), [0, 2]);
});

test('a high-valence vertex can have one connected fan or multiple disconnected fans', () => {
  const points = Array.from({ length: 6 }, (_, i) => [Math.cos(Math.PI * i / 3), Math.sin(Math.PI * i / 3), 0]);
  const f = fixture([[0, 0, 0], ...points, [0, 2, 1], [1, 2, 1]]);
  for (let i = 0; i < 6; i++) f.create(f.cycle([0, i + 1, (i + 1) % 6 + 1]));
  assert.deepEqual(vertexSurfaceInfo(f.document.graph, f.vertices[0]), { incident: 6, fans: 1 });
  f.create(f.cycle([0, 7, 8]));
  assert.deepEqual(vertexSurfaceInfo(f.document.graph, f.vertices[0]), { incident: 7, fans: 2 });
});
