import { curveLength, evaluateCurve, interpolate, sampleCurve } from '../core/curves.ts';
import { distance, edgeCurve, geometryEpsilon, vertexPosition } from '../core/graph.ts';
import { dependentSurfaces, surfaceAdjacency, vertexSurfaceInfo } from '../core/surfaces.ts';
import type { SurfaceMesh } from '../core/surfaces.ts';
import { centroid } from '../core/surface-topology.ts';
import type { ConstructionGraph, Endpoint, EntityRef, Handle, Id, MoveTarget, Unit, Vec3, Vertex } from '../core/model.ts';
import { createDocument } from '../project/document.ts';
import type { Command } from '../project/document.ts';
import {
  intersectWorkplane, onPlaneVertices, pickVertex, snapToGrid, wheelTicks, workplaneAxis,
} from '../tools/plane-snap.ts';
import type { ScreenPoint } from '../tools/plane-snap.ts';
import { pickEdge } from '../view/picking.ts';
import type { createViewport, PlaneMode } from '../view/viewport.ts';
import { views } from '../view/views.ts';
import type { View } from '../view/views.ts';
import { createSurfaceEditor, shapeLabel } from './surfaces.ts';
import { createProjectActions } from './project.ts';
import { setupSidePanels } from './panels.ts';

type Tool = 'select' | 'vertex' | 'line' | 'bezier' | 'move' | 'connect';
type Viewport = NonNullable<ReturnType<typeof createViewport>>;
interface Proposal { endpoint: Endpoint; position: Vec3; source: string }
interface Pane { container: HTMLElement; viewport: Viewport; dimension: HTMLOutputElement }

const unitScale: Record<Unit, number> = { m: 1, cm: 100, mm: 1000 };
const numberFormat = new Intl.NumberFormat('en-US', { useGrouping: false, maximumFractionDigits: 8 });
const offsetFormat = new Intl.NumberFormat('en-US', { useGrouping: false, minimumFractionDigits: 2, maximumFractionDigits: 8 });
const defaultStatus: Record<Tool, string> = {
  select: 'Select a vertex, edge, or surface. Shift-click edges to build a contour.',
  vertex: 'Click to place a vertex or enter coordinates.',
  line: 'Pick the start of a line.',
  bezier: 'Pick the start of a Bézier edge.',
  move: 'Select a vertex and drag a move handle or enter coordinates.',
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

export function createWorkspace(standard: Pane[], sketch: Pane) {
  const model = createDocument();
  const panes = [...standard, sketch];
  const standardLayout = get('standard-views');
  const workspaceMode = get<HTMLSelectElement>('workspace-mode');
  const flyButton = get<HTMLButtonElement>('fly');
  let standardPane = standard[0];
  let pane = standardPane;
  let view = pane.viewport;
  let maximized: Pane | null = null;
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
  const vertexList = get<HTMLUListElement>('vertex-list');
  const edgeList = get<HTMLUListElement>('edge-list');
  const surfaceList = get<HTMLUListElement>('surface-list');
  const vertexForm = get<HTMLFormElement>('vertex-form');
  const edgeForm = get<HTMLFormElement>('edge-form');
  const addForm = get<HTMLFormElement>('add-vertex-form');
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
  let selected: EntityRef | null = null;
  let contour: Id[] = [];
  let start: Endpoint | null = null;
  let moving: { target: MoveTarget; position: Vec3 } | null = null;
  let activeHandle: Handle | null = null;
  let pointer: ScreenPoint | null = null;
  let down: (ScreenPoint & { id: number }) | null = null;
  let wheelRemainder = 0;
  let wheelPlane = view.plane;
  let snapCache: { graph: ConstructionGraph; key: string; vertices: Vertex[]; ids: Set<Id> } | undefined;
  const frames = new Map<Pane, { graph: ConstructionGraph; surfaces: ReadonlyMap<Id, SurfaceMesh>; key: string }>();
  const hiddenEdges = new Set<Id>();
  const hiddenSurfaces = new Set<Id>();
  let visibilityRevision = 0;

  const drawing = () => tool === 'vertex' || tool === 'line' || tool === 'bezier';
  const frameworkVisible = () => surfaceEditor.frameworkVisible || drawing() || tool === 'move' || tool === 'connect' || contour.length > 0;
  const measure = (value: number) => `${format(value * unitScale[unit])} ${unit}`;
  const positionOf = (endpoint: Endpoint) => endpoint.kind === 'vertex' ? vertexPosition(model.graph, endpoint.id) : endpoint.position;
  const lengthOf = (id: Id) => curveLength(edgeCurve(model.graph, model.graph.edges.get(id)!));
  const drawingPlane = () => pane === sketch ? view.plane : views[view.kind].plane;
  const depth = () => pane === sketch ? view.offset : 0;
  const surfaceEditor = createSurfaceEditor(model, apply, requestDraw, refreshGizmo, () => ({ name: unit, scale: unitScale[unit] }), hiddenSurfaces);
  const project = createProjectActions(model, () => unit, resetWorkspace, notify);

  function requestDraw() {
    for (const candidate of panes) candidate.viewport.requestDraw();
  }

  function notify(message = defaultStatus[tool], error = false) {
    status.value = message;
    status.classList.toggle('error', error);
  }

  function validSelection() {
    const graph = model.graph;
    if (selected && !(selected.kind === 'vertex' ? graph.vertices : selected.kind === 'edge' ? graph.edges : graph.surfaces).has(selected.id)) {
      selected = null;
      activeHandle = null;
    }
  }

  function listItem(entity: EntityRef, detail: string) {
    const item = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.id = entity.id;
    button.dataset.kind = entity.kind;
    button.setAttribute('aria-pressed', String(selected?.id === entity.id));
    button.append(title(entity));
    const info = document.createElement('span');
    info.textContent = detail;
    button.append(info);
    item.append(button);
    if (entity.kind !== 'vertex') {
      const hidden = entity.kind === 'edge' ? hiddenEdges : hiddenSurfaces;
      const visibility = document.createElement('input');
      visibility.type = 'checkbox';
      visibility.checked = !hidden.has(entity.id);
      visibility.setAttribute('aria-label', `Show ${title(entity)}`);
      visibility.title = visibility.getAttribute('aria-label')!;
      visibility.addEventListener('change', () => {
        if (visibility.checked) hidden.delete(entity.id);
        else hidden.add(entity.id);
        visibilityRevision++;
        refreshGizmo();
        requestDraw();
      });
      item.classList.add('with-visibility');
      item.prepend(visibility);
    }
    return item;
  }

  function refreshPanels() {
    validSelection();
    const graph = model.graph;
    const vertex = selected?.kind === 'vertex' ? graph.vertices.get(selected.id) : undefined;
    const edge = selected?.kind === 'edge' ? graph.edges.get(selected.id) : undefined;
    get<HTMLOutputElement>('vertex-count').value = String(graph.vertices.size);
    get<HTMLOutputElement>('edge-count').value = String(graph.edges.size);
    get('empty-scene').hidden = graph.vertices.size > 0;
    const openEdges = [...surfaceAdjacency(graph).values()].filter(surfaces => surfaces.length === 1).length;
    const meshStatus = get('mesh-status');
    meshStatus.hidden = graph.surfaces.size === 0;
    meshStatus.textContent = openEdges ? `Open shell · ${openEdges} boundary ${openEdges === 1 ? 'edge' : 'edges'}` : 'No open surface edges';
    vertexList.replaceChildren(...Array.from(graph.vertices.values(), entity => listItem({ kind: 'vertex', id: entity.id }, entity.position.map(value => format(value * unitScale[unit])).join(', '))));
    edgeList.replaceChildren(...Array.from(graph.edges.values(), entity => listItem({ kind: 'edge', id: entity.id }, measure(lengthOf(entity.id)))));
    surfaceList.replaceChildren(...Array.from(graph.surfaces.values(), entity => listItem({ kind: 'surface', id: entity.id }, shapeLabel[entity.shape])));
    get('vertex-section').hidden = !vertex;
    get('edge-section').hidden = !edge;
    get('no-selection').hidden = Boolean(selected) || tool === 'vertex';
    get('delete-entity').hidden = !selected;
    addForm.hidden = tool !== 'vertex';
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
    refreshGizmo();
    requestDraw();
  }

  function targetPosition(target: MoveTarget): Vec3 | undefined {
    if (target.kind === 'vertex') return model.graph.vertices.get(target.id)?.position;
    if (target.kind === 'guide') return surfaceEditor.locateGuide(target)?.position;
    const edge = model.graph.edges.get(target.id);
    if (edge?.curve !== 'cubicBezier') return;
    return edgeCurve(model.graph, edge)[target.handle === 'start' ? 1 : 2];
  }

  function refreshGizmo() {
    let target: MoveTarget | null = null;
    if (tool === 'move' && selected?.kind === 'vertex') target = { kind: 'vertex', id: selected.id };
    if (!drawing() && tool !== 'connect' && selected?.kind === 'edge' && activeHandle && !hiddenEdges.has(selected.id)) {
      target = { kind: 'handle', id: selected.id, handle: activeHandle };
    }
    if (!drawing() && tool !== 'connect' && surfaceEditor.target) target = surfaceEditor.target;
    const position = target ? targetPosition(target) : undefined;
    const plane = target?.kind === 'guide' ? surfaceEditor.guidePlane(target) : undefined;
    for (const candidate of panes) {
      candidate.viewport.showMoveHandle(candidate === pane && position ? target : null, position, plane);
    }
  }

  function select(entity: EntityRef | null) {
    activeHandle = null;
    selected = entity;
    contour = entity?.kind === 'edge' ? [entity.id] : [];
    refreshPanels();
    notify(entity ? title(entity) : defaultStatus[tool]);
  }

  function extendContour(id: Id) {
    activeHandle = null;
    contour = contour.includes(id) ? contour.filter(edge => edge !== id) : [...contour, id];
    selected = contour.length ? { kind: 'edge', id: contour.at(-1)! } : null;
    refreshPanels();
    notify(`${contour.length} boundary edges selected.`);
  }

  function apply(command: Command, message: string): boolean {
    try {
      const next = model.dispatch(command);
      if (next?.id !== selected?.id) activeHandle = null;
      selected = next;
      contour = next?.kind === 'edge' ? [next.id] : [];
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error), true);
      view.requestDraw();
      return false;
    }
    start = null;
    refreshPanels();
    notify(message);
    return true;
  }

  function switchTool(next: Tool, nextFilter: typeof filter = 'all') {
    if (view.transforming) view.cancelMove();
    tool = next;
    filter = nextFilter;
    start = null;
    wheelRemainder = 0;
    for (const button of toolButtons) button.setAttribute('aria-pressed', String(button.dataset.tool === tool));
    refreshPanels();
    notify();
  }

  function getSnapCandidates() {
    const graph = model.graph;
    const key = `${view.plane}:${view.offset}:${gridStep}`;
    if (snapCache?.graph !== graph || snapCache.key !== key) {
      const vertices = onPlaneVertices(graph.vertices.values(), view.plane, view.offset, gridStep, geometryEpsilon(graph));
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
    const candidates = pane === sketch ? getSnapCandidates().vertices : model.graph.vertices.values();
    const id = vertexSnap.checked ? pickVertex(candidates, point, view.project) : null;
    if (id) return fromVertex(id);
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
      const id = pickEdge(model.graph, point, view.projectSegment, hiddenEdges);
      if (id) return { kind: 'edge', id };
    }
    if (!boundary && tool === 'select' && (filter === 'all' || filter === 'surface')) {
      const id = view.pickSurface(point, surfaceEditor.previewId);
      if (id && !hiddenSurfaces.has(id)) return { kind: 'surface', id };
    }
    return null;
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
    const hover = cursor && !drawing() && !moving ? pick(cursor) : null;
    const proposal = cursor && drawing() ? drawingProposal(cursor) : hover?.kind === 'vertex' && tool === 'connect' ? fromVertex(hover.id) : null;
    const pendingPosition = start && positionOf(start);
    const snap = active && pane === sketch && drawing() ? getSnapCandidates() : null;
    const draftPoints = [pendingPosition, proposal?.position ?? null].filter((point): point is Vec3 => point !== null);
    let draftPath: readonly Vec3[] = draftPoints;
    if (tool === 'bezier' && pendingPosition && proposal) {
      draftPath = sampleCurve([pendingPosition, ...bezierControls(pendingPosition, proposal.position), proposal.position]);
    }
    if (active) {
      pointerStatus.value = proposal ? `${proposal.position.map(value => format(value * unitScale[unit])).join(', ')} ${unit} · ${proposal.source}${pendingPosition ? ` · ${measure(distance(pendingPosition, proposal.position))}` : ''}` : '';
    }

    const patches = surfaceEditor.paint(moving);
    const showFramework = frameworkVisible();
    const key = JSON.stringify([selected?.id, hover?.id, snap?.key, draftPoints, draftPath, moving, activeHandle, visibilityRevision, showFramework,
      contour, surfaceEditor.contourColor, patches.mode, patches.previewId, patches.activeGuide, patches.ribbons.length,
      patches.guides.map(guide => [guide.surfaceId, guide.edgeId, guide.t])]);
    const frame = frames.get(target);
    if (frame?.graph !== model.graph || frame.surfaces !== patches.meshes || frame.key !== key) {
      camera.paint(model.graph, { selection: selected, hover, snapIds: snap?.ids ?? new Set(), draftPoints, draftPath, moving, activeHandle, hiddenEdges,
        contour: new Set(contour.length > 1 ? contour : []), contourColor: surfaceEditor.contourColor });
      camera.paintSurfaces(patches, showFramework);
      frames.set(target, { graph: model.graph, surfaces: patches.meshes, key });
    }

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

  function activate(point: ScreenPoint, extend = false) {
    if (!drawing()) {
      if (extend && tool === 'select') {
        const hit = pick(point, true);
        if (hit?.kind === 'edge') extendContour(hit.id);
        return;
      }
      if (tool === 'select') {
        let closest = 10;
        let picked: Extract<MoveTarget, { kind: 'guide' }> | undefined;
        for (const guide of surfaceEditor.paint(moving).guides) {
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
    if (tool === 'line' || tool === 'bezier') queueLine(proposal.endpoint);
    else if (proposal.endpoint.kind === 'vertex') select(proposal.endpoint);
    else apply({ type: 'add-vertex', position: proposal.position }, 'Vertex added.');
  }

  function changeHistory(redo: boolean) {
    if (view.transforming) view.cancelMove();
    if (!(redo ? model.redo() : model.undo())) return;
    start = null;
    contour = [];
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
  }

  function resetWorkspace(projectUnits: Unit) {
    view.stopFly();
    selected = null;
    contour = [];
    activeHandle = null;
    moving = pointer = down = null;
    hiddenEdges.clear();
    hiddenSurfaces.clear();
    setUnit(projectUnits);
    switchTool('select');
  }

  function deleteSelection() {
    if (!selected) return;
    const affected = dependentSurfaces(model.graph, selected);
    if (affected.length && !window.confirm(`Delete ${title(selected)} and ${affected.map(surface => title({ kind: 'surface', id: surface.id })).join(', ')}?`)) return;
    apply({ type: 'delete', entity: selected, cascade: Boolean(affected.length) }, 'Selection deleted.');
  }

  function readCoordinates(form: HTMLFormElement): Vec3 {
    const [x, y, z] = coordinateInputs(form);
    const scale = unitScale[unit];
    return [x.valueAsNumber / scale, y.valueAsNumber / scale, z.valueAsNumber / scale];
  }

  function activatePane(next: Pane) {
    if (pane !== next) {
      view.setNavigationActive(false);
      view.stopFly();
      view.cancelMove();
      view.setHeld(false);
      pointer = down = null;
      pane = next;
      view = next.viewport;
      if (next !== sketch) standardPane = next;
      refreshGizmo();
    }
    view.setNavigationActive(true);
    for (const candidate of panes) candidate.container.dataset.active = String(candidate === pane);
    requestDraw();
  }

  function setWorkspace(focusPane = false) {
    const sketchMode = workspaceMode.value === 'sketch';
    standardLayout.hidden = sketchMode;
    sketch.container.hidden = !sketchMode;
    for (const control of document.querySelectorAll<HTMLElement>('[data-sketch-control]')) control.hidden = !sketchMode;
    activatePane(sketchMode ? sketch : standardPane);
    if (focusPane) pane.container.focus({ preventScroll: true });
  }

  function toggleMaximize(target: Pane) {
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
    const camera = target.viewport;
    camera.cancelMove();
    camera.setView(kind, true);
    if (target === sketch) cameraSelect.value = kind;
    else camera.setPlaneMode(views[kind].plane ?? 'XZ');
    pointer = down = null;
    updatePaneTitle(target);
    activatePane(target);
  }

  for (const targetPane of panes) {
    const camera = targetPane.viewport;
    camera.subscribe({
      draw: () => draw(targetPane),
      move(target, position) { moving = { target, position }; requestDraw(); },
      endMove(target, position) {
        moving = null;
        const current = targetPosition(target);
        if (position && current && !samePoint(current, position)) {
          const command = surfaceEditor.editCommand(target, position);
          if (!command || !apply(command, target.kind === 'vertex' ? 'Vertex moved.' : target.kind === 'handle' ? 'Bézier handle moved.' : 'Surface direction updated.')) refreshPanels();
        } else refreshPanels();
      },
    });
    targetPane.container.addEventListener('focusin', () => activatePane(targetPane));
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

  get('vertex-list').parentElement!.addEventListener('click', event => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>('button[data-id]');
    const id = button?.dataset.id;
    if (!id) return;
    const kind = button.dataset.kind as EntityRef['kind'];
    if (tool === 'connect' && kind === 'vertex') queueLine({ kind, id });
    else if (kind === 'edge' && (event as MouseEvent).shiftKey) extendContour(id);
    else select({ kind, id });
  });
  addForm.addEventListener('submit', event => {
    event.preventDefault();
    apply({ type: 'add-vertex', position: readCoordinates(addForm) }, 'Vertex added.');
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
      if (event.button === 0 && !camera.transforming) down = { ...pointer, id: event.pointerId };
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
    camera.canvas.addEventListener('pointerup', event => {
      if (target === pane && !camera.flying && event.button === 0 && down?.id === event.pointerId) {
        const point = camera.pointer(event);
        if (Math.hypot(point.x - down.x, point.y - down.y) <= 4) activate(point, event.shiftKey);
        down = null;
      }
      camera.setHeld(event.buttons !== 0);
    });
    camera.canvas.addEventListener('pointercancel', () => {
      if (target === pane) down = pointer = null;
      camera.cancelMove();
      camera.setHeld(false);
    });
    target.container.addEventListener('wheel', event => {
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

  document.addEventListener('keydown', event => {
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
      if (surfaceEditor.cancelPreview()) return;
      start = null;
      view.cancelMove();
      if (contour.length > 1) select(null);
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
      case '1': switchTool('select', 'vertex'); break;
      case '2': switchTool('select', 'edge'); break;
      case '3': switchTool('select', 'surface'); break;
      case 'g': switchTool('move'); break;
      case 'delete': deleteSelection(); break;
      case 'n': inspector.open = !inspector.open; break;
      case 'enter':
        if (event.target === pane.container && surfaceEditor.previewId) get<HTMLButtonElement>('surface-apply').click();
        else if (event.target === pane.container && pointer && (drawing() || tool === 'connect')) activate(pointer);
        break;
      case 'home': event.preventDefault(); view.frameOrigin(); break;
      case 'f': {
        if (selected?.kind === 'vertex') view.framePoint(vertexPosition(model.graph, selected.id));
        else if (selected?.kind === 'edge') {
          view.framePoint(evaluateCurve(edgeCurve(model.graph, model.graph.edges.get(selected.id)!), 0.5));
        } else if (selected?.kind === 'surface') {
          view.framePoint(centroid(surfaceEditor.paint(null).meshes.get(selected.id)!.vertices));
        } else view.frameOrigin();
        break;
      }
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
