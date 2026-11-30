import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chooseWorkplane } from '../src/tools/plane-snap.ts';

test('the strongest camera axis selects the same plane from either side', () => {
  assert.equal(chooseWorkplane({ x: -1, y: 0, z: 0 }), 'YZ');
  assert.equal(chooseWorkplane({ x: 0, y: 1, z: 0 }), 'XZ');
  assert.equal(chooseWorkplane({ x: 0, y: 0, z: -1 }), 'XY');
});

test('the first selection breaks tied scores consistently', () => {
  const diagonal = Math.SQRT1_2;
  assert.equal(chooseWorkplane({ x: 0, y: diagonal, z: diagonal }), 'XZ');
  assert.equal(chooseWorkplane({ x: diagonal, y: 0, z: diagonal }), 'XY');
});

test('the active plane changes only when another normal wins by at least 0.10', () => {
  const direction = (z) => ({ x: Math.sqrt(1 - 0.6 ** 2 - z ** 2), y: 0.6, z });

  assert.equal(chooseWorkplane(direction(0.699), 'XZ'), 'XZ');
  assert.equal(chooseWorkplane(direction(0.7), 'XZ'), 'XY');
  assert.equal(chooseWorkplane(direction(0.701), 'XZ'), 'XY');
  assert.equal(chooseWorkplane({ x: 0, y: 0.72, z: Math.sqrt(1 - 0.72 ** 2) }, 'XY'), 'XY');
  assert.equal(chooseWorkplane({ x: 0, y: 1, z: 0 }, 'XY'), 'XZ');
});
