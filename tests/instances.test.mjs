import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { inspectSolids } from '../src/core/check-mesh.ts';
import { constructionObjects, identityTransform, objectRotation, objectTarget } from '../src/core/objects.ts';
import { exportScene } from '../src/io/mesh-data.ts';
import { exportMesh } from '../src/io/mesh-export.ts';
import { createDocument } from '../src/project/document.ts';
import { parseProject, serializeProject } from '../src/project/file.ts';
import { buildRecipe } from '../src/project/recipe.ts';

function box() {
  const { project } = buildRecipe({ version: 1, name: 'Copy test', operations: [
    { op: 'box', id: 'Body', center: [.5, 0, 0], size: [1, 1, 1], refinement: 0 },
  ] });
  const doc = createDocument();
  doc.replace(project.graph, project.nextIds);
  return { doc, project };
}

test('mirror welds a half box along the plane and keeps reflected winding outward', () => {
  const { doc } = box();
  const original = doc.graph;
  assert.throws(() => doc.dispatch({ type: 'mirror-object', id: 'o1', axis: 'x', offset: 0, weld: true }), /Remove the cap before welding/);
  assert.equal(doc.graph, original);
  doc.dispatch({ type: 'delete', entity: { kind: 'surface', id: 's1' } });
  const half = doc.graph;
  doc.dispatch({ type: 'mirror-object', id: 'o1', axis: 'x', offset: 0, weld: true });
  assert.equal(doc.graph.vertices.size, 12);
  assert.equal(doc.graph.surfaces.size, 10);
  assert.equal(constructionObjects(doc.graph).objects.size, 1);
  const [solid] = inspectSolids(doc.graph, doc.surfaceMeshes());
  assert.equal(solid.solid, true);
  assert.ok(Math.abs(solid.volumeM3 - 2) < 1e-12);
  assert.equal(doc.graph.edges.get('e1'), half.edges.get('e1'));
  assert.ok(doc.undo());
  assert.equal(doc.graph, half);
});

test('instances share construction and UVs, have independent transforms, and can become unique', async () => {
  const { doc, project } = box();
  doc.dispatch({ type: 'set-uv', settings: { layout: 'patches', projection: 'planar', axis: 'y', seams: new Set() } });
  const source = doc.graph;
  const meshes = doc.surfaceMeshes();
  doc.dispatch({ type: 'create-instance', id: 'o1', offset: [3, 0, 0] });
  assert.equal(doc.graph.vertices, source.vertices);
  assert.equal(doc.surfaceMeshes(), meshes);
  assert.deepEqual(objectTarget(doc.graph, new Set(['i1'])).pivot, [3.5, 0, 0]);
  doc.dispatch({ type: 'transform-objects', ids: ['i1'], transform: { ...identityTransform(), translation: [1, 2, 0], scale: 2 } });
  assert.equal(doc.graph.vertices, source.vertices);
  assert.equal(doc.surfaceMeshes(), meshes);
  const at = objectTarget(doc.graph, new Set(['i1'])).pivot;
  doc.dispatch({ type: 'transform-objects', ids: ['o1'], transform: { ...identityTransform(),
    quaternion: objectRotation([0, 90, 0]), translation: [0, 4, 0] } });
  assert.ok(objectTarget(doc.graph, new Set(['i1'])).pivot.every((value, i) => Math.abs(value - at[i]) < 1e-12));
  doc.dispatch({ type: 'translate-vertices', ids: [...doc.graph.vertices.keys()], delta: [0, 0.5, 0] });
  const editedPosition = objectTarget(doc.graph, new Set(['i1'])).pivot;
  assert.ok(Math.abs(editedPosition[1] - at[1] - 1) < 1e-12);
  const linked = doc.graph;
  const saved = parseProject(serializeProject({ ...project, graph: linked, nextIds: doc.nextIds }));
  assert.deepEqual(saved.graph, linked);
  const expanded = exportScene(linked);
  assert.equal(expanded.meshes.size, 12);
  assert.deepEqual(expanded.atlas.uv.get('s1'), expanded.atlas.uv.get('s7'));
  assert.ok(Math.abs(inspectSolids(linked, doc.surfaceMeshes()).find(part => part.id === 'i1').volumeM3 - 8) < 1e-12);
  const obj = await (await exportMesh(linked, 'Copy test', 'obj', true)).text();
  assert.equal((obj.match(/^g Surface_/gm) ?? []).length, 12);
  const fbx = await (await exportMesh(linked, 'Copy test', 'fbx', true)).arrayBuffer();
  assert.equal(new FBXLoader().parse(fbx, '').children.filter(child => child.isMesh).length, 2);
  const ply = Buffer.from(await (await exportMesh(linked, 'Copy test', 'ply', true)).arrayBuffer());
  assert.match(ply.subarray(0, ply.indexOf('end_header')).toString('ascii'), /element face 48/);
  globalThis.FileReader ??= class {
    readAsArrayBuffer(blob) { void blob.arrayBuffer().then(result => { this.result = result; this.onloadend?.(); }); }
  };
  const glb = Buffer.from(await (await exportMesh(linked, 'Copy test', 'glb', true)).arrayBuffer());
  const gltf = JSON.parse(glb.toString('utf8', 20, 20 + glb.readUInt32LE(12)));
  assert.equal(gltf.meshes.length, 2);
  doc.dispatch({ type: 'make-instance-unique', id: 'i1' });
  assert.equal(doc.graph.instances, undefined);
  assert.equal(doc.graph.surfaces.size, 12);
  assert.ok(objectTarget(doc.graph, new Set(['o9'])).pivot.every((value, i) => Math.abs(value - editedPosition[i]) < 1e-12));
  assert.ok(doc.undo());
  assert.equal(doc.graph, linked);
});

test('linked radial placements follow a changed source anchor and reject deleting the whole source', () => {
  const doc = createDocument();
  for (const x of [1, 2, 3]) doc.dispatch({ type: 'add-vertex', position: [x, 0, 0] });
  for (const [a, b] of [['v1', 'v2'], ['v2', 'v3']]) {
    doc.dispatch({ type: 'add-edge', start: { kind: 'vertex', id: a }, end: { kind: 'vertex', id: b } });
  }
  doc.dispatch({ type: 'radial-array', settings: { source: 'o1', axis: 'y', center: [0, 0, 0], count: 4, sweep: 360, linked: true } });
  assert.deepEqual(constructionObjects(doc.graph).children.get('g1'), ['o1', 'i1', 'i2', 'i3']);
  assert.equal(doc.graph.edges.size, 2);
  doc.dispatch({ type: 'delete', entity: { kind: 'vertex', id: 'v1' } });
  assert.ok([...doc.graph.instances.values()].every(part => part.source === 'o2'));
  doc.dispatch({ type: 'delete', entity: { kind: 'vertex', id: 'v3' } });
  const before = doc.graph;
  assert.throws(() => doc.dispatch({ type: 'delete', entity: { kind: 'vertex', id: 'v2' } }), /before deleting their source/);
  assert.equal(doc.graph, before);
});
