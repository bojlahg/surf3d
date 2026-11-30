import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Box3 } from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { createDocument } from '../src/project/document.ts';
import { exportMesh } from '../src/io/mesh-export.ts';

function project() {
  const document = createDocument();
  for (const x of [2, 5]) {
    const refs = [[x, 0, 0], [x + 2, 0, 0], [x + 2, 1, 0], [x, 1, 0]]
      .map(position => document.dispatch({ type: 'add-vertex', position }));
    const edges = refs.map((start, i) => document.dispatch({ type: 'add-edge', start, end: refs[(i + 1) % 4] }).id);
    document.dispatch({ type: 'create-surface', edges, shape: 'flat', normalFlipped: false });
  }
  document.dispatch({ type: 'add-edge', start: { kind: 'vertex', id: 'v1' }, end: { kind: 'point', position: [-15, 0, 0] } });
  return document;
}

test('OBJ and PLY preserve quads, normals and world coordinates across multiple patches', async () => {
  const document = project();
  const source = document.graph;
  const obj = await (await exportMesh(source, 'Two patches', 'obj')).text();
  assert.equal((obj.match(/^v /gm) ?? []).length, 18);
  assert.equal((obj.match(/^vn 0 0 1$/gm) ?? []).length, 18);
  assert.equal((obj.match(/^f /gm) ?? []).length, 8);
  assert.match(obj, /^f 10\/\/10 11\/\/11 14\/\/14 13\/\/13$/m);
  assert.doesNotMatch(obj, /^v -15\b/m);

  const ply = Buffer.from(await (await exportMesh(source, 'Two patches', 'ply')).arrayBuffer());
  const headerLength = ply.indexOf('end_header\n') + 'end_header\n'.length;
  const header = ply.subarray(0, headerLength).toString('ascii');
  assert.match(header, /format binary_little_endian 1.0/);
  assert.match(header, /element vertex 18/);
  assert.match(header, /element face 8/);
  assert.equal(ply.readDoubleLE(headerLength), 2);
  assert.equal(ply.readDoubleLE(headerLength + 9 * 36), 5);
  assert.equal(ply.readFloatLE(headerLength + 32), 1);
  const face = headerLength + 18 * 36 + 4 * 17;
  assert.equal(ply.readUInt8(face), 4);
  assert.deepEqual([1, 5, 9, 13].map(offset => ply.readInt32LE(face + offset)), [9, 10, 13, 12]);
  assert.equal(ply.length, headerLength + 18 * 36 + 8 * 17);
  assert.equal(document.graph, source);
});

test('FBX records encode independent models, unfused quads, and local positions', async () => {
  const fbx = Buffer.from(await (await exportMesh(project().graph, 'Two patches', 'fbx')).arrayBuffer());
  assert.equal(fbx.subarray(0, 23).toString('binary'), 'Kaydara FBX Binary  \0\x1a\0');
  assert.equal(fbx.readUInt32LE(23), 7400);
  function children(start, end) {
    const items = [];
    while (start + 13 <= end) {
      const stop = fbx.readUInt32LE(start);
      if (!stop) break;
      assert.ok(start < stop && stop <= end);
      const size = fbx.readUInt32LE(start + 8);
      const nameEnd = start + 13 + fbx.readUInt8(start + 12);
      items.push({ name: fbx.toString('ascii', start + 13, nameEnd), payload: nameEnd, start: nameEnd + size, end: stop });
      start = stop;
    }
    return items;
  }
  const roots = children(27, fbx.length);
  const objects = roots.find(item => item.name === 'Objects');
  const parts = children(objects.start, objects.end);
  assert.deepEqual(parts.map(item => item.name), ['Geometry', 'Model', 'Geometry', 'Model']);
  const second = children(parts[2].start, parts[2].end);
  const verts = second.find(item => item.name === 'Vertices').payload;
  const faces = second.find(item => item.name === 'PolygonVertexIndex').payload;
  assert.equal(fbx.toString('ascii', verts, verts + 1), 'd');
  assert.equal(fbx.readUInt32LE(verts + 1), 27);
  assert.equal(fbx.readDoubleLE(verts + 13), 0);
  assert.deepEqual([0, 1, 2, 3].map(i => fbx.readInt32LE(faces + 13 + i * 4)), [0, 1, 4, -4]);
  const links = roots.find(item => item.name === 'Connections');
  assert.equal(children(links.start, links.end).length, 4);
  const imported = new FBXLoader().parse(fbx.buffer.slice(fbx.byteOffset, fbx.byteOffset + fbx.byteLength), '');
  assert.equal(imported.children.filter(child => child.isMesh).length, 2);
  const bounds = new Box3().setFromObject(imported);
  assert.deepEqual(bounds.min.toArray(), [2, 0, 0]);
  assert.deepEqual(bounds.max.toArray(), [7, 1, 0]);
});

test('mesh exports reject projects with construction geometry alone', async () => {
  const document = createDocument();
  document.dispatch({ type: 'add-vertex', position: [0, 0, 0] });
  for (const format of ['fbx', 'glb', 'obj', 'ply']) {
    await assert.rejects(exportMesh(document.graph, 'Empty', format), /Create at least one surface/);
  }
});
