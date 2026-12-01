import { defaultTopology, surfaceAdjacency } from '../core/surfaces.ts';
import type { SurfaceGuideView } from '../core/surfaces.ts';
import { edgeCurve } from '../core/graph.ts';
import { evaluateCurve, interpolate } from '../core/curves.ts';
import type { ConstructionGraph, EntityRef, GuideT, Id, MoveTarget, Refinement, SurfaceShape, SurfaceTopology, Vec3 } from '../core/model.ts';
import { add, scale, sub } from '../core/vector.ts';
import type { Command, createDocument, MotionCommand } from '../project/document.ts';
import type { DisplayMode, SurfacePaint } from '../view/generated-mesh.ts';
import { unwrapUv } from '../core/uv.ts';

type GuideTarget = Extract<MoveTarget, { kind: 'guide' }>;
type SurfaceCommand = Extract<Command, { type: 'create-surface' | 'update-surface' }>;
type Preview = ReturnType<ReturnType<typeof createDocument>['preview']>;
type Drag = { target: MoveTarget; position: Vec3 };

const guideLabel: Record<GuideT, string> = { 0: 'Start', 0.5: 'Midpoint', 1: 'End' };
const surfaceColors = [0xee9bd9, 0xe9c16c];
const topologyLabel: Record<SurfaceTopology, string> = { grid: 'Grid', radial: 'Radial', minimal: 'Minimal' };

function get<T extends HTMLElement>(id: string): T { return document.getElementById(id) as T; }
const name = (id: Id) => `${id.startsWith('s') ? 'Surface' : 'Edge'} ${id.slice(1)}`;
const textError = (error: unknown) => error instanceof Error ? error.message : String(error);

export function createSurfaceEditor(
  model: ReturnType<typeof createDocument>,
  commit: (command: Command, message: string) => boolean,
  redraw: () => void,
  refreshGizmo: () => void,
  unit: () => { name: string; scale: number },
  hidden: ReadonlySet<Id>,
) {
  const create = get<HTMLButtonElement>('create-surface');
  const section = get('surface-section');
  const form = get<HTMLFormElement>('surface-form');
  const apply = get<HTMLButtonElement>('surface-apply');
  const cancel = get<HTMLButtonElement>('surface-cancel');
  const shape = get<HTMLSelectElement>('surface-shape');
  const topology = get<HTMLSelectElement>('surface-topology');
  const gridOption = topology.querySelector<HTMLOptionElement>('option[value="grid"]')!;
  const refinement = get<HTMLSelectElement>('surface-refinement');
  const bulge = get<HTMLInputElement>('surface-bulge');
  const bulgeLabel = get('surface-bulge-label');
  const flip = get<HTMLInputElement>('surface-flip');
  const guideForm = get<HTMLFormElement>('surface-guide-form');
  const guideEdge = get<HTMLSelectElement>('surface-guide-edge');
  const guideT = get<HTMLSelectElement>('surface-guide-t');
  const display = get<HTMLSelectElement>('display-mode');
  const showGuides = get<HTMLInputElement>('show-guides');
  const showRibbon = get<HTMLInputElement>('show-guide-preview');
  const meshMap = model.surfaceMeshes;

  let selected: EntityRef | null = null;
  let contour: readonly Id[] = [];
  let revision: ConstructionGraph | undefined;
  let activeGuide: GuideTarget | null = null;
  let creating = false;
  let contourError = '';
  let suggested: { topology: SurfaceTopology; refinement: Refinement } | undefined;
  let displayScale = unit().scale;
  let previewError = '';
  let preview: Preview | undefined;
  let draft: SurfaceCommand | null = null;
  let previousDrag: Drag | null = null;
  let dragPreview: ReturnType<typeof model.previewMotion> | undefined;

  function surface() {
    return selected?.kind === 'surface' ? model.graph.surfaces.get(selected.id) : undefined;
  }

  function guideOptions() {
    const id = surface()?.id;
    return id ? meshMap(model.graph).get(id)!.guides.filter(item => item.edgeId === guideEdge.value) : [];
  }

  function readGuide() {
    return guideOptions().find(item => item.t === Number(guideT.value));
  }

  function showGuideDetails() {
    const guide = readGuide();
    if (!guide) return;
    const units = unit();
    for (const [index, axis] of ['x', 'y', 'z'].entries()) {
      const input = guideForm.elements.namedItem(axis) as HTMLInputElement;
      input.value = String(Number((guide.offset[index] * units.scale).toPrecision(12)));
    }
    get('surface-guide-state').textContent = `${guide.custom ? 'Custom' : 'Auto'} · Transverse ${Number((guide.transverse * units.scale).toPrecision(4))} ${units.name}`;
    get('surface-guide-direction').textContent = `Direction ${guide.direction.map(value => Number(value.toFixed(3))).join(', ')}`;
    guideForm.querySelector('.surface-guide-units')!.textContent = `Offset (${units.name})`;
    const options = guideOptions();
    get<HTMLButtonElement>('surface-guide-add').disabled = options.some(item => item.t === 0.5);
    get<HTMLButtonElement>('surface-guide-reset').disabled = options.every(item => !item.custom);
  }

  function updateGuideOptions() {
    const patch = surface();
    if (!patch) return;
    const chosenEdge = activeGuide?.edgeId ?? guideEdge.value;
    guideEdge.replaceChildren(...patch.boundary.map(entry => new Option(name(entry.edgeId), entry.edgeId)));
    if (patch.boundary.some(entry => entry.edgeId === chosenEdge)) guideEdge.value = chosenEdge;
    const previous = activeGuide?.t ?? Number(guideT.value);
    const options = guideOptions();
    guideT.replaceChildren(...options.map(item => new Option(guideLabel[item.t], String(item.t))));
    if (options.some(item => item.t === previous)) guideT.value = String(previous);
    else if (activeGuide) activeGuide = { ...activeGuide, t: Number(guideT.value) as GuideT };
    showGuideDetails();
  }

  function showPanel() {
    const patch = surface();
    section.hidden = !creating && !patch;
    get('contour-status').hidden = contour.length === 0 || !!draft;
    if (section.hidden) return;
    const rendered = preview?.selection && preview.graph.surfaces.get(preview.selection.id);
    get('surface-title').textContent = creating ? 'Surface preview' : name(patch!.id);
    const entries = rendered?.boundary.map(entry => entry.edgeId) ?? patch?.boundary.map(entry => entry.edgeId) ?? contour;
    get('surface-boundary').textContent = entries.map(name).join(' → ');
    gridOption.disabled = entries.length !== 4;
    const showBulge = shape.value === 'convex' || shape.value === 'concave';
    bulgeLabel.textContent = `Bulge (${unit().name})`;
    bulgeLabel.hidden = bulge.hidden = bulge.disabled = !showBulge;
    const meshId = rendered?.id ?? patch?.id;
    const mesh = meshId && !previewError ? meshMap(preview?.graph ?? model.graph).get(meshId) : undefined;
    get('surface-quads').textContent = mesh
      ? `${topologyLabel[topology.value as SurfaceTopology]} · ${mesh.quads.length} quads${mesh.poleValence ? ` · Pole degree ${mesh.poleValence}` : ''}`
      : '';
    const warning = get('surface-warning');
    warning.textContent = mesh?.warning ?? '';
    warning.hidden = !mesh?.warning;
    get('surface-error').textContent = previewError;
    get('surface-error').hidden = !previewError;
    apply.disabled = !preview;
    cancel.disabled = !draft;
    guideForm.hidden = !patch || !!draft;
    if (!guideForm.hidden) updateGuideOptions();
  }

  function clearDraft() {
    creating = false;
    draft = null;
    preview = undefined;
    previewError = '';
    const patch = surface();
    shape.value = patch?.shape ?? 'flat';
    topology.value = patch?.topology ?? defaultTopology(contour.length);
    refinement.value = String(patch?.refinement ?? 0);
    bulge.value = String((patch?.bulge ?? 0) * displayScale);
    flip.checked = patch?.normalFlipped ?? false;
  }

  function updateDraft() {
    const patch = surface();
    const mode = shape.value as SurfaceShape;
    const settings = {
      shape: mode, normalFlipped: flip.checked, topology: topology.value as SurfaceTopology,
      refinement: Number(refinement.value) as Refinement,
      bulge: mode === 'convex' || mode === 'concave' ? bulge.valueAsNumber / displayScale : patch?.bulge ?? 0,
    };
    const changed = patch && (patch.shape !== settings.shape || patch.normalFlipped !== settings.normalFlipped ||
      patch.topology !== settings.topology || patch.refinement !== settings.refinement || patch.bulge !== settings.bulge);
    draft = creating ? { type: 'create-surface', edges: contour, ...settings } :
      changed ? { type: 'update-surface', id: patch.id, ...settings } : null;
    preview = undefined;
    previewError = '';
    if (draft) {
      try { preview = model.preview(draft); }
      catch (error) { previewError = textError(error); }
    }
    showPanel();
    refreshGizmo();
    redraw();
  }

  function refresh(entity: EntityRef | null, edges: readonly Id[]) {
    const changed = revision !== model.graph || selected?.id !== entity?.id || contour !== edges;
    const surfacesChanged = revision?.surfaces !== model.graph.surfaces;
    if (selected?.id !== entity?.id) activeGuide = null;
    selected = entity;
    contour = edges;
    const nextScale = unit().scale;
    if (displayScale !== nextScale && Number.isFinite(bulge.valueAsNumber)) {
      bulge.value = String(bulge.valueAsNumber / displayScale * nextScale);
    }
    displayScale = nextScale;
    if (changed) {
      revision = model.graph;
      clearDraft();
      contourError = '';
      suggested = undefined;
      if (edges.length > 6) contourError = `Select 3–6 boundary edges (${edges.length} selected).`;
      else if (edges.length >= 3) {
        const candidates: SurfaceTopology[] = edges.length === 4 ? ['grid', 'radial', 'minimal'] : ['radial', 'minimal'];
        for (const topology of candidates) {
          try {
            const candidate = model.preview({ type: 'create-surface', edges, shape: 'guided', normalFlipped: false, topology });
            const patch = candidate.graph.surfaces.get(candidate.selection!.id)!;
            suggested = { topology, refinement: patch.refinement };
            contourError = '';
            break;
          } catch (error) {
            contourError ||= textError(error);
          }
        }
      }
    }
    const all = surfaceAdjacency(model.graph);
    if (surfacesChanged) {
      const openEdges = [...all.values()].filter(surfaces => surfaces.length === 1).length;
      const meshStatus = get('mesh-status');
      meshStatus.hidden = !model.graph.surfaces.size;
      meshStatus.textContent = openEdges ? `Open shell · ${openEdges} boundary ${openEdges === 1 ? 'edge' : 'edges'}` : 'No open surface edges';
    }
    const adjacent = entity?.kind === 'edge' ? all.get(entity.id) ?? [] : [];
    get<HTMLOutputElement>('edge-occupancy').value = `${adjacent.length}/2`;
    get<HTMLOutputElement>('edge-surface-status').value = ['Free', 'Boundary', 'Shared'][adjacent.length];
    get('edge-surfaces').replaceChildren(...adjacent.map(patch => {
      const item = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.openSurface = patch.id;
      button.textContent = name(patch.id);
      item.append(button);
      return item;
    }));
    create.disabled = !!draft || !suggested;
    const status = get('contour-status');
    status.textContent = contourError || (suggested ? 'Closed contour ready for preview.' : `${edges.length} selected · Shift-click to select 3–6 boundary edges`);
    status.classList.toggle('error', Boolean(contourError));
    showPanel();
  }

  function locateGuide(target: GuideTarget) {
    return meshMap(model.graph).get(target.id)?.guides.find(item => item.edgeId === target.edgeId && item.t === target.t);
  }

  function guidePlane(target: GuideTarget) {
    if (model.graph.surfaces.get(target.id)?.shape !== 'flat') return;
    const guide = locateGuide(target);
    const mesh = meshMap(model.graph).get(target.id);
    if (guide && mesh) return { point: guide.base, normal: mesh.normal };
  }

  function focusGuide(target: GuideTarget) {
    activeGuide = target;
    updateGuideOptions();
    refreshGizmo();
    redraw();
  }

  function editCommand(target: MoveTarget, position: Vec3): MotionCommand | undefined {
    if (target.kind === 'vertex') return { type: 'move-vertex', id: target.id, position };
    if (target.kind === 'vertices') return { type: 'translate-vertices', ids: [...target.ids], delta: sub(position, target.pivot) };
    if (target.kind === 'handle') return { type: 'edit-bezier-handle', id: target.id, handle: target.handle, position };
    const base = locateGuide(target)?.base;
    if (base) return { type: 'edit-guide', id: target.id, edgeId: target.edgeId, t: target.t, offset: sub(position, base) };
  }

  function ribbon(graph: ConstructionGraph, id: Id, color: number, guides: readonly SurfaceGuideView[]): SurfacePaint['ribbons'] {
    const patch = graph.surfaces.get(id)!;
    return patch.boundary.flatMap(entry => {
      const side = guides.filter(guide => guide.edgeId === entry.edgeId);
      if (side.length < 2) return [];
      const curve = edgeCurve(graph, graph.edges.get(entry.edgeId)!);
      const points = Array.from({ length: 17 }, (_, i) => {
        const t = i / 16;
        const start = side.length === 3 && t > 0.5 ? side[1] : side[0];
        const end = side.length === 3 && t <= 0.5 ? side[1] : side.at(-1)!;
        const offset = interpolate(start.offset, end.offset, (t - start.t) / (end.t - start.t));
        const base = evaluateCurve(curve, entry.reversed ? 1 - t : t);
        return [base, add(base, scale(offset, 0.55))] as const;
      });
      return [{ points, color }];
    });
  }

  let uvPreview: { graph: ConstructionGraph; meshes: SurfacePaint['meshes']; uv: SurfacePaint['uv'] } | undefined;
  const showsFramework = () => display.value === 'wire' || display.value === 'overlay';

  function paint(moving: Drag | null): SurfacePaint {
    if (moving !== previousDrag) {
      previousDrag = moving;
      dragPreview = undefined;
      if (moving && model.graph.surfaces.size) {
        const command = editCommand(moving.target, moving.position);
        try { if (command) dragPreview = model.previewMotion(command); }
        catch { /* Keep the committed surfaces visible when a local patch cannot be built. */ }
      }
    }
    const graph = dragPreview?.graph ?? preview?.graph ?? model.graph;
    const collection = dragPreview?.meshes ?? meshMap(graph);
    const ids = selected?.kind === 'surface' ? [selected.id] : selected?.kind === 'edge' ?
      (surfaceAdjacency(model.graph).get(selected.id) ?? []).map(patch => patch.id) : [];
    const mode = display.value as DisplayMode;
    if (mode === 'uv' && (uvPreview?.graph !== graph || uvPreview.meshes !== collection)) {
      uvPreview = { graph, meshes: collection, uv: unwrapUv(graph, collection).uv };
    }
    const sides = !draft && showsFramework() && (showGuides.checked || showRibbon.checked) ? ids.filter(id => !hidden.has(id)).map((id, index) => ({
      id, color: surfaceColors[index % surfaceColors.length],
      guides: (collection.get(id)?.guides ?? []).filter(guide => selected?.kind !== 'edge' || guide.edgeId === selected.id),
    })) : [];
    const guides = showGuides.checked ? sides.flatMap(side => side.guides.map(guide => ({ ...guide, surfaceId: side.id, color: side.color }))) : [];
    const ribbons = showRibbon.checked ? sides.flatMap(side => ribbon(graph, side.id, side.color, side.guides)) : [];
    return { meshes: collection, hidden, previewId: preview?.selection?.id ?? null, mode, uv: mode === 'uv' ? uvPreview?.uv : undefined, guides, ribbons, activeGuide };
  }

  function cancelPreview() {
    if (!draft) return false;
    clearDraft();
    refresh(selected, contour);
    refreshGizmo();
    redraw();
    return true;
  }

  create.addEventListener('click', () => {
    if (!suggested) return;
    creating = true;
    shape.value = 'flat';
    topology.value = suggested.topology;
    refinement.value = String(suggested.refinement);
    bulge.value = '0';
    flip.checked = false;
    create.disabled = true;
    updateDraft();
  });
  for (const control of [shape, topology, refinement, flip]) control.addEventListener('change', updateDraft);
  bulge.addEventListener('input', updateDraft);
  cancel.addEventListener('click', cancelPreview);
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (draft && preview) commit(draft, creating ? 'Surface created.' : 'Surface updated.');
  });
  function focusOption() {
    const patch = surface();
    const guide = readGuide();
    if (patch && guide) focusGuide({ kind: 'guide', id: patch.id, edgeId: guide.edgeId, t: guide.t });
  }
  guideEdge.addEventListener('change', () => {
    activeGuide = null;
    updateGuideOptions();
    focusOption();
  });
  guideT.addEventListener('change', focusOption);
  guideForm.addEventListener('submit', event => {
    event.preventDefault();
    const patch = surface(), guide = readGuide();
    if (!patch || !guide) return;
    const values = ['x', 'y', 'z'].map(axis => (guideForm.elements.namedItem(axis) as HTMLInputElement).valueAsNumber / unit().scale);
    commit({ type: 'edit-guide', id: patch.id, edgeId: guide.edgeId, t: guide.t, offset: [values[0], values[1], values[2]] }, 'Surface direction updated.');
  });
  get('surface-guide-add').addEventListener('click', () => {
    const patch = surface();
    if (patch && commit({ type: 'add-mid-guide', id: patch.id, edgeId: guideEdge.value }, 'Midpoint guide added.')) {
      focusGuide({ kind: 'guide', id: patch.id, edgeId: guideEdge.value, t: 0.5 });
    }
  });
  get('surface-guide-reset').addEventListener('click', () => {
    const patch = surface();
    if (patch) commit({ type: 'reset-guide', id: patch.id, edgeId: guideEdge.value }, 'Boundary guides reset to Auto.');
  });
  display.addEventListener('change', () => { refreshGizmo(); redraw(); });
  showGuides.addEventListener('change', () => { refreshGizmo(); redraw(); });
  showRibbon.addEventListener('change', redraw);

  return {
    refresh, paint, cancelPreview, focusGuide, locateGuide, guidePlane, editCommand,
    get previewId() { return preview?.selection?.id ?? null; },
    get frameworkVisible() {
      return showsFramework() || ![...(preview?.graph ?? model.graph).surfaces.keys()].some(id => !hidden.has(id));
    },
    get target() {
      return showGuides.checked && showsFramework() && !draft &&
        activeGuide && activeGuide.id === selected?.id && !hidden.has(activeGuide.id) ? activeGuide : null;
    },
    get contourColor() { return contourError ? 0xff7878 : suggested ? 0x79e0a5 : 0x89c2ff; },
  };
}
