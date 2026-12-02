import type { Id, UvIslandEdit, UvPackingSettings, Vec2 } from './model.ts';
import type { SurfaceMesh } from './surfaces.ts';
import type { UvAtlas } from './uv.ts';
import { uvBounds } from './uv-overlap.ts';
import { packUvIslands } from './uv-packing.ts';

export interface UvBounds { low: Vec2; high: Vec2 }

export function islandKey(ids: Iterable<Id>) { return [...ids].sort().join(','); }

export function selectedUvCharts(atlas: UvAtlas, selected: ReadonlySet<Id>) {
  return atlas.charts.filter(chart => chart.some(id => selected.has(id)));
}

export function uvSelectionBounds(atlas: UvAtlas, charts: readonly (readonly Id[])[]): UvBounds {
  return uvBounds(charts.flatMap(chart => chart.flatMap(id => [...atlas.uv.get(id)!])));
}

export function uvPivot({ low, high }: UvBounds): Vec2 { return [low[0] * .5 + high[0] * .5, low[1] * .5 + high[1] * .5]; }

export function moveUv([dx, dy]: Vec2) { return ([u, v]: Vec2): Vec2 => [u + dx, v + dy]; }

export function rotateUv([x, y]: Vec2, angle: number) {
  const c = Math.cos(angle), s = Math.sin(angle);
  return ([u, v]: Vec2): Vec2 => [x + (u - x) * c - (v - y) * s, y + (u - x) * s + (v - y) * c];
}

export function scaleUv([x, y]: Vec2, factor: number) {
  return ([u, v]: Vec2): Vec2 => [x + (u - x) * factor, y + (v - y) * factor];
}

export function uvFfdLattice({ low, high }: UvBounds): Vec2[] {
  return Array.from({ length: 9 }, (_, i) => [low[0] + (high[0] - low[0]) * (i % 3) / 2, low[1] + (high[1] - low[1]) * Math.floor(i / 3) / 2]);
}

export function deformUv({ low, high }: UvBounds, offsets: readonly Vec2[]) {
  const basis = (t: number) => [(1 - t) ** 2, 2 * t * (1 - t), t ** 2];
  return ([u, v]: Vec2): Vec2 => {
    const x = basis(high[0] === low[0] ? .5 : Math.max(0, Math.min(1, (u - low[0]) / (high[0] - low[0]))));
    const y = basis(high[1] === low[1] ? .5 : Math.max(0, Math.min(1, (v - low[1]) / (high[1] - low[1]))));
    let dx = 0, dy = 0;
    // Quadratic Bernstein weights form a partition of unity over the shared lattice.
    for (const [i, [ox, oy]] of offsets.entries()) {
      const weight = x[i % 3] * y[Math.floor(i / 3)];
      dx += weight * ox; dy += weight * oy;
    }
    return [u + dx, v + dy];
  };
}

export function editUvCharts(atlas: UvAtlas, charts: readonly (readonly Id[])[], map: (point: Vec2) => Vec2): UvIslandEdit[] {
  return charts.map(chart => new Map(chart.map(id => [id, atlas.uv.get(id)!.map(map)])));
}

export function mergeUvEdits(previous: readonly UvIslandEdit[], updates: readonly UvIslandEdit[]) {
  const touched = new Set(updates.flatMap(island => [...island.keys()]));
  return [...previous.filter(island => ![...island.keys()].some(id => touched.has(id))), ...updates];
}

export function validateUvEdits(edits: readonly UvIslandEdit[], surfaces: ReadonlyMap<Id, unknown>) {
  const seen = new Set<Id>();
  for (const chart of edits) {
    if (!chart.size) throw new Error('An edited UV island needs at least one surface.');
    for (const [id, points] of chart) {
      if (!surfaces.has(id) || seen.has(id)) throw new Error(`Invalid edited UV island surface ${id}.`);
      seen.add(id);
      if (!points.length || points.some(point => !point.every(value => Number.isFinite(Math.fround(value))))) throw new Error(`UV coordinates for ${id} exceed the displayable range.`);
    }
  }
}

export function applyUvEdits(atlas: UvAtlas, edits: readonly UvIslandEdit[]): UvAtlas {
  if (!edits.length) return atlas;
  const byKey = new Map(edits.map(island => [islandKey(island.keys()), island]));
  let applied = 0;
  const uv = new Map<Id, readonly Vec2[]>(atlas.uv);
  for (const chart of atlas.charts) {
    const saved = byKey.get(islandKey(chart));
    if (!saved || chart.some(id => saved.get(id)?.length !== uv.get(id)?.length)) continue;
    applied++;
    for (const [id, points] of saved) uv.set(id, points);
  }
  if (!applied) return { ...atlas, staleEdits: edits.length };
  const updated = { ...atlas, uv };
  return { ...updated, coverage: uvBoundsCoverage(atlas.charts.map(chart => uvSelectionBounds(updated, [chart]))), staleEdits: edits.length - applied,
    ...(applied === atlas.charts.length ? { packingError: undefined } : {}) };
}

export function uvBoundsCoverage(boxes: readonly UvBounds[]) {
  const clamp = (value: number) => Math.max(0, Math.min(1, value));
  const edges = boxes.flatMap(({ low, high }) => {
    const interval = { low: clamp(low[1]), high: clamp(high[1]) };
    return [{ u: clamp(low[0]), interval, start: true }, { u: clamp(high[0]), interval, start: false }];
  }).sort((a, b) => a.u - b.u);
  const active = new Set<(typeof edges)[number]['interval']>();
  let previous = 0, area = 0;
  for (const { u, interval, start } of edges) {
    if (u > previous && active.size) {
      let end = 0, span = 0;
      for (const bounds of [...active].sort((a, b) => a.low - b.low)) {
        span += Math.max(0, bounds.high - Math.max(bounds.low, end));
        end = Math.max(end, bounds.high);
      }
      area += (u - previous) * span;
    }
    previous = u;
    if (start) active.add(interval); else active.delete(interval);
  }
  return area;
}

export function packEditedUv(atlas: UvAtlas, meshes: ReadonlyMap<Id, SurfaceMesh>, settings: UvPackingSettings): UvIslandEdit[] | undefined {
  const boxes = atlas.charts.map(patches => ({ patches, ...uvSelectionBounds(atlas, [patches]) }));
  const packed = packUvIslands(boxes, atlas.uv, meshes, settings);
  if (!packed) return;
  return atlas.charts.map((chart, i) => {
    const { low, high } = boxes[i], { x, y, rotated } = packed.placements[i];
    const height = high[1] - low[1];
    return editUvCharts(atlas, [chart], ([u, v]) => rotated
      ? [x + (height - v + low[1]) * packed.scale, y + (u - low[0]) * packed.scale]
      : [x + (u - low[0]) * packed.scale, y + (v - low[1]) * packed.scale])[0];
  });
}
