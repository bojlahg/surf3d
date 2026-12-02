import { curveLength, evaluateCurve, interpolate, sampleCurve } from '../core/curves.ts';
import { distance, edgeCurve, geometryEpsilon, sampledEdge, vertexPosition } from '../core/graph.ts';
import { dependentSurfaces, vertexSurfaceInfo } from '../core/surfaces.ts';
import type { SurfaceMesh } from '../core/surfaces.ts';
import { centroid } from '../core/surface-topology.ts';
import type { ConstructionGraph, Endpoint, EntityRef, Handle, Id, MoveTarget, ObjectTransform, Unit, Vec3, Vertex } from '../core/model.ts';
import { constructionObjects, isIdentityTransform, objectTarget } from '../core/objects.ts';
import type { ObjectMotion, ObjectTarget } from '../core/objects.ts';
import { primitiveContour } from '../core/primitives.ts';
import { sub } from '../core/vector.ts';
import { createDocument } from '../project/document.ts';
import type { Command } from '../project/document.ts';
import {
  intersectWorkplane, onPlaneVertices, pickVertex, snapToGrid, wheelTicks, workplaneAxis,
} from '../tools/plane-snap.ts';
import type { ScreenPoint } from '../tools/plane-snap.ts';
import { insideRectangle, pickObjectsInRectangle, screenRectangle } from '../view/picking.ts';
import type { ScreenRectangle } from '../view/picking.ts';
import type { createViewport, PlaneMode } from '../view/viewport.ts';
import type { DisplayMode } from '../view/generated-mesh.ts';
import { views } from '../view/views.ts';
import type { View } from '../view/views.ts';
import { createMaterialTextures } from '../view/materials.ts';
import type { MaterialPaint } from '../view/materials.ts';
import { createMaterialEditor } from './materials.ts';
import { createSurfaceEditor } from './surfaces.ts';
import { createProjectActions } from './project.ts';
import { setupSidePanels } from './panels.ts';
import { createPrimitiveEditor } from './primitives.ts';
import { createObjectEditor } from './objects.ts';
import { createRadialArrayEditor } from './radial-array.ts';
import { createObjectTree } from './object-tree.ts';
import { createMeshTools } from './mesh-tools.ts';
import { createMeshDiagnostics } from './mesh-diagnostics.ts';
import type { FindingTarget } from './mesh-diagnostics.ts';
import { createEditorDialogs } from './dialogs.ts';
import { createStudioDialog } from './studio-dialog.ts';

type Tool = 'select' | 'object' | 'vertex' | 'line' | 'bezier' | 'primitive' | 'move' | 'connect';
type SelectionMode = 'replace' | 'add' | 'subtract';
type Viewport = NonNullable<ReturnType<typeof createViewport>>;
interface Proposal { endpoint: Endpoint; position: Vec3; source: string }
interface Pane { container: HTMLElement; viewport: Viewport; dimension: HTMLOutputElement; display: HTMLSelectElement }
interface Press { point: ScreenPoint; id: number; canBox: boolean; dragged: boolean }

const dragThreshold = 4;
const noInstanceSelection = new Set<Id>();
const unitScale: Record<Unit, number> = { m: 1, cm: 100, mm: 1000 };
const numberFormat = new Intl.NumberFormat('en-US', { useGrouping: false, maximumFractionDigits: 8 });
const offsetFormat = new Intl.NumberFormat('en-US', { useGrouping: false, minimumFractionDigits: 2, maximumFractionDigits: 8 });
const defaultStatus: Record<Tool, string> = {
  select: 'Click or drag to select. Shift adds, Ctrl subtracts. Press 1, 2, or 3 to filter.',
  object: 'Click or drag to select objects. Shift adds, Ctrl subtracts.',
  vertex: 'Click to place a vertex or enter coordinates.',
  line: 'Pick the start of a line.',
  bezier: 'Pick the start of a Bézier edge.',
  primitive: 'Set the dimensions, then click to place the center or enter coordinates in the Inspector.',
  move: 'Drag a move handle to translate the selected vertices.',
  connect: 'Pick two existing vertices to connect.',
};

function get<T extends HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

function title({ kind, id }: EntityRef): string {
  const names = { vertex: 'Vertex', edge: 'Edge', surface: 'Surface' };
  return `${names[kind]} ${id.slice(1)}`;
}

function format(value: number): string {
  return numberFormat.format(value === 0 ? 0 : value);
}

function coordinateInputs(form: HTMLFormElement): [HTMLInputElement, HTMLInputElement, HTMLInputElement] {
  return ['x', 'y', 'z'].map(axis => form.elements.namedItem(axis) as HTMLInputElement) as [HTMLInputElement, HTMLInputElement, HTMLInputElement];
}

function samePoint(a: Vec3, b: Vec3): boolean {
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
}

function selectionMode(event: MouseEvent): SelectionMode {
  return event.ctrlKey || event.metaKey ? 'subtract' : event.shiftKey ? 'add' : 'replace';
}

export function createWorkspace(standard: Pane[], sketch: Pane) {
  const model = createDocument();
  const suspendNavigation = (open: boolean) => {
    if (open) {
      cancelPress();
      view.stopFly();
      view.cancelMove();
    }
    view.setNavigationActive(!open);
  };
  const dialogs = createEditorDialogs(suspendNavigation);
  const studioDialog = createStudioDialog(suspendNavigation);
  const panes = [...standard, sketch];
  const standardLayout = get('standard-views');
  const workspaceMode = get<HTMLSelectElement>('workspace-mode');
  const flyButton = get<HTMLButtonElement>('fly');
  let standardPane = standard[0];
  let pane = standardPane;
  let view = pane.viewport;
  let maximized: Pane | null = null;
  const previousDisplay = new Map<Pane, Exclude<DisplayMode, 'uv'>>();
  const cameraSelect = get<HTMLSelectElement>('camera');
  const planeSelect = get<HTMLSelectElement>('plane');
  const unitSelect = get<HTMLSelectElement>('units');
  const offsetInput = get<HTMLInputElement>('plane-offset');
  const stepInput = get<HTMLInputElement>('grid-step');
  const showGrid = get<HTMLInputElement>('grid');
  const vertexSnap = get<HTMLInputElement>('vertex-snap');
  const gridSnap = get<HTMLInputElement>('grid-snap');
  const toolButtons = Array.from(get('tools').querySelectorAll<HTMLButtonElement>('[data-tool]'));
  const undoButton = get<HTMLButtonElement>('undo');
  const redoButton = get<HTMLButtonElement>('redo');
  const geometryLookup = get<HTMLDetailsElement>('geometry-lookup');
  const geometryIds = get<HTMLInputElement>('geometry-ids');
  const showSelectedGeometry = get<HTMLInputElement>('show-selected-geometry');
  const showHiddenGeometry = get<HTMLButtonElement>('show-hidden-geometry');
  const vertexForm = get<HTMLFormElement>('vertex-form');
  const edgeForm = get<HTMLFormElement>('edge-form');
  const addForm = get<HTMLFormElement>('add-vertex-form');
  const primitiveForm = get<HTMLFormElement>('primitive-form');
  const primitives = createPrimitiveEditor(primitiveForm, requestDraw);
  const edgeLength = get<HTMLInputElement>('edge-length');
  const mergeForm = get<HTMLFormElement>('merge-form');
  const mergeTarget = get<HTMLSelectElement>('merge-target');
  const handleForm = get<HTMLFormElement>('handle-form');
  const originLabel = get<HTMLOutputElement>('origin-label');
  const shiftedOriginLabel = get<HTMLOutputElement>('shifted-origin-label');
  const planeStatus = get<HTMLOutputElement>('plane-status');
  const pointerStatus = get<HTMLOutputElement>('pointer-status');
  const status = get<HTMLOutputElement>('tool-status');
  const inspector = get<HTMLDetailsElement>('inspector');
  let tool: Tool = 'select';
  let filter: EntityRef['kind'] | 'all' = 'all';
  let unit: Unit = 'm';
  let gridStep = 0.1;
  let selection: ReadonlyMap<Id, EntityRef> = new Map();
  let selected: EntityRef | null = null;
  let objectIds: ReadonlySet<Id> = new Set();
  let objectMotion: ObjectMotion | null = null;
  let objectState: { graph: ConstructionGraph; ids: typeof objectIds; target: ObjectTarget | undefined; paint: typeof selection } | undefined;
  let contour: Id[] = [];
  let start: Endpoint | null = null;
  let moving: { target: MoveTarget; position: Vec3 } | null = null;
  let activeHandle: Handle | null = null;
  let pointer: ScreenPoint | null = null;
  let down: Press | null = null;
  const marquee = document.createElement('div');
  marquee.className = 'selection-marquee';
  marquee.setAttribute('aria-hidden', 'true');
  marquee.hidden = true;
  let wheelRemainder = 0;
  let wheelPlane = view.plane;
  let snapCache: { graph: ConstructionGraph; key: string; vertices: Vertex[]; ids: Set<Id> } | undefined;
  const frames = new Map<Pane, { graph: ConstructionGraph; surfaces: ReadonlyMap<Id, SurfaceMesh>; materials: ReadonlyMap<Id, MaterialPaint>;
    selection: typeof selection; wireKey: string; surfaceKey: string }>();
  const hiddenEdges = new Set<Id>();
  const hiddenSurfaces = new Set<Id>();
  let visibilityRevision = 0;

  const drawing = () => tool === 'vertex' || tool === 'line' || tool === 'bezier' || tool === 'primitive';
  const displayMode = (target = pane) => target.display.value as DisplayMode;
  const frameworkVisible = (target = pane) => surfaceEditor.frameworkVisible(displayMode(target)) ||
    (target === pane && (drawing() || tool === 'move' || tool === 'connect' || contour.length > 0 || radialArray.picking));
  const measure = (value: number) => `${format(value * unitScale[unit])} ${unit}`;
  const positionOf = (endpoint: Endpoint) => endpoint.kind === 'vertex' ? vertexPosition(model.graph, endpoint.id) : endpoint.position;
  const lengthOf = (id: Id) => curveLength(edgeCurve(model.graph, model.graph.edges.get(id)!));
  const drawingPlane = () => pane === sketch ? view.plane : views[view.kind].plane;
  const depth = () => pane === sketch ? view.offset : 0;
  const primitivePlane = () => drawingPlane() ?? view.plane;
  const surfaceEditor = createSurfaceEditor(model, apply, requestDraw, refreshGizmo, () => ({ name: unit, scale: unitScale[unit] }), hiddenSurfaces);
  const meshTools = createMeshTools(model.surfaceMeshes, settings => apply({ type: 'set-uv', settings }, 'UV layout applied.'),
    selectIssue, selectUvIsland, enabled => setPaneDisplay(pane, enabled ? 'uv' : previousDisplay.get(pane) ?? 'overlay'));
  const meshDiagnostics = createMeshDiagnostics(model.surfaceMeshes, focusMeshIssue);
  const objectTree = createObjectTree({
    select: (id, event) => selectObject(id, selectionMode(event)),
    rename: renameObject,
    reparent: (id, parent) => apply({ type: 'reparent-object', id, parent }, 'Object parent changed.'),
    createGroup() {
      const id = `g${model.nextIds.group ?? 1}`;
      if (!apply({ type: 'create-object-group' }, 'Object group created.')) return;
      selectObject(id, 'replace');
      objectTree.renameInline(id);
    },
    dissolveGroup: id => apply({ type: 'dissolve-object-group', id }, 'Object group dissolved.'),
  });
  const objectEditor = createObjectEditor(name => { if (objectIds.size === 1) renameObject(objectIds.values().next().value!, name); }, applyObjectTransform, () => {
    view.cancelMove();
    refreshGizmo();
  }, {
    mirror: (id, axis, offset, weld) => { apply({ type: 'mirror-object', id, axis, offset, weld }, 'Object mirrored.'); },
    link(id, offset) {
      const instance = `i${model.nextIds.instance ?? 1}`;
      if (apply({ type: 'create-instance', id, offset }, 'Linked instance created.')) selectObject(instance, 'replace');
    },
    editSource(id) {
      selectObject(id, 'replace');
      frameSelection();
    },
    unique(id) {
      const object = `o${model.nextIds.vertex}`;
      if (apply({ type: 'make-instance-unique', id }, 'Instance made unique.')) selectObject(object, 'replace');
    },
    remove(id) { apply({ type: 'delete-instance', id }, 'Instance deleted.'); },
  });
  const materialEditor = createMaterialEditor(
    (ids, material) => apply({ type: 'set-object-material', ids, material },
      `${ids.length === 1 ? 'Material' : 'Materials'} ${material ? 'updated' : 'reset'}.`),
    message => notify(message, true),
  );
  const materialTextures = createMaterialTextures(requestDraw, message => notify(message, true));
  const radialArray = createRadialArrayEditor(
    settings => apply({ type: 'radial-array', settings }, settings.seam ? 'Radial array stitched.' : settings.linked ? 'Linked radial array created.' : 'Radial array created.'),
    (settings, plan) => {
      for (const candidate of panes) candidate.viewport.paintRadialArray(model.graph, model.surfaceMeshes(), settings, plan);
      requestDraw();
    },
    picking => {
      view.cancelMove();
      refreshGizmo();
      notify(picking ? 'Click the source boundary edges to toggle them. Press Esc to finish picking.' : undefined);
      requestDraw();
    },
  );
  const project = createProjectActions(model, dialogs, () => unit, resetWorkspace, notify);

  function requestDraw() {
    for (const candidate of panes) candidate.viewport.requestDraw();
  }

  function notify(message = defaultStatus[tool], error = false) {
    status.value = message;
    status.classList.toggle('error', error);
  }

  function storeSelection(next: ReadonlyMap<Id, EntityRef>) {
    selection = next;
    const single = next.size === 1 ? next.values().next().value ?? null : null;
    if (single?.id !== selected?.id) activeHandle = null;
    selected = single;
    const edges = [...next.values()].filter(entity => entity.kind === 'edge');
    const nextContour = edges.length === next.size ? edges.map(edge => edge.id) : [];
    if (nextContour.length !== contour.length || nextContour.some((id, i) => contour[i] !== id)) contour = nextContour;
  }

  function validSelection() {
    const graph = model.graph;
    const { objects } = constructionObjects(graph);
    if ([...objectIds].some(id => !objects.has(id))) objectIds = new Set([...objectIds].filter(id => objects.has(id)));
    const exists = ({ kind, id }: EntityRef) => (kind === 'vertex' ? graph.vertices : kind === 'edge' ? graph.edges : graph.surfaces).has(id);
    if ([...selection.values()].every(exists)) return;
    storeSelection(new Map([...selection].filter(([, entity]) => exists(entity))));
  }

  function selectionVisibility() {
    if (selected?.kind === 'edge') return hiddenEdges;
    if (selected?.kind === 'surface') return hiddenSurfaces;
  }

  function refreshVisibilityControls() {
    const hidden = selectionVisibility();
    get('selection-visibility').hidden = !hidden;
    showSelectedGeometry.checked = !!selected && !!hidden && !hidden.has(selected.id);
    showHiddenGeometry.hidden = !hiddenEdges.size && !hiddenSurfaces.size;
  }

  function visibilityChanged() {
    visibilityRevision++;
    refreshVisibilityControls();
    refreshGizmo();
    requestDraw();
  }

  function refreshPanels() {
    validSelection();
    const graph = model.graph;
    objectTree.refresh(graph, objectIds);
    objectEditor.refresh(graph, objectIds, Boolean(currentObjectState()?.target), unit, unitScale[unit]);
    materialEditor.refresh(graph, objectIds);
    radialArray.refresh(graph, objectIds, unit, unitScale[unit]);
    const vertex = selected?.kind === 'vertex' ? graph.vertices.get(selected.id) : undefined;
    const edge = selected?.kind === 'edge' ? graph.edges.get(selected.id) : undefined;
    geometryLookup.hidden = !graph.vertices.size;
    refreshVisibilityControls();
    get('vertex-section').hidden = !vertex;
    get('edge-section').hidden = !edge;
    const selectionSummary = get('no-selection');
    selectionSummary.hidden = Boolean(selected) || tool === 'vertex' || tool === 'primitive' || objectIds.size > 0;
    selectionSummary.textContent = selection.size ? `${selection.size} selected` : 'No selection';
    get('delete-entity').hidden = !selected;
    addForm.hidden = tool !== 'vertex';
    primitiveForm.hidden = tool !== 'primitive';
    undoButton.disabled = !model.canUndo;
    redoButton.disabled = !model.canRedo;
    project.refresh();

    if (vertex) {
      get('vertex-title').textContent = `${title({ kind: 'vertex', id: vertex.id })} · ${unit}`;
      coordinateInputs(vertexForm).forEach((input, axis) => { input.value = String(vertex.position[axis] * unitScale[unit]); });
      let degree = 0;
      for (const candidate of graph.edges.values()) {
        if (candidate.startVertexId === vertex.id || candidate.endVertexId === vertex.id) degree++;
      }
      get<HTMLOutputElement>('vertex-degree').value = String(degree);
      const { fans, incident } = vertexSurfaceInfo(graph, vertex.id);
      get<HTMLOutputElement>('vertex-surface-count').value = String(incident);
      const warning = get('vertex-surface-warning');
      warning.textContent = fans > 1 ? `Non-manifold vertex · ${fans} disconnected surface fans` : '';
      warning.hidden = fans <= 1;
      mergeForm.hidden = graph.vertices.size < 2;
      mergeTarget.replaceChildren(new Option('Choose a vertex', ''), ...Array.from(graph.vertices.keys())
        .filter(id => id !== vertex.id).map(id => new Option(title({ kind: 'vertex', id }), id)));
    }
    if (edge) {
      get('edge-title').textContent = `${title({ kind: 'edge', id: edge.id })} · ${edge.curve === 'line' ? 'Line' : 'Bézier'}`;
      get('edge-endpoints').textContent = `${title({ kind: 'vertex', id: edge.startVertexId })} → ${title({ kind: 'vertex', id: edge.endVertexId })}`;
      edgeForm.hidden = edge.curve !== 'line';
      get('bezier-section').hidden = edge.curve !== 'cubicBezier';
      get('edge-form').querySelector('label')!.textContent = `Length (${unit})`;
      edgeLength.value = String(lengthOf(edge.id) * unitScale[unit]);
      if (edge.curve === 'cubicBezier') {
        const handle = activeHandle ?? 'start';
        get<HTMLOutputElement>('bezier-length').value = measure(lengthOf(edge.id));
        const position = edgeCurve(graph, edge)[handle === 'start' ? 1 : 2]!;
        coordinateInputs(handleForm).forEach((input, axis) => { input.value = String(position[axis] * unitScale[unit]); });
        for (const button of handleForm.querySelectorAll<HTMLButtonElement>('[data-handle]')) {
          button.setAttribute('aria-pressed', String(button.dataset.handle === handle));
        }
      }
    }
    surfaceEditor.refresh(selected, contour);
    const object = currentObjectState()?.target;
    const objectSurfaces = objectIds.size ? object?.surfaces ?? new Set<Id>() : undefined;
    const highlightedSurfaces = new Set(objectSurfaces ?? [...selection.values()].filter(entity => entity.kind === 'surface').map(entity => entity.id));
    const { objects, owners } = constructionObjects(graph);
    if (object?.instances.size) {
      for (const id of object.instances) for (const surface of objects.get(graph.instances!.get(id)!.source)!.surfaces) highlightedSurfaces.add(surface);
    }
    const roots = objectIds.size ? objectIds : new Set([...selection.keys()].map(id => owners.get(id)!));
    meshDiagnostics.refresh(graph, roots);
    meshTools.refresh(graph, selected, highlightedSurfaces);
    refreshGizmo();
    requestDraw();
  }

  function targetPosition(target: MoveTarget): Vec3 | undefined {
    if (target.kind === 'vertex') return model.graph.vertices.get(target.id)?.position;
    if (target.kind === 'vertices') return target.pivot;
    if (target.kind === 'guide') return surfaceEditor.locateGuide(target)?.position;
    const edge = model.graph.edges.get(target.id);
    if (edge?.curve !== 'cubicBezier') return;
    return edgeCurve(model.graph, edge)[target.handle === 'start' ? 1 : 2];
  }

  function refreshGizmo() {
    let target: MoveTarget | null = null;
    if (tool === 'move') {
      if (selected?.kind === 'vertex') target = { kind: 'vertex', id: selected.id };
      else {
        const ids = [...selection.values()].filter(entity => entity.kind === 'vertex').map(entity => entity.id);
        if (ids.length) target = { kind: 'vertices', ids: new Set(ids), pivot: centroid(ids.map(id => vertexPosition(model.graph, id))) };
      }
    }
    if (!drawing() && tool !== 'connect' && selected?.kind === 'edge' && activeHandle && !hiddenEdges.has(selected.id)) {
      target = { kind: 'handle', id: selected.id, handle: activeHandle };
    }
    if (!drawing() && tool !== 'connect') target = surfaceEditor.target(displayMode()) ?? target;
    const position = target ? targetPosition(target) : undefined;
    const plane = target?.kind === 'guide' ? surfaceEditor.guidePlane(target) : undefined;
    const object = radialArray.picking ? undefined : currentObjectState()?.target;
    for (const candidate of panes) {
      candidate.viewport.showMoveHandle(candidate === pane && position ? target : null, position, plane,
        candidate === pane && object ? { target: object, mode: objectEditor.mode() } : undefined);
    }
  }

  function currentObjectState() {
    if (tool !== 'object' || !objectIds.size) return;
    const graph = model.graph;
    if (objectState?.graph !== graph || objectState.ids !== objectIds) {
      const target = objectTarget(graph, objectIds);
      const paint = new Map<Id, EntityRef>();
      if (target) {
        for (const [kind, ids] of [['vertex', target.vertices], ['edge', target.edges], ['surface', target.surfaces]] as const) {
          for (const id of ids) paint.set(id, { id, kind });
        }
      }
      objectState = { graph, ids: objectIds, target, paint };
    }
    return objectState;
  }

  function selectObject(id: Id | null, mode: SelectionMode) {
    updateObjectSelection(id === null ? [] : [id], mode);
  }

  function updateObjectSelection(ids: Iterable<Id>, mode: SelectionMode) {
    if (tool !== 'object') switchTool('object');
    const next = mode === 'replace' ? new Set<Id>() : new Set(objectIds);
    for (const id of ids) {
      if (mode === 'subtract') next.delete(id);
      else next.add(id);
    }
    if (next.size === objectIds.size && [...next].every(candidate => objectIds.has(candidate))) return;
    objectIds = next;
    refreshPanels();
    notify(next.size === 1 ? constructionObjects(model.graph).objects.get(next.values().next().value!)!.name :
      next.size ? `${next.size} objects selected.` : defaultStatus.object);
  }

  function renameObject(id: Id, name: string): boolean {
    if (name.trim() === constructionObjects(model.graph).objects.get(id)?.name) return true;
    return apply({ type: 'rename-object', id, name }, 'Object renamed.');
  }

  function applyObjectTransform(transform: ObjectTransform) {
    if (isIdentityTransform(transform)) return true;
    return apply({ type: 'transform-objects', ids: [...objectIds], transform }, 'Object transform applied.');
  }

  function updateSelection(entities: readonly EntityRef[], mode: SelectionMode) {
    const next = mode === 'replace' ? new Map<Id, EntityRef>() : new Map(selection);
    for (const entity of entities) {
      if (mode === 'subtract') next.delete(entity.id);
      else next.set(entity.id, entity);
    }
    if (mode !== 'replace' && next.size === selection.size) return;
    if (mode === 'replace') activeHandle = null;
    storeSelection(next);
    refreshPanels();
    notify(selected ? title(selected) : selection.size ? `${selection.size} selected.` : defaultStatus[tool]);
  }

  function select(entity: EntityRef | null) {
    updateSelection(entity ? [entity] : [], 'replace');
  }

  function selectIssue(ids: readonly Id[]) {
    const { vertices, edges, surfaces } = model.graph;
    const matches: EntityRef[] = [];
    for (const id of ids) {
      if (edges.has(id)) { matches.push({ kind: 'edge', id }); hiddenEdges.delete(id); }
      else if (surfaces.has(id)) { matches.push({ kind: 'surface', id }); hiddenSurfaces.delete(id); }
      else if (vertices.has(id)) matches.push({ kind: 'vertex', id });
    }
    if (!matches.length) return;
    if (matches.some(entity => entity.kind !== 'surface') && displayMode() !== 'wire') setPaneDisplay(pane, 'overlay');
    visibilityRevision++;
    switchTool('select');
    updateSelection(matches, 'replace');
  }

  function focusMeshIssue({ ids, instance, internal }: FindingTarget) {
    const { surfaces } = model.graph;
    if (internal) {
      for (const id of ids) for (const { edgeId } of surfaces.get(id)?.boundary ?? []) hiddenEdges.delete(edgeId);
      setPaneDisplay(pane, 'wire');
    } else if (displayMode() === 'wire' && ids.some(id => surfaces.has(id))) {
      setPaneDisplay(pane, 'overlay');
    }
    if (instance) {
      for (const id of ids) hiddenSurfaces.delete(id);
      visibilityChanged();
      selectObject(instance, 'replace');
    } else selectIssue(ids);
    frameSelection();
  }

  function selectUvIsland(ids: readonly Id[], event: PointerEvent) {
    if (tool !== 'select') switchTool('select');
    updateSelection(ids.map(id => ({ kind: 'surface', id })), selectionMode(event));
  }

  function apply(command: Command, message: string): boolean {
    try {
      const before = model.graph;
      const next = model.dispatch(command);
      if (command.type === 'add-primitive') {
        const edges = [...model.graph.edges.keys()].filter(id => !before.edges.has(id));
        const entities: EntityRef[] = edges.length <= 6 ? edges.map(id => ({ kind: 'edge', id })) :
          [...model.graph.vertices.keys()].filter(id => !before.vertices.has(id)).map(id => ({ kind: 'vertex', id }));
        storeSelection(new Map(entities.map(entity => [entity.id, entity])));
      } else if (command.type !== 'translate-vertices' && command.type !== 'transform-objects' && command.type !== 'rename-object' &&
          command.type !== 'reparent-object' && command.type !== 'create-object-group' && command.type !== 'dissolve-object-group' &&
          command.type !== 'set-uv' && command.type !== 'set-object-material') {
        storeSelection(new Map(next ? [[next.id, next]] : []));
      }
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error), true);
      view.requestDraw();
      return false;
    }
    start = null;
    if (command.type === 'add-primitive') switchTool('select');
    else refreshPanels();
    const nameChanges = model.objectNameConflicts.map(({ kept, dropped }) =>
      `Merged object kept the name “${kept}”. Removed ${dropped.map(name => `“${name}”`).join(', ')}.`);
    notify([message, ...nameChanges].join(' '));
    return true;
  }

  function switchTool(next: Tool, nextFilter: typeof filter = 'all') {
    cancelPress();
    if (view.transforming) view.cancelMove();
    tool = next;
    if (next === 'object') {
      storeSelection(new Map());
      inspector.open = true;
    } else if (objectIds.size) objectIds = new Set();
    filter = nextFilter;
    start = null;
    wheelRemainder = 0;
    if (tool === 'primitive') {
      primitives.report();
      storeSelection(new Map());
      inspector.open = true;
    }
    for (const button of toolButtons) button.setAttribute('aria-pressed', String(button.dataset.tool === tool));
    refreshPanels();
    notify();
  }

  function getSnapCandidates(plane = view.plane, offset = view.offset) {
    const graph = model.graph;
    const key = `${plane}:${offset}:${gridStep}`;
    if (snapCache?.graph !== graph || snapCache.key !== key) {
      const vertices = onPlaneVertices(graph.vertices.values(), plane, offset, gridStep, geometryEpsilon(graph));
      snapCache = { graph, key, vertices, ids: new Set(vertices.map(vertex => vertex.id)) };
    }
    return snapCache;
  }

  function fromVertex(id: Id): Proposal {
    const endpoint = { kind: 'vertex', id } as const;
    return { endpoint, position: positionOf(endpoint), source: title(endpoint) };
  }

  function drawingProposal(point: ScreenPoint): Proposal | null {
    const plane = drawingPlane();
    if (!plane) return null;
    const ray = view.castRay(point);
    const hit = intersectWorkplane(ray.origin, ray.direction, plane, depth());
    if (!hit) return null;
    const candidates = pane === sketch || tool === 'primitive' ? getSnapCandidates(plane, depth()).vertices : model.graph.vertices.values();
    const id = vertexSnap.checked ? pickVertex(candidates, point, view.project) : null;
    if (id) {
      const snapped = fromVertex(id);
      if (tool !== 'primitive') return snapped;
      const position: [number, number, number] = [...snapped.position];
      position[workplaneAxis[plane]] = depth();
      return { position, source: snapped.source, endpoint: { kind: 'point', position } };
    }
    const position = gridSnap.checked ? snapToGrid(hit, plane, gridStep) : hit;
    if (!position.every(Number.isFinite)) return null;
    return { endpoint: { kind: 'point', position }, position, source: gridSnap.checked ? 'Grid' : 'Plane' };
  }

  function pick(point: ScreenPoint, boundary = false): EntityRef | null {
    const pickFramework = frameworkVisible();
    if (pickFramework && !boundary && filter !== 'edge' && filter !== 'surface') {
      const id = pickVertex(model.graph.vertices.values(), point, view.project);
      if (id) return { kind: 'vertex', id };
    }
    if (pickFramework && tool === 'select' && (boundary || filter === 'all' || filter === 'edge')) {
      const id = view.pickEdge(model.graph, point, hiddenEdges);
      if (id) return { kind: 'edge', id };
    }
    if (!boundary && tool === 'select' && (filter === 'all' || filter === 'surface')) {
      const id = view.pickSurface(point);
      if (id && !hiddenSurfaces.has(id)) return { kind: 'surface', id };
    }
    return null;
  }

  function pickInBox(rectangle: ScreenRectangle): EntityRef[] {
    const graph = model.graph;
    const showFramework = frameworkVisible();
    const kind = filter === 'all' ? (showFramework ? 'vertex' : 'surface') : filter;
    const enclosed = (position: Vec3) => insideRectangle(view.project(position), rectangle);
    if (kind === 'vertex' && showFramework) {
      return [...graph.vertices.values()].filter(vertex => enclosed(vertex.position)).map(({ id }) => ({ kind, id }));
    }
    if (kind === 'edge' && showFramework) {
      return [...graph.edges.values()].filter(edge => !hiddenEdges.has(edge.id) && sampledEdge(graph, edge).every(enclosed))
        .map(({ id }) => ({ kind, id }));
    }
    if (kind === 'surface') {
      const { meshes, mode, previewId } = surfaceEditor.paint(null, displayMode());
      if (mode !== 'wire') return [...graph.surfaces.keys()].filter(id => id !== previewId && !hiddenSurfaces.has(id) && meshes.get(id)?.vertices.every(enclosed))
        .map(id => ({ kind, id }));
    }
    return [];
  }

  function pickObject(point: ScreenPoint): Id | null {
    const graph = model.graph;
    const owners = constructionObjects(graph).owners;
    const hit = view.pickObjectSurface(point);
    if (hit) return hit.instance ? hit.id : owners.get(hit.id) ?? null;
    if (!frameworkVisible()) return null;
    const id = pickVertex(graph.vertices.values(), point, view.project) ?? view.pickEdge(graph, point, hiddenEdges);
    return id ? owners.get(id) ?? null : null;
  }

  function bezierControls(startPoint: Vec3, endPoint: Vec3): [Vec3, Vec3] {
    const plane = drawingPlane()!;
    const axis = workplaneAxis[plane];
    const controls = [1 / 3, 2 / 3].map(t => {
      const control: [number, number, number] = [...interpolate(startPoint, endPoint, t)];
      control[axis] = depth();
      return control;
    });
    return [controls[0], controls[1]];
  }

  function draw(target: Pane) {
    const active = target === pane;
    const camera = target.viewport;
    if (active) {
      flyButton.disabled = camera.kind !== 'perspective';
      flyButton.textContent = camera.flying ? 'Exit Fly' : 'Fly';
      flyButton.setAttribute('aria-pressed', String(camera.flying));
      const movementHint = 'WASD to move · Q / E to descend / ascend';
      get('camera-help').textContent = camera.flying ? `${camera.flyDragLook ? 'Drag to look · ' : ''}${movementHint} · Esc to exit` :
        camera.kind === 'perspective' ? `${movementHint} · Right-drag to orbit` :
        camera.kind === 'ortho' ? 'Right-drag to orbit · Middle-drag to pan' : 'Middle-drag to pan · Scroll to zoom';
      if (target === sketch) {
        const offset = camera.offset * unitScale[unit];
        const normalAxis = workplaneAxis[camera.plane];
        const axis = 'XYZ'[normalAxis];
        const offsetText = offsetFormat.format(offset === 0 ? 0 : offset);
        const label = `${axis}=${offset > 0 ? '+' : ''}${offsetText} ${unit}`;
        const shiftedOrigin: [number, number, number] = [0, 0, 0];
        shiftedOrigin[normalAxis] = camera.offset;
        planeStatus.value = `${camera.plane} · ${label} · Step ${measure(gridStep)}`;
        placeLabel(camera, originLabel, offset === 0 ? null : [0, 0, 0], `${axis}=0`);
        placeLabel(camera, shiftedOriginLabel, offset === 0 ? null : shiftedOrigin, label);
        if (document.activeElement !== offsetInput) offsetInput.value = String(Number(offset.toPrecision(12)));
      }
      if (document.activeElement !== stepInput) stepInput.value = String(Number((gridStep * unitScale[unit]).toPrecision(12)));
    }

    const cursor = active && !camera.flying ? pointer : null;
    const hover = cursor && tool !== 'object' && !camera.navigating && !drawing() && !moving && !down?.dragged ? pick(cursor) : null;
    const proposal = cursor && drawing() ? drawingProposal(cursor) : hover?.kind === 'vertex' && tool === 'connect' ? fromVertex(hover.id) : null;
    const pendingPosition = start && positionOf(start);
    const snapPlane = drawingPlane();
    const snap = active && snapPlane && drawing() && (pane === sketch || tool === 'primitive') ? getSnapCandidates(snapPlane, depth()) : null;
    let draftPoints = [pendingPosition, proposal?.position ?? null].filter((point): point is Vec3 => point !== null);
    let draftPath: readonly Vec3[] = draftPoints;
    if (tool === 'bezier' && pendingPosition && proposal) {
      draftPath = sampleCurve([pendingPosition, ...bezierControls(pendingPosition, proposal.position), proposal.position]);
    }
    if (active && tool === 'primitive') {
      const plane = primitivePlane();
      primitives.showPlane(plane, unit);
      const placement = primitives.placement(plane, unitScale[unit], proposal?.position);
      try {
        const sides = primitiveContour(placement);
        draftPoints = [placement.center, ...sides.map(side => side.start)];
        draftPath = sides.flatMap(({ start, controls }, i) => controls ?
          sampleCurve([start, ...controls, sides[(i + 1) % sides.length].start]).slice(0, -1) : [start]);
        draftPath = [...draftPath, sides[0].start];
      } catch { /* Incomplete dimensions are reported when the user places the primitive. */ }
    }
    if (active) {
      pointerStatus.value = proposal ? `${proposal.position.map(value => format(value * unitScale[unit])).join(', ')} ${unit} · ${proposal.source}${pendingPosition ? ` · ${measure(distance(pendingPosition, proposal.position))}` : ''}` : '';
    }

    // A whole-model translation can reuse the generated geometry until the edit is committed.
    const offset = !model.graph.instances?.size && moving?.target.kind === 'vertices' && moving.target.ids.size === model.graph.vertices.size
      ? sub(moving.position, moving.target.pivot) : null;
    const previewMove = offset ? null : moving;
    camera.setModelOffset(offset);
    const mode = displayMode(target);
    const { materials, textured } = materialTextures.update(model.graph.objectMaterials);
    const patches = surfaceEditor.paint(previewMove, mode, mode !== 'wire' && textured);
    const showFramework = frameworkVisible(target);
    const visualSelection = currentObjectState()?.paint ?? selection;
    const wireKey = JSON.stringify([hover?.id, snap?.key, draftPoints, draftPath, previewMove, objectMotion?.transform, activeHandle, visibilityRevision, showFramework, surfaceEditor.contourColor]);
    const surfaceKey = JSON.stringify([visibilityRevision, showFramework, patches.mode, patches.previewId, patches.activeGuide, patches.ribbons.length,
      patches.guides.map(guide => [guide.surfaceId, guide.edgeId, guide.t])]);
    const frame = frames.get(target);
    const changed = frame?.graph !== model.graph || frame.selection !== visualSelection;
    if (showFramework && (changed || frame?.wireKey !== wireKey)) {
      camera.paint(model.graph, { selection: visualSelection, hover, snapIds: snap?.ids ?? new Set(), draftPoints, draftPath, moving: previewMove, activeHandle, hiddenEdges,
        contour: new Set(contour.length > 1 ? contour : []), contourColor: surfaceEditor.contourColor, visibilityRevision, objectMotion });
    }
    if (changed || frame?.surfaces !== patches.meshes || frame.materials !== materials || frame.surfaceKey !== surfaceKey) {
      camera.paintSurfaces(patches, showFramework, visualSelection, model.graph, materials);
    }
    camera.paintObjectMotion(objectMotion);
    camera.paintInstances(model.graph, patches.meshes, hiddenSurfaces, patches.mode, visibilityRevision,
      currentObjectState()?.target?.instances ?? noInstanceSelection, objectMotion, patches.uv, materials);
    frames.set(target, { graph: model.graph, surfaces: patches.meshes, materials, selection: visualSelection, wireKey, surfaceKey });

    const edge = selected?.kind === 'edge' ? model.graph.edges.get(selected.id) : undefined;
    if (edge) {
      const points = edgeCurve(model.graph, edge);
      placeLabel(camera, target.dimension, evaluateCurve(points, 0.5), measure(curveLength(points)));
    } else target.dimension.hidden = true;
  }

  function placeLabel(camera: Viewport, element: HTMLOutputElement, position: Vec3 | null, text: string) {
    const p = position && camera.project(position);
    element.hidden = !p || p.x <= 0 || p.x >= camera.canvas.clientWidth || p.y <= 0 || p.y >= camera.canvas.clientHeight;
    if (p && !element.hidden) {
      element.value = text;
      element.style.left = `${p.x}px`;
      element.style.top = `${p.y}px`;
    }
  }

  function queueLine(endpoint: Endpoint) {
    if (start) {
      const controls = tool === 'bezier' ? bezierControls(positionOf(start), positionOf(endpoint)) : undefined;
      if (apply({ type: 'add-edge', start, end: endpoint, controls }, controls ? 'Bézier added. Select a handle to edit its shape.' : 'Line added.')) {
        if (controls) {
          switchTool('select');
          notify('Bézier added. Select a handle to edit its shape.');
        }
      }
    } else {
      start = endpoint;
      notify(tool === 'connect' ? 'Pick the second vertex.' : pane === sketch ? 'Pick the end point. Scroll to change depth.' : 'Pick the end point.');
      requestDraw();
    }
  }

  function placePrimitive(center?: Vec3) {
    const placement = primitives.placement(primitivePlane(), unitScale[unit], center);
    if (!apply({ type: 'add-primitive', ...placement }, 'Primitive created.')) primitives.report(status.value);
  }

  function pickHandle(point: ScreenPoint): Handle | null {
    if (!frameworkVisible() || selected?.kind !== 'edge' || hiddenEdges.has(selected.id)) return null;
    const candidates = (['start', 'end'] as const).flatMap(handle => {
      const position = targetPosition({ kind: 'handle', id: selected!.id, handle });
      const p = position && view.project(position);
      return p ? [{ handle, distance: Math.hypot(point.x - p.x, point.y - p.y) }] : [];
    });
    const hit = candidates.sort((a, b) => a.distance - b.distance)[0];
    return hit && hit.distance <= 10 ? hit.handle : null;
  }

  function activate(point: ScreenPoint, mode: SelectionMode = 'replace') {
    if (tool === 'object') {
      if (radialArray.picking) {
        const id = view.pickEdge(model.graph, point, hiddenEdges);
        if (!id || !radialArray.pick(id)) notify('Pick an edge belonging to the selected object.', true);
        return;
      }
      selectObject(pickObject(point), mode);
      return;
    }
    if (!drawing()) {
      if (mode !== 'replace' && tool === 'select') {
        const boundary = filter === 'edge' || (filter === 'all' && contour.length > 0);
        const hit = (boundary ? pick(point, true) : null) ?? pick(point);
        if (hit) updateSelection([hit], mode);
        return;
      }
      if (tool === 'select') {
        let closest = 10;
        let picked: Extract<MoveTarget, { kind: 'guide' }> | undefined;
        for (const guide of surfaceEditor.paint(moving, displayMode()).guides) {
          const position = view.project(guide.position);
          if (!position) continue;
          const separation = Math.hypot(point.x - position.x, point.y - position.y);
          if (separation >= closest) continue;
          closest = separation;
          picked = { kind: 'guide', id: guide.surfaceId, edgeId: guide.edgeId, t: guide.t };
        }
        if (picked) {
          if (selected?.id !== picked.id) select({ kind: 'surface', id: picked.id });
          surfaceEditor.focusGuide(picked);
          return;
        }
      }
      const handle = tool === 'connect' ? null : pickHandle(point);
      if (handle) {
        activeHandle = handle;
        refreshPanels();
        return;
      }
      const hit = pick(point);
      if (tool === 'connect' && hit?.kind === 'vertex') queueLine({ kind: 'vertex', id: hit.id });
      else if (tool !== 'connect') select(hit);
      return;
    }
    const proposal = drawingProposal(point);
    if (!proposal) {
      notify(drawingPlane() ? 'The pointer ray cannot reach the drawing plane.' : 'Choose an axis-aligned view to place points.', true);
      return;
    }
    if (tool === 'primitive') placePrimitive(proposal.position);
    else if (tool === 'line' || tool === 'bezier') queueLine(proposal.endpoint);
    else if (proposal.endpoint.kind === 'vertex') select(proposal.endpoint);
    else apply({ type: 'add-vertex', position: proposal.position }, 'Vertex added.');
  }

  function changeHistory(redo: boolean) {
    if (view.transforming) view.cancelMove();
    if (!(redo ? model.redo() : model.undo())) return;
    start = null;
    refreshPanels();
    notify(redo ? 'Edit redone.' : 'Edit undone.');
  }

  function setUnit(next: Unit) {
    const from = unitScale[unit];
    unit = next;
    unitSelect.value = unit;
    for (const input of coordinateInputs(addForm)) {
      input.value = String(input.valueAsNumber / from * unitScale[unit]);
    }
    primitives.rescale(from, unitScale[unit]);
  }

  function resetWorkspace(projectUnits: Unit) {
    view.stopFly();
    view.cancelMove();
    storeSelection(new Map());
    objectIds = new Set();
    objectMotion = null;
    objectTree.reset();
    meshTools.resetViewport();
    geometryLookup.open = false;
    geometryIds.value = '';
    cancelPress();
    moving = pointer = null;
    hiddenEdges.clear();
    hiddenSurfaces.clear();
    setUnit(projectUnits);
    switchTool('select');
  }

  async function deleteSelection() {
    if (tool === 'object' && objectIds.size === 1 && !dialogs.open) {
      const id = objectIds.values().next().value!;
      if (model.graph.instances?.has(id)) apply({ type: 'delete-instance', id }, 'Instance deleted.');
      return;
    }
    const entity = selected;
    if (!entity || dialogs.open) return;
    const revision = model.graph;
    const affected = dependentSurfaces(revision, entity);
    if (affected.length) {
      const list = affected.slice(0, 6).map(surface => title({ kind: 'surface', id: surface.id })).join(', ');
      const other = affected.length - 6;
      const approved = await dialogs.confirm({
        title: `Delete ${title(entity)}?`,
        message: `This also deletes ${list}${other > 0 ? ` and ${other} more` : ''}.`,
        accept: 'Delete', danger: true,
      });
      if (!approved || model.graph !== revision) return;
    }
    apply({ type: 'delete', entity, cascade: Boolean(affected.length) }, 'Selection deleted.');
  }

  function readCoordinates(form: HTMLFormElement): Vec3 {
    const [x, y, z] = coordinateInputs(form);
    const scale = unitScale[unit];
    return [x.valueAsNumber / scale, y.valueAsNumber / scale, z.valueAsNumber / scale];
  }

  function cancelPress() {
    if (!down) return;
    down = null;
    marquee.hidden = true;
    view.setHeld(false);
  }

  function selectionRectangle(start: ScreenPoint, end: ScreenPoint) {
    return screenRectangle(start, end, view.canvas.clientWidth, view.canvas.clientHeight);
  }

  function passedDragThreshold(start: ScreenPoint, end: ScreenPoint) {
    return Math.hypot(end.x - start.x, end.y - start.y) > dragThreshold;
  }

  function frameSelection() {
    const objects = currentObjectState();
    if (objects) {
      if (objects.target) view.framePoint(objects.target.pivot);
      return;
    }
    if (!selection.size) {
      view.frameOrigin();
      return;
    }
    const graph = model.graph;
    let meshes: ReadonlyMap<Id, SurfaceMesh> | undefined;
    const positions = [...selection.values()].map(({ kind, id }) => {
      if (kind === 'vertex') return vertexPosition(graph, id);
      if (kind === 'edge') return evaluateCurve(edgeCurve(graph, graph.edges.get(id)!), 0.5);
      meshes ??= surfaceEditor.paint(null, displayMode()).meshes;
      return centroid(meshes.get(id)!.vertices);
    });
    view.framePoint(centroid(positions));
  }

  function activatePane(next: Pane) {
    if (pane !== next) {
      cancelPress();
      view.setNavigationActive(false);
      view.stopFly();
      view.cancelMove();
      view.setHeld(false);
      pointer = null;
      pane = next;
      view = next.viewport;
      if (next !== sketch) standardPane = next;
      refreshGizmo();
    }
    view.setNavigationActive(!dialogs.open && !studioDialog.open);
    meshTools.showChecker(displayMode() === 'uv');
    for (const candidate of panes) candidate.container.dataset.active = String(candidate === pane);
    requestDraw();
  }

  function updatePaneDisplay(target: Pane) {
    const mode = displayMode(target);
    target.viewport.setStudioActive(mode === 'studio');
    if (mode !== 'uv') previousDisplay.set(target, mode);
    if (target === pane) {
      meshTools.showChecker(mode === 'uv');
      refreshGizmo();
    }
    target.viewport.requestDraw();
  }

  function setPaneDisplay(target: Pane, mode: DisplayMode) {
    if (mode === displayMode(target)) return;
    target.display.value = mode;
    updatePaneDisplay(target);
  }

  function setWorkspace(focusPane = false) {
    cancelPress();
    const sketchMode = workspaceMode.value === 'sketch';
    standardLayout.hidden = sketchMode;
    sketch.container.hidden = !sketchMode;
    for (const control of document.querySelectorAll<HTMLElement>('[data-sketch-control]')) control.hidden = !sketchMode;
    activatePane(sketchMode ? sketch : standardPane);
    if (focusPane) pane.container.focus({ preventScroll: true });
  }

  function toggleMaximize(target: Pane) {
    cancelPress();
    maximized = maximized === target ? null : target;
    standardLayout.classList.toggle('maximized', Boolean(maximized));
    for (const candidate of standard) {
      candidate.container.hidden = Boolean(maximized && candidate !== maximized);
      updatePaneTitle(candidate);
    }
    activatePane(target);
  }

  function updatePaneTitle(target: Pane) {
    const kind = target.viewport.kind;
    const definition = views[kind];
    const button = target.container.querySelector<HTMLButtonElement>('.pane-name')!;
    target.container.dataset.view = kind;
    target.container.setAttribute('aria-label', `${definition.label} viewport`);
    target.display.setAttribute('aria-label', `${target === sketch ? 'Workplane Sketch' : definition.label} display mode`);
    button.textContent = definition.label;
    const alternate = `Right-click for ${views[definition.opposite].label}`;
    if (target === sketch) {
      button.title = alternate;
    } else {
      const expanded = maximized === target;
      const action = expanded ? 'Restore' : 'Maximize';
      button.setAttribute('aria-pressed', String(expanded));
      button.setAttribute('aria-label', `${action} ${definition.label} viewport`);
      button.title = `${action} ${definition.label} · ${alternate}`;
    }
  }

  function setPaneView(target: Pane, kind: View) {
    cancelPress();
    const camera = target.viewport;
    camera.cancelMove();
    camera.setView(kind, true);
    if (target === sketch) cameraSelect.value = kind;
    else camera.setPlaneMode(views[kind].plane ?? 'XZ');
    pointer = null;
    updatePaneTitle(target);
    activatePane(target);
  }

  for (const targetPane of panes) {
    const camera = targetPane.viewport;
    camera.subscribe({
      draw: () => draw(targetPane),
      move(target, position) { moving = { target, position }; requestDraw(); },
      moveObject(motion) {
        objectMotion = motion.transform.scale > 0 && Number.isFinite(motion.transform.scale) ? motion : null;
        requestDraw();
      },
      endObject(transform) {
        objectMotion = null;
        if (!transform || isIdentityTransform(transform) || !applyObjectTransform(transform)) refreshGizmo();
        requestDraw();
      },
      endMove(target, position) {
        moving = null;
        const current = targetPosition(target);
        if (position && current && !samePoint(current, position)) {
          const command = surfaceEditor.editCommand(target, position);
          const message = target.kind === 'vertices' ? 'Selected vertices moved.' : target.kind === 'vertex' ? 'Vertex moved.' :
            target.kind === 'handle' ? 'Bézier handle moved.' : 'Surface direction updated.';
          if (!command || !apply(command, message)) refreshPanels();
        } else refreshPanels();
      },
    });
    targetPane.container.addEventListener('focusin', () => activatePane(targetPane));
    targetPane.display.addEventListener('pointerdown', () => activatePane(targetPane));
    targetPane.display.addEventListener('change', () => {
      updatePaneDisplay(targetPane);
      if (targetPane !== pane) activatePane(targetPane);
    });
    const openDisplaySettings = (event: Event) => {
      event.preventDefault();
      if (dialogs.open) return;
      activatePane(targetPane);
      targetPane.display.focus({ preventScroll: true });
      const name = targetPane === sketch ? 'Workplane Sketch' : views[camera.kind].label;
      studioDialog.openFor(name, camera.studioSettings, camera.setStudioSettings,
        displayMode(targetPane) === 'studio' ? undefined : () => setPaneDisplay(targetPane, 'studio'));
    };
    targetPane.display.title = 'Right-click for display settings';
    targetPane.display.addEventListener('contextmenu', openDisplaySettings);
    targetPane.display.addEventListener('keydown', event => {
      if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) openDisplaySettings(event);
    });
    const title = targetPane.container.querySelector<HTMLButtonElement>('.pane-name')!;
    title.addEventListener('click', () => {
      if (targetPane === sketch) activatePane(targetPane);
      else toggleMaximize(targetPane);
    });
    title.addEventListener('contextmenu', event => {
      event.preventDefault();
      setPaneView(targetPane, views[camera.kind].opposite);
      title.focus({ preventScroll: true });
    });
    updatePaneTitle(targetPane);
  }

  for (const button of toolButtons) button.addEventListener('click', () => switchTool(button.dataset.tool as Tool));
  workspaceMode.addEventListener('change', () => setWorkspace(true));
  cameraSelect.addEventListener('change', () => {
    setPaneView(sketch, cameraSelect.value as View);
    sketch.container.focus({ preventScroll: true });
  });
  planeSelect.addEventListener('change', () => sketch.viewport.setPlaneMode(planeSelect.value as PlaneMode));
  flyButton.addEventListener('click', () => view.toggleFly());
  unitSelect.addEventListener('change', () => {
    setUnit(unitSelect.value as Unit);
    refreshPanels();
  });
  offsetInput.addEventListener('change', () => {
    const offset = offsetInput.valueAsNumber / unitScale[unit];
    if (Number.isFinite(offset)) {
      view.setOffset(offset);
      wheelRemainder = 0;
      notify();
    } else notify('Enter a finite workplane offset.', true);
  });
  stepInput.addEventListener('change', () => {
    const step = stepInput.valueAsNumber / unitScale[unit];
    if (Number.isFinite(step) && step > 0) {
      gridStep = step;
      for (const candidate of panes) candidate.viewport.setGrid(gridStep, showGrid.checked);
      wheelRemainder = 0;
      notify();
    } else notify('Enter a positive grid step.', true);
  });
  offsetInput.addEventListener('keydown', event => { if (event.key === 'Enter') offsetInput.blur(); });
  stepInput.addEventListener('keydown', event => { if (event.key === 'Enter') stepInput.blur(); });
  for (const input of [offsetInput, stepInput]) input.addEventListener('blur', requestDraw);
  get('reset-offset').addEventListener('click', () => { view.setOffset(0); wheelRemainder = 0; });
  get('frame-origin').addEventListener('click', () => view.frameOrigin());
  showGrid.addEventListener('change', () => {
    for (const candidate of panes) candidate.viewport.setGrid(gridStep, showGrid.checked);
  });
  vertexSnap.addEventListener('change', requestDraw);
  gridSnap.addEventListener('change', requestDraw);
  undoButton.addEventListener('click', () => changeHistory(false));
  redoButton.addEventListener('click', () => changeHistory(true));
  get('delete-entity').addEventListener('click', deleteSelection);
  get('edge-surfaces').addEventListener('click', event => {
    const id = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-open-surface]')?.dataset.openSurface;
    if (id) select({ kind: 'surface', id });
  });

  get('geometry-lookup-form').addEventListener('submit', event => {
    event.preventDefault();
    const ids = new Set(geometryIds.value.toLowerCase().split(/[\s,]+/).filter(Boolean));
    if (!ids.size) return notify('Enter at least one geometry ID.', true);
    const { vertices, edges, surfaces } = model.graph;
    const matches: EntityRef[] = [];
    for (const id of ids) {
      if (vertices.has(id)) matches.push({ kind: 'vertex', id });
      else if (edges.has(id)) matches.push({ kind: 'edge', id });
      else if (surfaces.has(id)) matches.push({ kind: 'surface', id });
      else return notify(`Geometry ID ${id} was not found.`, true);
    }
    if (tool === 'connect') {
      if (matches.length > (start ? 1 : 2) || matches.some(entity => entity.kind !== 'vertex')) {
        return notify(start ? 'Enter the second vertex ID.' : 'Enter one or two vertex IDs to connect.', true);
      }
      for (const { id } of matches) queueLine({ kind: 'vertex', id });
      return;
    }
    if (tool !== 'select' && tool !== 'move') switchTool('select');
    updateSelection(matches, 'replace');
  });
  showSelectedGeometry.addEventListener('change', () => {
    const hidden = selectionVisibility();
    if (!selected || !hidden) return;
    if (showSelectedGeometry.checked) hidden.delete(selected.id);
    else hidden.add(selected.id);
    visibilityChanged();
  });
  showHiddenGeometry.addEventListener('click', () => {
    hiddenEdges.clear();
    hiddenSurfaces.clear();
    visibilityChanged();
  });
  addForm.addEventListener('submit', event => {
    event.preventDefault();
    apply({ type: 'add-vertex', position: readCoordinates(addForm) }, 'Vertex added.');
  });
  primitiveForm.addEventListener('submit', event => {
    event.preventDefault();
    placePrimitive();
  });
  vertexForm.addEventListener('submit', event => {
    event.preventDefault();
    if (selected?.kind === 'vertex') apply({ type: 'move-vertex', id: selected.id, position: readCoordinates(vertexForm) }, 'Vertex moved.');
  });
  edgeForm.addEventListener('submit', event => {
    event.preventDefault();
    if (selected?.kind === 'edge') apply({ type: 'set-edge-length', id: selected.id, length: edgeLength.valueAsNumber / unitScale[unit] }, 'Edge length updated.');
  });
  for (const button of handleForm.querySelectorAll<HTMLButtonElement>('[data-handle]')) {
    button.addEventListener('click', () => {
      activeHandle = button.dataset.handle as Handle;
      switchTool('select');
    });
  }
  handleForm.addEventListener('submit', event => {
    event.preventDefault();
    if (selected?.kind === 'edge') {
      apply({ type: 'edit-bezier-handle', id: selected.id, handle: activeHandle ?? 'start', position: readCoordinates(handleForm) }, 'Bézier handle updated.');
    }
  });
  mergeForm.addEventListener('submit', event => {
    event.preventDefault();
    if (selected?.kind === 'vertex') apply({ type: 'merge-vertices', sourceId: selected.id, targetId: mergeTarget.value }, 'Vertices merged.');
  });

  for (const target of panes) {
    const camera = target.viewport;
    camera.canvas.addEventListener('pointerdown', () => target.container.focus({ preventScroll: true }), true);
    camera.canvas.addEventListener('pointerdown', event => {
      if (camera.flying) return;
      pointer = camera.pointer(event);
      camera.setHeld(true);
      if (event.button !== 0 || !event.isPrimary || camera.transforming) return;
      const boxTool = tool === 'select' || (tool === 'object' && !radialArray.picking);
      down = { point: pointer, id: event.pointerId, canBox: boxTool && event.pointerType !== 'touch', dragged: false };
    });
    camera.canvas.addEventListener('pointermove', event => {
      if (target !== pane || camera.flying) return;
      pointer = camera.pointer(event);
      camera.requestDraw();
    });
    camera.canvas.addEventListener('pointerleave', () => {
      if (target !== pane) return;
      pointer = null;
      camera.requestDraw();
    });
    camera.canvas.addEventListener('pointerup', event => camera.setHeld(event.buttons !== 0));
    camera.canvas.addEventListener('pointercancel', () => {
      if (target === pane) pointer = null;
      camera.cancelMove();
      camera.setHeld(false);
    });
    target.container.addEventListener('wheel', event => {
      if (event.target !== camera.canvas) return;
      activatePane(target);
      const shiftPlane = target === sketch && drawing() && !event.ctrlKey && !event.metaKey;
      if (!camera.locked && !camera.flying && !shiftPlane) return;
      event.preventDefault();
      event.stopPropagation();
      if (camera.locked || camera.flying) return;
      if (wheelPlane !== camera.plane) { wheelPlane = camera.plane; wheelRemainder = 0; }
      wheelRemainder -= wheelTicks(event.deltaY, event.deltaMode);
      const ticks = Math.trunc(wheelRemainder);
      wheelRemainder -= ticks;
      const next = camera.offset + ticks * gridStep * camera.towardsCamera();
      if (ticks && Number.isFinite(next)) camera.setOffset(next);
    }, { capture: true, passive: false });
  }

  // A marquee belongs to the pane where the press began, even when the pointer leaves its canvas.
  document.addEventListener('pointermove', event => {
    if (!down?.canBox || down.id !== event.pointerId) return;
    const point = view.pointer(event);
    if (!down.dragged) {
      if (!passedDragThreshold(down.point, point)) return;
      down.dragged = true;
      pane.container.append(marquee);
      marquee.hidden = false;
      view.requestDraw();
    }
    const { left, top, right, bottom } = selectionRectangle(down.point, point);
    marquee.style.left = `${left}px`;
    marquee.style.top = `${top}px`;
    marquee.style.width = `${right - left}px`;
    marquee.style.height = `${bottom - top}px`;
  });
  document.addEventListener('pointerup', event => {
    if (view.flying || event.button !== 0 || down?.id !== event.pointerId) return;
    const press = down;
    const point = view.pointer(event);
    const moved = passedDragThreshold(press.point, point);
    const mode = selectionMode(event);
    cancelPress();
    if (press.canBox && (press.dragged || moved)) {
      const box = selectionRectangle(press.point, point);
      if (box.left >= box.right || box.top >= box.bottom) return;
      if (tool === 'object') {
        const hits = pickObjectsInRectangle(model.graph, model.surfaceMeshes(), view.project, box, {
          showFramework: frameworkVisible(), showSurfaces: displayMode() !== 'wire', hiddenEdges, hiddenSurfaces,
        });
        updateObjectSelection(hits, mode);
      } else updateSelection(pickInBox(box), mode);
    } else if (!moved && event.target === view.canvas) activate(point, mode);
  });
  document.addEventListener('pointercancel', event => { if (down?.id === event.pointerId) cancelPress(); });
  window.addEventListener('blur', () => {
    cancelPress();
    view.cancelMove();
    view.setHeld(false);
  });
  document.addEventListener('keydown', event => {
    if (dialogs.open || studioDialog.open || (event.target instanceof HTMLSelectElement && event.target.classList.contains('pane-display'))) return;
    const key = event.key.toLowerCase();
    const viewportFocus = event.target === pane.container || event.target === document.body || (view.flying && event.target === flyButton);
    if (key === 'tab' && viewportFocus && !event.defaultPrevented && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey) {
      event.preventDefault();
      if (!event.repeat) {
        workspaceMode.value = workspaceMode.value === 'sketch' ? 'standard' : 'sketch';
        setWorkspace(true);
      }
      return;
    }
    if (view.flying) return;
    if (key === 'escape') {
      if (down?.canBox) {
        cancelPress();
        return;
      }
      if (tool === 'primitive') {
        switchTool('select');
        return;
      }
      if (tool === 'object') {
        if (radialArray.cancelPicking()) return;
        if (view.transforming) view.cancelMove();
        else selectObject(null, 'replace');
        return;
      }
      if (surfaceEditor.cancelPreview()) return;
      start = null;
      view.cancelMove();
      if (selection.size > 1) select(null);
      notify();
      view.requestDraw();
      return;
    }
    if ((event.target as HTMLElement).matches('input, textarea, select, [contenteditable]')) return;
    if (event.altKey || event.ctrlKey || event.metaKey) {
      if (!event.altKey && key === 'z') {
        event.preventDefault();
        changeHistory(event.shiftKey);
      }
      return;
    }
    switch (key) {
      case 'f2':
        if (objectIds.size === 1) {
          event.preventDefault();
          objectTree.renameInline(objectIds.values().next().value!);
        }
        break;
      case '1': switchTool('select', 'vertex'); break;
      case '2': switchTool('select', 'edge'); break;
      case '3': switchTool('select', 'surface'); break;
      case 'g':
        if (tool === 'object') { view.cancelMove(); objectEditor.setMode('translate'); refreshGizmo(); }
        else switchTool('move');
        break;
      case 'delete': deleteSelection(); break;
      case 'n': inspector.open = !inspector.open; break;
      case 'enter':
        if (event.target === pane.container && surfaceEditor.previewId) get<HTMLButtonElement>('surface-apply').click();
        else if (event.target === pane.container && pointer && (drawing() || tool === 'connect')) activate(pointer);
        break;
      case 'home': event.preventDefault(); view.frameOrigin(); break;
      case 'f': frameSelection(); break;
    }
  });

  sketch.viewport.setView(cameraSelect.value as View);
  updatePaneTitle(sketch);
  sketch.viewport.setPlaneMode(planeSelect.value as PlaneMode);
  for (const candidate of panes) candidate.viewport.setGrid(gridStep, showGrid.checked);
  setWorkspace();
  setupSidePanels(get('workspace'));
  refreshPanels();
  notify();
}
