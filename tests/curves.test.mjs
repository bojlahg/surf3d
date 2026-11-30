import assert from 'node:assert/strict';
import { test } from 'node:test';
import { curveLength, evaluateCurve } from '../src/core/curves.ts';
import { edgeCurve, sampledEdge } from '../src/core/graph.ts';
import { createDocument } from '../src/project/document.ts';
import { indexEdges } from '../src/view/picking.ts';

const point = position => ({ kind: 'point', position });
const vertex = id => ({ kind: 'vertex', id });

test('a cubic Bézier evaluates exact endpoints and the expected midpoint', () => {
  const points = [[0, 0, 0], [0, 1, 0], [1, 1, 0], [1, 0, 0]];
  assert.deepEqual(evaluateCurve(points, 0), points[0]);
  assert.deepEqual(evaluateCurve(points, 1), points[3]);
  assert.deepEqual(evaluateCurve(points, 0.5), [0.5, 0.75, 0]);
  assert.ok(Math.abs(curveLength(points) - 2) < 0.002);
});

test('a Bézier side forms a closed framework and edits preserve shared endpoints', () => {
  const document = createDocument();
  const curve = document.dispatch({ type: 'add-edge', start: point([0, 0, 0]), end: point([2, 0, 0]), controls: [[0.5, -1, 0], [1.5, -1, 0]] });
  const edge = document.graph.edges.get(curve.id);
  const corner = document.dispatch({ type: 'add-edge', start: vertex(edge.endVertexId), end: point([1, 2, 0]) });
  const close = document.graph.edges.get(corner.id).endVertexId;
  document.dispatch({ type: 'add-edge', start: vertex(close), end: vertex(edge.startVertexId) });
  assert.equal(document.graph.vertices.size, 3);
  assert.equal(document.graph.edges.size, 3);

  const before = document.graph;
  document.dispatch({ type: 'edit-bezier-handle', id: curve.id, handle: 'start', position: [0.5, -2, 0] });
  const updated = document.graph.edges.get(curve.id);
  assert.equal(updated.startVertexId, edge.startVertexId);
  assert.equal(updated.endVertexId, edge.endVertexId);
  assert.deepEqual(edgeCurve(document.graph, updated)[1], [0.5, -2, 0]);
  assert.ok(curveLength(edgeCurve(document.graph, updated)) > curveLength(edgeCurve(before, edge)));
  document.undo();
  assert.equal(document.graph, before);
  document.redo();
  assert.equal(document.graph.edges.get(curve.id), updated);
  document.dispatch({ type: 'move-vertex', id: edge.startVertexId, position: [1, 0, 0] });
  assert.deepEqual(edgeCurve(document.graph, updated)[1], [1.5, -2, 0]);
});

test('curve picking uses the visible arc and invalid handle edits are atomic', () => {
  const document = createDocument();
  const curve = document.dispatch({ type: 'add-edge', start: point([0, 0, 0]), end: point([1, 0, 0]), controls: [[0, 1, 0], [1, 1, 0]] });
  const screen = ([x, y]) => ({ x: x * 100, y: y * 100 });
  const project = (a, b) => [screen(a), screen(b)];
  const pick = indexEdges(document.graph, 100, 100, screen, project);
  assert.equal(pick({ x: 50, y: 75 }, new Set()), curve.id);
  assert.equal(pick({ x: 50, y: 75 }, new Set([curve.id])), null);
  assert.equal(pick({ x: 50, y: 0 }, new Set()), null);
  const before = document.graph;
  assert.throws(() => document.dispatch({ type: 'edit-bezier-handle', id: curve.id, handle: 'end', position: [Infinity, 0, 0] }), /finite/);
  assert.throws(() => document.dispatch({ type: 'set-edge-length', id: curve.id, length: 2 }), /straight/);
  assert.equal(document.graph, before);
  const edge = before.edges.get(curve.id);
  const samples = sampledEdge(before, edge);
  assert.equal(sampledEdge(before, edge), samples);
  document.dispatch({ type: 'move-vertex', id: edge.endVertexId, position: [2, 0, 0] });
  assert.deepEqual(sampledEdge(document.graph, edge).at(-1), [2, 0, 0]);
});
