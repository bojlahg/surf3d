import type { PerspectiveCamera } from 'three';

const movementKeys = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE']);
const speed = 3;
const sensitivity = 0.002;
const pitchLimit = Math.PI / 2 - 0.01;

export function createFly(
  camera: PerspectiveCamera,
  canvas: HTMLCanvasElement,
  draw: () => void,
  onChange: (active: boolean) => void,
) {
  const keys = new Set<string>();
  let state: 'idle' | 'request' | 'locked' | 'drag' = 'idle';
  let lastFrame: number | undefined;
  let pointerId: number | undefined;
  const active = () => state === 'locked' || state === 'drag';

  function clear() {
    keys.clear();
    lastFrame = undefined;
    if (pointerId !== undefined && canvas.hasPointerCapture(pointerId)) canvas.releasePointerCapture(pointerId);
    pointerId = undefined;
  }

  function stop() {
    const wasActive = active();
    state = 'idle';
    clear();
    if (document.pointerLockElement === canvas) document.exitPointerLock();
    if (wasActive) {
      onChange(false);
      draw();
    }
  }

  function enter(mode: 'locked' | 'drag') {
    state = mode;
    camera.rotation.reorder('YXZ');
    onChange(true);
    draw();
  }

  document.addEventListener('pointerlockchange', () => {
    if (document.pointerLockElement === canvas) {
      if (state === 'request') enter('locked');
      else if (state !== 'locked') document.exitPointerLock();
    } else if (state === 'locked') stop();
  });

  // Some embedded browsers deny pointer lock. Captured dragging still allows mouse look.
  function useDragLook() {
    if (state === 'request') enter('drag');
  }
  document.addEventListener('pointerlockerror', useDragLook);
  window.addEventListener('blur', clear);
  document.addEventListener('visibilitychange', clear);
  document.addEventListener('keydown', event => {
    if (!active()) return;
    if (event.key === 'Escape') {
      event.stopImmediatePropagation();
      stop();
    } else if (movementKeys.has(event.code)) {
      event.preventDefault();
      event.stopImmediatePropagation();
      keys.add(event.code);
      draw();
    }
  }, true);
  document.addEventListener('keyup', event => {
    keys.delete(event.code);
    if (keys.size === 0) lastFrame = undefined;
  }, true);
  function look(x: number, y: number) {
    camera.rotation.y -= x * sensitivity;
    const pitch = camera.rotation.x - y * sensitivity;
    camera.rotation.x = Math.max(-pitchLimit, Math.min(pitchLimit, pitch));
    draw();
  }
  document.addEventListener('mousemove', event => {
    if (state === 'locked') look(event.movementX, event.movementY);
  });
  canvas.addEventListener('pointerdown', event => {
    if (state !== 'drag' || event.button !== 0) return;
    pointerId = event.pointerId;
    canvas.setPointerCapture(pointerId);
  });
  canvas.addEventListener('pointermove', event => {
    if (state === 'drag' && pointerId === event.pointerId) look(event.movementX, event.movementY);
  });
  canvas.addEventListener('lostpointercapture', event => {
    if (pointerId === event.pointerId) pointerId = undefined;
  });

  return {
    get active() { return active(); },
    get dragLook() { return state === 'drag'; },
    stop,
    start() {
      if (state !== 'idle') return;
      state = 'request';
      try {
        void Promise.resolve(canvas.requestPointerLock()).catch(useDragLook);
      } catch { useDragLook(); }
    },
    advance(now: number) {
      if (!active() || keys.size === 0) return false;
      const seconds = lastFrame === undefined ? 0 : Math.min((now - lastFrame) / 1000, 0.05);
      lastFrame = now;
      const strafe = Number(keys.has('KeyD')) - Number(keys.has('KeyA'));
      const rise = Number(keys.has('KeyE')) - Number(keys.has('KeyQ'));
      const forward = Number(keys.has('KeyW')) - Number(keys.has('KeyS'));
      const length = Math.hypot(strafe, rise, forward);
      if (length > 0) {
        const yaw = camera.rotation.y;
        const step = speed * seconds / length;
        camera.position.x += (strafe * Math.cos(yaw) - forward * Math.sin(yaw)) * step;
        camera.position.y += rise * step;
        camera.position.z -= (strafe * Math.sin(yaw) + forward * Math.cos(yaw)) * step;
      }
      return true;
    },
  };
}
