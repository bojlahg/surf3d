import { createWorkspace } from './ui/workspace.ts';
import { createViewport } from './view/viewport.ts';
import type { View } from './view/viewport.ts';
import type { Workplane } from './tools/plane-snap.ts';

const standardLayout = document.querySelector<HTMLElement>('#standard-views')!;
const template = document.querySelector<HTMLTemplateElement>('#standard-pane')!;
const views: ReadonlyArray<readonly [View, string, Workplane | null]> = [
  ['top', 'Top', 'XZ'], ['left', 'Left', 'YZ'], ['front', 'Front', 'XY'], ['perspective', 'Perspective', null],
];
const panes = views.map(([kind, name, plane]) => {
  const container = template.content.firstElementChild!.cloneNode(true) as HTMLElement;
  container.dataset.view = kind;
  container.setAttribute('aria-label', `${name} viewport`);
  container.querySelector('.pane-name')!.textContent = name;
  standardLayout.append(container);
  const viewport = createViewport(container);
  viewport?.setView(kind);
  viewport?.setPlaneMode(plane ?? 'XZ');
  return { container, viewport, plane, dimension: container.querySelector<HTMLOutputElement>('.edge-dimension')! };
});
const sketchContainer = document.querySelector<HTMLElement>('#viewport')!;
const sketch = createViewport(sketchContainer);
const ready = panes.every(pane => pane.viewport !== undefined);
if (sketch && ready) {
  createWorkspace(panes.map(pane => ({ ...pane, viewport: pane.viewport! })), {
    container: sketchContainer, viewport: sketch, plane: null,
    dimension: sketchContainer.querySelector<HTMLOutputElement>('.edge-dimension')!,
  });
} else {
  document.querySelector<HTMLElement>('#viewport-error')!.hidden = false;
  for (const control of document.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLButtonElement>('input, select, button')) {
    control.disabled = true;
  }
}
