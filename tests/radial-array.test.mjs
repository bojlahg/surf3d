import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { inspectSolids } from '../src/core/check-mesh.ts';
import { constructionObjects } from '../src/core/objects.ts';
import { planRadialArray } from '../src/core/radial-array.ts';
import { surfaceAdjacency } from '../src/core/surfaces.ts';
import { createDocument } from '../src/project/document.ts';
import { parseProject, serializeProject } from '../src/project/file.ts';

const seed = new URL('../examples/21-brake-rotor-sector.s3d', import.meta.url);
function rotorSector() {
  const project = parseProject(readFileSync(seed, 'utf8'));
  const doc = createDocument();
  doc.replace(project.graph, project.nextIds);
  return { doc, project };
}
const settings = { source: 'o1', axis: 'y', center: [0, 0, 0], count: 12, sweep: 360, seam: {
  start: ['e3', 'e7', 'e8', 'e1', 'e2', 'e5', 'e4', 'e6'],
  end: ['e12', 'e13', 'e11', 'e14', 'e16', 'e10', 'e9', 'e15'],
  tolerance: .00001,
} };

test('radial stitching closes all rotor seams, retains the original boundary and round-trips', () => {
  const { doc, project } = rotorSector();
  const before = doc.graph;
  const plan = planRadialArray(before, settings);
  assert.equal(plan.seam.pairs.length, 8);
  assert.ok(plan.seam.maximum > .000004 && plan.seam.maximum < .000005);
  assert.equal(inspectSolids(before, doc.surfaceMeshes())[0].boundaryEdges, 16);
  doc.dispatch({ type: 'radial-array', settings });
  const after = doc.graph;
  assert.equal(after.surfaces.size, 96);
  assert.equal(after.vertices.size, 96);
  assert.equal(after.edges.size, 192);
  assert.equal(after.vertices.get('v1'), before.vertices.get('v1'));
  assert.equal(after.edges.get('e1'), before.edges.get('e1'));
  assert.equal(constructionObjects(after).objects.size, 1);
  assert.equal(after.objectNames.get('o1'), 'Rotor Sector');
  assert.ok([...surfaceAdjacency(after).values()].every(patches => patches.length === 2));
  const [result] = inspectSolids(after, doc.surfaceMeshes());
  assert.equal(result.boundaryEdges, 0);
  assert.equal(result.meshBoundaryEdges, 0);
  assert.equal(result.solid, true);
  assert.ok(result.volumeM3 > 0);
  const saved = parseProject(serializeProject({ ...project, graph: after, nextIds: doc.nextIds }));
  assert.deepEqual(saved.graph, after);
  assert.ok(doc.undo());
  assert.equal(doc.graph, before);
  assert.ok(doc.redo());
  assert.equal(doc.graph, after);
});

test('a gap above tolerance and an invalid seam leave the document unchanged', () => {
  const { doc } = rotorSector();
  const before = doc.graph, ids = doc.nextIds;
  const tighter = { ...settings, seam: { ...settings.seam, tolerance: .000001 } };
  assert.ok(planRadialArray(before, tighter).seam.pairs.some(pair => pair.gap > tighter.seam.tolerance));
  assert.throws(() => doc.dispatch({ type: 'radial-array', settings: tighter }), /above the selected tolerance/);
  const inner = { ...settings, seam: { ...settings.seam, end: ['e17', ...settings.seam.end.slice(1)] } };
  assert.throws(() => doc.dispatch({ type: 'radial-array', settings: inner }), /e17 must be an open surface boundary/);
  assert.equal(doc.graph, before);
  assert.deepEqual(doc.nextIds, ids);
  assert.equal(doc.canUndo, false);
});

test('an open sweep stitches only adjacent placements and keeps the two outside loops', () => {
  const { doc } = rotorSector();
  doc.dispatch({ type: 'radial-array', settings: { ...settings, count: 3, sweep: 60 } });
  const [result] = inspectSolids(doc.graph, doc.surfaceMeshes());
  assert.equal(result.boundaryEdges, 16);
  assert.deepEqual(result.issues.map(issue => issue.code), ['OPEN_LOOP', 'OPEN_LOOP']);
});

test('a Bézier seam can fail tolerance even when both of its endpoints match', () => {
  const { doc } = rotorSector();
  const source = doc.graph;
  const edges = new Map(source.edges);
  for (const [id, handle] of [['e1', .28], ['e9', .44]]) {
    const edge = edges.get(id);
    const a = source.vertices.get(edge.startVertexId).position;
    const b = source.vertices.get(edge.endVertexId).position;
    edges.set(id, { ...edge, curve: 'cubicBezier',
      controlFromStart: b.map((value, i) => (value - a[i]) * handle),
      controlFromEnd: a.map((value, i) => (value - b[i]) / 3) });
  }
  doc.replace({ ...source, edges }, doc.nextIds);
  const { seam } = planRadialArray(doc.graph, settings);
  assert.ok(seam.pairs.find(pair => pair.start === 'e1').gap > .005);
  assert.ok(seam.pairs.filter(pair => pair.start !== 'e1').every(pair => pair.gap <= seam.tolerance));
  assert.throws(() => doc.dispatch({ type: 'radial-array', settings }), /above the selected tolerance/);
});

test('radial placement without seams produces independently editable objects in one group', () => {
  const doc = createDocument();
  doc.dispatch({ type: 'add-edge', start: { kind: 'point', position: [1, 0, 0] }, end: { kind: 'point', position: [2, 0, 0] },
    controls: [[1.25, 0.2, 0], [1.75, 0.2, 0]] });
  doc.dispatch({ type: 'radial-array', settings: { ...settings, seam: undefined, count: 4 } });
  assert.deepEqual(constructionObjects(doc.graph).children.get('g1'), ['o1', 'o3', 'o5', 'o7']);
  const [x, y, z] = doc.graph.vertices.get('v3').position;
  assert.ok(Math.abs(x) < 1e-12 && y === 0 && Math.abs(z + 1) < 1e-12);
  const edge = doc.graph.edges.get('e2');
  assert.ok(Math.abs(edge.controlFromStart[0]) < 1e-12);
  assert.ok(Math.abs(edge.controlFromStart[2] + .25) < 1e-12);
  const copy = doc.graph.vertices.get('v3');
  doc.dispatch({ type: 'move-vertex', id: 'v1', position: [1, 0.1, 0] });
  assert.equal(doc.graph.vertices.get('v3'), copy);
});
