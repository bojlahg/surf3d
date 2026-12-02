import type { Id, UvIslandEdit, Vec2 } from '../core/model.ts';
import type { SurfaceMesh } from '../core/surfaces.ts';
import type { UvAtlas } from '../core/uv.ts';
import { deformUv, editUvCharts, moveUv, rotateUv, scaleUv, selectedUvCharts, uvFfdLattice, uvPivot, uvSelectionBounds } from '../core/uv-edit.ts';
import type { UvBounds } from '../core/uv-edit.ts';
import { insideRectangle, screenRectangle } from '../view/picking.ts';
import type { ScreenRectangle } from '../view/picking.ts';

type Tool = 'select' | 'move' | 'rotate' | 'scale' | 'ffd';
type DragAction = { kind: 'pan' | 'box' } | { kind: 'transform'; tool: 'move' | 'rotate' | 'scale'; pivot: Vec2; start: Vec2 } |
  { kind: 'ffd'; index: number; offset: Vec2 };
type Drag = DragAction & { id: number; x: number; y: number; panX: number; panY: number; moved: boolean };

interface PatchPath {
  id: Id;
  island: readonly Id[];
  path: Path2D;
  min: Vec2;
  max: Vec2;
  mesh: SurfaceMesh;
  coordinates: readonly Vec2[];
}

export function createUvViewport(selectIsland: (ids: readonly Id[], event: PointerEvent) => void, commit: (edits: readonly UvIslandEdit[]) => boolean) {
  const panel = document.querySelector<HTMLElement>('#uv-editor')!;
  const canvas = panel.querySelector<HTMLCanvasElement>('#uv-atlas')!;
  const marquee = panel.querySelector<HTMLElement>('#uv-marquee')!;
  const count = panel.querySelector<HTMLOutputElement>('#uv-island-count')!;
  const empty = panel.querySelector<HTMLElement>('#uv-empty')!;
  const fit = panel.querySelector<HTMLButtonElement>('#uv-fit')!;
  const tools = [...panel.querySelectorAll<HTMLButtonElement>('[data-uv-tool]')];
  const applyFfd = panel.querySelector<HTMLButtonElement>('#uv-ffd-apply')!;
  const cancelFfd = panel.querySelector<HTMLButtonElement>('#uv-ffd-cancel')!;
  const context = canvas.getContext('2d');
  let atlas: UvAtlas | undefined;
  let source: ReadonlyMap<Id, SurfaceMesh>;
  let displayAtlas: UvAtlas | undefined;
  let editable = false;
  let paths: PatchPath[] = [];
  let highlighted = new Set<Id>();
  let targets: readonly (readonly Id[])[] = [];
  let tool: Tool = 'select';
  let ffd: { bounds: UvBounds; offsets: Vec2[] } | undefined;
  let drafts: readonly UvIslandEdit[] = [];
  let pathsDirty = true;
  let zoom = 1, panX = 0, panY = 0, frame = 0;
  let drag: Drag | undefined;

  function view(width: number, height: number) {
    const size = Math.max(1, Math.min(width, height) - 48) * zoom;
    return { size, left: (width - size) / 2 + panX, top: (height - size) / 2 + panY };
  }

  function updatePaths() {
    if (!pathsDirty) return;
    pathsDirty = false;
    const prior = new Map(paths.map(path => [path.id, path]));
    const changed = new Map(drafts.flatMap(chart => [...chart]));
    displayAtlas = atlas && (changed.size ? { ...atlas, uv: new Map([...atlas.uv, ...changed]) } : atlas);
    paths = [];
    if (!displayAtlas) return;
    for (const island of displayAtlas.charts) for (const id of island) {
      const mesh = source.get(id)!, coordinates = displayAtlas.uv.get(id)!;
      const previous = prior.get(id);
      if (previous?.coordinates === coordinates && previous.mesh === mesh && previous.island === island) { paths.push(previous); continue; }
      const path = new Path2D();
      const min: [number, number] = [Infinity, Infinity], max: [number, number] = [-Infinity, -Infinity];
      for (const quad of mesh.quads) {
        for (const [i, index] of quad.entries()) {
          const [u, v] = coordinates[index], y = 1 - v;
          if (i === 0) path.moveTo(u, y); else path.lineTo(u, y);
          min[0] = Math.min(min[0], u); max[0] = Math.max(max[0], u);
          min[1] = Math.min(min[1], y); max[1] = Math.max(max[1], y);
        }
        path.closePath();
      }
      paths.push({ id, island, path, min, max, mesh, coordinates });
    }
  }

  function lattice(bounds: UvBounds) {
    return uvFfdLattice(bounds).map((point, i): Vec2 => ffd ? moveUv(ffd.offsets[i])(point) : point);
  }

  function drawHandles(viewport: ReturnType<typeof view>) {
    if (!context || !displayAtlas || tool === 'select' || !editable || !targets.length) return;
    const { size, left, top } = viewport;
    const at = ([u, v]: Vec2): Vec2 => [left + u * size, top + (1 - v) * size];
    const bounds = ffd?.bounds ?? uvSelectionBounds(displayAtlas, targets);
    context.lineWidth = 1;
    context.strokeStyle = '#ffc880';
    context.fillStyle = '#ffc880';
    if (tool === 'ffd') {
      const points = lattice(bounds).map(at);
      context.beginPath();
      for (const [i, point] of points.entries()) {
        if (i % 3 < 2) { context.moveTo(...point); context.lineTo(...points[i + 1]); }
        if (i < 6) { context.moveTo(...point); context.lineTo(...points[i + 3]); }
      }
      context.stroke();
      for (const [x, y] of points) {
        context.fillStyle = '#171f28';
        context.fillRect(x - 4, y - 4, 8, 8);
        context.strokeRect(x - 4, y - 4, 8, 8);
      }
    } else {
      const [x, y] = at([bounds.low[0], bounds.high[1]]);
      context.setLineDash([4, 3]);
      context.strokeRect(x, y, (bounds.high[0] - bounds.low[0]) * size, (bounds.high[1] - bounds.low[1]) * size);
      context.setLineDash([]);
      const [cx, cy] = at(uvPivot(bounds));
      context.fillRect(cx - 2, cy - 2, 4, 4);
      if (tool !== 'move') {
        const [hx, hy] = at(bounds.high);
        context.fillRect(hx - 3, hy - 3, 6, 6);
      }
    }
  }

  function draw() {
    frame = 0;
    if (!context || panel.hidden) return;
    const width = canvas.clientWidth, height = canvas.clientHeight, ratio = window.devicePixelRatio || 1;
    const pixelsWide = Math.round(width * ratio), pixelsHigh = Math.round(height * ratio);
    if (canvas.width !== pixelsWide || canvas.height !== pixelsHigh) {
      canvas.width = pixelsWide;
      canvas.height = pixelsHigh;
    }
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);
    updatePaths();
    if (!paths.length) return;
    const { size, left, top } = view(width, height);
    context.fillStyle = '#202b38';
    context.fillRect(left, top, size, size);
    context.beginPath();
    for (let i = 1; i < 8; i++) {
      const offset = i * size / 8;
      context.moveTo(left + offset, top); context.lineTo(left + offset, top + size);
      context.moveTo(left, top + offset); context.lineTo(left + size, top + offset);
    }
    context.lineWidth = 1;
    context.strokeStyle = '#2d3a49';
    context.stroke();
    context.strokeStyle = '#617182';
    context.strokeRect(left, top, size, size);
    context.save();
    context.translate(left, top);
    context.scale(size, size);
    context.lineWidth = 0.75 / size;
    const moving = tool === 'select' ? highlighted : new Set(targets.flat());
    for (const { id, path } of paths) {
      const selected = moving.has(id);
      context.fillStyle = selected ? '#31645f' : '#334c61';
      context.strokeStyle = selected ? '#a6efdb' : '#84a8bc';
      context.fill(path);
      context.stroke(path);
    }
    context.restore();
    context.font = '11px ui-monospace, monospace';
    context.fillStyle = '#a8b6c5';
    context.fillText('V', left - 14, top + 9);
    context.fillText('U', left + size - 7, top + size + 15);
    drawHandles({ size, left, top });
  }

  function redraw() {
    if (!frame && !panel.hidden) frame = requestAnimationFrame(draw);
  }

  function resetView() {
    zoom = 1;
    panX = panY = 0;
    redraw();
  }

  function zoomAt(x: number, y: number, multiplier: number) {
    const width = canvas.clientWidth, height = canvas.clientHeight;
    const before = view(width, height);
    const u = (x - before.left) / before.size, v = (y - before.top) / before.size;
    zoom = Math.max(0.5, Math.min(32, zoom * multiplier));
    const after = view(width, height);
    panX += x - (after.left + u * after.size);
    panY += y - (after.top + v * after.size);
    redraw();
  }

  function mouseUv(event: PointerEvent): Vec2 {
    const rect = canvas.getBoundingClientRect();
    const { size, left, top } = view(rect.width, rect.height);
    return [(event.clientX - rect.left - left) / size, 1 - (event.clientY - rect.top - top) / size];
  }

  function pick([u, v]: Vec2) {
    if (!context) return;
    updatePaths();
    const y = 1 - v;
    context.save();
    context.resetTransform();
    let hit: PatchPath | undefined;
    for (let i = paths.length - 1; i >= 0; i--) {
      const { path, min, max } = paths[i];
      if (u >= min[0] && u <= max[0] && y >= min[1] && y <= max[1] && context.isPointInPath(path, u, y)) {
        hit = paths[i];
        break;
      }
    }
    context.restore();
    return hit?.island;
  }

  function selectionBox(start: Drag, event: PointerEvent) {
    const rect = canvas.getBoundingClientRect();
    return screenRectangle({ x: start.x - rect.left, y: start.y - rect.top },
      { x: event.clientX - rect.left, y: event.clientY - rect.top }, rect.width, rect.height);
  }

  function pickBox(box: ScreenRectangle) {
    updatePaths();
    const { size, left, top } = view(canvas.clientWidth, canvas.clientHeight);
    const outside = new Set<readonly Id[]>();
    const contains = ([x, y]: Vec2) => insideRectangle({ x: left + x * size, y: top + y * size }, box);
    // A joined island is enclosed only when every patch fits in the box.
    for (const { island, min, max } of paths) if (!contains(min) || !contains(max)) outside.add(island);
    return displayAtlas?.charts.filter(island => !outside.has(island)).flat() ?? [];
  }

  function syncControls() {
    const pending = !!ffd && !!drafts.length;
    for (const button of tools) {
      const active = button.dataset.uvTool === tool;
      button.disabled = (!editable && button.dataset.uvTool !== 'select') || (pending && !active);
      button.setAttribute('aria-pressed', String(active));
    }
    applyFfd.hidden = cancelFfd.hidden = !pending;
  }

  function setDraft(next: readonly UvIslandEdit[]) {
    drafts = next;
    pathsDirty = true;
    syncControls();
    redraw();
  }

  function cancel() {
    const pointer = drag?.id;
    drag = ffd = undefined;
    if (pointer !== undefined && canvas.hasPointerCapture(pointer)) canvas.releasePointerCapture(pointer);
    canvas.classList.remove('panning');
    marquee.hidden = true;
    setDraft([]);
  }

  function changeTool(next: Tool) {
    if (next === tool || (!editable && next !== 'select') || (ffd && drafts.length)) return;
    cancel();
    tool = next;
    syncControls();
    canvas.focus({ preventScroll: true });
  }

  function commitPreview() {
    const committed = atlas?.uv;
    if (!committed || !drafts.length) return;
    const updates = drafts.filter(island => [...island].some(([id, points]) => {
      const previous = committed.get(id)!;
      return points.some((point, i) => point.some((value, axis) => Math.abs(value - previous[i][axis]) > 1e-12 * Math.max(1, Math.abs(value))));
    }));
    cancel();
    if (updates.length) commit(updates);
  }

  function startAction(event: PointerEvent): DragAction {
    if (event.button !== 0) return { kind: 'pan' };
    const modified = event.shiftKey || event.ctrlKey || event.metaKey;
    if (tool === 'select' || modified) {
      return { kind: event.pointerType !== 'touch' && !(ffd && drafts.length) ? 'box' : 'pan' };
    }
    if (!editable) return { kind: 'pan' };
    const point = mouseUv(event);
    const size = view(canvas.clientWidth, canvas.clientHeight).size;
    if (tool === 'ffd' && targets.length) {
      const bounds = ffd?.bounds ?? uvSelectionBounds(atlas!, targets);
      let index = -1, distance = 10 / size;
      for (const [i, [u, v]] of lattice(bounds).entries()) {
        const current = Math.hypot(point[0] - u, point[1] - v);
        if (current < distance) { index = i; distance = current; }
      }
      if (index >= 0) {
        ffd ??= { bounds, offsets: Array.from({ length: 9 }, () => [0, 0]) };
        return { kind: 'ffd', index, offset: ffd.offsets[index] };
      }
    }
    const island = pick(point);
    if (island && !ffd && !island.some(id => highlighted.has(id))) selectIsland(island, event);
    if (tool === 'ffd' || !targets.length) return { kind: 'pan' };
    const bounds = uvSelectionBounds(atlas!, targets);
    const corner = tool !== 'move' && Math.hypot(point[0] - bounds.high[0], point[1] - bounds.high[1]) <= 9 / size;
    if (!island && !corner) return { kind: 'pan' };
    const pivot = uvPivot(bounds);
    if (tool !== 'move' && Math.hypot(point[0] - pivot[0], point[1] - pivot[1]) * size < 2) return { kind: 'pan' };
    return { kind: 'transform', tool, pivot, start: point };
  }

  fit.addEventListener('click', resetView);
  for (const button of tools) button.addEventListener('click', () => changeTool(button.dataset.uvTool as Tool));
  applyFfd.addEventListener('click', () => { commitPreview(); canvas.focus({ preventScroll: true }); });
  cancelFfd.addEventListener('click', () => { cancel(); canvas.focus({ preventScroll: true }); });
  new ResizeObserver(redraw).observe(canvas);
  canvas.addEventListener('wheel', event => {
    if (!atlas) return;
    event.preventDefault();
    if (drag) return;
    const rect = canvas.getBoundingClientRect();
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? rect.height : 1;
    zoomAt(event.clientX - rect.left, event.clientY - rect.top, Math.exp(-event.deltaY * unit * 0.0016));
  }, { passive: false });
  canvas.addEventListener('pointerdown', event => {
    if (!atlas || drag || (event.button !== 0 && event.button !== 1)) return;
    event.preventDefault();
    canvas.focus({ preventScroll: true });
    canvas.setPointerCapture(event.pointerId);
    const action = startAction(event);
    drag = { ...action, id: event.pointerId, x: event.clientX, y: event.clientY, panX, panY, moved: false };
  });
  canvas.addEventListener('pointermove', event => {
    if (drag?.id !== event.pointerId) return;
    const x = event.clientX - drag.x, y = event.clientY - drag.y;
    drag.moved ||= Math.hypot(x, y) > (drag.kind === 'pan' || drag.kind === 'box' ? 4 : 1);
    if (!drag.moved) return;
    if (drag.kind === 'pan') {
      panX = drag.panX + x;
      panY = drag.panY + y;
      canvas.classList.add('panning');
      redraw();
    } else if (drag.kind === 'box') {
      const { left, top, right, bottom } = selectionBox(drag, event);
      marquee.style.left = `${left}px`;
      marquee.style.top = `${top}px`;
      marquee.style.width = `${right - left}px`;
      marquee.style.height = `${bottom - top}px`;
      marquee.hidden = false;
    } else if (drag.kind === 'ffd' && ffd && atlas) {
      const size = view(canvas.clientWidth, canvas.clientHeight).size;
      ffd.offsets[drag.index] = [drag.offset[0] + x / size, drag.offset[1] - y / size];
      setDraft(ffd.offsets.some(([u, v]) => u !== 0 || v !== 0) ? editUvCharts(atlas, targets, deformUv(ffd.bounds, ffd.offsets)) : []);
    } else if (drag.kind === 'transform' && atlas) {
      const point = mouseUv(event), { pivot, start, tool } = drag;
      const before: Vec2 = [start[0] - pivot[0], start[1] - pivot[1]], current: Vec2 = [point[0] - pivot[0], point[1] - pivot[1]];
      const map = tool === 'move' ? moveUv([point[0] - start[0], point[1] - start[1]]) : tool === 'rotate'
        ? rotateUv(pivot, Math.atan2(current[1], current[0]) - Math.atan2(before[1], before[0]))
        : scaleUv(pivot, Math.max(.02, Math.min(50, Math.hypot(...current) / Math.hypot(...before))));
      setDraft(editUvCharts(atlas, targets, map));
    }
  });
  canvas.addEventListener('pointerup', event => {
    if (drag?.id !== event.pointerId) return;
    const finished = drag;
    drag = undefined;
    marquee.hidden = true;
    if (finished.kind === 'transform' && finished.moved) commitPreview();
    else if (finished.kind === 'box' && (finished.moved || Math.hypot(event.clientX - finished.x, event.clientY - finished.y) > 4)) {
      const box = selectionBox(finished, event);
      if (box.left < box.right && box.top < box.bottom) selectIsland(pickBox(box), event);
    } else if ((finished.kind === 'box' || finished.kind === 'pan') && !finished.moved && !ffd && event.button === 0 &&
      Math.hypot(event.clientX - finished.x, event.clientY - finished.y) <= 4) {
      selectIsland(pick(mouseUv(event)) ?? [], event);
    } else if (finished.kind === 'ffd' && !drafts.length) ffd = undefined;
  });
  canvas.addEventListener('lostpointercapture', event => {
    if (drag?.id === event.pointerId) cancel();
    canvas.classList.remove('panning');
  });
  canvas.addEventListener('keydown', event => {
    if (!atlas) return;
    const shortcuts: Partial<Record<string, Tool>> = { q: 'select', g: 'move', r: 'rotate', s: 'scale', f: 'ffd' };
    const shortcut = !event.ctrlKey && !event.metaKey && !event.altKey ? shortcuts[event.key.toLowerCase()] : undefined;
    if (shortcut) changeTool(shortcut);
    else if (event.key === 'Escape' && (ffd || drag)) cancel();
    else if (event.key === 'Enter' && ffd) commitPreview();
    else if (event.key === 'Home') resetView();
    else if (['+', '=', '-'].includes(event.key)) zoomAt(canvas.clientWidth / 2, canvas.clientHeight / 2, event.key === '-' ? 0.8 : 1.25);
    else return;
    event.preventDefault();
    event.stopPropagation();
  });

  return {
    resetView,
    cancel,
    emptyMessage(message: string) { empty.textContent = message; },
    show(source: ReadonlyMap<Id, SurfaceMesh>, next?: UvAtlas, preview = false) {
      if (atlas !== next) {
        cancel();
        atlas = next;
        targets = atlas ? selectedUvCharts(atlas, highlighted) : [];
      }
      // Meshes are retained for atlas-only previews and replaced when geometry changes.
      setSource(source);
      editable = !!atlas && !preview;
      if (!editable) tool = 'select';
      syncControls();
      updatePaths();
      count.value = atlas ? `${preview ? 'Preview · ' : ''}${atlas.islands} ${atlas.islands === 1 ? 'island' : 'islands'} · ${Math.round(atlas.coverage * 100)}% bounds` : '';
      empty.hidden = !!paths.length;
      fit.disabled = !paths.length;
      redraw();
    },
    select(ids: ReadonlySet<Id>) {
      if (ids.size === highlighted.size && [...ids].every(id => highlighted.has(id))) return;
      highlighted = new Set(ids);
      const next = atlas ? selectedUvCharts(atlas, highlighted) : [];
      if (next.length !== targets.length || next.some((chart, i) => chart !== targets[i])) cancel();
      targets = next;
      redraw();
    },
  };

  function setSource(meshes: ReadonlyMap<Id, SurfaceMesh>) {
    if (source !== meshes) { source = meshes; pathsDirty = true; }
  }
}
