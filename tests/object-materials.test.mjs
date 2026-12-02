import assert from 'node:assert/strict';
import { test } from 'node:test';
import { constructionObjects } from '../src/core/objects.ts';
import { createDocument } from '../src/project/document.ts';
import { parseProject, serializeProject } from '../src/project/file.ts';
import { buildRecipe } from '../src/project/recipe.ts';

const texture = {
  name: 'test.png',
  data: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jT1sAAAAASUVORK5CYII=',
};

function fixture() {
  const { project, references } = buildRecipe({ version: 1, name: 'Material test', operations: [
    { op: 'box', id: 'Box', size: [1, 1, 1], refinement: 0 },
    { op: 'group', id: 'Parts', children: ['Box'] },
  ] });
  const doc = createDocument();
  doc.replace(project.graph, project.nextIds);
  const box = references.Box;
  const save = () => serializeProject({ ...project, graph: doc.graph, nextIds: doc.nextIds });
  return { doc, box, group: references.Parts, save };
}

test('object materials round-trip with embedded textures and reuse generated geometry on edit', () => {
  const { doc, box, save } = fixture();
  const original = doc.surfaceMeshes();
  doc.dispatch({ type: 'set-object-material', id: box, material: { color: '#FFAA22', texture } });
  assert.equal(doc.surfaceMeshes(), original);
  assert.deepEqual(parseProject(save()).graph.objectMaterials.get(box), { color: '#ffaa22', texture });
  assert.ok(doc.undo());
  assert.equal(doc.graph.objectMaterials, undefined);
  assert.ok(doc.redo());
  assert.deepEqual(doc.graph.objectMaterials.get(box).texture, texture);
  doc.dispatch({ type: 'set-object-material', id: box, material: null });
  assert.equal(parseProject(save()).graph.objectMaterials, undefined);
});

test('one material edit updates a selection atomically and preserves each untouched field', () => {
  const { doc, box, group, save } = fixture();
  const other = `o${doc.nextIds.vertex}`;
  doc.dispatch({ type: 'add-vertex', position: [3, 0, 0] });
  const otherTexture = { ...texture, name: 'other.png' };
  doc.dispatch({ type: 'set-object-material', id: box, material: { color: '#123456', texture } });
  doc.dispatch({ type: 'set-object-material', id: other, material: { color: '#abcdef', texture: otherTexture } });
  const before = doc.graph;
  const meshes = doc.surfaceMeshes();
  assert.throws(() => doc.dispatch({ type: 'set-object-material', ids: [box, group], material: { color: '#ffaa22' } }), /construction objects/);
  assert.equal(doc.graph, before);

  const ids = [box, other];
  doc.dispatch({ type: 'set-object-material', ids, material: { color: '#FFAA22' } });
  assert.equal(doc.surfaceMeshes(), meshes);
  const saved = parseProject(save()).graph.objectMaterials;
  assert.deepEqual(saved.get(box), { color: '#ffaa22', texture });
  assert.deepEqual(saved.get(other), { color: '#ffaa22', texture: otherTexture });
  assert.ok(doc.undo());
  assert.equal(doc.graph, before);
  assert.ok(doc.redo());
  assert.deepEqual(doc.graph.objectMaterials, saved);
  assert.ok(doc.undo());

  doc.dispatch({ type: 'set-object-material', ids, material: { texture: null } });
  assert.deepEqual([...doc.graph.objectMaterials.values()], [{ color: '#123456' }, { color: '#abcdef' }]);
  doc.dispatch({ type: 'set-object-material', ids, material: { texture } });
  assert.deepEqual([...doc.graph.objectMaterials.values()], [{ color: '#123456', texture }, { color: '#abcdef', texture }]);
  doc.dispatch({ type: 'set-object-material', ids, material: null });
  assert.equal(doc.graph.objectMaterials, undefined);
});

test('embedded materials reject remote sources and survive making an instance unique', () => {
  const { doc, box, group, save } = fixture();
  const source = doc.graph;
  assert.throws(() => doc.dispatch({ type: 'set-object-material', id: group, material: { color: '#ffffff' } }), /construction object/);
  assert.throws(() => doc.dispatch({ type: 'set-object-material', id: box, material: { color: 'orange' } }), /RGB color/);
  assert.equal(doc.graph, source);
  const remote = { texture: { name: 'remote.png', data: 'https://example.com/remote.png' } };
  const invalid = { ...JSON.parse(save()), objectMaterials: { [box]: remote } };
  assert.throws(() => parseProject(JSON.stringify(invalid)), /PNG or JPEG/);

  const material = { texture };
  doc.dispatch({ type: 'set-object-material', id: box, material });
  doc.dispatch({ type: 'create-instance', id: box, offset: [2, 0, 0] });
  const [copy] = doc.graph.instances.keys();
  assert.equal(doc.graph.objectMaterials.has(copy), false);
  doc.dispatch({ type: 'make-instance-unique', id: copy });
  const unique = [...constructionObjects(doc.graph).objects.values()].find(part => part.id !== box && !part.group);
  assert.deepEqual(doc.graph.objectMaterials.get(unique.id), material);
});

test('a material follows a construction object whose anchor vertex was removed', () => {
  const { doc, box } = fixture();
  doc.dispatch({ type: 'set-object-material', id: box, material: { color: '#345678' } });
  doc.dispatch({ type: 'delete', entity: { kind: 'vertex', id: `v${box.slice(1)}` }, cascade: true });
  const [entry] = doc.graph.objectMaterials;
  assert.notEqual(entry[0], box);
  assert.equal(entry[1].color, '#345678');
  assert.ok(constructionObjects(doc.graph).objects.has(entry[0]));
});
