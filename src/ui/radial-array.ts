import { planRadialArray } from '../core/radial-array.ts';
import type { RadialArraySettings } from '../core/radial-array.ts';
import type { ConstructionGraph, Id, Unit } from '../core/model.ts';
import { constructionObjects } from '../core/objects.ts';

export function createRadialArrayEditor(
  apply: (settings: RadialArraySettings) => boolean,
  draw: (settings?: RadialArraySettings, plan?: ReturnType<typeof planRadialArray>) => void,
  pickingChanged: (picking: boolean) => void,
) {
  const panel = document.querySelector<HTMLDetailsElement>('#radial-array')!;
  const form = document.querySelector<HTMLFormElement>('#radial-array-form')!;
  const fields = document.querySelector<HTMLFieldSetElement>('#radial-array-seams')!;
  const status = document.querySelector<HTMLParagraphElement>('#radial-array-status')!;
  const issues = document.querySelector<HTMLUListElement>('#radial-array-issues')!;
  const commit = document.querySelector<HTMLButtonElement>('#radial-array-apply')!;
  const input = (name: string) => form.elements.namedItem(name) as HTMLInputElement;
  const picks = [...form.querySelectorAll<HTMLButtonElement>('[data-radial-pick]')];
  let graph: ConstructionGraph | undefined;
  let source: Id | undefined;
  let current: RadialArraySettings | undefined;
  let picking: 'start' | 'end' | undefined;
  let scale = 1;
  let unit: Unit = 'm';

  function setPicking(value?: 'start' | 'end') {
    if (picking === value) return;
    picking = value;
    for (const button of picks) button.setAttribute('aria-pressed', String(button.dataset.radialPick === value));
    pickingChanged(Boolean(picking));
  }
  function clearPreview() {
    current = undefined;
    status.hidden = issues.hidden = true;
    issues.replaceChildren();
    commit.disabled = true;
    draw();
  }
  const edges = (name: string) => input(name).value.toLowerCase().split(/[\s,]+/).filter(Boolean);
  form.addEventListener('input', () => {
    fields.disabled = fields.hidden = !input('stitch').checked;
    input('linked').disabled = input('stitch').checked;
    if (fields.disabled) setPicking();
    clearPreview();
  });
  for (const button of picks) button.addEventListener('click', () => {
    const side = button.dataset.radialPick as 'start' | 'end';
    setPicking(picking === side ? undefined : side);
  });
  document.getElementById('radial-array-preview')!.addEventListener('click', () => {
    setPicking();
    clearPreview();
    if (!graph || !source || !form.reportValidity()) return;
    const settings: RadialArraySettings = {
      source, center: [input('x').valueAsNumber / scale, input('y').valueAsNumber / scale, input('z').valueAsNumber / scale],
      axis: input('axis').value as RadialArraySettings['axis'], count: input('count').valueAsNumber, sweep: input('sweep').valueAsNumber,
      ...(!input('linked').disabled && input('linked').checked ? { linked: true } : {}),
      ...(input('stitch').checked ? { seam: {
        start: edges('start'), end: edges('end'), tolerance: input('tolerance').valueAsNumber / scale,
      } } : {}),
    };
    try {
      const plan = planRadialArray(graph, settings);
      const failed = plan.seam?.pairs.filter(pair => pair.gap > plan.seam!.tolerance) ?? [];
      const measure = (value: number) => `${Number((value * scale).toPrecision(5))} ${unit}`;
      status.textContent = plan.seam ? `Largest seam gap ${measure(plan.seam.maximum)}. ${failed.length
        ? `${failed.length === 1 ? '1 edge pair exceeds' : `${failed.length} edge pairs exceed`} tolerance.` : 'All edge pairs are within tolerance.'}` :
        `${plan.transforms.length} placements, including the source.`;
      issues.hidden = !failed.length;
      for (const pair of failed) {
        const row = document.createElement('li');
        row.textContent = `${pair.start} ↔ ${pair.end} · ${measure(pair.gap)}`;
        issues.append(row);
      }
      if (!failed.length) {
        current = settings;
        commit.disabled = false;
      }
      draw(settings, plan);
      status.classList.toggle('error', failed.length > 0);
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : String(error);
      status.classList.add('error');
    }
    status.hidden = false;
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (current && apply(current)) {
      clearPreview();
      panel.open = false;
    }
  });
  panel.addEventListener('toggle', () => {
    if (!panel.open) {
      setPicking();
      clearPreview();
    }
  });

  return {
    get picking() { return Boolean(picking); },
    cancelPicking() {
      if (!picking) return false;
      setPicking();
      return true;
    },
    pick(id: Id) {
      if (!picking || !graph || !source || constructionObjects(graph).owners.get(id) !== source) return false;
      const selection = new Set(edges(picking));
      if (selection.has(id)) selection.delete(id);
      else selection.add(id);
      input(picking).value = [...selection].join(', ');
      clearPreview();
      return true;
    },
    refresh(next: ConstructionGraph, selected: ReadonlySet<Id>, nextUnit: Unit, nextScale: number) {
      const node = selected.size === 1 ? constructionObjects(next).objects.get(selected.values().next().value!) : undefined;
      const nextId = node && !node.group && !node.instance ? node.id : undefined;
      if (source !== nextId || graph !== next) {
        if (source !== nextId) {
          input('start').value = input('end').value = '';
          panel.open = false;
        }
        setPicking();
        clearPreview();
      }
      if (nextScale !== scale) {
        for (const key of ['x', 'y', 'z', 'tolerance']) {
          const field = input(key);
          if (Number.isFinite(field.valueAsNumber)) field.value = String(field.valueAsNumber / scale * nextScale);
        }
        clearPreview();
      }
      graph = next;
      source = nextId;
      unit = nextUnit;
      scale = nextScale;
      panel.hidden = !source;
      document.getElementById('radial-array-center')!.textContent = `Axis center (${unit})`;
      document.getElementById('radial-array-tolerance')!.textContent = `Tolerance (${unit})`;
    },
  };
}
