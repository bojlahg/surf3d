import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PerspectiveCamera, Vector3 } from 'three';
import { createFly } from '../src/view/fly.ts';
import { views } from '../src/view/views.ts';

test('keyboard movement works before mouse look and keeps the orbit target aligned', () => {
  class Input extends EventTarget {
    closest() { return this; }
  }
  const document = new EventTarget();
  const window = new EventTarget();
  const globals = { document, window, Element: Input };
  const original = Object.fromEntries(Object.keys(globals).map(key => [key, globalThis[key]]));
  Object.assign(globalThis, globals);

  try {
    const camera = new PerspectiveCamera();
    const target = new Vector3(0, 0, -8);
    let allowed = true;
    const fly = createFly(camera, new EventTarget(), () => {}, () => {}, () => allowed);
    const key = (type, code, { target, ...options } = {}) => {
      const event = Object.assign(new Event(type, { cancelable: true }), { code, ...options });
      if (target) Object.defineProperty(event, 'target', { value: target });
      return document.dispatchEvent(event);
    };

    assert.equal(fly.active, false);
    assert.equal(key('keydown', 'KeyW', { key: 'ц' }), false);
    fly.advance(100, target);
    fly.advance(150, target);
    assert.ok(camera.position.distanceTo(new Vector3(0, 0, -0.15)) < 1e-8);
    assert.ok(target.clone().sub(camera.position).distanceTo(new Vector3(0, 0, -8)) < 1e-8);
    key('keyup', 'KeyW');
    assert.equal(fly.advance(200, target), false);

    key('keydown', 'KeyE');
    fly.advance(200, target);
    fly.advance(250, target);
    assert.ok(Math.abs(camera.position.y - 0.15) < 1e-8);
    window.dispatchEvent(new Event('blur'));
    assert.equal(fly.advance(300, target), false);
    assert.equal(key('keydown', 'KeyW', { ctrlKey: true }), true);
    assert.equal(key('keydown', 'KeyA', { target: new Input() }), true);
    allowed = false;
    assert.equal(key('keydown', 'KeyA'), true);
    assert.equal(fly.advance(350, target), false);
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
