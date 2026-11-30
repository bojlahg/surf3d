import { createWorkspace } from './ui/workspace.ts';
import { createViewport } from './view/viewport.ts';

const container = document.querySelector<HTMLElement>('#viewport')!;
const viewport = createViewport(container);
if (viewport) {
  createWorkspace(container, viewport);
} else {
  document.querySelector<HTMLElement>('#viewport-error')!.hidden = false;
  for (const control of document.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLButtonElement>('input, select, button')) {
    control.disabled = true;
  }
}
