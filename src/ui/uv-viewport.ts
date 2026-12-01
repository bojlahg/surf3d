import type { Id, Vec2 } from '../core/model.ts';
import type { SurfaceMesh } from '../core/surfaces.ts';
import type { UvAtlas } from '../core/uv.ts';

interface PatchPath {
  id: Id;
  island: readonly Id[];
  path: Path2D;
  min: Vec2;
  max: Vec2;
}

export function createUvViewport(selectIsland: (ids: readonly Id[], event: PointerEvent) => void) {
  const panel = document.querySelector<HTMLElement>('#uv-editor')!;
  const canvas = panel.querySelector<HTMLCanvasElement>('#uv-atlas')!;
  const count = panel.querySelector<HTMLOutputElement>('#uv-island-count')!;
  const empty = panel.querySelector<HTMLElement>('#uv-empty')!;
  const fit = panel.querySelector<HTMLButtonElement>('#uv-fit')!;
  const context = canvas.getContext('2d');
  let atlas: UvAtlas | undefined;
  let paths: PatchPath[] = [];
  let highlighted = new Set<Id>();
  let zoom = 1, panX = 0, panY = 0, frame = 0;
  let drag: { id: number; x: number; y: number; panX: number; panY: number; moved: boolean } | undefined;

  function view(width: number, height: number) {
    const size = Math.max(1, Math.min(width, height) - 48) * zoom;
    return { size, left: (width - size) / 2 + panX, top: (height - size) / 2 + panY };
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
    for (const { id, path } of paths) {
      const selected = highlighted.has(id);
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

  function pick(event: PointerEvent) {
    if (!context) return;
    const rect = canvas.getBoundingClientRect();
    const { size, left, top } = view(rect.width, rect.height);
    const u = (event.clientX - rect.left - left) / size, y = (event.clientY - rect.top - top) / size;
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
    selectIsland(hit?.island ?? [], event);
  }

  fit.addEventListener('click', resetView);
  new ResizeObserver(redraw).observe(canvas);
  canvas.addEventListener('wheel', event => {
    if (!atlas) return;
    event.preventDefault();
    const rect = canvas.getBoundingClientRect();
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? rect.height : 1;
    zoomAt(event.clientX - rect.left, event.clientY - rect.top, Math.exp(-event.deltaY * unit * 0.0016));
  }, { passive: false });
  canvas.addEventListener('pointerdown', event => {
    if (!atlas || drag || (event.button !== 0 && event.button !== 1)) return;
    event.preventDefault();
    canvas.focus({ preventScroll: true });
    canvas.setPointerCapture(event.pointerId);
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, panX, panY, moved: false };
  });
  canvas.addEventListener('pointermove', event => {
    if (drag?.id !== event.pointerId) return;
    const x = event.clientX - drag.x, y = event.clientY - drag.y;
    drag.moved ||= Math.hypot(x, y) > 4;
    if (drag.moved) {
      panX = drag.panX + x;
      panY = drag.panY + y;
      canvas.classList.add('panning');
      redraw();
    }
  });
  canvas.addEventListener('pointerup', event => {
    if (drag?.id === event.pointerId && !drag.moved && event.button === 0 && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) <= 4) pick(event);
  });
  canvas.addEventListener('lostpointercapture', () => { drag = undefined; canvas.classList.remove('panning'); });
  canvas.addEventListener('keydown', event => {
    if (!atlas) return;
    if (event.key === 'Home') resetView();
    else if (['+', '=', '-'].includes(event.key)) zoomAt(canvas.clientWidth / 2, canvas.clientHeight / 2, event.key === '-' ? 0.8 : 1.25);
    else return;
    event.preventDefault();
    event.stopPropagation();
  });

  return {
    resetView,
    emptyMessage(message: string) { empty.textContent = message; },
    show(source: ReadonlyMap<Id, SurfaceMesh>, next?: UvAtlas, preview = false) {
      if (atlas !== next) {
        atlas = next;
        const nextPaths: PatchPath[] = [];
        for (const island of atlas?.charts ?? []) for (const id of island) {
          const mesh = source.get(id)!, coordinates = atlas!.uv.get(id)!;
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
          nextPaths.push({ id, island, path, min, max });
        }
        paths = nextPaths;
      }
      count.value = atlas ? `${preview ? 'Preview · ' : ''}${atlas.islands} ${atlas.islands === 1 ? 'island' : 'islands'} · ${Math.round(atlas.coverage * 100)}% bounds` : '';
      empty.hidden = !!paths.length;
      fit.disabled = !paths.length;
      redraw();
    },
    select(ids: ReadonlySet<Id>) {
      if (ids.size === highlighted.size && [...ids].every(id => highlighted.has(id))) return;
      highlighted = new Set(ids);
      redraw();
    },
  };
}
