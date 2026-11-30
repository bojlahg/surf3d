import { createViewport } from './view/viewport';
import type { PlaneMode, View } from './view/viewport';
import { planeLabels } from './view/workplane';

const container = document.querySelector<HTMLElement>('#viewport')!;
const camera = document.querySelector<HTMLSelectElement>('#camera')!;
const plane = document.querySelector<HTMLSelectElement>('#plane')!;
const grid = document.querySelector<HTMLInputElement>('#grid')!;
const frameOrigin = document.querySelector<HTMLButtonElement>('#frame-origin')!;
const status = document.querySelector<HTMLOutputElement>('#plane-status')!;

const viewport = createViewport(container, active => { status.value = planeLabels[active]; });
if (viewport) {
  viewport.setView(camera.value as View);
  viewport.setPlaneMode(plane.value as PlaneMode);
  viewport.setGridVisible(grid.checked);
  camera.addEventListener('change', () => viewport.setView(camera.value as View));
  plane.addEventListener('change', () => viewport.setPlaneMode(plane.value as PlaneMode));
  grid.addEventListener('change', () => viewport.setGridVisible(grid.checked));
  frameOrigin.addEventListener('click', viewport.frameOrigin);
  container.addEventListener('keydown', event => {
    if (event.key === 'Home' || event.key.toLowerCase() === 'f') {
      event.preventDefault();
      viewport.frameOrigin();
    }
  });
} else {
  document.querySelector<HTMLElement>('#viewport-error')!.hidden = false;
  for (const control of [camera, plane, grid, frameOrigin]) control.disabled = true;
}
