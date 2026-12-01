import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Box3 } from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { unwrapUv } from '../src/core/uv.ts';
import { editUvCharts, moveUv } from '../src/core/uv-edit.ts';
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

function fbxChildren(fbx, { start = 27, end = fbx.length } = {}) {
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

test('FBX records encode independent models, unfused quads, and local positions', async () => {
  const fbx = Buffer.from(await (await exportMesh(project().graph, 'Two patches', 'fbx')).arrayBuffer());
  assert.equal(fbx.subarray(0, 23).toString('binary'), 'Kaydara FBX Binary  \0\x1a\0');
  assert.equal(fbx.readUInt32LE(23), 7400);
  const roots = fbxChildren(fbx);
  const objects = roots.find(item => item.name === 'Objects');
  const parts = fbxChildren(fbx, objects);
  assert.deepEqual(parts.map(item => item.name), ['Geometry', 'Model', 'Geometry', 'Model']);
  const second = fbxChildren(fbx, parts[2]);
  assert.equal(second.some(item => item.name === 'LayerElementUV'), false);
  const verts = second.find(item => item.name === 'Vertices').payload;
  const faces = second.find(item => item.name === 'PolygonVertexIndex').payload;
  assert.equal(fbx.toString('ascii', verts, verts + 1), 'd');
  assert.equal(fbx.readUInt32LE(verts + 1), 27);
  assert.equal(fbx.readDoubleLE(verts + 13), 0);
  assert.deepEqual([0, 1, 2, 3].map(i => fbx.readInt32LE(faces + 13 + i * 4)), [0, 1, 4, -4]);
  const links = roots.find(item => item.name === 'Connections');
  assert.equal(fbxChildren(fbx, links).length, 4);
  const imported = new FBXLoader().parse(fbx.buffer.slice(fbx.byteOffset, fbx.byteOffset + fbx.byteLength), '');
  assert.equal(imported.children.filter(child => child.isMesh).length, 2);
  const bounds = new Box3().setFromObject(imported);
  assert.deepEqual(bounds.min.toArray(), [2, 0, 0]);
  assert.deepEqual(bounds.max.toArray(), [7, 1, 0]);
});

test('FBX exports hand-edited UVs with independent polygon-corner indices on a stitched mesh', async () => {
  const doc = createDocument();
  const refs = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [2, 0, 1], [2, 1, 1]]
    .map(position => doc.dispatch({ type: 'add-vertex', position }));
  const edges = [[0, 1], [1, 2], [2, 3], [3, 0], [1, 4], [4, 5], [5, 2]]
    .map(([a, b]) => doc.dispatch({ type: 'add-edge', start: refs[a], end: refs[b] }).id);
  for (const boundary of [edges.slice(0, 4), [edges[4], edges[5], edges[6], edges[1]]]) {
    doc.dispatch({ type: 'create-surface', edges: boundary, shape: 'flat', normalFlipped: false });
  }
  const settings = { layout: 'patches', axis: 'z', projection: 'planar', seams: new Set() };
  doc.dispatch({ type: 'set-uv', settings });
  const meshes = doc.surfaceMeshes();
  const original = unwrapUv(doc.graph, meshes);
  const edits = editUvCharts(original, [['s2']], moveUv([.25, -.125]));
  doc.dispatch({ type: 'set-uv', settings: { ...settings, edits } });
  const atlas = unwrapUv(doc.graph, meshes);
  const expected = [...meshes].map(([id, mesh]) => mesh.quads.flatMap(quad => quad.map(i => atlas.uv.get(id)[i])));

  for (const welded of [undefined, false]) {
    const binary = await (await exportMesh(doc.graph, 'Two UV islands', 'fbx', welded)).arrayBuffer();
    const fbx = Buffer.from(binary);
    const root = fbxChildren(fbx).find(item => item.name === 'Objects');
    const parts = fbxChildren(fbx, root).filter(item => item.name === 'Geometry');
    const readArray = (nodes, name, stride, read) => {
      const { payload } = nodes.find(item => item.name === name);
      return Array.from({ length: fbx.readUInt32LE(payload + 1) }, (_, i) => read(payload + 13 + i * stride));
    };
    const readIndices = (nodes, name) => readArray(nodes, name, 4, fbx.readInt32LE.bind(fbx));
    const readValues = (nodes, name) => readArray(nodes, name, 8, fbx.readDoubleLE.bind(fbx));
    assert.equal(parts.length, welded === false ? 2 : 1);
    for (const [index, part] of parts.entries()) {
      const geometry = fbxChildren(fbx, part);
      const uvLayer = fbxChildren(fbx, geometry.find(item => item.name === 'LayerElementUV'));
      const uvIndices = readIndices(uvLayer, 'UVIndex');
      const uvPoints = readValues(uvLayer, 'UV');
      const corners = uvIndices.map(i => uvPoints.slice(i * 2, i * 2 + 2));
      assert.deepEqual(corners, welded === false ? expected[index] : expected.flat());
      assert.ok(uvPoints.every(Number.isFinite));
      if (welded === false) continue;

      assert.equal(readValues(geometry, 'Vertices').length / 3, 15);
      const normalLayer = fbxChildren(fbx, geometry.find(item => item.name === 'LayerElementNormal'));
      const normals = readValues(normalLayer, 'Normals');
      const points = readIndices(geometry, 'PolygonVertexIndex').map(i => i < 0 ? -i - 1 : i);
      assert.equal(normals.length, points.length * 3);
      const boundary = expected[0].length;
      const first = new Set(points.slice(0, boundary));
      const shared = [...new Set(points.slice(boundary))].filter(i => first.has(i));
      assert.equal(shared.length, 3);
      for (const point of shared) {
        const a = points.indexOf(point), b = points.indexOf(point, boundary);
        assert.notEqual(uvIndices[a], uvIndices[b]);
        assert.notDeepEqual(normals.slice(a * 3, a * 3 + 3), normals.slice(b * 3, b * 3 + 3));
      }
    }
    const imported = new FBXLoader().parse(binary, '');
    for (const child of imported.children) {
      const { uv, position } = child.geometry.attributes;
      assert.equal(uv.count, position.count);
      assert.ok(uv.array.every(Number.isFinite));
    }
  }
});

test('mesh exports reject projects with construction geometry alone', async () => {
  const document = createDocument();
  document.dispatch({ type: 'add-vertex', position: [0, 0, 0] });
  for (const format of ['fbx', 'glb', 'obj', 'ply']) {
    await assert.rejects(exportMesh(document.graph, 'Empty', format), /Create at least one surface/);
  }
});
