import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { inspectSolids } from '../src/core/check-mesh.ts';
import { inspectUv, unwrapUv } from '../src/core/uv.ts';
import { generateSurfaceMeshes } from '../src/core/surfaces.ts';
import { packUvBounds } from '../src/core/uv-packing.ts';
import { applyUvEdits, deformUv, editUvCharts, mergeUvEdits, moveUv, packEditedUv, rotateUv, scaleUv, selectedUvCharts, uvFfdLattice, uvPivot, uvSelectionBounds } from '../src/core/uv-edit.ts';
import { exportObj } from '../src/io/polygon-export.ts';
import { createDocument } from '../src/project/document.ts';
import { buildRecipe, RecipeError } from '../src/project/recipe.ts';
import { parseProject, serializeProject } from '../src/project/file.ts';

const rotor = JSON.parse(readFileSync(new URL('../examples/20-hollow-cylinder.recipe.json', import.meta.url), 'utf8'));
const recipe = operations => ({ version: 1, name: 'Automation fixture', operations });

test('UV edits apply to whole joined islands and preserve hand-edited shapes through packing and save', () => {
  const input = structuredClone(rotor);
  input.uv = { layout: 'joined', projection: 'cylindrical', axis: 'y' };
  const { project } = buildRecipe(input);
  const doc = createDocument();
  doc.replace(project.graph);
  const meshes = doc.surfaceMeshes();
  const old = unwrapUv(doc.graph, meshes);
  const selected = selectedUvCharts(old, new Set(['s1']));
  assert.equal(selected.length, 1);
  assert.equal(selected[0].length, 16);
  const bounds = uvSelectionBounds(old, selected), pivot = uvPivot(bounds);
  const transform = point => scaleUv(pivot, .8)(rotateUv(pivot, .2)(moveUv([.1, -.06])(point)));
  const affine = editUvCharts(old, selected, transform);
  assert.deepEqual(affine[0].get('s1')[0], transform(old.uv.get('s1')[0]));
  doc.dispatch({ type: 'set-uv', settings: { ...doc.graph.uv, edits: affine } });
  const ready = unwrapUv(doc.graph, meshes);
  const handles = uvFfdLattice(uvSelectionBounds(ready, selected));
  assert.equal(handles.length, 9);
  const offsets = handles.map((_, i) => i === 4 ? [.004, .004] : [0, 0]);
  const ffdBounds = uvSelectionBounds(ready, selected);
  const ffd = deformUv(ffdBounds, offsets);
  assert.deepEqual(ffd(ffdBounds.low), ffdBounds.low);
  const center = uvPivot(ffdBounds);
  assert.ok(Math.abs(ffd(center)[0] - center[0] - .001) < 1e-10);
  const edits = mergeUvEdits(doc.graph.uv.edits, editUvCharts(ready, selected, ffd));
  doc.dispatch({ type: 'set-uv', settings: { ...doc.graph.uv, edits } });
  const deformed = unwrapUv(doc.graph, meshes);
  assert.equal(doc.graph.uv.edits.length, 1);
  assert.notDeepEqual(deformed.uv.get('s1'), ready.uv.get('s1'));
  const unaffected = old.charts.find(chart => !chart.includes('s1'))[0];
  assert.equal(deformed.uv.get(unaffected), old.uv.get(unaffected));
  assert.ok(doc.undo());
  assert.deepEqual(unwrapUv(doc.graph, meshes).uv, ready.uv);
  assert.ok(doc.redo());
  assert.deepEqual(unwrapUv(doc.graph, meshes).uv, deformed.uv);

  const packing = { resolution: 1024, padding: 6, rotate: true };
  doc.dispatch({ type: 'set-uv', settings: { ...doc.graph.uv, packing, edits: packEditedUv(deformed, meshes, packing) } });
  const packed = unwrapUv(doc.graph, meshes);
  assert.equal(packed.charts.length, old.charts.length);
  const points = deformed.uv.get('s1'), packedPoints = packed.uv.get('s1');
  const distance = (coordinates, a, b) => Math.hypot(coordinates[a][0] - coordinates[b][0], coordinates[a][1] - coordinates[b][1]);
  assert.ok(Math.abs(distance(points, 0, 1) / distance(points, 0, 5) - distance(packedPoints, 0, 1) / distance(packedPoints, 0, 5)) < 1e-10);
  assert.deepEqual(inspectUv(meshes, packed).outside, []);
  const saved = parseProject(serializeProject({ ...project, graph: doc.graph }));
  assert.deepEqual(saved.graph.uv.edits, doc.graph.uv.edits);
  assert.deepEqual(unwrapUv(saved.graph).uv, packed.uv);
  const firstUv = exportObj(saved.graph, true).split('\n').find(line => line.startsWith('vt '));
  assert.equal(firstUv, `vt ${packedPoints[0].join(' ')}`);
});

test('a topology edit discards incompatible hand-edited coordinates even when vertex counts are equal', () => {
  const input = recipe([{ op: 'box', size: [1, 2, 3], refinement: 0 }]);
  input.uv = { layout: 'patches' };
  const { project } = buildRecipe(input);
  const doc = createDocument();
  doc.replace(project.graph);
  const atlas = unwrapUv(doc.graph, doc.surfaceMeshes());
  const edit = editUvCharts(atlas, [['s1']], moveUv([.2, 0]));
  doc.dispatch({ type: 'set-uv', settings: { ...doc.graph.uv, edits: edit } });
  doc.dispatch({ type: 'update-surface', id: 's1', shape: 'flat', normalFlipped: false, topology: 'radial' });
  assert.equal(doc.surfaceMeshes().get('s1').vertices.length, atlas.uv.get('s1').length);
  assert.equal(doc.graph.uv.edits.length, 0);
  assert.ok(doc.undo());
  assert.deepEqual(doc.graph.uv.edits, edit);
});

test('relaxed UVs join smooth patches and separate sharp and manually marked seams', () => {
  const operations = [];
  let y = 0, z = 0;
  for (const [row, degrees] of [0, 0, 25, 70].entries()) {
    if (row) { y += Math.cos(degrees * Math.PI / 180); z += Math.sin(degrees * Math.PI / 180); }
    operations.push({ op: 'vertex', id: `left${row}`, position: [0, y, z] }, { op: 'vertex', id: `right${row}`, position: [1 + row * .15, y, z] },
      { op: 'edge', id: `cross${row}`, from: `left${row}`, to: `right${row}` });
    if (row) operations.push({ op: 'edge', id: `l${row}`, from: `left${row - 1}`, to: `left${row}` },
      { op: 'edge', id: `r${row}`, from: `right${row - 1}`, to: `right${row}` },
      { op: 'surface', id: `surface${row}`, edges: [`cross${row - 1}`, `r${row}`, `cross${row}`, `l${row}`], shape: 'flat' });
  }
  const { project, meshes, references } = buildRecipe(recipe(operations));
  const settings = { layout: 'relaxed', sharpAngle: 35, axis: 'y', projection: 'planar', seams: new Set() };
  const atlas = unwrapUv(project.graph, meshes, settings);
  assert.equal(atlas.islands, 2);
  assert.ok(atlas.charts.some(group => group.includes('s1') && group.includes('s2') && !group.includes('s3')));
  assert.equal(unwrapUv(project.graph, meshes, { ...settings, sharpAngle: 20 }).islands, 3);
  assert.equal(unwrapUv(project.graph, meshes, { ...settings, seams: new Set([references.cross1]) }).islands, 3);
  assert.equal(inspectUv(meshes, atlas).overlapPairs, 0);
  assert.deepEqual(atlas.fallbackPatches, []);
  const saved = parseProject(serializeProject({ ...project, graph: { ...project.graph, uv: settings } }));
  assert.deepEqual(saved.graph.uv, settings);
});

test('sphere relaxation yields fewer islands, no folds, and lower edge stretch', () => {
  const { graph } = parseProject(readFileSync(new URL('../examples/19-sphere.s3d', import.meta.url), 'utf8'));
  const mesh = generateSurfaceMeshes(graph);
  const atlas = unwrapUv(graph, mesh);
  const old = unwrapUv(graph, mesh, { layout: 'patches', axis: 'y', projection: 'planar', seams: new Set() });
  const report = inspectUv(mesh, atlas);
  assert.ok(atlas.islands <= 8 && atlas.islands < old.islands);
  assert.equal(report.overlapPairs, 0);
  assert.deepEqual(report.degenerate, []);
  assert.deepEqual(report.fallbackPatches, []);
  assert.ok(report.maxStretch < inspectUv(mesh, old).maxStretch * .9);
});

test('compact UV packing preserves a texel gap and improves scale with optional rotation', () => {
  const sizes = [[4, 2], [2, 4], [4, 2], [2, 4]];
  const settings = { resolution: 256, padding: 4, rotate: true };
  const packed = packUvBounds(sizes, settings);
  const straight = packUvBounds(sizes, { ...settings, rotate: false });
  assert.deepEqual(packUvBounds(sizes, settings), packed);
  assert.ok(packed.placements.some(island => island.rotated));
  assert.ok(straight.placements.every(island => !island.rotated));
  assert.ok(packed.scale > straight.scale);
  const gap = settings.padding / settings.resolution - 1e-12;
  const boxes = packed.placements.map(({ x, y, rotated }, i) => {
    const [w, h] = rotated ? [...sizes[i]].reverse() : sizes[i];
    return { x, y, right: x + w * packed.scale, top: y + h * packed.scale };
  });
  for (const [i, a] of boxes.entries()) {
    assert.ok(a.x >= gap && a.y >= gap && 1 - a.right >= gap && 1 - a.top >= gap);
    for (const b of boxes.slice(i + 1)) assert.ok(Math.max(b.x - a.right, a.x - b.right, b.y - a.top, a.y - b.top) >= gap);
  }
  assert.equal(packUvBounds(sizes, { ...settings, resolution: 64, padding: 31 }), undefined);
});

test('polygon packing nests an island in a hole while keeping uniform scale and texel clearance', () => {
  const ring = [[0, 0], [10, 0], [10, 10], [0, 10], [2.25, 3.5], [7.75, 3.5], [7.75, 6.5], [2.25, 6.5]];
  const insert = [[0, 0], [2, 0], [2, 4], [0, 4]];
  const mesh = (points, quads) => ({ quads, vertices: points.map(([x, y]) => [x, y, 0]) });
  const meshes = new Map([
    ['s1', mesh(ring, [[0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]])],
    ['s2', mesh(insert, [[0, 1, 2, 3]])],
  ]);
  const source = { uv: new Map([['s1', ring], ['s2', insert]]), islands: 2, charts: [['s1'], ['s2']], coverage: 0, fallbackPatches: [] };
  const settings = { resolution: 256, padding: 6, rotate: true, method: 'polygons' };
  const edits = packEditedUv(source, meshes, settings);
  assert.deepEqual(packEditedUv(source, meshes, settings), edits);
  const atlas = applyUvEdits(source, edits);
  const host = atlas.uv.get('s1');
  const guest = uvSelectionBounds(atlas, [['s2']]);
  const padding = settings.padding / settings.resolution;
  const epsilon = 1e-12;
  for (const axis of [0, 1]) {
    assert.ok(guest.low[axis] >= host[4][axis] + padding - epsilon);
    assert.ok(guest.high[axis] <= host[6][axis] - padding + epsilon);
    assert.ok(host[0][axis] >= padding - epsilon && host[2][axis] <= 1 - padding + epsilon);
  }
  const density = (host[1][0] - host[0][0]) / 10;
  const bounding = packUvBounds([[10, 10], [2, 4]], { ...settings, method: 'bounds' });
  assert.ok(density > bounding.scale * 1.15);
  assert.ok(Math.abs((guest.high[0] - guest.low[0]) / 4 - density) <= epsilon);
  assert.ok(Math.abs((guest.high[1] - guest.low[1]) / 2 - density) <= epsilon);
  assert.ok(atlas.coverage <= 1);
  assert.equal(inspectUv(meshes, atlas).overlapPairs, 0);
});

test('repacking keeps chart membership and stretch, persists settings, and rejects impossible layouts', () => {
  const { project, meshes } = buildRecipe(rotor);
  const doc = createDocument();
  doc.replace(project.graph, project.nextIds);
  const initial = unwrapUv(doc.graph, meshes);
  const options = { resolution: 1024, padding: 8, rotate: true };
  doc.dispatch({ type: 'set-uv', settings: { ...doc.graph.uv, packing: options } });
  const packed = unwrapUv(doc.graph, meshes);
  assert.deepEqual(packed.charts, initial.charts);
  const before = inspectUv(meshes, initial), after = inspectUv(meshes, packed);
  assert.equal(after.overlapPairs, 0);
  assert.deepEqual(after.outside, []);
  assert.ok(Math.abs(before.maxStretch - after.maxStretch) < 1e-9);
  const saved = serializeProject({ ...project, graph: doc.graph });
  assert.deepEqual(parseProject(saved).graph.uv.packing, options);
  const committed = doc.graph;
  assert.throws(() => doc.dispatch({ type: 'set-uv', settings: { ...doc.graph.uv, packing: { resolution: 64, padding: 31, rotate: true } } }), /cannot fit/);
  assert.equal(doc.graph, committed);
  assert.ok(doc.undo());
  assert.equal(doc.graph.uv.packing, undefined);
  assert.deepEqual(unwrapUv(doc.graph, meshes).uv, initial.uv);
  assert.ok(doc.redo());
  assert.deepEqual(unwrapUv(doc.graph, meshes).uv, packed.uv);
});

test('recipe primitives produce positive closed volumes and report both boundaries of an uncapped tube', () => {
  const { project, meshes, references } = buildRecipe(rotor);
  const [closed] = inspectSolids(project.graph, meshes);
  assert.equal(closed.id, references.Rotor);
  assert.equal(project.graph.objectParents.get(references.Rotor), references.Assembly);
  assert.deepEqual(closed.issues, []);
  const expected = Math.PI * (.17 ** 2 - .075 ** 2) * .028;
  assert.ok(Math.abs(closed.volumeM3 / expected - 1) < .003);
  const openRecipe = structuredClone(rotor);
  openRecipe.operations[0].caps = 'top';
  const open = buildRecipe(openRecipe);
  const [report] = inspectSolids(open.project.graph, open.meshes);
  assert.equal(report.solid, false);
  assert.equal(report.volumeM3, null);
  assert.deepEqual(report.issues.map(issue => [issue.code, issue.entities.length]), [['OPEN_LOOP', 16], ['OPEN_LOOP', 16]]);
  const solids = buildRecipe(recipe([{ op: 'box', size: [1, 2, 3] }, { op: 'sphere', radius: 1, divisions: 3, center: [4, 0, 0] }]));
  const [box, sphere] = inspectSolids(solids.project.graph, solids.meshes);
  assert.equal(box.solid, true);
  assert.ok(Math.abs(box.volumeM3 - 6) < 1e-10);
  assert.equal(sphere.solid, true);
  assert.ok(Math.abs(sphere.volumeM3 / (Math.PI * 4 / 3) - 1) < .02);
  const flipped = { ...solids.project.graph, surfaces: new Map(solids.project.graph.surfaces) };
  flipped.surfaces.set('s1', { ...flipped.surfaces.get('s1'), normalFlipped: true });
  assert.ok(inspectSolids(flipped)[0].issues.some(issue => issue.code === 'INCONSISTENT_WINDING'));
});

test('ring, loft, and cap share authored seam IDs and preserve a single shell', () => {
  const { project, meshes } = buildRecipe(recipe([
    { op: 'ring', id: 'low', radius: 1, center: [0, 0, 0], segments: 8 },
    { op: 'ring', id: 'high', radius: .75, center: [0, 1, 0], segments: 8 },
    { op: 'loft', id: 'shell', from: 'low', to: 'high' },
    { op: 'cap', outer: 'low', flip: true }, { op: 'cap', outer: 'high' },
  ]));
  assert.equal(project.graph.surfaces.size, 24);
  assert.ok(inspectSolids(project.graph, meshes)[0].solid);
  assert.ok([...project.graph.edges.values()].some(edge => edge.curve === 'cubicBezier'));
});

test('authored patches form default UV islands and manual seams separate joined charts', () => {
  const { project, meshes } = buildRecipe(rotor);
  const atlas = unwrapUv(project.graph, meshes);
  assert.equal(atlas.islands, project.graph.surfaces.size);
  assert.ok(atlas.charts.every(chart => chart.length === 1));
  assert.equal(inspectUv(meshes, atlas).overlapPairs, 0);
  const joined = { layout: 'joined', projection: 'cylindrical', axis: 'y', seams: new Set() };
  const paired = unwrapUv(project.graph, meshes, joined);
  assert.equal(paired.islands, 4);
  assert.ok(paired.charts.every(chart => chart.length === 16));
  assert.deepEqual(inspectUv(meshes, paired).degenerate, []);
  assert.equal(inspectUv(meshes, paired).overlapPairs, 0);
  const adjacentWall = [...project.graph.surfaces.get('s1').boundary].find(entry =>
    project.graph.surfaces.get('s2').boundary.some(other => other.edgeId === entry.edgeId));
  const seam = { ...joined, seams: new Set([adjacentWall.edgeId]) };
  const split = unwrapUv(project.graph, meshes, seam);
  assert.equal(split.islands, 5);
  const doc = createDocument();
  doc.replace(project.graph);
  doc.dispatch({ type: 'set-uv', settings: seam });
  assert.ok(doc.graph.uv.seams.has(adjacentWall.edgeId));
  assert.equal(doc.undo(), true);
  assert.equal(doc.graph.uv.layout, 'patches');
  assert.equal(doc.redo(), true);
  assert.deepEqual(parseProject(serializeProject({ ...project, graph: doc.graph })).graph.uv, seam);
  const corrupted = new Map(atlas.uv);
  corrupted.set('s2', atlas.uv.get('s1'));
  const overlap = inspectUv(meshes, { uv: corrupted, islands: atlas.islands });
  assert.ok(overlap.overlapPairs > 0 && overlap.overlapped.includes('s1') && overlap.overlapped.includes('s2'));
});

test('recipe errors identify an invalid operation or generated geometry', () => {
  assert.throws(() => buildRecipe(recipe([{ op: 'vertex', id: 'p', position: [0, 0, 0] }, { op: 'edge', id: 'e', from: 'p', to: 'missing' }])),
    error => error instanceof RecipeError && error.code === 'INVALID_OPERATION' && error.operations[0] === 2);
  assert.throws(() => buildRecipe(recipe([{ op: 'box', size: [1, 1, 1] }, { op: 'box', size: [1, 1, 1], center: [.5, 0, 0] }])),
    error => error instanceof RecipeError && error.code === 'INVALID_GEOMETRY' && error.operations.includes(1) && error.operations.includes(2));
});

test('CLI builds atomically, returns machine-readable failures, and exports stitched geometry with UV', () => {
  const root = mkdtempSync(join(tmpdir(), 'surf3d-cli-'));
  const entry = fileURLToPath(new URL('../cli/surfer3d.mjs', import.meta.url));
  const call = (...args) => {
    const execution = spawnSync(process.execPath, ['--experimental-strip-types', '--disable-warning=ExperimentalWarning', entry, ...args, '--json'], { encoding: 'utf8' });
    assert.ifError(execution.error);
    assert.equal(execution.stderr, '');
    return { code: execution.status, result: JSON.parse(execution.stdout) };
  };
  try {
    const input = join(root, 'recipe.json'), openInput = join(root, 'open.json'), output = join(root, 'rotor.s3d');
    const open = structuredClone(rotor);
    open.operations[0].caps = 'top';
    writeFileSync(input, JSON.stringify(rotor));
    writeFileSync(openInput, JSON.stringify(open));
    assert.equal(call('build', input, '--out', output, '--dry-run').result.dryRun, true);
    const compact = call('build', input, '--dry-run', '--summary').result;
    assert.ok(compact.referenceCount > 0);
    assert.equal(compact.references, undefined);
    assert.equal(existsSync(output), false);
    writeFileSync(output, 'existing-content');
    const rejection = call('build', openInput, '--out', output, '--require-solid', 'Rotor');
    assert.equal(rejection.code, 1);
    assert.equal(rejection.result.parts[0].issues.length, 2);
    assert.equal(readFileSync(output, 'utf8'), 'existing-content');
    assert.equal(call('build', input, '--out', output, '--require-solid', 'Assembly').code, 0);
    const mapped = join(root, 'mapped.s3d');
    assert.equal(call('uv', output, '--out', mapped, '--projection', 'cylindrical').result.uv.islands, 4);
    const packed = call('uv', mapped, '--out', join(root, 'packed.s3d'), '--resolution', '512', '--padding', '6', '--no-rotate');
    assert.equal(packed.code, 0);
    assert.ok(packed.result.uv.coverage > 0 && packed.result.uv.coverage < 1);
    assert.deepEqual(call('inspect', join(root, 'packed.s3d')).result.uv.packing, { resolution: 512, padding: 6, rotate: false });
    const polygon = join(root, 'polygon.s3d');
    assert.equal(call('uv', mapped, '--out', polygon, '--packing-method', 'polygons').code, 0);
    assert.equal(call('inspect', polygon).result.uv.packing.method, 'polygons');
    assert.equal(call('check', polygon, '--require-solid', 'Rotor', '--uv').code, 0);
    const rejected = call('uv', mapped, '--out', join(root, 'bad-pack.s3d'), '--resolution', '64', '--padding', '31');
    assert.equal(rejected.result.code, 'UV_PACKING_FAILED');
    assert.equal(existsSync(join(root, 'bad-pack.s3d')), false);
    assert.equal(call('check', mapped, '--require-solid', 'o1', '--uv').code, 0);
    const relaxed = join(root, 'relaxed.s3d');
    const relaxation = call('uv', mapped, '--out', relaxed, '--layout', 'relaxed', '--sharp-angle', '37');
    assert.equal(relaxation.code, 0);
    assert.equal(relaxation.result.uv.overlapPairs, 0);
    assert.equal(call('inspect', relaxed).result.uv.sharpAngle, 37);
    assert.equal(call('inspect', mapped).result.objects.find(part => part.name === 'Rotor').parent, 'g1');
    const formats = Object.fromEntries(['obj', 'glb', 'fbx', 'ply'].map(format => {
      const path = join(root, `rotor.${format}`);
      const { code, result } = call('export', mapped, '--out', path, '--require-solid', 'Rotor');
      assert.equal(code, 0);
      assert.equal(result.uv, format !== 'ply');
      assert.equal(result.uvIndexSplitsAllowed, format === 'glb');
      return [format, readFileSync(path)];
    }));
    const obj = formats.obj.toString('utf8').split('\n');
    const directions = new Map();
    for (const line of obj.filter(line => line.startsWith('f '))) {
      const positions = line.slice(2).split(' ').map(corner => {
        const [vertex, uv, normal] = corner.split('/').map(Number);
        assert.ok(vertex > 0 && uv > 0 && normal > 0);
        return vertex;
      });
      positions.forEach((from, index) => {
        const to = positions[(index + 1) % positions.length];
        const edge = [from, to].sort((a, b) => a - b).join(':');
        const [uses, winding] = directions.get(edge) ?? [0, 0];
        directions.set(edge, [uses + 1, winding + (from < to ? 1 : -1)]);
      });
    }
    assert.ok([...directions.values()].every(([uses, winding]) => uses === 2 && winding === 0));
    assert.ok(obj.some(line => line.startsWith('vt ')));
    assert.equal(formats.glb.toString('ascii', 0, 4), 'glTF');
    const bin = 28 + formats.glb.readUInt32LE(12);
    const gltf = JSON.parse(formats.glb.toString('utf8', 20, bin - 8));
    assert.ok(gltf.meshes.every(mesh => mesh.primitives.every(primitive => Number.isInteger(primitive.attributes.TEXCOORD_0))));
    assert.equal(gltf.meshes.length, 1);
    const [primitive] = gltf.meshes[0].primitives;
    const accessor = index => {
      const value = gltf.accessors[index];
      const offset = bin + (gltf.bufferViews[value.bufferView].byteOffset ?? 0) + (value.byteOffset ?? 0);
      return { ...value, offset };
    };
    const p = accessor(primitive.attributes.POSITION), indices = accessor(primitive.indices);
    const positions = Array.from({ length: p.count }, (_, i) => [0, 1, 2].map(c => formats.glb.readFloatLE(p.offset + i * 12 + c * 4)).join(','));
    const glbEdges = new Map();
    for (let i = 0; i < indices.count; i += 3) {
      const triangle = [0, 1, 2].map(local => indices.componentType === 5123
        ? formats.glb.readUInt16LE(indices.offset + (i + local) * 2)
        : formats.glb.readUInt32LE(indices.offset + (i + local) * 4));
      triangle.forEach((from, index) => {
        const to = triangle[(index + 1) % 3];
        const [a, b] = [positions[from], positions[to]];
        const edge = [a, b].sort().join(':');
        const [uses, winding] = glbEdges.get(edge) ?? [0, 0];
        glbEdges.set(edge, [uses + 1, winding + (a < b ? 1 : -1)]);
      });
    }
    // A UV cut duplicates attributes, but the exported position at the seam must remain exact.
    assert.ok([...glbEdges.values()].every(([uses, winding]) => uses === 2 && winding === 0));
    assert.match(formats.fbx.toString('ascii', 0, 20), /^Kaydara FBX Binary/);
    assert.match(formats.ply.toString('ascii', 0, 80), /^ply\nformat binary_little_endian/);
  } finally {
    for (const name of readdirSync(root)) unlinkSync(join(root, name));
    rmdirSync(root);
  }
});
