import type { Id, Vec2, UvPackingSettings } from './model.ts';
import type { SurfaceMesh } from './surfaces.ts';
import { packUvPolygons } from './uv-polygon-packing.ts';
import type { UvTriangle } from './uv-polygon-packing.ts';

export const defaultUvPacking: UvPackingSettings = { resolution: 1024, padding: 4, rotate: true };

export function validateUvPacking({ resolution, padding, rotate, method }: UvPackingSettings) {
  if (!Number.isInteger(resolution) || resolution < 64 || resolution > 8192) throw new Error('Atlas resolution must be a whole number from 64 to 8192.');
  if (!Number.isInteger(padding) || padding < 0 || padding * 2 >= resolution) throw new Error('Padding must be a whole number below half the atlas resolution.');
  if (typeof rotate !== 'boolean') throw new Error('Island rotation must be enabled or disabled.');
  if (method !== undefined && method !== 'bounds' && method !== 'polygons') throw new Error('Unknown UV packing method.');
}

interface Rectangle { x: number; y: number; width: number; height: number }

export interface UvPlacement {
  readonly x: number;
  readonly y: number;
  readonly rotated: boolean;
}

export interface UvPacking {
  readonly placements: readonly UvPlacement[];
  readonly scale: number;
}

export function packUvBounds(sizes: readonly Vec2[], settings: UvPackingSettings): UvPacking | undefined {
  validateUvPacking(settings);
  const { resolution, padding, rotate } = settings;
  const extent = sizes.reduce((max, [width, height]) => Math.max(max, width, height), 1e-12);
  const normalized = sizes.map(([width, height], index) => ({ index, width: width / extent, height: height / extent }));
  const rank = (value: number) => Math.round(value * 1e9);
  normalized.sort((a, b) => rank(Math.max(b.width, b.height)) - rank(Math.max(a.width, a.height)) ||
    rank(b.width * b.height) - rank(a.width * a.height) || a.index - b.index);

  function place(scale: number, allowTurn: boolean): UvPlacement[] | undefined {
    const free = [{ x: padding, y: padding, width: resolution - padding, height: resolution - padding }];
    const placed: UvPlacement[] = [];
    for (const { index, width, height } of normalized) {
      const w = Math.max(1, Math.ceil(width * scale)) + padding, h = Math.max(1, Math.ceil(height * scale)) + padding;
      let best = -1, bestShort = Infinity, bestLong = Infinity, turned = false;

      function consider(i: number, right: number, above: number, rotated: boolean) {
        if (right < 0 || above < 0) return;
        const short = Math.min(right, above), long = Math.max(right, above);
        if (short > bestShort || (short === bestShort && long >= bestLong)) return;
        best = i;
        bestShort = short;
        bestLong = long;
        turned = rotated;
      }

      for (const [i, rect] of free.entries()) {
        consider(i, rect.width - w, rect.height - h, false);
        if (allowTurn && w !== h) consider(i, rect.width - h, rect.height - w, true);
      }
      if (best < 0) return;
      const [rect] = free.splice(best, 1);
      placed[index] = { x: rect.x / resolution, y: rect.y / resolution, rotated: turned };
      const usedW = turned ? h : w, usedH = turned ? w : h;
      const remainingW = rect.width - usedW, remainingH = rect.height - usedH;
      // Use disjoint free rectangles. Reserve the larger remainder across the full row or column.
      const splitAcrossWidth = remainingH * rect.width > remainingW * rect.height;
      const next: Rectangle[] = [
        { x: rect.x + usedW, y: rect.y, width: remainingW, height: splitAcrossWidth ? usedH : rect.height },
        { x: rect.x, y: rect.y + usedH, width: splitAcrossWidth ? rect.width : usedW, height: remainingH },
      ];
      for (const item of next) if (item.width && item.height) free.push(item);
    }
    return placed;
  }

  let low = 0, high = resolution - 2 * padding;
  const area = normalized.reduce((sum, item) => sum + item.width * item.height, 0);
  if (area > 1) high = Math.min(high, high / Math.sqrt(area));
  const fit = (scale: number) => place(scale, rotate) ?? (rotate ? place(scale, false) : undefined);
  const full = fit(high);
  if (full) return { placements: full, scale: high / (extent * resolution) };
  let best = fit(low);
  if (!best) return;
  // Keep the largest successful uniform scale from the packing search.
  while (high - low > 0.125) {
    const middle = (low + high) / 2;
    const candidate = fit(middle);
    if (candidate) { low = middle; best = candidate; }
    else high = middle;
  }
  if (low === 0) return;
  return { placements: best, scale: low / (extent * resolution) };
}

export function packUvIslands(
  charts: readonly { patches: readonly Id[]; low: Vec2; high: Vec2 }[],
  coordinates: ReadonlyMap<Id, readonly Vec2[]>,
  meshes: ReadonlyMap<Id, SurfaceMesh>,
  settings: UvPackingSettings,
): UvPacking | undefined {
  const sizes = charts.map(({ low, high }): Vec2 => [high[0] - low[0], high[1] - low[1]]);
  const baseline = packUvBounds(sizes, settings);
  if (settings.method !== 'polygons' || !charts.length) return baseline;
  const extent = sizes.reduce((max, [w, h]) => Math.max(max, w, h), 1e-12);
  const shapes = charts.map(({ patches, low }, i) => {
    const triangles: UvTriangle[] = [];
    for (const id of patches) {
      const points = coordinates.get(id)!.map(([u, v]): Vec2 => [(u - low[0]) / extent, (v - low[1]) / extent]);
      for (const [a, b, c, d] of meshes.get(id)!.quads) {
        triangles.push([points[a], points[b], points[c]], [points[a], points[c], points[d]]);
      }
    }
    return { width: sizes[i][0] / extent, height: sizes[i][1] / extent, triangles };
  });
  return packUvPolygons(shapes, extent, settings, baseline);
}
