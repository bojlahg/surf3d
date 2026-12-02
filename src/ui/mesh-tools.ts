import { inspectSolids } from '../core/check-mesh.ts';
import type { ConstructionGraph, EntityRef, Id, UvPackingSettings, UvSettings } from '../core/model.ts';
import { constructionObjects } from '../core/objects.ts';
import type { SurfaceMesh } from '../core/surfaces.ts';
import { defaultUv, documentUvAtlas, inspectUv, sameUvGeneration, unwrapUv } from '../core/uv.ts';
import type { UvAtlas } from '../core/uv.ts';
import { createUvViewport } from './uv-viewport.ts';
import { defaultUvPacking } from '../core/uv-packing.ts';
import { defaultSharpAngle } from '../core/uv-charts.ts';
import { mergeUvEdits, packEditedUv } from '../core/uv-edit.ts';

function get<T extends HTMLElement>(id: string): T { return document.getElementById(id) as T; }

export function createMeshTools(
  meshes: () => ReadonlyMap<Id, SurfaceMesh>,
  saveUv: (settings: UvSettings) => boolean,
  selectIssue: (ids: readonly Id[]) => void,
  selectIsland: (ids: readonly Id[], event: PointerEvent) => void,
) {
  const diagnostics = get('mesh-diagnostics'), meshReport = get('mesh-report'), meshIssues = get('mesh-issues');
  const uvTools = get('uv-tools'), uvReport = get('uv-report'), uvIssues = get('uv-issues');
  const layout = get<HTMLSelectElement>('uv-layout'), projection = get<HTMLSelectElement>('uv-projection'), axis = get<HTMLSelectElement>('uv-axis');
  const seam = get<HTMLInputElement>('uv-seam'), seamRow = get('uv-seam-row');
  const sharpAngle = get<HTMLInputElement>('uv-sharp-angle'), sharpRow = get('uv-sharp-row');
  const workspace = get('workspace'), editor = get('uv-editor');
  const toggle = get<HTMLButtonElement>('toggle-uv-editor'), generate = get<HTMLButtonElement>('generate-uv');
  const pack = get<HTMLButtonElement>('pack-uv'), packForm = get<HTMLFormElement>('uv-pack-form'), packError = get('uv-pack-error');
  const resolution = get<HTMLInputElement>('uv-pack-resolution'), padding = get<HTMLInputElement>('uv-pack-padding'), rotate = get<HTMLInputElement>('uv-pack-rotate');
  const method = get<HTMLSelectElement>('uv-pack-method');
  const checker = get<HTMLButtonElement>('uv-checker'), display = get<HTMLSelectElement>('display-mode');
  const viewport = createUvViewport(selectIsland, updates => {
    if (!graph.uv) return false;
    return saveUv({ ...graph.uv, edits: mergeUvEdits(graph.uv.edits ?? [], updates) });
  });
  let previousDisplay = display.value;
  let preview: UvAtlas | undefined;
  let graph: ConstructionGraph;
  let selected: EntityRef | null;
  let scope: ReadonlySet<Id> | undefined;

  function appendIssue(list: HTMLElement, label: string, ids: readonly Id[]) {
    const item = document.createElement('li');
    if (!ids.length) item.textContent = label;
    else {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.title = ids.join(', ');
      button.addEventListener('click', () => selectIssue(ids));
      item.append(button);
    }
    list.append(item);
  }
  function fields(): UvSettings {
    const seams = new Set(graph.uv?.seams);
    if (selected?.kind === 'edge' && layout.value !== 'patches') {
      if (seam.checked) seams.add(selected.id);
      else seams.delete(selected.id);
    }
    return { layout: layout.value as UvSettings['layout'], projection: projection.value as UvSettings['projection'], axis: axis.value as UvSettings['axis'], seams,
      ...(layout.value === 'relaxed' ? { sharpAngle: sharpAngle.valueAsNumber } : {}),
      ...(graph.uv?.packing ? { packing: graph.uv.packing } : {}) };
  }
  function showFields() {
    get('uv-projection-options').hidden = layout.value !== 'joined';
    sharpAngle.disabled = sharpRow.hidden = layout.value !== 'relaxed';
    seamRow.hidden = selected?.kind !== 'edge' || layout.value === 'patches';
  }

  function sameSettings(settings: UvSettings) {
    return !!graph.uv && sameUvGeneration(graph.uv, settings);
  }

  function showAtlas() {
    if (editor.hidden) return;
    const source = meshes();
    viewport.emptyMessage(graph.surfaces.size ? 'Generate UVs to view the atlas.' : 'Create a surface to generate UVs.');
    const atlas = source.size ? preview ?? (graph.uv ? documentUvAtlas(graph, source) : undefined) : undefined;
    packError.textContent = [atlas?.packingError ? `Showing the default packing. ${atlas.packingError}` : '',
      atlas?.staleEdits ? `${atlas.staleEdits} edited UV islands no longer match the current geometry.` : ''].filter(Boolean).join(' ');
    packError.hidden = !packError.textContent;
    viewport.show(source, atlas, !!preview);
  }

  function setEditor(open: boolean) {
    editor.hidden = !open;
    workspace.toggleAttribute('data-uv-open', open);
    toggle.setAttribute('aria-pressed', String(open));
    if (open) {
      get<HTMLDetailsElement>('inspector').open = true;
      (uvTools as HTMLDetailsElement).open = true;
      showAtlas();
    } else viewport.cancel();
  }

  function setDisplay(mode: string) {
    if (mode === display.value) return;
    display.value = mode;
    display.dispatchEvent(new Event('change'));
  }

  function clearPreview() {
    if (!preview) return;
    preview = undefined;
    uvReport.hidden = true;
    uvIssues.replaceChildren();
    showAtlas();
  }

  toggle.addEventListener('click', () => setEditor(editor.hasAttribute('hidden')));
  checker.addEventListener('click', () => setDisplay(display.value === 'uv' ? previousDisplay : 'uv'));
  display.addEventListener('change', () => {
    if (display.value !== 'uv') previousDisplay = display.value;
    checker.setAttribute('aria-pressed', String(display.value === 'uv'));
  });
  for (const control of [layout, projection, axis, seam, sharpAngle]) control.addEventListener('change', () => {
    showFields();
    clearPreview();
  });
  function updatePaddingLimit() {
    const size = resolution.valueAsNumber;
    if (Number.isFinite(size)) padding.max = String(Math.floor((size - 1) / 2));
  }
  resolution.addEventListener('input', updatePaddingLimit);
  packForm.addEventListener('submit', event => {
    event.preventDefault();
    if (!graph.uv || !graph.surfaces.size) return;
    const packing: UvPackingSettings = { resolution: resolution.valueAsNumber, padding: padding.valueAsNumber, rotate: rotate.checked,
      method: method.value as UvPackingSettings['method'] };
    const settings = { ...graph.uv, packing };
    clearPreview();
    if (settings.edits?.length) {
      const source = meshes();
      const packed = packEditedUv(documentUvAtlas(graph, source), source, packing);
      if (!packed) {
        packError.textContent = 'The edited islands cannot fit. Increase the atlas size or reduce the padding.';
        packError.hidden = false;
        return;
      }
      if (!saveUv({ ...settings, edits: packed })) return;
    } else if (!sameSettings(settings) && !saveUv(settings)) return;
    showAtlas();
    viewport.resetView();
  });
  get('uv-form').addEventListener('submit', event => {
    event.preventDefault();
    if (!graph.surfaces.size) return;
    const settings = fields();
    clearPreview();
    if ((!sameSettings(settings) || graph.uv?.edits?.length) && !saveUv(settings)) return;
    setEditor(true);
    setDisplay('uv');
  });
  get('check-uv').addEventListener('click', () => {
    if (!get<HTMLFormElement>('uv-form').reportValidity()) return;
    const source = meshes();
    const settings = fields();
    preview = sameSettings(settings) ? undefined : unwrapUv(graph, source, settings);
    const atlas = preview ?? documentUvAtlas(graph, source);
    const report = inspectUv(source, atlas);
    setEditor(true);
    uvReport.hidden = false;
    uvReport.textContent = `${report.islands} islands · ${report.maxStretch.toFixed(2)}× maximum stretch`;
    uvIssues.replaceChildren();
    if (report.overlapPairs) appendIssue(uvIssues, `${report.overlapPairs} overlapping triangle pairs`, report.overlapped);
    if (report.degenerate.length) appendIssue(uvIssues, 'Degenerate UV triangles', report.degenerate);
    if (report.outside.length) appendIssue(uvIssues, 'UVs outside the atlas', report.outside);
    if (report.fallbackPatches?.length) appendIssue(uvIssues, `${report.fallbackPatches.length} patches use fallback UVs`, report.fallbackPatches);
  });
  get('check-mesh').addEventListener('click', () => {
    const { owners } = constructionObjects(graph);
    const checked = scope ? new Set([...scope].map(id => owners.get(id))) : selected ? new Set([owners.get(selected.id)]) : undefined;
    const parts = inspectSolids(graph, meshes()).filter(part => part.quads && (!checked || checked.has(part.id)));
    const solids = parts.filter(part => part.solid).length;
    meshReport.hidden = false;
    meshReport.textContent = parts.length ? `${solids} of ${parts.length} checked objects are solid.` : 'No surfaces to check in the selection.';
    meshIssues.replaceChildren();
    for (const part of parts) for (const issue of part.issues) appendIssue(meshIssues, `${part.name} · ${issue.message}`, issue.entities);
  });

  return {
    resetViewport: viewport.resetView,
    refresh(next: ConstructionGraph, entity: EntityRef | null, selectedSurfaces: ReadonlySet<Id> | undefined, highlighted: ReadonlySet<Id>) {
      const changed = graph !== next;
      const uvChanged = changed && (!graph || graph.uv !== next.uv);
      if (changed) {
        preview = undefined;
        meshReport.hidden = uvReport.hidden = true;
        meshIssues.replaceChildren();
        uvIssues.replaceChildren();
      }
      if (uvChanged) {
        const settings = next.uv ?? defaultUv;
        layout.value = settings.layout ?? 'patches';
        projection.value = settings.projection;
        axis.value = settings.axis;
        sharpAngle.value = String(settings.sharpAngle ?? defaultSharpAngle);
        const packing = settings.packing ?? defaultUvPacking;
        resolution.value = String(packing.resolution);
        padding.value = String(packing.padding);
        rotate.checked = packing.rotate;
        method.value = settings.packing ? packing.method ?? 'bounds' : 'polygons';
        updatePaddingLimit();
      }
      if (uvChanged || selected?.id !== entity?.id) seam.checked = entity?.kind === 'edge' && !!next.uv?.seams.has(entity.id);
      graph = next;
      selected = entity;
      scope = selectedSurfaces;
      diagnostics.hidden = uvTools.hidden = !next.surfaces.size;
      pack.disabled = packForm.hidden = !next.uv || !next.surfaces.size;
      checker.disabled = generate.disabled = !next.surfaces.size;
      checker.setAttribute('aria-pressed', String(display.value === 'uv'));
      showFields();
      viewport.select(highlighted);
      if (changed) showAtlas();
    },
  };
}
