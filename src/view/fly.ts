import { Euler } from 'three';
import type { PerspectiveCamera, Vector3 } from 'three';

const movementKeys = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE']);
const speed = 3;
const sensitivity = 0.002;
const pitchLimit = Math.PI / 2 - 0.01;

export function createFly(
  camera: PerspectiveCamera,
  canvas: HTMLCanvasElement,
  draw: () => void,
  onChange: (active: boolean) => void,
  canMove: () => boolean,
) {
  const keys = new Set<string>();
  let state: 'idle' | 'request' | 'locked' | 'drag' = 'idle';
  let lastFrame: number | undefined;
  let pointerId: number | undefined;
  const active = () => state === 'locked' || state === 'drag';
  const orientation = new Euler();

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
  function isEditing(event: Event) {
    return event.target instanceof Element && !!event.target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])');
  }
  document.addEventListener('focusin', event => {
    if (event.target instanceof Element && (isEditing(event) || !canvas.parentElement?.contains(event.target))) clear();
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      if (active()) event.stopImmediatePropagation();
      stop();
    } else if (canMove() && !isEditing(event) && !event.altKey && !event.ctrlKey && !event.metaKey && movementKeys.has(event.code)) {
      if (event.repeat && !keys.has(event.code)) return;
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
    advance(now: number, orbitTarget: Vector3) {
      if (keys.size === 0) return false;
      if (!canMove()) {
        clear();
        return false;
      }
      const seconds = lastFrame === undefined ? 0 : Math.min((now - lastFrame) / 1000, 0.05);
      lastFrame = now;
      const strafe = Number(keys.has('KeyD')) - Number(keys.has('KeyA'));
      const rise = Number(keys.has('KeyE')) - Number(keys.has('KeyQ'));
      const forward = Number(keys.has('KeyW')) - Number(keys.has('KeyS'));
      const length = Math.hypot(strafe, rise, forward);
      if (length > 0) {
        const yaw = orientation.setFromQuaternion(camera.quaternion, 'YXZ').y;
        const step = speed * seconds / length;
        const x = (strafe * Math.cos(yaw) - forward * Math.sin(yaw)) * step;
        const y = rise * step;
        const z = -(strafe * Math.sin(yaw) + forward * Math.cos(yaw)) * step;
        camera.position.x += x;
        camera.position.y += y;
        camera.position.z += z;
        if (!active()) {
          orbitTarget.x += x;
          orbitTarget.y += y;
          orbitTarget.z += z;
        }
      }
      return true;
    },
  };
}
