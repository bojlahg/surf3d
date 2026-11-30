import assert from 'node:assert/strict';
import { test } from 'node:test';
import { distance, edgeCurve, edgePositions } from '../src/core/graph.ts';
import { buildSurface } from '../src/core/surfaces.ts';
import { add } from '../src/core/vector.ts';
import { createDocument } from '../src/project/document.ts';

const existing = id => ({ kind: 'vertex', id });
const point = position => ({ kind: 'point', position });
const vertex = (document, position) => document.dispatch({ type: 'add-vertex', position }).id;
const line = (document, start, end) => document.dispatch({ type: 'add-edge', start, end }).id;

test('a cross-depth line atomically adds only new endpoints and preserves shared IDs', () => {
  const document = createDocument();
  const a = vertex(document, [0.2, 0.3, 0.5]);
  const edgeId = line(document, existing(a), point([0.8, 0.3, 0.6]));
  const edge = document.graph.edges.get(edgeId);
  assert.equal(edge.startVertexId, a);
  assert.deepEqual(edgePositions(document.graph, edge), [[0.2, 0.3, 0.5], [0.8, 0.3, 0.6]]);
  assert.equal(document.graph.vertices.size, 2);
  assert.equal(document.undo(), true);
  assert.equal(document.graph.edges.size, 0);
  assert.deepEqual([...document.graph.vertices.keys()], [a]);
  assert.equal(document.redo(), true);
  assert.equal(document.graph.edges.get(edgeId), edge);
});

test('an invalid edit leaves the graph, undo history, and ID counters intact', () => {
  const document = createDocument();
  const zero = point([0, 0, 0]);
  const before = document.graph;
  assert.throws(() => line(document, zero, zero), /positive length/);
  assert.throws(() => vertex(document, [Infinity, 0, 0]), /finite/);
  assert.throws(() => line(document, zero, existing('missing')), /no longer exists/);
  assert.equal(document.canUndo, false);
  assert.equal(document.graph, before);
  assert.equal(vertex(document, [0, 0, 0]), 'v1');
  assert.equal(document.undo(), true);
  assert.equal(vertex(document, [1, 0, 0]), 'v2');
  assert.equal(document.canRedo, false);
});

test('a box has eight shared vertices, twelve edges, and exact three-axis dimensions', () => {
  const document = createDocument();
  const dimensions = [2, 1, 0.5];
  const positions = Array.from({ length: 8 }, (_, i) => dimensions.map((length, axis) => i & (1 << axis) ? length : 0));
  const ids = positions.map(position => vertex(document, position));
  for (const [i, id] of ids.entries()) {
    for (let axis = 0; axis < 3; axis++) {
      const neighbor = i ^ (1 << axis);
      if (neighbor > i) line(document, existing(id), existing(ids[neighbor]));
    }
  }
  assert.equal(document.graph.edges.size, 12);
  assert.equal(document.graph.vertices.size, 8);
  const lengths = [...document.graph.edges.values()].map(edge => distance(...edgePositions(document.graph, edge)));
  for (const dimension of dimensions) assert.equal(lengths.filter(length => length === dimension).length, 4);
  for (const id of ids) {
    assert.equal([...document.graph.edges.values()].filter(edge => edge.startVertexId === id || edge.endVertexId === id).length, 3);
  }
});

test('setting edge length moves the end and updates other edges sharing that vertex', () => {
  const document = createDocument();
  const a = vertex(document, [0, 0, 0]);
  const b = vertex(document, [1, 0, 0]);
  const c = vertex(document, [2, 1, 0]);
  const first = line(document, existing(a), existing(b));
  const second = line(document, existing(b), existing(c));
  document.dispatch({ type: 'set-edge-length', id: first, length: 2 });
  assert.deepEqual(edgePositions(document.graph, document.graph.edges.get(first)), [[0, 0, 0], [2, 0, 0]]);
  assert.deepEqual(edgePositions(document.graph, document.graph.edges.get(second)), [[2, 0, 0], [2, 1, 0]]);
  const before = document.graph;
  assert.throws(() => document.dispatch({ type: 'move-vertex', id: c, position: [2, 0, 0] }), /positive length/);
  assert.equal(document.graph, before);
});

test('translating vertices previews and commits one validated edit with a shared displacement', () => {
  const document = createDocument();
  const a = vertex(document, [0, 0, 0]), b = vertex(document, [2, 0, 0]);
  const c = vertex(document, [2, 0, 2]), d = vertex(document, [0, 0, 2]);
  const fixed = vertex(document, [4, 0, 0]);
  const curved = document.dispatch({ type: 'add-edge', start: existing(c), end: existing(d), controls: [[1.5, 0, 2.25], [0.5, 0, 2.25]] }).id;
  const boundary = [line(document, existing(a), existing(b)), line(document, existing(b), existing(c)), curved, line(document, existing(d), existing(a))];
  const surface = document.dispatch({ type: 'create-surface', edges: boundary, shape: 'flat', normalFlipped: false }).id;
  document.replace(document.graph, document.nextIds);
  const before = document.graph;
  const counters = document.nextIds;
  assert.throws(() => document.dispatch({ type: 'translate-vertices', ids: [a, c], delta: [0, 1, 0] }), /coplanar/);
  assert.throws(() => document.dispatch({ type: 'translate-vertices', ids: [a, 'missing'], delta: [2, 0, 0] }), /no longer exists/);
  assert.equal(document.graph, before);
  assert.equal(document.canUndo, false);

  // Moving the first vertex alone by this displacement would collapse its edge.
  const delta = [2, 0, 0];
  const command = { type: 'translate-vertices', ids: [a, b, c, d, a], delta };
  const preview = document.preview(command).graph;
  const patch = buildSurface(before, before.surfaces.get(surface));
  const movedPatch = buildSurface(preview, preview.surfaces.get(surface));
  assert.deepEqual(movedPatch.vertices, patch.vertices.map(point => add(point, delta)));
  assert.deepEqual(movedPatch.quads, patch.quads);
  assert.deepEqual(edgeCurve(preview, preview.edges.get(curved)), edgeCurve(before, before.edges.get(curved)).map(point => add(point, delta)));
  assert.equal(preview.vertices.get(fixed), before.vertices.get(fixed));
  assert.equal(document.graph, before);
  assert.equal(document.canUndo, false);

  document.dispatch(command);
  const moved = document.graph;
  assert.deepEqual(moved, preview);
  assert.deepEqual(document.nextIds, counters);
  assert.equal(document.undo(), true);
  assert.equal(document.graph, before);
  assert.equal(document.canUndo, false);
  assert.equal(document.redo(), true);
  assert.equal(document.graph, moved);
});

test('merging and deleting update all incident references in one undo step', () => {
  const document = createDocument();
  const a = vertex(document, [0, 0, 0]);
  const b = vertex(document, [1, 0, 0]);
  const c = vertex(document, [0, 1, 0]);
  const edge = line(document, existing(a), existing(b));
  const before = document.graph;
  assert.throws(() => document.dispatch({ type: 'merge-vertices', sourceId: a, targetId: b }), /positive length/);
  assert.equal(document.graph, before);
  document.dispatch({ type: 'merge-vertices', sourceId: a, targetId: c });
  assert.equal(document.graph.vertices.has(a), false);
  assert.equal(document.graph.edges.get(edge).startVertexId, c);
  document.dispatch({ type: 'delete', entity: existing(c) });
  assert.equal(document.graph.edges.size, 0);
  assert.equal(document.undo(), true);
  assert.equal(document.graph.edges.size, 1);
  assert.equal(document.undo(), true);
  assert.equal(document.graph, before);
});
