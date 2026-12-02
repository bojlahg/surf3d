import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { edgeCurve } from '../src/core/graph.ts';
import { constructionObjects, identityTransform, objectRotation, objectTarget, objectTransformFunctions } from '../src/core/objects.ts';
import { exportScene, meshComponents } from '../src/io/mesh-data.ts';
import { createDocument } from '../src/project/document.ts';
import { parseProject, serializeProject } from '../src/project/file.ts';
import { buildRecipe } from '../src/project/recipe.ts';

test('the Cinder GT scene contains a car group and four wheels with separate tires and rims', () => {
  const file = new URL('../examples/16-cinder-gt.s3d', import.meta.url);
  const { graph } = parseProject(readFileSync(file, 'utf8'));
  const { objects, owners, children } = constructionObjects(graph);
  assert.equal(objects.size, 14);
  assert.deepEqual([...objects.values()].map(part => part.name).filter(name => name.endsWith('Rim')).length, 4);
  assert.equal(objects.get('o1').name, 'Body');
  assert.equal(owners.size, graph.vertices.size + graph.edges.size + graph.surfaces.size);
  assert.deepEqual(children.get(null), ['g1']);
  assert.deepEqual(children.get('g1'), ['o1', 'g2', 'g3', 'g4', 'g5']);
  assert.deepEqual(children.get('g4'), ['o809', 'o889']);
  assert.equal(objectTarget(graph, new Set(['g1'])).vertices.size, graph.vertices.size);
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

test('placing separate parts in contact survives history, save, and later geometry edits', () => {
  const left = { op: 'box', id: 'Moving', size: [1, 1, 1], center: [-1.25, 0, 0], refinement: 0 };
  const right = { ...left, id: 'Fixed', center: [0.25, 0, 0] };
  const recipe = { version: 1, name: 'Assembly', operations: [left, right] };
  const { project, references } = buildRecipe(recipe);
  assert.throws(() => buildRecipe({ ...recipe, operations: [{ ...left, center: [-0.25, 0, 0] }, right] }), /intersect/);
  const doc = createDocument();
  doc.replace(project.graph, project.nextIds);
  const before = doc.graph;
  doc.dispatch({ type: 'transform-objects', ids: [references.Moving], transform: { ...identityTransform(), translation: [1, 0, 0] } });
  const placed = doc.graph;
  assert.equal(placed.vertices.get('v1').position[0], before.vertices.get('v1').position[0] + 1);
  assert.strictEqual(placed.vertices.get('v9'), before.vertices.get('v9'));
  assert.ok(doc.undo());
  assert.strictEqual(doc.graph, before);
  assert.ok(doc.redo());
  assert.strictEqual(doc.graph, placed);

  const loaded = parseProject(serializeProject({ ...project, graph: placed, nextIds: doc.nextIds }));
  doc.replace(loaded.graph, loaded.nextIds);
  doc.dispatch({ type: 'add-vertex', position: [0, 2, 0] });
  const edited = doc.graph;
  const { graph, meshes } = exportScene(edited);
  assert.equal(meshComponents(graph, meshes).length, 2);
  assert.throws(() => doc.dispatch({ type: 'add-edge', start: { kind: 'vertex', id: 'v1' },
    end: { kind: 'vertex', id: 'v9' } }), /intersect/);
  assert.strictEqual(doc.graph, edited);
});

test('nested groups reparent without moving geometry and transform each descendant once', () => {
  const doc = createDocument();
  for (const x of [0, 2, 5]) doc.dispatch({ type: 'add-vertex', position: [x, 0, 0] });
  doc.dispatch({ type: 'create-object-group' });
  doc.dispatch({ type: 'create-object-group' });
  doc.dispatch({ type: 'rename-object', id: 'g2', name: 'Wheel' });
  assert.equal(objectTarget(doc.graph, new Set(['g2'])), undefined);
  doc.dispatch({ type: 'reparent-object', id: 'g2', parent: 'g1' });
  doc.dispatch({ type: 'reparent-object', id: 'o1', parent: 'g2' });
  const before = doc.graph;
  const meshes = doc.surfaceMeshes();
  doc.dispatch({ type: 'reparent-object', id: 'o2', parent: 'o1' });
  const nested = doc.graph;
  assert.equal(nested.vertices, before.vertices);
  assert.equal(doc.surfaceMeshes(), meshes);
  assert.throws(() => doc.dispatch({ type: 'reparent-object', id: 'g1', parent: 'o2' }), /descendants/);
  assert.throws(() => doc.dispatch({ type: 'reparent-object', id: 'g2', parent: 'g2' }), /itself/);
  assert.throws(() => doc.dispatch({ type: 'reparent-object', id: 'o1', parent: 'g9' }), /no longer exists/);
  assert.equal(doc.graph, nested);
  assert.equal(doc.undo(), true);
  assert.equal(doc.graph, before);
  assert.equal(doc.redo(), true);
  assert.equal(doc.graph, nested);

  doc.dispatch({ type: 'transform-objects', ids: ['g1', 'o2'], transform: { ...identityTransform(), translation: [0, 1, 0] } });
  assert.deepEqual([...doc.graph.vertices.values()].map(vertex => vertex.position), [[0, 1, 0], [2, 1, 0], [5, 0, 0]]);
  doc.dispatch({ type: 'dissolve-object-group', id: 'g2' });
  assert.equal(doc.graph.objectParents.get('o1'), 'g1');
  assert.equal(doc.graph.objectParents.get('o2'), 'o1');
  assert.equal(doc.graph.objectGroups.has('g2'), false);
  assert.equal(doc.graph.objectNames?.has('g2') ?? false, false);
  doc.dispatch({ type: 'delete', entity: { kind: 'vertex', id: 'v1' } });
  assert.deepEqual(constructionObjects(doc.graph).children.get(null), ['o2', 'o3', 'g1']);
});

test('a surviving framework keeps its name, parent and children when its anchor is deleted', () => {
  const doc = createDocument();
  for (const x of [0, 1, 2, 3]) doc.dispatch({ type: 'add-vertex', position: [x, 0, 0] });
  for (const [a, b] of [['v1', 'v2'], ['v2', 'v3']]) {
    doc.dispatch({ type: 'add-edge', start: { kind: 'vertex', id: a }, end: { kind: 'vertex', id: b } });
  }
  doc.dispatch({ type: 'create-object-group' });
  doc.dispatch({ type: 'rename-object', id: 'o1', name: 'Body' });
  doc.dispatch({ type: 'reparent-object', id: 'o1', parent: 'g1' });
  doc.dispatch({ type: 'reparent-object', id: 'o4', parent: 'o1' });
  const original = doc.graph;
  doc.dispatch({ type: 'delete', entity: { kind: 'vertex', id: 'v1' } });
  const updated = doc.graph;
  assert.deepEqual([...updated.objectNames], [['o2', 'Body']]);
  assert.deepEqual([...updated.objectParents], [['o4', 'o2'], ['o2', 'g1']]);
  assert.ok(doc.undo());
  assert.equal(doc.graph, original);
  assert.ok(doc.redo());
  assert.equal(doc.graph, updated);
  const saved = serializeProject({ graph: doc.graph, nextIds: doc.nextIds, units: 'm', projectId: 'parts', name: 'Parts' });
  assert.deepEqual(parseProject(saved).graph, updated);

  doc.dispatch({ type: 'delete', entity: { kind: 'edge', id: 'e2' } });
  assert.equal(constructionObjects(doc.graph).objects.get('o2').name, 'Body');
  assert.equal(constructionObjects(doc.graph).objects.get('o3').name, 'Object 3');
  assert.equal(doc.graph.objectParents.get('o4'), 'o2');
});

test('merging vertices with different names reports the conflict and collapses ancestor links', () => {
  const doc = createDocument();
  for (const x of [0, 1, 2]) doc.dispatch({ type: 'add-vertex', position: [x, 0, 0] });
  doc.dispatch({ type: 'create-object-group' });
  doc.dispatch({ type: 'rename-object', id: 'o1', name: 'Bracket' });
  doc.dispatch({ type: 'rename-object', id: 'o2', name: 'Body' });
  doc.dispatch({ type: 'reparent-object', id: 'o1', parent: 'g1' });
  doc.dispatch({ type: 'reparent-object', id: 'o2', parent: 'o1' });
  doc.dispatch({ type: 'reparent-object', id: 'o3', parent: 'o1' });
  doc.dispatch({ type: 'merge-vertices', sourceId: 'v1', targetId: 'v2' });
  assert.deepEqual([...doc.graph.objectNames], [['o2', 'Body']]);
  assert.deepEqual([...doc.graph.objectParents], [['o2', 'g1'], ['o3', 'o2']]);
  assert.deepEqual(doc.objectNameConflicts, [{ kept: 'Body', dropped: ['Bracket'] }]);
});

test('S3D round-trips groups and parent links and rejects malformed hierarchies', () => {
  const doc = createDocument();
  doc.dispatch({ type: 'add-vertex', position: [0, 0, 0] });
  doc.dispatch({ type: 'create-object-group' });
  doc.dispatch({ type: 'rename-object', id: 'g1', name: 'Parent' });
  doc.dispatch({ type: 'reparent-object', id: 'o1', parent: 'g1' });
  const saved = serializeProject({ graph: doc.graph, nextIds: doc.nextIds, units: 'm', projectId: 'parts', name: 'Parts' });
  const project = parseProject(saved);
  assert.deepEqual(project.graph, doc.graph);
  const reopened = createDocument();
  reopened.replace(project.graph, project.nextIds);
  reopened.dispatch({ type: 'create-object-group' });
  assert.deepEqual([...reopened.graph.objectGroups], ['g1', 'g2']);
  const raw = JSON.parse(saved);
  assert.throws(() => parseProject(JSON.stringify({ ...raw, objectParents: { o1: 'g1', g1: 'o1' } })), /cycle/);
  assert.throws(() => parseProject(JSON.stringify({ ...raw, objectParents: { o1: 'g2' } })), /Unknown scene node g2/);
  assert.throws(() => parseProject(JSON.stringify({ ...raw, objectGroups: ['g1', 'g1'] })), /Duplicate object group/);
  const flat = parseProject(JSON.stringify({ ...raw, objectGroups: undefined, objectNames: undefined, objectParents: undefined }));
  assert.deepEqual(constructionObjects(flat.graph).children.get(null), ['o1']);
});
