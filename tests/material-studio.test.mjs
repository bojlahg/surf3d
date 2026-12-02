import assert from 'node:assert/strict';
import { test } from 'node:test';
import { documentUvAtlas } from '../src/core/uv.ts';
import { createDocument } from '../src/project/document.ts';
import { serializeProject } from '../src/project/file.ts';
import { buildRecipe } from '../src/project/recipe.ts';
import { dilateBakePixels, measureBakeUv, validateBakeUv } from '../src/material-studio/bake-data.ts';
import { createBakeMaterial, createMaterialUniforms, createPreviewMaterial, updateMaterialUniforms } from '../src/material-studio/material-shader.ts';
import { assignPreset, library } from '../src/material-studio/model.ts';
import { loadSurferModel } from '../src/material-studio/surfer-model.ts';

test('switching between brushed and volumetric presets updates the preview finish', () => {
  const oak = assignPreset('oak');
  const uniforms = createMaterialUniforms(oak);
  const preview = createPreviewMaterial(uniforms, true);
  const base = createPreviewMaterial(uniforms, false);
  const woodFamily = base.defines.STUDIO_FAMILY;
  assert.equal(preview.anisotropy, 0);
  updateMaterialUniforms(uniforms, assignPreset('steel'), preview, base);
  assert.equal(uniforms.studioBrushed.value, true);
  assert.ok(preview.anisotropy > 0);
  assert.notEqual(base.defines.STUDIO_FAMILY, woodFamily);
  assert.equal(preview.defines.STUDIO_FAMILY, base.defines.STUDIO_FAMILY);
  updateMaterialUniforms(uniforms, assignPreset('copper'), preview, base);
  assert.equal(uniforms.studioBrushed.value, true);
  assert.ok(preview.anisotropy > 0);
  updateMaterialUniforms(uniforms, oak, preview, base);
  assert.equal(uniforms.studioBrushed.value, false);
  assert.equal(preview.anisotropy, 0);
  assert.equal(base.defines.STUDIO_FAMILY, woodFamily);
  preview.dispose();
  base.dispose();
});

test('catalog layouts keep independent metric dimensions and update both shader passes', () => {
  assert.equal(new Set(library.map(preset => preset.id)).size, library.length);
  const brick = assignPreset('brick-running', undefined, 9);
  assert.deepEqual(brick.layout, { width: 0.25, height: 0.065, joint: 0.01 });
  assert.notEqual(brick.layout, assignPreset('brick-running').layout);

  const tile = assignPreset('glazed-hex', undefined, 43);
  const edited = { ...tile, layout: { width: 0.21, height: 0.19, joint: 0.006 } };
  const uniforms = createMaterialUniforms(brick);
  const preview = createPreviewMaterial(uniforms, true);
  const bake = createBakeMaterial(edited);
  assert.equal(preview.clearcoat, 0);
  assert.notEqual(uniforms.studioLayout.value, bake.uniforms.studioLayout.value);
  updateMaterialUniforms(uniforms, edited, preview);
  assert.equal(preview.clearcoat, 1);
  assert.deepEqual(uniforms.studioElement.value.toArray(), [0.21, 0.19]);
  for (const name of ['studioElement', 'studioJoint']) {
    assert.deepEqual(uniforms[name].value.toArray(), bake.uniforms[name].value.toArray());
  }
  for (const name of ['studioLayout', 'studioLayoutSurface', 'studioSeed']) {
    assert.equal(uniforms[name].value, bake.uniforms[name].value);
  }
  updateMaterialUniforms(uniforms, assignPreset('clean-steel'), preview);
  assert.equal(preview.clearcoat, 0);
  preview.dispose();
  bake.dispose();
});

test('studio import retains object-local geometry, current UVs, and separate linked placements', () => {
  const { project, references } = buildRecipe({ version: 1, name: 'Studio fixture', operations: [
    { op: 'box', id: 'Case', size: [2, 1, 1], center: [5, 0, 0], refinement: 0 },
  ], uv: { layout: 'patches', packing: { resolution: 512, padding: 4 } } });
  const doc = createDocument();
  doc.replace(project.graph, project.nextIds);
  doc.dispatch({ type: 'create-instance', id: references.Case, offset: [0, 2, 0] });
  const model = loadSurferModel(serializeProject({ ...project, graph: doc.graph, nextIds: doc.nextIds }));
  const [source, copy] = model.parts;
  assert.equal(source.id, references.Case);
  assert.equal(source.name, 'Case');
  assert.deepEqual(source.position, [5, 0, 0]);
  assert.deepEqual(copy.position, [5, 2, 0]);
  assert.equal(copy.geometry, source.geometry);
  assert.equal(model.uvIssue, undefined);
  const atlas = documentUvAtlas(doc.graph, doc.surfaceMeshes());
  const expected = Float32Array.from([...doc.graph.surfaces.keys()].flatMap(id => atlas.uv.get(id).flat()));
  assert.deepEqual(source.geometry.uv, expected);
  assert.doesNotThrow(() => validateBakeUv([source]));
  assert.throws(() => validateBakeUv(model.parts), /Overlapping UV triangles/);
});

test('UV bake validation permits shared borders and mirrored charts and rejects unusable UV0', () => {
  const part = (uv, indices = [0, 1, 2]) => ({ name: 'Test face', geometry: { uv: uv && Float32Array.from(uv), indices: Uint32Array.from(indices) } });
  assert.doesNotThrow(() => validateBakeUv([part([0, 0, 1, 0, 1, 1, 0, 1], [0, 1, 2, 0, 3, 2])]));
  assert.throws(() => validateBakeUv([part([0, 0, 1, 0, 1, 0])]), /degenerate UV/);
  assert.throws(() => validateBakeUv([part([0, 0, 1.01, 0, 1, 1])]), /outside the 0–1 atlas/);
  assert.throws(() => validateBakeUv([part(undefined)]), /no UV0/);
});

test('bake metrics report atlas use, object scale, and directional UV stretch', () => {
  const part = (uv, scale = 1) => ({ name: 'Triangle', scale, geometry: {
    positions: Float32Array.of(0, 0, 0, 1, 0, 0, 0, 1, 0), indices: Uint32Array.of(0, 1, 2), uv: Float32Array.from(uv),
  } });
  assert.deepEqual(measureBakeUv([part([0, 0, 0.5, 0, 0, 0.5])]), { uvArea: 0.125, surfaceArea: 0.5, stretchedFraction: 0 });
  const stretched = measureBakeUv([part([0, 0, 0, 0.5, 0.0625, 0], 2)]);
  assert.deepEqual(stretched, { uvArea: 0.015625, surfaceArea: 2, stretchedFraction: 1 });
});

test('padding fills only nearby empty texels and preserves the original channel values', () => {
  const size = 7, pixels = new Uint8Array(size * size * 4);
  const offset = (x, y) => (y * size + x) * 4;
  const color = (x, y) => Array.from(pixels.subarray(offset(x, y), offset(x, y) + 4));
  const red = [240, 80, 35, 255], green = [30, 110, 75, 255];
  pixels.set(red, offset(1, 3));
  pixels.set(green, offset(5, 3));
  dilateBakePixels(pixels, size, 2);
  assert.deepEqual(color(1, 3), red);
  assert.deepEqual(color(2, 4), red);
  assert.deepEqual(color(4, 4), green);
  assert.deepEqual(color(5, 3), green);
  assert.deepEqual(color(3, 0), [0, 0, 0, 0]);
});
