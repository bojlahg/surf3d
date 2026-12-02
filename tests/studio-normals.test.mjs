import assert from 'node:assert/strict';
import { test } from 'node:test';
import { studioNormals } from '../src/view/studio-normals.ts';

function meetingPatches(angle, connected = true) {
  const a = [0, 0, 0], b = [1, 0, 0];
  const far = [0, -Math.cos(angle), Math.sin(angle)];
  return new Map([
    ['s1', { origin: a, vertices: [a, b, [1, 1, 0], [0, 1, 0]],
      quads: [[0, 1, 2, 3]], boundarySamples: new Map([['e1', [a, b]]]) }],
    ['s2', { origin: connected ? a : [...a], vertices: [b, a, far, [1, far[1], far[2]]],
      quads: [[0, 1, 2, 3]], boundarySamples: new Map([[connected ? 'e1' : 'e2', [a, b]]]) }],
  ]);
}

test('Studio averages shallow seams while preserving corners and separate shells', () => {
  const angle = Math.PI / 6;
  const result = studioNormals(meetingPatches(angle));
  assert.equal(result.size, 2);
  for (const patch of result.values()) {
    assert.deepEqual(new Set(patch.map(({ index }) => index)), new Set([0, 1]));
    for (const { normal } of patch) {
      assert.ok(Math.abs(normal[0]) < 1e-12);
      assert.ok(Math.abs(normal[1] - Math.sin(angle / 2)) < 1e-12);
      assert.ok(Math.abs(normal[2] - Math.cos(angle / 2)) < 1e-12);
    }
  }
  assert.equal(studioNormals(meetingPatches(Math.PI / 2)).size, 0);
  assert.equal(studioNormals(meetingPatches(angle, false)).size, 0);
});
