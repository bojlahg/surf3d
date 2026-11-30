import { distance, edgePositions, geometryEpsilon, vertexPosition } from '../core/graph.ts';
import type { ConstructionGraph, Endpoint, EntityRef, Id, Vec3, Vertex } from '../core/model.ts';
import { createDocument } from '../project/document.ts';
import type { Command } from '../project/document.ts';
import {
  intersectWorkplane, onPlaneVertices, pickVertex, snapToGrid, wheelTicks, workplaneAxis,
} from '../tools/plane-snap.ts';
import type { ScreenPoint } from '../tools/plane-snap.ts';
import { pickEdge } from '../view/picking.ts';
import type { createViewport, PlaneMode, View } from '../view/viewport.ts';

type Tool = 'select' | 'vertex' | 'line' | 'move' | 'connect';
type Unit = 'm' | 'cm' | 'mm';
type Viewport = NonNullable<ReturnType<typeof createViewport>>;
interface Proposal { endpoint: Endpoint; position: Vec3; source: string }

const unitScale: Record<Unit, number> = { m: 1, cm: 100, mm: 1000 };
const numberFormat = new Intl.NumberFormat('en-US', { useGrouping: false, maximumFractionDigits: 8 });
const offsetFormat = new Intl.NumberFormat('en-US', { useGrouping: false, minimumFractionDigits: 2, maximumFractionDigits: 8 });
const defaultStatus: Record<Tool, string> = {
  select: 'Select a vertex or edge.',
  vertex: 'Click the workplane or enter coordinates. Scroll to change depth.',
  line: 'Pick the start of a line. Scroll between clicks to place the end at another depth.',
  move: 'Select a vertex and drag a move handle or enter coordinates.',
  connect: 'Pick two existing vertices to connect.',
};

function get<T extends HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

function title({ kind, id }: EntityRef): string {
  return `${kind === 'vertex' ? 'Vertex' : 'Edge'} ${id.slice(1)}`;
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

export function createWorkspace(container: HTMLElement, view: Viewport) {
  const model = createDocument();
  const cameraSelect = get<HTMLSelectElement>('camera');
  const planeSelect = get<HTMLSelectElement>('plane');
  const unitSelect = get<HTMLSelectElement>('units');
  const offsetInput = get<HTMLInputElement>('plane-offset');
  const stepInput = get<HTMLInputElement>('grid-step');
  const showGrid = get<HTMLInputElement>('grid');
  const vertexSnap = get<HTMLInputElement>('vertex-snap');
  const gridSnap = get<HTMLInputElement>('grid-snap');
  const toolButtons = Array.from(get('tools').querySelectorAll<HTMLButtonElement>('button'));
  const undoButton = get<HTMLButtonElement>('undo');
  const redoButton = get<HTMLButtonElement>('redo');
  const vertexList = get<HTMLUListElement>('vertex-list');
  const edgeList = get<HTMLUListElement>('edge-list');
  const vertexForm = get<HTMLFormElement>('vertex-form');
  const edgeForm = get<HTMLFormElement>('edge-form');
  const addForm = get<HTMLFormElement>('add-vertex-form');
  const edgeLength = get<HTMLInputElement>('edge-length');
  const mergeForm = get<HTMLFormElement>('merge-form');
  const mergeTarget = get<HTMLSelectElement>('merge-target');
  const dimension = get<HTMLOutputElement>('edge-dimension');
  const originLabel = get<HTMLOutputElement>('origin-label');
  const planeStatus = get<HTMLOutputElement>('plane-status');
  const pointerStatus = get<HTMLOutputElement>('pointer-status');
  const status = get<HTMLOutputElement>('tool-status');
  const inspector = get<HTMLDetailsElement>('inspector');
  let tool: Tool = 'select';
  let filter: EntityRef['kind'] | 'all' = 'all';
  let unit: Unit = 'm';
  let gridStep = 0.1;
  let selected: EntityRef | null = null;
  let start: Endpoint | null = null;
  let moving: { id: Id; position: Vec3 } | null = null;
  let pointer: ScreenPoint | null = null;
  let down: (ScreenPoint & { id: number }) | null = null;
  let wheelRemainder = 0;
  let wheelPlane = view.plane;
  let snapCache: { graph: ConstructionGraph; key: string; vertices: Vertex[]; ids: Set<Id> } | undefined;
  let paintedGraph: ConstructionGraph | undefined;
  let paintedKey = '';

  const drawing = () => tool === 'vertex' || tool === 'line';
  const measure = (value: number) => `${format(value * unitScale[unit])} ${unit}`;
  const positionOf = (endpoint: Endpoint) => endpoint.kind === 'vertex' ? vertexPosition(model.graph, endpoint.id) : endpoint.position;

  function notify(message = defaultStatus[tool], error = false) {
    status.value = message;
    status.classList.toggle('error', error);
  }

  function validSelection() {
    if (selected && !(selected.kind === 'vertex' ? model.graph.vertices : model.graph.edges).has(selected.id)) selected = null;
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
    vertexList.replaceChildren(...Array.from(graph.vertices.values(), entity => listItem({ kind: 'vertex', id: entity.id }, entity.position.map(value => format(value * unitScale[unit])).join(', '))));
    edgeList.replaceChildren(...Array.from(graph.edges.values(), entity => listItem({ kind: 'edge', id: entity.id }, measure(distance(...edgePositions(graph, entity))))));
    get('vertex-section').hidden = !vertex;
    get('edge-section').hidden = !edge;
    get('no-selection').hidden = Boolean(selected) || tool === 'vertex';
    get('delete-entity').hidden = !selected;
    addForm.hidden = tool !== 'vertex';
    undoButton.disabled = !model.canUndo;
    redoButton.disabled = !model.canRedo;

    if (vertex) {
      get('vertex-title').textContent = `${title({ kind: 'vertex', id: vertex.id })} · ${unit}`;
      coordinateInputs(vertexForm).forEach((input, axis) => { input.value = String(vertex.position[axis] * unitScale[unit]); });
      let degree = 0;
      for (const candidate of graph.edges.values()) {
        if (candidate.startVertexId === vertex.id || candidate.endVertexId === vertex.id) degree++;
      }
      get<HTMLOutputElement>('vertex-degree').value = String(degree);
      mergeForm.hidden = graph.vertices.size < 2;
      mergeTarget.replaceChildren(new Option('Choose a vertex', ''), ...Array.from(graph.vertices.keys())
        .filter(id => id !== vertex.id).map(id => new Option(title({ kind: 'vertex', id }), id)));
    }
    if (edge) {
      get('edge-title').textContent = `${title({ kind: 'edge', id: edge.id })} · Line`;
      get('edge-endpoints').textContent = `${title({ kind: 'vertex', id: edge.startVertexId })} → ${title({ kind: 'vertex', id: edge.endVertexId })}`;
      get('edge-form').querySelector('label')!.textContent = `Length (${unit})`;
      edgeLength.value = String(distance(...edgePositions(graph, edge)) * unitScale[unit]);
    }
    if (tool === 'move' && vertex) view.showMoveHandle(vertex.id, vertex.position);
    else view.showMoveHandle(null);
  }

  function select(entity: EntityRef | null) {
    selected = entity;
    refreshPanels();
    notify(entity ? title(entity) : defaultStatus[tool]);
  }

  function apply(command: Command, message: string): boolean {
    try {
      selected = model.dispatch(command);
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
    const ray = view.castRay(point);
    const hit = intersectWorkplane(ray.origin, ray.direction, view.plane, view.offset);
    if (!hit) return null;
    const id = vertexSnap.checked ? pickVertex(getSnapCandidates().vertices, point, view.project) : null;
    if (id) return fromVertex(id);
    const position = gridSnap.checked ? snapToGrid(hit, view.plane, gridStep) : hit;
    if (!position.every(Number.isFinite)) return null;
    return { endpoint: { kind: 'point', position }, position, source: gridSnap.checked ? 'Grid' : 'Plane' };
  }

  function pick(point: ScreenPoint): EntityRef | null {
    if (filter !== 'edge') {
      const id = pickVertex(model.graph.vertices.values(), point, view.project);
      if (id) return { kind: 'vertex', id };
    }
    if (tool === 'select' && filter !== 'vertex') {
      const id = pickEdge(model.graph, point, view.projectSegment);
      if (id) return { kind: 'edge', id };
    }
    return null;
  }

  function draw() {
    const offset = view.offset * unitScale[unit];
    const axis = 'XYZ'[workplaneAxis[view.plane]];
    const offsetText = offsetFormat.format(offset === 0 ? 0 : offset);
    planeStatus.value = `${view.plane} · ${axis}=${offset > 0 ? '+' : ''}${offsetText} ${unit} · Step ${measure(gridStep)}`;
    placeLabel(originLabel, offset === 0 ? null : [0, 0, 0], `${axis}=0`);
    if (document.activeElement !== offsetInput) offsetInput.value = String(Number(offset.toPrecision(12)));
    if (document.activeElement !== stepInput) stepInput.value = String(Number((gridStep * unitScale[unit]).toPrecision(12)));

    const hover = pointer && !drawing() && !moving ? pick(pointer) : null;
    const proposal = pointer && drawing() ? drawingProposal(pointer) : hover?.kind === 'vertex' && tool === 'connect' ? fromVertex(hover.id) : null;
    const pendingPosition = start && positionOf(start);
    const snap = drawing() ? getSnapCandidates() : null;
    const draftPoints = [pendingPosition, proposal?.position ?? null].filter((point): point is Vec3 => point !== null);
    pointerStatus.value = proposal ? `${proposal.position.map(value => format(value * unitScale[unit])).join(', ')} ${unit} · ${proposal.source}${pendingPosition ? ` · ${measure(distance(pendingPosition, proposal.position))}` : ''}` : '';

    const key = JSON.stringify([selected?.id, hover?.id, snap?.key, draftPoints, moving]);
    if (paintedGraph !== model.graph || paintedKey !== key) {
      view.paint(model.graph, { selection: selected, hover, snapIds: snap?.ids ?? new Set(), draftPoints, moving });
      paintedGraph = model.graph;
      paintedKey = key;
    }

    const edge = selected?.kind === 'edge' ? model.graph.edges.get(selected.id) : undefined;
    if (edge) {
      const [a, b] = edgePositions(model.graph, edge);
      const middle: Vec3 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
      placeLabel(dimension, middle, measure(distance(a, b)));
    } else dimension.hidden = true;
  }

  function placeLabel(element: HTMLOutputElement, position: Vec3 | null, text: string) {
    const p = position && view.project(position);
    element.hidden = !p || p.x <= 0 || p.x >= view.canvas.clientWidth || p.y <= 0 || p.y >= view.canvas.clientHeight;
    if (p && !element.hidden) {
      element.value = text;
      element.style.left = `${p.x}px`;
      element.style.top = `${p.y}px`;
    }
  }

  function queueLine(endpoint: Endpoint) {
    if (start) {
      apply({ type: 'add-edge', start, end: endpoint }, 'Line added. Pick the start of another line.');
    } else {
      start = endpoint;
      notify(tool === 'connect' ? 'Pick the second vertex.' : 'Pick the end of the line. Scroll to change depth.');
      view.requestDraw();
    }
  }

  function activate(point: ScreenPoint) {
    if (!drawing()) {
      const hit = pick(point);
      if (tool === 'connect' && hit?.kind === 'vertex') queueLine({ kind: 'vertex', id: hit.id });
      else if (tool !== 'connect') select(hit);
      return;
    }
    const proposal = drawingProposal(point);
    if (!proposal) {
      notify('The pointer ray cannot reach the active workplane.', true);
      return;
    }
    if (tool === 'line') queueLine(proposal.endpoint);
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

  function deleteSelection() {
    if (selected) apply({ type: 'delete', entity: selected }, 'Selection deleted.');
  }

  function readCoordinates(form: HTMLFormElement): Vec3 {
    const [x, y, z] = coordinateInputs(form);
    const scale = unitScale[unit];
    return [x.valueAsNumber / scale, y.valueAsNumber / scale, z.valueAsNumber / scale];
  }

  view.subscribe({
    draw,
    move(id, position) { moving = { id, position }; view.requestDraw(); },
    endMove(id, position) {
      moving = null;
      const current = model.graph.vertices.get(id);
      if (position && current && !samePoint(current.position, position)) {
        if (!apply({ type: 'move-vertex', id, position }, 'Vertex moved.')) refreshPanels();
      } else refreshPanels();
    },
  });

  for (const button of toolButtons) button.addEventListener('click', () => switchTool(button.dataset.tool as Tool));
  cameraSelect.addEventListener('change', () => view.setView(cameraSelect.value as View));
  planeSelect.addEventListener('change', () => view.setPlaneMode(planeSelect.value as PlaneMode));
  unitSelect.addEventListener('change', () => {
    const from = unitScale[unit];
    unit = unitSelect.value as Unit;
    for (const input of coordinateInputs(addForm)) input.value = String(input.valueAsNumber / from * unitScale[unit]);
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
      view.setGrid(gridStep, showGrid.checked);
      wheelRemainder = 0;
      notify();
    } else notify('Enter a positive grid step.', true);
  });
  offsetInput.addEventListener('keydown', event => { if (event.key === 'Enter') offsetInput.blur(); });
  stepInput.addEventListener('keydown', event => { if (event.key === 'Enter') stepInput.blur(); });
  for (const input of [offsetInput, stepInput]) input.addEventListener('blur', view.requestDraw);
  get('reset-offset').addEventListener('click', () => { view.setOffset(0); wheelRemainder = 0; });
  get('frame-origin').addEventListener('click', view.frameOrigin);
  showGrid.addEventListener('change', () => view.setGrid(gridStep, showGrid.checked));
  vertexSnap.addEventListener('change', view.requestDraw);
  gridSnap.addEventListener('change', view.requestDraw);
  undoButton.addEventListener('click', () => changeHistory(false));
  redoButton.addEventListener('click', () => changeHistory(true));
  get('delete-entity').addEventListener('click', deleteSelection);

  get('vertex-list').parentElement!.addEventListener('click', event => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>('button[data-id]');
    const id = button?.dataset.id;
    if (!id) return;
    const kind = button.dataset.kind as EntityRef['kind'];
    if (tool === 'connect' && kind === 'vertex') queueLine({ kind, id });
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
  mergeForm.addEventListener('submit', event => {
    event.preventDefault();
    if (selected?.kind === 'vertex') apply({ type: 'merge-vertices', sourceId: selected.id, targetId: mergeTarget.value }, 'Vertices merged.');
  });

  view.canvas.addEventListener('pointerdown', event => {
    view.setHeld(true);
    if (event.button === 0 && !view.transforming) down = { ...view.pointer(event), id: event.pointerId };
  });
  view.canvas.addEventListener('pointermove', event => { pointer = view.pointer(event); view.requestDraw(); });
  view.canvas.addEventListener('pointerleave', () => { pointer = null; view.requestDraw(); });
  view.canvas.addEventListener('pointerup', event => {
    if (event.button === 0 && down?.id === event.pointerId) {
      const point = view.pointer(event);
      if (Math.hypot(point.x - down.x, point.y - down.y) <= 4) activate(point);
      down = null;
    }
    view.setHeld(event.buttons !== 0);
  });
  view.canvas.addEventListener('pointercancel', () => {
    down = null;
    pointer = null;
    view.cancelMove();
    view.setHeld(false);
  });
  container.addEventListener('wheel', event => {
    if (!view.locked && (!drawing() || event.ctrlKey || event.metaKey)) return;
    event.preventDefault();
    event.stopPropagation();
    if (view.locked) return;
    if (wheelPlane !== view.plane) { wheelPlane = view.plane; wheelRemainder = 0; }
    wheelRemainder -= wheelTicks(event.deltaY, event.deltaMode);
    const ticks = Math.trunc(wheelRemainder);
    wheelRemainder -= ticks;
    const next = view.offset + ticks * gridStep * view.towardsCamera();
    if (ticks && Number.isFinite(next)) view.setOffset(next);
  }, { capture: true, passive: false });

  document.addEventListener('keydown', event => {
    const key = event.key.toLowerCase();
    if (key === 'escape') {
      start = null;
      view.cancelMove();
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
      case 'g': switchTool('move'); break;
      case 'delete': deleteSelection(); break;
      case 'n': inspector.open = !inspector.open; break;
      case 'enter': if (event.target === container && pointer && (drawing() || tool === 'connect')) activate(pointer); break;
      case 'home': event.preventDefault(); view.frameOrigin(); break;
      case 'f': {
        if (selected?.kind === 'vertex') view.framePoint(vertexPosition(model.graph, selected.id));
        else if (selected?.kind === 'edge') {
          const [a, b] = edgePositions(model.graph, model.graph.edges.get(selected.id)!);
          view.framePoint([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2]);
        } else view.frameOrigin();
        break;
      }
    }
  });

  view.setView(cameraSelect.value as View);
  view.setPlaneMode(planeSelect.value as PlaneMode);
  view.setGrid(gridStep, showGrid.checked);
  refreshPanels();
  notify();
}
