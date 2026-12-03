import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bakeTargetParts } from '../src/material-studio/bake-data.ts';
import { faceGroupEdit, faceNeighborhood, selectFaces, studioRegions } from '../src/material-studio/face-groups.ts';
import { assignPreset } from '../src/material-studio/model.ts';
import { parseStudioProject, serializeStudioProject } from '../src/material-studio/project-file.ts';

const geometry = {
  positions: Float32Array.of(0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 1, 1, 1, 1, 0, 1),
  indices: Uint32Array.of(0, 1, 2, 0, 2, 3, 1, 5, 4, 1, 4, 2),
  uv: Float32Array.of(0, 0, 0.5, 0, 0.5, 1, 0, 1, 1, 1, 1, 0),
};
const part = { id: 'mesh-1', name: 'Mesh', position: [3, 0, 1], geometry };
const model = { name: 'Fixture', parts: [part] };
const group = { id: 'group-1', name: 'Side', partId: part.id, faces: [1, 0] };

test('face selection expands across coplanar edges and keeps other objects separate', () => {
  const face = selectFaces(undefined, part.id, [0], 'replace');
  assert.deepEqual([...faceNeighborhood(geometry, face.faces, 20)].sort(), [0, 1]);
  assert.deepEqual([...faceNeighborhood(geometry, face.faces)].sort(), [0, 1, 2, 3]);
  assert.equal(selectFaces(face, 'another-mesh', [2], 'add'), face);
  assert.deepEqual([...selectFaces(face, part.id, [1], 'add').faces], [0, 1]);
  assert.equal(selectFaces(face, part.id, [0], 'toggle'), undefined);
  assert.equal(selectFaces(face, part.id, [0], 'subtract'), undefined);
});

test('face groups retain source face order, coordinate frames, UVs, and shared vertex normals', () => {
  const [rest, side] = studioRegions(model, [group]).parts;
  assert.deepEqual([...rest.sourceFaces], [2, 3]);
  assert.deepEqual([...side.sourceFaces], [0, 1]);
  assert.equal(side.projectionPositions, geometry.positions);
  assert.equal(side.position, part.position);
  assert.deepEqual(side.geometry.uv, geometry.uv.subarray(0, 8));
  assert.deepEqual(side.geometry.normals.subarray(3, 6), rest.geometry.normals.subarray(0, 3));
  assert.throws(() => studioRegions(model, [group, { ...group, id: 'group-2' }]), /already belongs/);
  assert.throws(() => studioRegions(model, [{ ...group, faces: [6] }]), /outside/);
});

test('group edits distinguish assigning, splitting, merging and ambiguous overlaps', () => {
  const other = { ...group, id: 'group-2', faces: [2, 3] };
  const selection = (...faces) => ({ partId: part.id, faces: new Set(faces) });
  assert.equal(faceGroupEdit([group], selection(2)).kind, 'create');
  assert.equal(faceGroupEdit([group], selection(0)).kind, 'split');
  assert.equal(faceGroupEdit([group, other], selection(0, 1, 2, 3)).kind, 'merge');
  assert.equal(faceGroupEdit([group], selection(0, 2)).kind, 'conflict');
});

test('whole-model bakes include every part and selected-object bakes include every source region', () => {
  const linked = { ...part, id: 'linked' };
  const { parts } = studioRegions({ ...model, parts: [part, linked] }, [group]);
  const ids = (target, selection) => bakeTargetParts(parts, target, selection).map(part => part.id);
  assert.deepEqual(ids('scene'), [part.id, group.id, linked.id]);
  assert.deepEqual(ids('object', group.id), [part.id, group.id]);
  assert.deepEqual(ids('object', part.id), [part.id, group.id]);
  assert.deepEqual(ids('object', linked.id), [linked.id]);
  assert.deepEqual(ids('region', group.id), [group.id]);
  assert.deepEqual(ids('object'), []);
});

test('portable projects round-trip source and independent instances of one material preset', () => {
  const source = { name: 'Fixture', format: 'glb', bytes: Uint8Array.from({ length: 27_503 }, (_, i) => i & 255) };
  const groupAssignment = { ...assignPreset('oak'), rotation: [0, 0, 1, 0], offset: [0.1, 0.2, 0.3], size: 0.82 };
  const assignments = new Map([[part.id, JSON.parse(JSON.stringify(assignPreset('oak')))], [group.id, JSON.parse(JSON.stringify(groupAssignment))]]);
  const project = { source, groups: [group], assignments, bakeProfile: { scope: 'region', resolution: 512, padding: 4, samples: 1, utility: false } };
  const data = serializeStudioProject(project);
  assert.deepEqual(parseStudioProject(data), project);
  assert.throws(() => parseStudioProject(data.replace('"version":1', '"version":9')), /version/);
  assert.throws(() => parseStudioProject(data.replace('"rotation":[0,0,1,0]', '"rotation":[0,0,0,0]')), /assignment/);
});
