import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { documentUvAtlas } from '../src/core/uv.ts';
import { createDocument } from '../src/project/document.ts';
import { serializeProject } from '../src/project/file.ts';
import { buildRecipe } from '../src/project/recipe.ts';
import { dilateBakePixels, measureBakeUv, validateBakeUv } from '../src/material-studio/bake-data.ts';
import { materialBakeChannels } from '../src/material-studio/baker.ts';
import { automaticLayoutPlane } from '../src/material-studio/layout-plane.ts';
import { createBakeMaterial, createMaterialUniforms, createPreviewMaterial, updateMaterialUniforms } from '../src/material-studio/material-shader.ts';
import { assignPreset, getPreset, library } from '../src/material-studio/model.ts';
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
  assert.deepEqual(brick.layout, { width: 0.25, height: 0.065, joint: 0.01, depth: 0.12 });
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

test('a single part plane and masonry depth are shared by live and UV shader passes', () => {
  const lid = Float32Array.of(-1, -0.03, -0.5, 1, 0.03, 0.5);
  const wall = Float32Array.of(-1, -0.5, -0.03, 1, 0.5, 0.03);
  const side = Float32Array.of(-0.03, -1, -0.5, 0.03, 1, 0.5);
  assert.equal(automaticLayoutPlane(lid), 'xz');
  assert.equal(automaticLayoutPlane(wall), 'xy');
  assert.equal(automaticLayoutPlane(side), 'zy');

  const brick = assignPreset('mas01');
  const live = createMaterialUniforms(brick, automaticLayoutPlane(lid));
  const bake = createBakeMaterial(brick, automaticLayoutPlane(lid));
  assert.equal(live.studioLayoutPlane.value, 1);
  assert.equal(live.studioLayoutPlane.value, bake.uniforms.studioLayoutPlane.value);
  assert.equal(live.studioLayoutDepth.value, 0.12);
  assert.equal(live.studioLayoutDepth.value, bake.uniforms.studioLayoutDepth.value);
  const flattened = { ...brick, layoutPlane: 'zy', layout: { ...brick.layout, depth: 0 } };
  updateMaterialUniforms(live, flattened);
  assert.equal(live.studioLayoutPlane.value, 2);
  assert.equal(live.studioLayoutDepth.value, 0);
  updateMaterialUniforms(live, brick);
  assert.equal(live.studioLayoutPlane.value, 1);
  assert.equal(live.studioLayoutDepth.value, 0.12);
  assert.equal(createMaterialUniforms(assignPreset('pat10')).studioLayoutDepth.value, 0);
  bake.dispose();
});

test('raised masonry specializes the lit preview and keeps one relief parameter for preview and baking', () => {
  const solid = assignPreset('dry-stack-relief');
  const original = assignPreset('b14');
  const uniforms = createMaterialUniforms(original);
  const preview = createPreviewMaterial(uniforms, true), base = createPreviewMaterial(uniforms, false);
  assert.equal(preview.defines.STUDIO_RUBBLE_PARALLAX, 0);
  assert.equal(original.layout.relief, undefined);
  assert.equal(solid.layout.relief, 0.048);
  assert.ok(solid.layout.depth > 0);
  const edited = { ...solid, layout: { ...solid.layout, relief: 0.036, depth: 0.26 } };
  updateMaterialUniforms(uniforms, edited, preview, base);
  const bake = createBakeMaterial(edited);
  assert.equal(preview.defines.STUDIO_RUBBLE_PARALLAX, 1);
  assert.equal(base.defines.STUDIO_RUBBLE_PARALLAX, 0);
  assert.equal(bake.defines.STUDIO_RUBBLE_PARALLAX, 0);
  assert.equal(uniforms.studioLayoutRelief.value, 0.036);
  assert.equal(bake.uniforms.studioLayoutRelief.value, 0.036);
  assert.equal(uniforms.studioLayoutDepth.value, 0.26);
  assert.equal(bake.uniforms.studioLayoutDepth.value, 0.26);
  updateMaterialUniforms(uniforms, { ...solid, layout: { ...solid.layout, depth: 0 } });
  assert.equal(uniforms.studioLayoutDepth.value, solid.layout.depth);
  updateMaterialUniforms(uniforms, original, preview);
  assert.equal(preview.defines.STUDIO_RUBBLE_PARALLAX, 0);
  assert.equal(uniforms.studioLayoutRelief.value, 0);
  preview.dispose();
  base.dispose();
  bake.dispose();
});

test('the library exposes material catalog codes as independently assignable recipes', () => {
  const counts = { MAS: 24, PAT: 42, STO: 36, WOD: 30, MET: 40, POL: 30, GLS: 14, CER: 12,
    FAB: 35, TER: 40, ORG: 20, FOD: 18, LIQ: 18, STY: 23, B: 14 };
  const expected = Object.entries(counts).flatMap(([group, count]) =>
    Array.from({ length: count }, (_, index) => group + String(index + 1).padStart(2, '0')));
  const actual = library.flatMap(({ code }) => code ? [code] : []);
  assert.deepEqual(actual.toSorted(), expected.toSorted());
  for (const code of expected) {
    const preset = getPreset(code.toLowerCase());
    const assignment = assignPreset(preset.id);
    assert.equal(preset.code, code);
    assert.ok(preset.category && /^#[\da-f]{6}$/i.test(assignment.tint), code);
    assert.ok(assignment.size > 0 && assignment.roughness >= 0 && assignment.roughness <= 1, code);
    const uniforms = createMaterialUniforms(assignment);
    if (preset.profile?.effect) assert.ok(uniforms.studioDetailGroup.value > 0 && uniforms.studioEffect.value > 0, code);
  }
  const bonds = expected.filter(code => /^B\d/.test(code)).map(code => getPreset(code.toLowerCase()).layout);
  assert.equal(new Set(bonds.map(layout => JSON.stringify(layout))).size, 14);
});

test('catalog optics enable only the channels and preview features required by the selected recipes', () => {
  const opaque = assignPreset('mas01'), glass = assignPreset('gls01'), holes = assignPreset('met33');
  const hologram = assignPreset('sty12');
  assert.deepEqual(materialBakeChannels([opaque], false), ['Base color', 'Metallic', 'Roughness', 'Normal']);
  assert.deepEqual(materialBakeChannels([opaque, glass, holes, hologram], true),
    ['Base color', 'Metallic', 'Roughness', 'Normal', 'Opacity', 'Transmission', 'Emission', 'Height', 'Element ID']);
  const uniforms = createMaterialUniforms(hologram);
  const preview = createPreviewMaterial(uniforms, true);
  assert.equal(preview.transparent, true);
  assert.equal(preview.depthWrite, false);
  assert.equal(uniforms.studioAnimated.value, true);
  updateMaterialUniforms(uniforms, glass, preview);
  assert.equal(preview.transparent, false);
  assert.equal(preview.depthWrite, true);
  assert.ok(preview.transmission > 0);
  assert.equal(preview.ior, 1.5);
  updateMaterialUniforms(uniforms, holes, preview);
  assert.equal(preview.transmission, 0);
  assert.equal(preview.alphaTest, 0.5);
  updateMaterialUniforms(uniforms, opaque, preview);
  assert.equal(preview.alphaTest, 0);
  preview.dispose();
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
  const cornerNormals = [];
  const { positions, normals } = source.geometry;
  for (let i = 0; i < positions.length; i += 3) {
    if (positions[i] === 1 && positions[i + 1] === 0.5 && positions[i + 2] === 0.5) {
      cornerNormals.push(Array.from(normals.subarray(i, i + 3)));
    }
  }
  assert.equal(cornerNormals.length, 3);
  assert.equal(new Set(cornerNormals.map(normal => normal.join(','))).size, 3);
  const atlas = documentUvAtlas(doc.graph, doc.surfaceMeshes());
  const expected = Float32Array.from([...doc.graph.surfaces.keys()].flatMap(id => atlas.uv.get(id).flat()));
  assert.deepEqual(source.geometry.uv, expected);
  assert.doesNotThrow(() => validateBakeUv([source]));
  assert.throws(() => validateBakeUv(model.parts), /Overlapping UV triangles/);
});

test('studio import gives duplicated sphere seam vertices the same shading normal', () => {
  const sphere = readFileSync(new URL('../examples/19-sphere.s3d', import.meta.url), 'utf8');
  const { positions, normals } = loadSurferModel(sphere).parts[0].geometry;
  assert.equal(normals.length, positions.length);
  const previous = new Map();
  let shared = 0;
  for (let i = 0; i < positions.length; i += 3) {
    const key = positions.subarray(i, i + 3).join(',');
    const normal = normals.subarray(i, i + 3);
    if (previous.has(key)) {
      const difference = normal.map((value, axis) => value - previous.get(key)[axis]);
      assert.ok(Math.hypot(...difference) < 1e-6, key);
      shared++;
    } else {
      previous.set(key, normal);
    }
  }
  assert.ok(shared > 100);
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
