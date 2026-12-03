import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bakeGeometryMaps, createAoGrid } from '../src/material-studio/geometry-bake.ts';
import { geometryTriangle } from '../src/material-studio/ao-rays.ts';
import { createCurvatureField } from '../src/material-studio/curvature.ts';
import { studioRegions } from '../src/material-studio/face-groups.ts';

function part(id, positions, indices, uv, position = [0, 0, 0], scale = 1) {
  return { id, name: id, position, scale, geometry: { positions: Float32Array.from(positions.flat()),
    indices: Uint32Array.from(indices), uv: Float32Array.from(uv.flat()) } };
}

const size = 64;
const settings = { size, padding: 0, radius: 0.65, rays: 32 };
const at = (map, u, v) => Array.from(map.slice((Math.floor(v * size) * size + Math.floor(u * size)) * 4,
  (Math.floor(v * size) * size + Math.floor(u * size)) * 4 + 4));

test('coarse AO interpolates within a triangle and clears the samples on a new triangle', () => {
  const grid = createAoGrid(16, 4);
  const linear = (x, y) => (x + 2 * y) / 64;
  let samples = 0;
  grid.begin(0, 15, (x, y) => { samples++; return linear(x, y); });
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) assert.equal(grid.at(x, y), linear(x, y));
  assert.equal(samples, 25);
  grid.begin(3, 7, () => 0.875);
  assert.equal(grid.at(4, 2), 0.875);
});

test('ambient occlusion uses real world-space occluders even when only one part is baked', () => {
  const plane = [[-0.5, -0.5, 0], [0.5, -0.5, 0], [0.5, 0.5, 0], [-0.5, 0.5, 0]];
  const uv = [[0.05, 0.05], [0.95, 0.05], [0.95, 0.95], [0.05, 0.95]];
  const target = part('target', plane, [0, 1, 2, 0, 2, 3], uv);
  const roof = part('roof', plane, [0, 1, 2, 0, 2, 3], uv, [0, 0, 0.12], 0.55);
  const free = bakeGeometryMaps([target], ['target'], settings);
  const shadowed = bakeGeometryMaps([target, roof], ['target'], settings);
  const shortRadius = bakeGeometryMaps([target, roof], ['target'], { ...settings, radius: 0.08 });
  assert.deepEqual(at(free.ao, 0.5, 0.5), [255, 255, 255, 255]);
  assert.deepEqual(at(shortRadius.ao, 0.5, 0.5), [255, 255, 255, 255]);
  assert.ok(at(shadowed.ao, 0.5, 0.5)[0] < 110);
  assert.ok(at(shadowed.ao, 0.13, 0.13)[0] > at(shadowed.ao, 0.5, 0.5)[0]);
  assert.deepEqual(at(shadowed.ao, 0.01, 0.01), [0, 0, 0, 0]);
  assert.deepEqual(shadowed.curvature, free.curvature);
  assert.deepEqual(shadowed, bakeGeometryMaps([target, roof], ['target'], settings));
});

test('curvature distinguishes a convex edge from a concave edge across a UV seam', () => {
  const bake = depth => {
    const mesh = part('crease', [[0, 0, 0], [1, 0, 0], [1, 1, 0], [1, 1, 0], [1, 0, 0], [1, 0.5, depth]],
      [0, 1, 2, 3, 4, 5], [[0.08, 0.08], [0.43, 0.08], [0.43, 0.89], [0.58, 0.85], [0.58, 0.10], [0.91, 0.5]]);
    return bakeGeometryMaps([mesh], ['crease'], settings).curvature;
  };
  const convex = bake(-1), concave = bake(1);
  assert.equal(at(convex, 0.32, 0.42)[0], 128);
  assert.equal(at(concave, 0.32, 0.42)[0], 128);
  assert.ok(at(convex, 0.429, 0.46)[0] > 190);
  assert.ok(at(concave, 0.429, 0.46)[0] < 65);
  assert.ok(at(convex, 0.59, 0.46)[0] > 180);
  assert.ok(at(concave, 0.59, 0.46)[0] < 75);
});

test('a folded panel bakes the same curvature after flipping its planar diagonal', () => {
  const vertices = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [1, 1, 0], [1, 0, 0], [1, 0.5, -1]];
  const uv = [[0.08, 0.08], [0.43, 0.08], [0.43, 0.89], [0.08, 0.89], [0.58, 0.85], [0.58, 0.10], [0.91, 0.5]];
  const panel = part('panel', vertices, [0, 1, 2, 0, 2, 3, 4, 5, 6], uv);
  const flipped = part('panel', vertices, [0, 1, 3, 1, 2, 3, 4, 5, 6], uv);
  const first = bakeGeometryMaps([panel], ['panel'], settings).curvature;
  assert.ok(at(first, 0.429, 0.46)[0] > 190);
  assert.equal(at(first, 0.32, 0.42)[0], 128);
  assert.deepEqual(first, bakeGeometryMaps([flipped], ['panel'], settings).curvature);
  const regions = studioRegions({ name: 'Folded panel', parts: [panel] }, [{ id: 'trim', partId: 'panel', name: 'Trim', faces: [2] }]);
  assert.deepEqual(first, bakeGeometryMaps(regions.parts, ['panel', 'trim'], settings).curvature);
  assert.deepEqual(at(first, 0.429, 0.46), at(bakeGeometryMaps(regions.parts, ['panel'], settings).curvature, 0.429, 0.46));
});

test('splitting a straight hinge preserves its field and nearby disconnected triangles stay flat', () => {
  const a = [0, 0, 0], b = [0, 1, 0], mid = [0, 0.5, 0], left = [-1, 0.5, 0], right = [0, 0.5, -1];
  const full = [geometryTriangle(a, b, left), geometryTriangle(b, a, right)];
  const split = [geometryTriangle(a, mid, left), geometryTriangle(mid, b, left),
    geometryTriangle(b, mid, right), geometryTriangle(mid, a, right)];
  const nearby = geometryTriangle([-0.04, 0.3, 0.01], [0, 0.5, 0.01], [-0.04, 0.7, 0.01]);
  const original = createCurvatureField(full)(full[0]);
  const field = createCurvatureField([...split, nearby]);
  const refined = field(split[0]);
  for (const y of [0.01, 0.25, 0.49, 0.5, 0.51, 0.75, 0.99]) {
    assert.ok(original(-0.015, y, 0) > 0.35);
    assert.ok(Math.abs(original(-0.015, y, 0) - refined(-0.015, y, 0)) < 1e-12);
  }
  assert.equal(field(nearby), undefined);
});
