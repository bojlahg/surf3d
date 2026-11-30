import assert from 'node:assert/strict';
import { test } from 'node:test';
import { exportGlb } from '../src/io/glb-export.ts';
import { createDocument } from '../src/project/document.ts';

function box() {
  const document = createDocument();
  const vertices = Array.from({ length: 8 }, (_, i) => document.dispatch({
    type: 'add-vertex', position: [i & 1 ? 2 : 0, i & 2 ? 1 : 0, i & 4 ? 0.5 : 0],
  }));
  const edges = new Map();
  for (const face of [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]]) {
    const contour = face.map((a, i) => {
      const b = face[(i + 1) % 4];
      const key = Math.min(a, b) + ':' + Math.max(a, b);
      if (!edges.has(key)) edges.set(key, document.dispatch({ type: 'add-edge', start: vertices[a], end: vertices[b] }).id);
      return edges.get(key);
    });
    document.dispatch({ type: 'create-surface', edges: contour, shape: 'flat', normalFlipped: false });
  }
  document.dispatch({ type: 'add-edge', start: vertices[0], end: { kind: 'point', position: [20, 20, 20] } });
  return document;
}

test('GLB contains only triangulated patches at Y-up meter scale with hard exterior normals', async () => {
  const fileReader = globalThis.FileReader;
  // GLTFExporter reads its binary Blob through FileReader in a browser.
  globalThis.FileReader = class {
    readAsArrayBuffer(blob) {
      void blob.arrayBuffer().then(result => { this.result = result; this.onloadend?.(); });
    }
  };
  const document = box();
  const before = document.graph;
  let data;
  try { data = await exportGlb(before, 'Acceptance Box'); }
  finally { globalThis.FileReader = fileReader; }
  assert.equal(document.graph, before);
  assert.equal(document.canUndo, true);
  const buffer = Buffer.from(data);
  assert.equal(buffer.toString('ascii', 0, 4), 'glTF');
  assert.equal(buffer.readUInt32LE(4), 2);
  assert.equal(buffer.readUInt32LE(8), buffer.length);
  const jsonEnd = 20 + buffer.readUInt32LE(12);
  const gltf = JSON.parse(buffer.toString('utf8', 20, jsonEnd));
  assert.equal(buffer.toString('ascii', jsonEnd + 4, jsonEnd + 8), 'BIN\0');
  assert.equal(gltf.meshes.length, 6);
  assert.equal(gltf.nodes.find(node => node.name === 'Acceptance Box').children.length, 6);
  assert.equal(gltf.materials.length, 1);
  assert.equal(gltf.cameras, undefined);
  assert.equal(gltf.images, undefined);
  const vector = (index, i) => {
    const accessor = gltf.accessors[index];
    assert.equal(accessor.componentType, 5126);
    const view = gltf.bufferViews[accessor.bufferView];
    const offset = jsonEnd + 8 + (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0) + i * (view.byteStride ?? 12);
    return [0, 4, 8].map(byte => buffer.readFloatLE(offset + byte));
  };
  const positions = [];
  for (const mesh of gltf.meshes) {
    assert.equal(mesh.primitives.length, 1);
    const { attributes, indices, mode = 4 } = mesh.primitives[0];
    assert.equal(mode, 4);
    assert.equal(gltf.accessors[indices].count, 24);
    assert.deepEqual(Object.keys(attributes).sort(), ['NORMAL', 'POSITION']);
    for (let i = 0; i < gltf.accessors[attributes.POSITION].count; i++) {
      const p = vector(attributes.POSITION, i);
      const n = vector(attributes.NORMAL, i);
      assert.ok([...p, ...n].every(Number.isFinite));
      const outward = n.reduce((dot, coordinate, axis) => dot + coordinate * (p[axis] - [1, 0.5, 0.25][axis]), 0);
      assert.ok(outward > 0);
      positions.push(p);
    }
  }
  assert.deepEqual([0, 1, 2].map(axis => Math.min(...positions.map(p => p[axis]))), [0, 0, 0]);
  assert.deepEqual([0, 1, 2].map(axis => Math.max(...positions.map(p => p[axis]))), [2, 1, 0.5]);
});

test('GLB refuses an empty mesh and reports all invalid patches before exporting', async () => {
  await assert.rejects(exportGlb(createDocument().graph, 'Empty'), /Create at least one surface/);
  const graph = box().graph;
  const surfaces = new Map(graph.surfaces);
  for (const id of ['s1', 's2']) surfaces.set(id, { ...surfaces.get(id), bulge: -1 });
  await assert.rejects(exportGlb({ ...graph, surfaces }, 'Invalid'), /Surface s1[^\n]+nonnegative[\s\S]+Surface s2[^\n]+nonnegative/);
});
