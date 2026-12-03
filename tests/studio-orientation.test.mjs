import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BoxGeometry } from 'three';
import { decalFrame } from '../src/material-studio/decals.ts';
import { principalAxis } from '../src/material-studio/orientation.ts';

test('PCA uses the principal stock direction independently of the source pivot', () => {
  const box = new BoxGeometry(4, 0.2, 0.2);
  box.rotateZ(Math.PI / 3);
  box.translate(4, -1, 2);
  const axis = principalAxis({ positions: box.getAttribute('position').array, indices: Uint32Array.from(box.index.array) });
  box.dispose();
  assert.ok(Math.abs(axis[0] - 0.5) < 1e-6);
  assert.ok(Math.abs(axis[1] - Math.sqrt(3) / 2) < 1e-6);
  assert.ok(Math.abs(axis[2]) < 1e-6);
});

test('a decal derives its anchor and frame from original geometry independently of UVs', () => {
  const geometry = { positions: Float32Array.of(0, 0, 0, 1, 0, 0, 0, 1, 0), indices: Uint32Array.of(0, 1, 2) };
  const decal = { barycentric: [0.25, 0.25, 0.5], roll: 90, offset: [0.125, 0, 0.1], size: 0.5, aspect: 2 };
  const frame = decalFrame(geometry, 0, decal);
  assert.deepEqual(frame.origin, [0.375, 0.5, 0.1]);
  assert.deepEqual(frame.n, [0, 0, 1]);
  assert.ok(Math.abs(frame.u[1] - 2) < 1e-7 && Math.abs(frame.v[0] + 4) < 1e-7);
  assert.deepEqual(decalFrame({ ...geometry, uv: Float32Array.of(1, 0, 0, 0, 0, 1) }, 0, decal), frame);
});
