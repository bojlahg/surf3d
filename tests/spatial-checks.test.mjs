import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { constructionObjects } from '../src/core/objects.ts';
import { inspectSpatialMesh } from '../src/core/spatial-checks.ts';
import { createDocument } from '../src/project/document.ts';
import { serializeProject } from '../src/project/file.ts';
import { buildRecipe } from '../src/project/recipe.ts';

function plate(id, x1, x2, z1, z2, y = 0) {
  const corners = [[x1,y,z1],[x2,y,z1],[x2,y,z2],[x1,y,z2]];
  const vertices = corners.map((position, i) => ({ op: 'vertex', id: `${id}:v${i}`, position }));
  const edges = vertices.map(({ id: from }, i) =>
    ({ op: 'edge', id: `${id}:e${i}`, from, to: vertices[(i + 1) % vertices.length].id }));
  return [...vertices, ...edges, { op: 'surface', id, edges: edges.map(edge => edge.id), shape: 'flat', refinement: 0 }];
}

function inspect(operations) {
  const { project, meshes, references } = buildRecipe({ version: 1, name: 'Spatial test', operations });
  return { project, references, ...inspectSpatialMesh(project.graph, meshes, [{ selector: 'all' }], true) };
}

test('internal surfaces must stay strictly inside a closed shell rather than an AABB or through-bore', () => {
  const { internalSurfaces, references } = inspect([
    { op: 'cylinder', id: 'Hollow host', radius: 3, height: 3, innerRadius: 0.3, segments: 12, refinement: 0 },
    ...plate('Inside wall', 1.1, 1.6, -0.15, 0.15),
    ...plate('Inside empty bore', -0.15, 0.15, -0.1, 0.1),
    ...plate('Outside circle inside AABB', 2.6, 2.8, 2.6, 2.8),
  ]);
  assert.deepEqual(internalSurfaces.map(hit => hit.surface), [references['Inside wall']]);
  assert.equal(internalSurfaces[0].enclosedBy.object, references['Hollow host']);
});

test('a transformed patch crossing a narrow bore cannot pass even when all tessellated vertices are in the wall', () => {
  const { project, references } = inspect([
    { op: 'cylinder', id: 'Hollow host', radius: 3, height: 3, innerRadius: 0.3, segments: 12, refinement: 0 },
    ...plate('Crossing', 8.2, 12.6, 0.05, 0.15),
    ...plate('Enclosed copy', 20.9, 21.3, 0.05, 0.15),
    ...plate('Grazes bore', 30.3, 30.7, -0.05, 0.05),
  ]);
  const doc = createDocument();
  doc.replace(project.graph, project.nextIds);
  const { owners } = constructionObjects(doc.graph);
  const partOf = name => owners.get(references[name]);
  for (const [name, offset] of [['Crossing', -10], ['Enclosed copy', -20], ['Grazes bore', -30]]) {
    doc.dispatch({ type: 'create-instance', id: partOf(name), offset: [offset, 0, 0] });
  }
  const { internalSurfaces } = inspectSpatialMesh(doc.graph, doc.surfaceMeshes(), [], true);
  assert.deepEqual(internalSurfaces.map(hit => [hit.object, hit.source, hit.surface]), [
    ['i2', partOf('Enclosed copy'), references['Enclosed copy']],
  ]);
});

test('monolithic requires one closed surface shell even when separate shells share one construction object', () => {
  const { project, references } = inspect([
    { op: 'box', id: 'Left', size: [1, 1, 1], center: [-2, 0, 0], refinement: 0 },
    { op: 'box', id: 'Right', size: [1, 1, 1], center: [2, 0, 0], refinement: 0 },
  ]);
  const doc = createDocument();
  doc.replace(project.graph, project.nextIds);
  doc.dispatch({ type: 'add-edge', start: { kind: 'vertex', id: `v${references.Left.slice(1)}` },
    end: { kind: 'vertex', id: `v${references.Right.slice(1)}` } });
  const { monolithic: [result] } = inspectSpatialMesh(doc.graph, doc.surfaceMeshes(), [{ selector: 'all' }], false);
  assert.equal(result.issue, 'MULTIPLE_SHELLS');
  assert.equal(result.componentCount, 2);
  assert.ok(result.components.every(shell => shell.object === references.Left && shell.solid));
  const single = inspect([{ op: 'box', size: [1, 1, 1], refinement: 0 }]);
  assert.equal(single.monolithic[0].ok, true);
  assert.equal(inspect(plate('Open patch', 0, 1, 0, 1)).monolithic[0].issue, 'OPEN_OR_INVALID_SHELL');
});

test('CLI combines shell diagnostics with ordinary checks and scopes a monolithic requirement to groups and instances', t => {
  const directory = mkdtempSync(join(tmpdir(), 'surfer-spatial-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, 'spatial.s3d');
  const { project, references } = inspect([
    { op: 'box', id: 'Host', size: [4, 4, 4], refinement: 0 },
    ...plate('Hidden plate', -0.4, 0.4, -0.4, 0.4),
    { op: 'group', id: 'Assembly', children: ['Host', 'Hidden plate'] },
  ]);
  const doc = createDocument();
  doc.replace(project.graph, project.nextIds);
  doc.dispatch({ type: 'create-instance', id: references.Host, offset: [6, 0, 0] });
  writeFileSync(path, serializeProject({ ...project, graph: doc.graph, nextIds: doc.nextIds }));
  const check = (...flags) => {
    const result = spawnSync(process.execPath, ['--experimental-strip-types', '--disable-warning=ExperimentalWarning',
      'cli/surfer3d.mjs', 'check', path, ...flags, '--json'], { encoding: 'utf8' });
    return { status: result.status, report: JSON.parse(result.stdout) };
  };
  const audit = check('--internal-surfaces');
  assert.equal(audit.status, 0);
  assert.equal(audit.report.internalSurfaces[0].surface, references['Hidden plate']);
  assert.equal(check('--require-monolithic', 'Host', '--require-monolithic', 'i1').status, 0);
  const failed = check('--require-solid', 'Host', '--require-monolithic', 'Assembly', '--internal-surfaces', '--uv');
  assert.equal(failed.status, 1);
  assert.ok(failed.report.parts.some(part => part.id === references.Host && part.requiredSolid && part.solid));
  assert.equal(failed.report.monolithic[0].componentCount, 3);
  assert.equal(failed.report.monolithic[0].components.find(shell => shell.object === 'i1').source, references.Host);
  assert.deepEqual(failed.report.internalSurfaces, audit.report.internalSurfaces);
  assert.ok(failed.report.uv.islands > 0);
  assert.equal(failed.report.uv.overlapPairs, 0);
});
