import assert from 'node:assert/strict';
import { test } from 'node:test';
import { evaluateCurve } from '../src/core/curves.ts';
import { edgeCurve } from '../src/core/graph.ts';
import { primitiveContour } from '../src/core/primitives.ts';
import { cross, dot, sub } from '../src/core/vector.ts';
import { createDocument } from '../src/project/document.ts';
import { parseProject, serializeProject } from '../src/project/file.ts';

const origin = { center: [0, 0, 0], normalAxis: 1, angleDegrees: 0 };
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-12);

test('primitive contours honor the plane, center, rotation, dimensions, and counts', () => {
  const rectangle = primitiveContour({ center: [3, 4, 5], normalAxis: 0, angleDegrees: 90, shape: { kind: 'rectangle', width: 4, height: 2 } });
  const corners = [[3, 5, 3], [3, 5, 7], [3, 3, 7], [3, 3, 3]];
  for (const [i, side] of rectangle.entries()) {
    side.start.forEach((coordinate, axis) => close(coordinate, corners[i][axis]));
    assert.equal(side.controls, undefined);
  }

  const ellipse = primitiveContour({ center: [3, 4, 5], normalAxis: 2, angleDegrees: 0, shape: { kind: 'ellipse', width: 4, height: 2, segments: 4 } });
  const extremes = [[5, 4, 5], [3, 5, 5], [1, 4, 5], [3, 3, 5]];
  ellipse.forEach(({ start }, i) => start.forEach((coordinate, axis) => close(coordinate, extremes[i][axis])));
  for (const { controls } of ellipse) assert.ok(controls.every(point => point[2] === 5));

  const polygon = primitiveContour({ ...origin, shape: { kind: 'polygon', radius: 2, sides: 11 } });
  assert.equal(polygon.length, 11);
  polygon.forEach(({ start }) => close(Math.hypot(...start), 2));

  const star = primitiveContour({ ...origin, angleDegrees: 30, shape: { kind: 'star', radius: 4, innerRatio: 0.35, points: 7 } });
  assert.equal(star.length, 14);
  close(star[0].start[0], 2 * Math.sqrt(3));
  close(star[0].start[2], 2);
  star.forEach(({ start }, i) => close(Math.hypot(...start), i % 2 === 0 ? 4 : 1.4));
});

test('a circular primitive uses shared tangent Bézier arcs and stays editable after opening', () => {
  const document = createDocument();
  document.dispatch({ type: 'add-primitive', ...origin, shape: { kind: 'circle', radius: 1, segments: 4 } });
  const graph = document.graph;
  const edges = [...graph.edges.values()];
  assert.equal(graph.vertices.size, 4);
  assert.equal(edges.length, 4);
  const curves = edges.map(edge => edgeCurve(graph, edge));
  for (const [i, edge] of edges.entries()) {
    const next = (i + 1) % edges.length;
    assert.equal(edge.endVertexId, edges[next].startVertexId);
    const [p0, p1, p2, p3] = curves[i];
    const incoming = sub(p3, p2), outgoing = sub(curves[next][1], curves[next][0]);
    close(Math.hypot(...cross(incoming, outgoing)), 0);
    assert.ok(dot(incoming, outgoing) > 0);
    const curve = [p0, p1, p2, p3];
    for (let step = 0; step <= 32; step++) assert.ok(Math.abs(Math.hypot(...evaluateCurve(curve, step / 32)) - 1) < 0.00028);
  }
  const saved = serializeProject({ projectId: 'circle-test', name: 'Circle', units: 'cm', graph, nextIds: document.nextIds });
  const parsed = parseProject(saved);
  assert.deepEqual(parsed.graph, graph);
  const reopened = createDocument();
  reopened.replace(parsed.graph, parsed.nextIds);
  reopened.dispatch({ type: 'create-surface', edges: edges.map(edge => edge.id), shape: 'flat', topology: 'grid', normalFlipped: false });
  assert.equal(reopened.graph.surfaces.size, 1);
  assert.equal(document.undo(), true);
  assert.equal(document.graph.edges.size, 0);
  assert.equal(document.graph.vertices.size, 0);
  assert.equal(document.canUndo, false);
  assert.equal(document.redo(), true);
  assert.equal(document.graph, graph);
});

test('an invalid primitive preserves the graph, IDs, and undo history', () => {
  const document = createDocument();
  const graph = document.graph;
  for (const shape of [
    { kind: 'circle', radius: 1, segments: 129 },
    { kind: 'ellipse', width: -1, height: 2, segments: 4 },
    { kind: 'rectangle', width: 5e-10, height: 2 },
    { kind: 'polygon', radius: 1, sides: 5.5 },
    { kind: 'star', radius: 1, innerRatio: 1, points: 4 },
  ]) assert.throws(() => document.dispatch({ type: 'add-primitive', ...origin, shape }));
  assert.equal(document.graph, graph);
  assert.deepEqual(document.nextIds, { vertex: 1, edge: 1, surface: 1 });
  assert.equal(document.canUndo, false);
});
