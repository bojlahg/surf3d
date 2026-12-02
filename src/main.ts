import { createWorkspace } from './ui/workspace.ts';
import { createViewport } from './view/viewport.ts';
import { views } from './view/views.ts';
import type { View } from './view/views.ts';

const standardLayout = document.querySelector<HTMLElement>('#standard-views')!;
const template = document.querySelector<HTMLTemplateElement>('#standard-pane')!;
const standardViews: View[] = ['top', 'left', 'front', 'perspective'];
const panes = standardViews.map(kind => {
  const container = template.content.firstElementChild!.cloneNode(true) as HTMLElement;
  standardLayout.append(container);
  const viewport = createViewport(container);
  viewport?.setView(kind);
  viewport?.setPlaneMode(views[kind].plane ?? 'XZ');
  return { container, viewport, dimension: container.querySelector<HTMLOutputElement>('.edge-dimension')!,
    display: container.querySelector<HTMLSelectElement>('.pane-display')! };
});
const sketchContainer = document.querySelector<HTMLElement>('#viewport')!;
const sketch = createViewport(sketchContainer);
const ready = panes.every(pane => pane.viewport !== undefined);
if (sketch && ready) {
  createWorkspace(panes.map(pane => ({ ...pane, viewport: pane.viewport! })), {
    container: sketchContainer, viewport: sketch,
    dimension: sketchContainer.querySelector<HTMLOutputElement>('.edge-dimension')!,
    display: sketchContainer.querySelector<HTMLSelectElement>('.pane-display')!,
  });
} else {
  document.querySelector<HTMLElement>('#viewport-error')!.hidden = false;
  for (const control of document.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLButtonElement>('input, select, button')) {
    control.disabled = true;
  }
}
