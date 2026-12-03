import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BoxGeometry } from 'three';
import { buildEdgeField, edgesPerFace } from '../src/material-studio/edge-fields.ts';

const faceEdges = (table, face) => Array.from({ length: edgesPerFace }, (_, slot) => {
  const start = (face * edgesPerFace + slot) * 8;
  return { a: table.values.slice(start, start + 3), angle: table.values[start + 3],
    b: table.values.slice(start + 4, start + 7), boundary: !!table.values[start + 7] };
}).filter(edge => edge.angle || edge.boundary);

test('triangulated cube faces share their rim across the internal flat diagonal and imported seams', () => {
  const box = new BoxGeometry(1, 1, 1);
  const field = buildEdgeField({ positions: box.getAttribute('position').array, indices: Uint32Array.from(box.index.array) });
  box.dispose();
  assert.equal(field.openEdges, 0);
  assert.equal(field.ambiguousEdges, 0);
  const rim = faceEdges(field, 0);
  assert.equal(rim.length, 4);
  assert.deepEqual(new Set(faceEdges(field, 1).map(edge => `${edge.a}:${edge.b}`)), new Set(rim.map(edge => `${edge.a}:${edge.b}`)));
  assert.ok(rim.every(edge => edge.angle === 90 && Math.hypot(...edge.a.map((value, i) => value - edge.b[i])) === 1));
});

test('edge fields distinguish cavities and keep nearby disconnected surfaces independent', () => {
  const geometry = {
    positions: Float32Array.of(0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 1, 1, 1, 1, 0, 1,
      0.01, 0.01, 0.01, 0.99, 0.01, 0.01, 0.99, 0.99, 0.01),
    indices: Uint32Array.of(0, 1, 2, 0, 2, 3, 1, 5, 4, 1, 4, 2, 6, 7, 8),
  };
  const field = buildEdgeField(geometry);
  assert.equal(field.ambiguousEdges, 0);
  assert.equal(field.openEdges, 9);
  assert.deepEqual(faceEdges(field, 0).filter(edge => !edge.boundary).map(edge => edge.angle), [-90]);
  assert.ok(faceEdges(field, 4).every(edge => edge.boundary));
});
