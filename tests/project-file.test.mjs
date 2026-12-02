import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildSurface, generateSurfaceMeshes, orderBoundary } from '../src/core/surfaces.ts';
import { createDocument } from '../src/project/document.ts';
import { parseProject, serializeProject } from '../src/project/file.ts';

function sampleProject() {
  const document = createDocument();
  const vertices = [[0, 0, 0], [2, 0, 0], [1, 1.6, 0], [0, -2, 0], [2, -2, 0], [0, 0, 1]]
    .map(position => document.dispatch({ type: 'add-vertex', position }));
  const edges = new Map();
  function edge(a, b, controls) {
    const key = Math.min(a, b) + ':' + Math.max(a, b);
    if (!edges.has(key)) {
      edges.set(key, document.dispatch({ type: 'add-edge', start: vertices[a], end: vertices[b], controls }).id);
    }
    return edges.get(key);
  }
  const shared = edge(0, 1, [[0.5, 0.1, 0], [1.5, 0.1, 0]]);
  const a = document.dispatch({
    type: 'create-surface', edges: [edge(1, 2), shared, edge(2, 0)], shape: 'guided',
    topology: 'radial', normalFlipped: false, refinement: 1,
  }).id;
  const b = document.dispatch({
    type: 'create-surface', edges: [edge(0, 3), shared, edge(3, 4), edge(4, 1)], shape: 'convex',
    topology: 'grid', normalFlipped: true, bulge: 0.24,
  }).id;
  for (const [id, z] of [[a, 0.15], [b, -0.12]]) {
    document.dispatch({ type: 'add-mid-guide', id, edgeId: shared });
    const mesh = buildSurface(document.graph, document.graph.surfaces.get(id));
    const guide = mesh.guides.find(item => item.edgeId === shared && item.t === 0.5);
    document.dispatch({ type: 'edit-guide', id, edgeId: shared, t: 0.5, offset: [guide.offset[0], guide.offset[1], z] });
  }
  const third = [shared, edge(1, 5), edge(5, 0)];
  const removed = document.dispatch({ type: 'add-vertex', position: [10, 0, 0] });
  document.dispatch({ type: 'delete', entity: removed });
  const save = () => serializeProject({
    projectId: 'test-project', name: 'Bézier seam', units: 'cm', graph: document.graph, nextIds: document.nextIds,
  });
  return { document, save, shared, third };
}

test('S3D version 1 round trip retains parametric geometry, custom guides, units, and reserved IDs', () => {
  const { document, save, shared } = sampleProject();
  const source = save();
  const raw = JSON.parse(source);
  assert.equal(raw.format, 'Surfer3D');
  assert.equal(raw.version, 1);
  assert.deepEqual(raw.componentRefinement, { s1: 1 });
  for (const patch of raw.surfaces) {
    assert.equal(patch.boundary.filter(entry => 'surfaceGuide' in entry).length, 1);
    assert.deepEqual(patch.boundary.find(entry => entry.edgeId === shared).surfaceGuide.samples.map(sample => sample.t), [0, 0.5, 1]);
  }
  assert.equal('meshes' in raw, false);
  const loaded = parseProject(source);
  assert.equal(loaded.projectId, raw.project.id);
  assert.equal(loaded.name, raw.project.name);
  assert.equal(loaded.units, 'cm');
  assert.deepEqual(loaded.graph, document.graph);
  assert.deepEqual(loaded.nextIds, document.nextIds);
  assert.equal(serializeProject(loaded), source);

  const reopened = createDocument();
  reopened.replace(loaded.graph, loaded.nextIds);
  assert.equal(reopened.canUndo, false);
  assert.equal(reopened.dispatch({ type: 'add-vertex', position: [3, 0, 0] }).id, 'v8');
  assert.equal(reopened.undo(), true);
  assert.deepEqual(reopened.graph, loaded.graph);
});

test('a legacy .surfer3d project opens with the same data and saves in S3D', () => {
  const { save } = sampleProject();
  const { project, construction, surfaces, componentRefinement, nextIds } = JSON.parse(save());
  const legacy = { schemaVersion: 3, projectId: project.id, name: project.name, units: project.units,
    ...construction, surfaces, componentRefinement, nextIds };
  const restored = parseProject(JSON.stringify(legacy));
  assert.deepEqual(restored, parseProject(save()));
  assert.equal(serializeProject(restored), save());
  assert.throws(() => parseProject(JSON.stringify({ ...legacy, schemaVersion: 4 })), /Unsupported project version/);
});

test('opening reuses validated meshes while export can extend its own mesh map', () => {
  const { save } = sampleProject();
  const loaded = parseProject(save());
  const exported = generateSurfaceMeshes(loaded.graph);
  const first = exported.get('s1');
  exported.clear();
  assert.strictEqual(generateSurfaceMeshes(loaded.graph).get('s1'), first);
  const document = createDocument();
  document.replace(loaded.graph, loaded.nextIds);
  assert.strictEqual(document.surfaceMeshes().get('s1'), first);
});

test('opening rejects damaged references, values, component settings, and a third surface', () => {
  const { document, save, shared, third } = sampleProject();
  const before = document.graph;
  const reject = (change, pattern) => {
    const raw = JSON.parse(save());
    change(raw);
    assert.throws(() => parseProject(JSON.stringify(raw)), pattern);
    assert.equal(document.graph, before);
    assert.equal(document.canUndo, true);
  };
  assert.throws(() => parseProject('{'), /valid JSON/);
  reject(project => { project.version = 2; }, /Unsupported S3D project version/);
  reject(project => { project.format = 'Other'; }, /Unrecognized project format/);
  reject(project => { project.construction.vertices[0].position[0] = '0'; }, /finite number/);
  reject(project => { project.construction.vertices.push(project.construction.vertices[0]); }, /Duplicate entity ID v1/);
  reject(project => { project.construction.edges[0].startVertexId = 'v200'; }, /Edge e1 refers to missing vertex v200/);
  reject(project => { project.surfaces[0].boundary[0].edgeId = 'e200'; }, /Surface s1 refers to missing edge e200/);
  reject(project => {
    const side = project.surfaces[0].boundary.find(entry => entry.edgeId === shared);
    side.surfaceGuide.samples = side.surfaceGuide.samples.slice(1);
  }, /distinct start and end direction guides/);
  reject(project => { project.componentRefinement.s2 = 2; }, /exactly one refinement/);
  reject(project => { project.nextIds.vertex = 1; }, /counters must follow/);
  reject(project => {
    project.surfaces.push({
      id: 's3', boundary: orderBoundary({ ...before, surfaces: new Map() }, third),
      shape: { mode: 'guided', bulgeMeters: 0 }, topology: 'radial', normalFlipped: false,
    });
  }, /Edge e1[^\n]+s1, s2, s3/);

  const broken = { ...before, vertices: new Map() };
  assert.throws(() => document.replace(broken), /vertex no longer exists/);
  assert.equal(document.graph, before);
  assert.equal(document.canUndo, true);
});

test('loaded Minimal partitions stay attached to their original boundary samples', () => {
  const document = createDocument();
  const vertices = [[0, 0, 0], [2, 0, 0], [1, 1, 0]].map(position => document.dispatch({ type: 'add-vertex', position }));
  const edges = vertices.map((start, i) => document.dispatch({ type: 'add-edge', start, end: vertices[(i + 1) % 3] }).id);
  document.dispatch({ type: 'create-surface', edges, topology: 'minimal', shape: 'flat', normalFlipped: false });
  const source = serializeProject({ projectId: 'triangle', name: 'Triangle', units: 'm', graph: document.graph, nextIds: document.nextIds });
  assert.equal(parseProject(source).graph.surfaces.get('s1').minimalPartition, null);
  const invalid = JSON.parse(source);
  invalid.surfaces[0].minimalPartition = [[0, 1, 2, 3], [0, 3, 4, 5]];
  assert.throws(() => parseProject(JSON.stringify(invalid)), /invalid saved Minimal partition/);
});

test('twenty edits followed by ten Undo and Redo operations preserve references after reopening', () => {
  const { save } = sampleProject();
  const loaded = parseProject(save());
  const document = createDocument();
  document.replace(loaded.graph, loaded.nextIds);
  const snapshots = [document.graph];
  for (let i = 1; i <= 20; i++) {
    document.dispatch({ type: 'move-vertex', id: 'v6', position: [0, 0, 1 + i / 10] });
    snapshots.push(document.graph);
  }
  for (let i = 19; i >= 10; i--) {
    assert.ok(document.undo());
    assert.equal(document.graph, snapshots[i]);
  }
  for (let i = 11; i <= 20; i++) {
    assert.ok(document.redo());
    assert.equal(document.graph, snapshots[i]);
    assert.deepEqual(document.graph.edges, loaded.graph.edges);
    assert.deepEqual(document.graph.surfaces, loaded.graph.surfaces);
  }
});
