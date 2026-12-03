import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BoxGeometry } from 'three';
import { inflateSync } from 'node:zlib';
import { validateBakeUv } from '../src/material-studio/bake-data.ts';
import { packOrm, packUnityUrp } from '../src/material-studio/baked-export.ts';
import { encodeDataPng } from '../src/material-studio/rgba-png.ts';
import { studioRegions } from '../src/material-studio/face-groups.ts';
import { unwrapStudioModel } from '../src/material-studio/unwrap.ts';

test('Auto UV generates a deterministic atlas for linked objects and keeps source triangles stable', () => {
  const box = new BoxGeometry(1, 2, 3);
  const geometry = { positions: box.getAttribute('position').array, normals: box.getAttribute('normal').array,
    indices: Uint32Array.from(box.index.array) };
  const model = { name: 'Two objects without UVs', parts: [
    { id: 'one', name: 'One', position: [0, 0, 0], geometry }, { id: 'two', name: 'Two', position: [3, 0, 0], geometry },
  ] };
  const options = { resolution: 512, padding: 4 };
  const generated = unwrapStudioModel(model, options), repeated = unwrapStudioModel(model, options);
  validateBakeUv(generated.parts);
  assert.equal(geometry.uv, undefined);
  for (const [index, { geometry: output }] of generated.parts.entries()) {
    assert.deepEqual(output.uv, repeated.parts[index].geometry.uv);
    assert.equal(output.indices.length, geometry.indices.length);
    for (const [corner, vertex] of output.indices.entries()) {
      const original = geometry.indices[corner];
      assert.deepEqual(output.positions.subarray(vertex * 3, vertex * 3 + 3), geometry.positions.subarray(original * 3, original * 3 + 3));
      assert.deepEqual(output.normals.subarray(vertex * 3, vertex * 3 + 3), geometry.normals.subarray(original * 3, original * 3 + 3));
    }
  }
  const groups = [{ id: 'group', partId: 'one', name: 'Front', faces: [0, 1] }];
  const regions = studioRegions(generated, groups);
  assert.deepEqual([...regions.parts[1].sourceFaces], [0, 1]);
  assert.equal(regions.parts[1].projectionPositions, geometry.positions);
  validateBakeUv(regions.parts);
  box.dispose();
});

test('glTF ORM preserves linear channels and supplies white when AO was skipped', () => {
  const maps = new Map([
    ['Metallic', Uint8Array.of(128, 127, 126, 255)], ['Roughness', Uint8Array.of(63, 62, 61, 255)],
  ]);
  assert.deepEqual([...packOrm({ maps })], [255, 63, 128, 255]);
  maps.set('Ambient occlusion', Uint8Array.of(42, 41, 40, 255));
  assert.deepEqual([...packOrm({ maps })], [42, 63, 128, 255]);
});

test('Unity URP PNG keeps metallic and occlusion data at zero smoothness', async () => {
  const maps = new Map([
    ['Metallic', Uint8Array.of(128, 128, 128, 255)], ['Roughness', Uint8Array.of(255, 255, 255, 255)],
    ['Ambient occlusion', Uint8Array.of(42, 42, 42, 255)],
  ]);
  const packed = packUnityUrp({ maps });
  assert.deepEqual([...packed], [128, 42, 0, 0]);
  const blob = await encodeDataPng(packed, 1);
  const png = Buffer.from(await blob.arrayBuffer());
  assert.equal(png.readUInt32BE(16), 1);
  assert.equal(png.toString('ascii', 37, 41), 'IDAT');
  assert.deepEqual([...inflateSync(png.subarray(41, 41 + png.readUInt32BE(33)))], [0, 128, 42, 0, 0]);
});
