import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PerspectiveCamera, Raycaster, Vector3 } from 'three';
import { constructionObjects } from '../src/core/objects.ts';
import { createDocument } from '../src/project/document.ts';
import { buildRecipe } from '../src/project/recipe.ts';
import { createFly } from '../src/view/fly.ts';
import { insideRectangle, pickObjectsInRectangle, screenRectangle } from '../src/view/picking.ts';
import { views } from '../src/view/views.ts';
import { createSurfaceBatches } from '../src/view/surface-batches.ts';

test('batched surfaces retain per-patch picking and respect hidden and preview patches', () => {
  const view = createSurfaceBatches();
  const origin = [1e8, 0, 0];
  const surface = x => ({ origin, vertices: [[x, 0, 0], [x + 1, 0, 0], [x + 1, 1, 0], [x, 1, 0]], quads: [[0, 1, 2, 3]] });
  const meshes = new Map([['a', surface(1e8)], ['b', surface(1e8 + 1)]]);
  const selection = new Map();
  const pick = x => {
    view.group.updateMatrixWorld(true);
    return view.pick(new Raycaster(new Vector3(x, 0.5, 2), new Vector3(0, 0, -1)));
  };
  view.update(meshes, new Set(), null, 'overlay', selection);
  assert.equal(view.group.children.filter(child => child.isMesh).length, 1);
  assert.equal(pick(1e8 + 0.5), 'a');
  assert.equal(pick(1e8 + 1.5), 'b');
  view.update(meshes, new Set(['a']), 'b', 'overlay', selection);
  assert.equal(pick(1e8 + 0.5), null);
  assert.equal(pick(1e8 + 1.5), null);
});

test('selection rectangles normalize reverse drags and clip at viewport borders', () => {
  const start = { x: 135, y: 70 }, end = { x: -10, y: 25 };
  const rect = screenRectangle(start, end, 100, 90);
  assert.deepEqual(rect, { left: 0, top: 25, right: 100, bottom: 70 });
  assert.deepEqual(screenRectangle(end, start, 100, 90), rect);
  assert.equal(insideRectangle({ x: 100, y: 70 }, rect), true);
  assert.equal(insideRectangle({ x: 101, y: 70 }, rect), false);
  assert.equal(insideRectangle(null, rect), false);
});

test('object rectangles use displayed geometry at each placement and select through depth', () => {
  const { project, references } = buildRecipe({ version: 1, name: 'Object selection', operations: [
    { op: 'box', id: 'Front', size: [1, 1, 1], center: [-2, 0, 0], refinement: 0 },
    { op: 'box', id: 'Rear', size: [1, 1, 1], center: [-2, 0, 2], refinement: 0 },
    { op: 'group', id: 'Assembly', children: ['Front', 'Rear'] },
    { op: 'vertex', id: 'Start', position: [0, 0, 0] },
    { op: 'vertex', id: 'End', position: [1, 0, 0] },
    { op: 'edge', id: 'Curve', from: 'Start', to: 'End', controls: [[0, 3, 0], [1, 3, 0]] },
  ] });
  const doc = createDocument();
  doc.replace(project.graph, project.nextIds);
  doc.dispatch({ type: 'create-instance', id: references.Front, offset: [6, 0, 0] });
  const { objects, owners } = constructionObjects(doc.graph);
  const shaded = { showFramework: false, showSurfaces: true, hiddenEdges: new Set(), hiddenSurfaces: new Set() };
  const select = (left, right, visibility = shaded) => pickObjectsInRectangle(doc.graph, doc.surfaceMeshes(),
    ([x, y]) => ({ x, y }), { left, right, top: -0.55, bottom: 0.55 }, visibility);

  assert.deepEqual(select(-2.55, -1.45), [references.Front, references.Rear]);
  assert.deepEqual(select(-2.55, -1.7), []);
  assert.deepEqual(select(-2.55, -1.45, { ...shaded, hiddenSurfaces: objects.get(references.Front).surfaces }), [references.Rear]);
  assert.deepEqual(select(3.45, 4.55), ['i1']);
  const wire = { ...shaded, showFramework: true, showSurfaces: false };
  assert.deepEqual(select(3.45, 4.55, wire), ['i1']);
  assert.deepEqual(select(-0.05, 1.05, wire), []);
  assert.deepEqual(select(-0.05, 1.05, { ...wire, hiddenEdges: new Set([references.Curve]) }), [owners.get(references.Curve)]);
});

test('keyboard movement works before mouse look and keeps the orbit target aligned', () => {
  class Control extends EventTarget {
    constructor(editable = false) {
      super();
      this.editable = editable;
    }
    closest() { return this.editable ? this : null; }
  }
  const document = new EventTarget();
  const window = new EventTarget();
  const globals = { document, window, Element: Control };
  const original = Object.fromEntries(Object.keys(globals).map(key => [key, globalThis[key]]));
  Object.assign(globalThis, globals);

  try {
    const camera = new PerspectiveCamera();
    const target = new Vector3(0, 0, -8);
    const viewport = new Control();
    const canvas = Object.assign(new EventTarget(), { parentElement: { contains: element => element === viewport } });
    let allowed = true;
    const fly = createFly(camera, canvas, () => {}, () => {}, () => allowed);
    const dispatch = (type, { target, ...options } = {}) => {
      const event = Object.assign(new Event(type, { cancelable: true }), options);
      if (target) Object.defineProperty(event, 'target', { value: target });
      return document.dispatchEvent(event);
    };

    assert.equal(fly.active, false);
    assert.equal(dispatch('keydown', { code: 'KeyW', key: 'ц' }), false);
    fly.advance(100, target);
    fly.advance(150, target);
    assert.ok(camera.position.distanceTo(new Vector3(0, 0, -0.15)) < 1e-8);
    assert.ok(target.clone().sub(camera.position).distanceTo(new Vector3(0, 0, -8)) < 1e-8);
    dispatch('keyup', { code: 'KeyW' });
    assert.equal(fly.advance(200, target), false);

    dispatch('keydown', { code: 'KeyE' });
    fly.advance(200, target);
    fly.advance(250, target);
    assert.ok(Math.abs(camera.position.y - 0.15) < 1e-8);
    window.dispatchEvent(new Event('blur'));
    assert.equal(fly.advance(300, target), false);

    camera.rotation.set(0.7, Math.PI / 2, 0, 'YXZ');
    const beforeTurn = camera.position.clone();
    dispatch('keydown', { code: 'KeyW' });
    fly.advance(300, target);
    dispatch('focusin', { target: viewport });
    fly.advance(350, target);
    assert.ok(camera.position.clone().sub(beforeTurn).distanceTo(new Vector3(-0.15, 0, 0)) < 1e-8);
    const toolbar = new Control();
    dispatch('focusin', { target: toolbar });
    assert.equal(dispatch('keydown', { code: 'KeyW', repeat: true, target: toolbar }), true);
    assert.equal(fly.advance(400, target), false);

    const beforeDescent = camera.position.clone();
    dispatch('keydown', { code: 'KeyQ' });
    fly.advance(400, target);
    fly.advance(450, target);
    assert.ok(camera.position.clone().sub(beforeDescent).distanceTo(new Vector3(0, -0.15, 0)) < 1e-8);
    dispatch('keyup', { code: 'KeyQ' });
    assert.equal(dispatch('keydown', { code: 'KeyW', ctrlKey: true }), true);
    assert.equal(dispatch('keydown', { code: 'KeyA', target: new Control(true) }), true);
    allowed = false;
    assert.equal(dispatch('keydown', { code: 'KeyA' }), true);
    assert.equal(fly.advance(500, target), false);
  } finally {
    for (const key of Object.keys(globals)) {
      if (original[key] === undefined) delete globalThis[key];
      else globalThis[key] = original[key];
    }
  }
});

test('view pairs switch back and share a drawing plane when axis-aligned', () => {
  for (const [kind, view] of Object.entries(views)) {
    const opposite = views[view.opposite];
    assert.equal(opposite.opposite, kind);
    assert.equal(opposite.plane, view.plane);
    if (view.plane) assert.equal(Math.hypot(...view.position.map((value, i) => value + opposite.position[i])), 0);
  }
});
