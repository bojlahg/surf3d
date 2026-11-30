import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chooseWorkplane, intersectWorkplane, onPlaneVertices, pickVertex, snapToGrid, wheelTicks } from '../src/tools/plane-snap.ts';

test('the strongest camera axis selects the same plane from either side', () => {
  assert.equal(chooseWorkplane({ x: -1, y: 0, z: 0 }), 'YZ');
  assert.equal(chooseWorkplane({ x: 1, y: 0, z: 0 }), 'YZ');
  assert.equal(chooseWorkplane({ x: 0, y: 1, z: 0 }), 'XZ');
  assert.equal(chooseWorkplane({ x: 0, y: -1, z: 0 }), 'XZ');
  assert.equal(chooseWorkplane({ x: 0, y: 0, z: -1 }), 'XY');
  assert.equal(chooseWorkplane({ x: 0, y: 0, z: 1 }), 'XY');
});

test('ray placement respects the active plane coordinate and rejects invalid intersections', () => {
  assert.deepEqual(intersectWorkplane([0.2, 0.3, 2], [0, 0, -1], 'XY', 0.5), [0.2, 0.3, 0.5]);
  assert.deepEqual(intersectWorkplane([2, 0.3, 0.4], [-1, 0, 0], 'YZ', 0.5), [0.5, 0.3, 0.4]);
  assert.deepEqual(intersectWorkplane([0.2, 2, 0.4], [0, -1, 0], 'XZ', 0.5), [0.2, 0.5, 0.4]);
  assert.equal(intersectWorkplane([0, 0, 2], [1, 0, 0], 'XY', 0.5), null);
  assert.equal(intersectWorkplane([0, 0, 2], [0, 0, 1], 'XY', 0.5), null);
  assert.deepEqual(snapToGrid([0.16, 0.23, 0.55], 'XY', 0.1), [0.2, 0.2, 0.55]);
  assert.deepEqual(snapToGrid([-0.01, 0.23, 0.55], 'XY', 0.1), [0, 0.2, 0.55]);
});

test('vertex snapping filters depth before screen distance and breaks ties by ID', () => {
  const vertices = [
    { id: 'v2', position: [3, 0, 0.5] },
    { id: 'v1', position: [-3, 0, 0.5] },
    { id: 'v3', position: [0, 0, 0.6] },
  ];
  const project = ([x, y]) => ({ x, y });
  const pickAtDepth = (offset, distance = 0) => pickVertex(onPlaneVertices(vertices, 'XY', offset, 0.1, 1e-8), { x: 0, y: distance }, project);
  assert.equal(pickAtDepth(0.5), 'v1');
  assert.equal(pickAtDepth(0.6), 'v3');
  assert.equal(pickAtDepth(0.55), null);
  assert.equal(pickAtDepth(0.5, 20), null);
});

test('wheel deltas normalize pixels, lines, and pages without giant jumps', () => {
  assert.equal(wheelTicks(-100, 0), -1);
  assert.equal(wheelTicks(3, 1), 1);
  assert.equal(wheelTicks(1, 2), 1);
  assert.equal(wheelTicks(25, 0), 0.25);
  assert.equal(wheelTicks(100_000, 0), 10);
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
