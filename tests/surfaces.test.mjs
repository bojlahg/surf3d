import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildSurface, sharedEdgeSamples, surfaceAdjacency } from '../src/core/surfaces.ts';
import { createDocument } from '../src/project/document.ts';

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
  const create = (edges, shape = 'flat') => document.dispatch({ type: 'create-surface', edges, shape, normalFlipped: false }).id;
  return { document, vertices, edge, cycle, create };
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
  assert.throws(() => f.create(first.slice(0, 3)), /four/);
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
