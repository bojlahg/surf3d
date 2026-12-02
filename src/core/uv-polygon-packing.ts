import type { UvPackingSettings, Vec2 } from './model.ts';
import type { UvPacking, UvPlacement } from './uv-packing.ts';

export type UvTriangle = readonly [Vec2, Vec2, Vec2];
interface Shape { width: number; height: number; triangles: readonly UvTriangle[] }
type Span = readonly [start: number, end: number];
interface Mask { width: number; height: number; rows: Span[][] }

function addSpan(spans: Span[], start: number, end: number) {
  let first = 0;
  while (first < spans.length && spans[first][1] < start) first++;
  if (first < spans.length && spans[first][0] <= start && spans[first][1] >= end) return;
  let last = first;
  while (last < spans.length && spans[last][0] <= end) {
    start = Math.min(start, spans[last][0]);
    end = Math.max(end, spans[last][1]);
    last++;
  }
  spans.splice(first, last - first, [start, end]);
}

function rasterize(shape: Shape, scale: number, rotated: boolean): Mask {
  const width = Math.max(1, Math.ceil((rotated ? shape.height : shape.width) * scale));
  const height = Math.max(1, Math.ceil((rotated ? shape.width : shape.height) * scale));
  const rows = Array.from({ length: height }, (): Span[] => []);
  for (const triangle of shape.triangles) {
    const points = triangle.map(([u, v]): Vec2 => rotated ? [(shape.height - v) * scale, u * scale] : [u * scale, v * scale]);
    const edges = points.map((from, i) => {
      const to = points[(i + 1) % 3];
      return from[1] <= to[1] ? [from, to] as const : [to, from] as const;
    });
    const first = Math.max(0, Math.min(height - 1, Math.floor(Math.min(...points.map(point => point[1])))));
    const last = Math.min(height, Math.max(first + 1, Math.ceil(Math.max(...points.map(point => point[1])))));
    // Cover every cell a triangle crosses, including subpixel edges. Empty loops stay empty.
    for (let y = first; y < last; y++) {
      let low = Infinity, high = -Infinity;
      for (const [[ax, ay], [bx, by]] of edges) {
        const begin = Math.max(y, ay), end = Math.min(y + 1, by);
        if (begin > end) continue;
        const slope = by === ay ? 0 : (bx - ax) / (by - ay);
        const a = ax + (begin - ay) * slope, b = by === ay ? bx : ax + (end - ay) * slope;
        low = Math.min(low, a, b);
        high = Math.max(high, a, b);
      }
      if (low > high) continue;
      const left = Math.max(0, Math.min(width - 1, Math.floor(low)));
      const right = Math.min(width, Math.max(left + 1, Math.ceil(high)));
      addSpan(rows[y], left, right);
    }
  }
  return { width, height, rows };
}

function locate(mask: Mask, board: readonly Span[][], gap: number, best: UvPlacement | undefined): { x: number; y: number } | undefined {
  const limit = board.length - gap;
  const lastY = Math.min(limit - mask.height, best?.y ?? Infinity);
  for (let y = gap; y <= lastY; y++) {
    const lastX = Math.min(limit - mask.width, y === best?.y ? best.x - 1 : Infinity);
    let x = gap;
    while (x <= lastX) {
      let collision = false;
      rows: for (let row = 0; row < mask.height; row++) {
        const occupied = board[y + row];
        for (const [start, end] of mask.rows[row]) for (const [left, right] of occupied) {
          if (x + end <= left) break;
          if (x + start >= right) continue;
          // The same spans collide until this run moves past the occupied run.
          x = right - start;
          collision = true;
          break rows;
        }
      }
      if (!collision) return { x, y };
    }
  }
}

export function packUvPolygons(
  shapes: readonly Shape[], extent: number, { resolution, padding, rotate }: UvPackingSettings, baseline?: UvPacking,
): UvPacking | undefined {
  // Bound search cost at high atlas resolutions. Rounding outward can only add clearance.
  const grid = Math.min(resolution, 384);
  const gap = Math.ceil(padding * grid / resolution);
  const usable = grid - gap * 2;
  if (usable <= 0) return baseline;
  const rank = (value: number) => Math.round(value * 1e9);
  const order = shapes.map((shape, index) => ({ ...shape, index })).sort((a, b) =>
    rank(Math.max(b.width, b.height)) - rank(Math.max(a.width, a.height)) ||
    rank(b.width * b.height) - rank(a.width * a.height) || a.index - b.index);

  function place(scale: number): UvPacking | undefined {
    const board = Array.from({ length: grid }, (): Span[] => []);
    const placements: UvPlacement[] = [];
    for (const shape of order) {
      let best: (UvPlacement & { mask: Mask }) | undefined;
      for (const rotated of rotate ? [false, true] : [false]) {
        const mask = rasterize(shape, scale, rotated);
        const at = locate(mask, board, gap, best);
        if (at) best = { ...at, rotated, mask };
        if (best?.x === gap && best.y === gap) break;
      }
      if (!best) return;
      const { x, y, rotated, mask } = best;
      placements[shape.index] = { x: x / grid, y: y / grid, rotated };
      // Mark a square halo around occupied cells to guarantee at least the requested gap.
      for (const [row, spans] of mask.rows.entries()) for (const [start, end] of spans) {
        for (let bufferRow = y + row - gap; bufferRow <= y + row + gap; bufferRow++) {
          addSpan(board[bufferRow], x + start - gap, x + end + gap);
        }
      }
    }
    return { placements, scale: scale / (extent * grid) };
  }

  let low = baseline ? baseline.scale * extent * grid : 0, high = usable;
  if (low > high) return baseline;
  const full = place(high);
  if (full) return full;
  let best = baseline;
  while (high - low > 0.5) {
    const middle = (low + high) * .5;
    const attempt = place(middle);
    if (attempt) { best = attempt; low = middle; }
    else high = middle;
  }
  return best;
}
