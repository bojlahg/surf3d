import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { edgeCurve } from '../src/core/graph.ts';
import { constructionObjects, identityTransform, objectRotation, objectTarget, objectTransformFunctions } from '../src/core/objects.ts';
import { createDocument } from '../src/project/document.ts';
import { parseProject, serializeProject } from '../src/project/file.ts';

test('the Cinder GT body, tires, and rims are nine separate named objects', () => {
  const file = new URL('../examples/16-cinder-gt.s3d', import.meta.url);
  const { graph } = parseProject(readFileSync(file, 'utf8'));
  const { objects, owners } = constructionObjects(graph);
  assert.equal(objects.size, 9);
  assert.deepEqual([...objects.values()].map(part => part.name).filter(name => name.endsWith('Rim')).length, 4);
  assert.equal(objects.get('o1').name, 'Body');
  assert.equal(owners.size, graph.vertices.size + graph.edges.size + graph.surfaces.size);
});

test('object transformations carry Bézier and guide offsets and bulge together, with atomic history and saved names', () => {
  const document = createDocument();
  const addVertex = position => document.dispatch({ type: 'add-vertex', position });
  const vertices = [[0, 0, 0], [2, 0, 0], [2, 2, 0], [0, 2, 0], [5, 1, 0], [6, 1, 0]].map(addVertex);
  const addEdge = (start, end, controls) => document.dispatch({ type: 'add-edge', start: vertices[start], end: vertices[end], controls }).id;
  const edge = addEdge(0, 1, [[0.5, -0.1, 0], [1.5, -0.1, 0]]);
  const boundary = [edge, addEdge(1, 2), addEdge(2, 3), addEdge(3, 0)];
  const surfaceId = document.dispatch({ type: 'create-surface', edges: boundary, shape: 'convex', bulge: 0.2, normalFlipped: false }).id;
  document.dispatch({ type: 'add-mid-guide', id: surfaceId, edgeId: edge });
  addEdge(4, 5);
  document.dispatch({ type: 'rename-object', id: 'o1', name: 'Body panel' });
  const before = document.graph;
  const transform = { translation: [3, 2, 1], quaternion: objectRotation([0, 0, 90]), scale: 1.25 };
  const functions = objectTransformFunctions(objectTarget(before, new Set(['o1'])).pivot, transform);
  document.dispatch({ type: 'transform-objects', ids: ['o1'], transform });
  const result = document.graph;
  assert.deepEqual(edgeCurve(result, result.edges.get(edge)).map(point => point.map(value => +value.toFixed(10))),
    edgeCurve(before, before.edges.get(edge)).map(functions.point).map(point => point.map(value => +value.toFixed(10))));
  const patch = result.surfaces.get(surfaceId);
  assert.equal(patch.bulge, 0.25);
  const samples = patch.boundary.find(side => side.edgeId === edge).surfaceGuide;
  const original = before.surfaces.get(surfaceId).boundary.find(side => side.edgeId === edge).surfaceGuide;
  assert.deepEqual(samples.map(sample => sample.offset), original.map(sample => functions.vector(sample.offset)));
  assert.equal(result.vertices.get('v5'), before.vertices.get('v5'));
  assert.equal(constructionObjects(result).objects.get('o1').name, 'Body panel');
  assert.throws(() => document.dispatch({ type: 'transform-objects', ids: ['o1'], transform: { ...identityTransform(), scale: 0 } }), /positive scale/);
  assert.equal(document.graph, result);
  assert.equal(document.undo(), true);
  assert.equal(document.graph, before);
  assert.equal(document.redo(), true);
  const saved = serializeProject({ graph: result, nextIds: document.nextIds, units: 'm', projectId: 'parts', name: 'Parts' });
  assert.deepEqual(parseProject(saved).graph, result);
});

test('one transform can move a tire and rim together without affecting a third object', () => {
  const doc = createDocument();
  for (const x of [0, 2, 5]) doc.dispatch({ type: 'add-vertex', position: [x, 0, 0] });
  const before = doc.graph;
  doc.dispatch({ type: 'transform-objects', ids: ['o1', 'o2'], transform: { ...identityTransform(), translation: [0, 0, 2] } });
  assert.deepEqual([...doc.graph.vertices.values()].map(vertex => vertex.position), [[0, 0, 2], [2, 0, 2], [5, 0, 0]]);
  doc.undo();
  assert.equal(doc.graph, before);
});
