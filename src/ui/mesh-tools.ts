import { inspectSolids } from '../core/check-mesh.ts';
import type { ConstructionGraph, EntityRef, Id, UvSettings } from '../core/model.ts';
import { constructionObjects } from '../core/objects.ts';
import type { SurfaceMesh } from '../core/surfaces.ts';
import { defaultUv, inspectUv, unwrapUv } from '../core/uv.ts';
import type { UvAtlas } from '../core/uv.ts';

function get<T extends HTMLElement>(id: string): T { return document.getElementById(id) as T; }

export function createMeshTools(
  meshes: () => ReadonlyMap<Id, SurfaceMesh>,
  saveUv: (settings: UvSettings) => boolean,
  selectIssue: (ids: readonly Id[]) => void,
  showChecker: () => void,
) {
  const diagnostics = get('mesh-diagnostics'), meshReport = get('mesh-report'), meshIssues = get('mesh-issues');
  const uvTools = get('uv-tools'), uvReport = get('uv-report'), uvIssues = get('uv-issues');
  const layout = get<HTMLSelectElement>('uv-layout'), projection = get<HTMLSelectElement>('uv-projection'), axis = get<HTMLSelectElement>('uv-axis');
  const seam = get<HTMLInputElement>('uv-seam'), seamRow = get('uv-seam-row');
  const canvas = get<HTMLCanvasElement>('uv-atlas');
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
    if (selected?.kind === 'edge' && layout.value === 'joined') {
      if (seam.checked) seams.add(selected.id);
      else seams.delete(selected.id);
    }
    return { layout: layout.value as UvSettings['layout'], projection: projection.value as UvSettings['projection'], axis: axis.value as UvSettings['axis'], seams };
  }
  function showFields() {
    get('uv-projection-options').hidden = layout.value !== 'joined';
    seamRow.hidden = selected?.kind !== 'edge';
  }

  function drawAtlas(source: ReadonlyMap<Id, SurfaceMesh>, atlas: UvAtlas) {
    const context = canvas.getContext('2d');
    if (!context) return;
    const { width, height } = canvas;
    context.clearRect(0, 0, width, height);
    context.strokeStyle = '#92bdc4';
    context.lineWidth = 0.65;
    context.beginPath();
    for (const [id, mesh] of source) {
      const coordinates = atlas.uv.get(id)!;
      for (const quad of mesh.quads) {
        for (const [i, index] of quad.entries()) {
          const [u, v] = coordinates[index];
          if (i === 0) context.moveTo(u * width, (1 - v) * height);
          else context.lineTo(u * width, (1 - v) * height);
        }
        context.closePath();
      }
    }
    context.stroke();
    canvas.hidden = false;
  }

  layout.addEventListener('change', showFields);
  get('uv-form').addEventListener('submit', event => {
    event.preventDefault();
    const settings = fields();
    if (saveUv(settings)) {
      const source = meshes();
      drawAtlas(source, unwrapUv(graph, source, settings));
      showChecker();
    }
  });
  get('check-uv').addEventListener('click', () => {
    const source = meshes();
    const atlas = unwrapUv(graph, source, fields());
    const report = inspectUv(source, atlas);
    drawAtlas(source, atlas);
    uvReport.hidden = false;
    uvReport.textContent = `${report.islands} islands · ${report.maxStretch.toFixed(2)}× maximum stretch`;
    uvIssues.replaceChildren();
    if (report.overlapPairs) appendIssue(uvIssues, `${report.overlapPairs} overlapping triangle pairs`, report.overlapped);
    if (report.degenerate.length) appendIssue(uvIssues, 'Degenerate UV triangles', report.degenerate);
    if (report.outside.length) appendIssue(uvIssues, 'UVs outside the atlas', report.outside);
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
    refresh(next: ConstructionGraph, entity: EntityRef | null, selectedSurfaces?: ReadonlySet<Id>) {
      const changed = graph !== next;
      const uvChanged = changed && (!graph || graph.uv !== next.uv);
      if (changed) {
        meshReport.hidden = uvReport.hidden = canvas.hidden = true;
        meshIssues.replaceChildren();
        uvIssues.replaceChildren();
      }
      if (uvChanged) {
        const settings = next.uv ?? defaultUv;
        layout.value = settings.layout ?? 'patches';
        projection.value = settings.projection;
        axis.value = settings.axis;
      }
      if (uvChanged || selected?.id !== entity?.id) seam.checked = entity?.kind === 'edge' && !!next.uv?.seams.has(entity.id);
      graph = next;
      selected = entity;
      scope = selectedSurfaces;
      diagnostics.hidden = uvTools.hidden = !next.surfaces.size;
      showFields();
    },
  };
}
