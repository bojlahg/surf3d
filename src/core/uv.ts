import type { ConstructionGraph, Id, UvSettings, Vec2, Vec3 } from './model.ts';
import { constructionObjects } from './objects.ts';
import { generateSurfaceMeshes, surfaceAdjacency } from './surfaces.ts';
import type { SurfaceMesh } from './surfaces.ts';
import { cross, dot, magnitude, sub } from './vector.ts';
import { packUvIslands } from './uv-packing.ts';
import { defaultSharpAngle, relaxedUvCharts } from './uv-charts.ts';
import { orientUv, uvBounds, visitUvOverlaps } from './uv-overlap.ts';
import { applyUvEdits, uvBoundsCoverage } from './uv-edit.ts';

export const defaultUv: UvSettings = { layout: 'relaxed', sharpAngle: defaultSharpAngle, projection: 'planar', axis: 'y', seams: new Set() };
const axisIndex = { x: 0, y: 1, z: 2 } as const;
const sideAxes = [[1, 2], [2, 0], [0, 1]] as const;
const key = (point: Vec3) => point.join(',');

interface Chart { patches: Id[]; low: Vec2; high: Vec2 }
interface ProjectedPatch { coordinates: Vec2[]; style: string; boundary: Map<string, Vec2>; period: number }

function projectedCharts(graph: ConstructionGraph, meshes: ReadonlyMap<Id, SurfaceMesh>, settings: UvSettings) {
  const { owners } = constructionObjects(graph);
  const joined = settings.layout === 'joined';
  const axis = axisIndex[settings.axis], [horizontal, vertical] = sideAxes[axis];
  const boxes = new Map<Id, { low: number[]; high: number[] }>();
  for (const [id, mesh] of meshes) {
    const owner = owners.get(id)!;
    const range = boxes.get(owner) ?? { low: [Infinity, Infinity, Infinity], high: [-Infinity, -Infinity, -Infinity] };
    for (const point of mesh.vertices) for (const i of [0, 1, 2] as const) {
      range.low[i] = Math.min(range.low[i], point[i]);
      range.high[i] = Math.max(range.high[i], point[i]);
    }
    boxes.set(owner, range);
  }
  const projection = new Map<Id, ProjectedPatch>();
  for (const [id, mesh] of meshes) {
    const owner = owners.get(id)!;
    const { low, high } = boxes.get(owner)!;
    const center = low.map((value, i) => value * 0.5 + high[i] * 0.5) as [number, number, number];
    const radius = Math.max(high[horizontal] - low[horizontal], high[vertical] - low[vertical]) / 2 || 1;
    const middle = mesh.vertices.reduce((sum, point) => [sum[0] + point[0] / mesh.vertices.length, sum[1] + point[1] / mesh.vertices.length, sum[2] + point[2] / mesh.vertices.length] as Vec3, [0, 0, 0] as Vec3);
    const normal = graph.surfaces.get(id)?.normalFlipped ? mesh.normal.map(n => -n) : mesh.normal;
    const surface = graph.surfaces.get(id)!;
    let period = 0;
    let style: string;
    let coordinates: Vec2[];
    if (!joined && surface.topology === 'grid') {
      const lengths = surface.boundary.map(({ edgeId }) => {
        const samples = mesh.boundarySamples.get(edgeId)!;
        return samples.slice(1).reduce((sum, point, index) => sum + magnitude(sub(point, samples[index])), 0);
      });
      const width = (lengths[0] + lengths[2]) * .5, height = (lengths[1] + lengths[3]) * .5;
      const n = 2 << surface.refinement;
      // Grid vertices are emitted in rows of the authored patch's own parameter space.
      coordinates = mesh.vertices.map((_, i) => [(surface.normalFlipped ? n - i % (n + 1) : i % (n + 1)) * width / n, Math.floor(i / (n + 1)) * height / n]);
      style = 'patch';
    } else if (!joined || settings.projection === 'planar' || (settings.projection === 'cylindrical' && Math.abs(normal[axis]) >= 0.8)) {
      let normalAxis = axis;
      for (const i of [0, 1, 2] as const) if (Math.abs(normal[i]) > Math.abs(normal[normalAxis]) + 1e-10) normalAxis = i;
      const [u, v] = sideAxes[normalAxis];
      const sign = normal[normalAxis] < 0 ? -1 : 1;
      style = `plane:${normalAxis}:${sign}`;
      coordinates = mesh.vertices.map(point => [sign * (point[u] - center[u]), point[v] - center[v]]);
    } else {
      const azimuth = (point: Vec3) => Math.atan2(point[vertical] - center[vertical], point[horizontal] - center[horizontal]);
      const angle = azimuth(middle);
      const radial = sub(middle, center);
      const sign = radial[horizontal] * normal[horizontal] + radial[vertical] * normal[vertical] < 0 ? -1 : 1;
      const sphere = settings.projection === 'spherical';
      style = sphere ? 'sphere' : `cylinder:${sign}`;
      period = 2 * Math.PI * radius;
      coordinates = mesh.vertices.map(point => {
        const planar = Math.hypot(point[horizontal] - center[horizontal], point[vertical] - center[vertical]);
        const raw = planar <= radius * 1e-10 ? angle : azimuth(point);
        const longitude = raw - 2 * Math.PI * Math.round((raw - angle) / (2 * Math.PI));
        const height = point[axis] - center[axis];
        return [longitude * radius * (sphere ? 1 : sign), sphere ? Math.atan2(height, planar) * radius : height];
      });
    }
    const boundary = new Map(mesh.vertices.map((point, i) => [key(point), coordinates[i]]));
    projection.set(id, { coordinates, style: `${owner}:${style}`, boundary, period });
  }

  const adjacent = surfaceAdjacency(graph);
  const neighbors = new Map<Id, Id[]>();
  const separate = new Map<Id, Id[]>();
  for (const [edge, [first, second]] of adjacent) {
    if (!joined || !second) continue;
    const a = projection.get(first.id), b = projection.get(second.id);
    if (!a || !b || a.style !== b.style) continue;
    if (settings.seams.has(edge)) {
      for (const [from, to] of [[first.id, second.id], [second.id, first.id]]) {
        if (!separate.has(from)) separate.set(from, []);
        separate.get(from)!.push(to);
      }
      continue;
    }
    const samples = meshes.get(first.id)!.boundarySamples.get(edge)!;
    const continuous = samples.every(point => {
      const p = a.boundary.get(key(point)), q = b.boundary.get(key(point));
      return p && q && Math.hypot(p[0] - q[0], p[1] - q[1]) <= Math.max(a.period * 1e-9, 1e-12);
    });
    if (!continuous) continue;
    for (const [from, to] of [[first.id, second.id], [second.id, first.id]]) {
      if (!neighbors.has(from)) neighbors.set(from, []);
      neighbors.get(from)!.push(to);
    }
  }
  const charts: Id[][] = [];
  const pending = new Set(projection.keys());
  for (const id of pending) {
    const chart = new Set([id]);
    for (const patch of chart) {
      pending.delete(patch);
      for (const neighbor of neighbors.get(patch) ?? []) {
        if (pending.has(neighbor) && !(separate.get(neighbor) ?? []).some(other => chart.has(other))) chart.add(neighbor);
      }
    }
    charts.push([...chart]);
  }
  return { projected: new Map([...projection].map(([id, item]) => [id, item.coordinates])), charts };
}

export interface UvAtlas {
  uv: ReadonlyMap<Id, readonly Vec2[]>;
  islands: number;
  charts: readonly (readonly Id[])[];
  coverage: number;
  packingError?: string;
  fallbackPatches: readonly Id[];
  staleEdits?: number;
}

function generateUvAtlas(graph: ConstructionGraph, meshes: ReadonlyMap<Id, SurfaceMesh>, settings: UvSettings): UvAtlas {
  const relaxed = settings.layout === 'relaxed' ? relaxedUvCharts(graph, meshes, settings.seams, settings.sharpAngle ?? defaultSharpAngle) : undefined;
  const { projected, charts: groups } = relaxed ?? projectedCharts(graph, meshes, settings);
  const fallbackPatches = relaxed?.fallback ?? [];
  if (relaxed?.fallback.length) {
    const remaining = new Map(relaxed.fallback.map(id => [id, meshes.get(id)!]));
    const fallback = projectedCharts(graph, remaining, { ...settings, layout: 'patches' });
    for (const [id, points] of fallback.projected) projected.set(id, points);
    groups.push(...fallback.charts);
  }
  const charts: Chart[] = groups.map(patches => ({ patches, ...uvBounds(patches.flatMap(id => projected.get(id)!)) }));
  const uv = new Map<Id, Vec2[]>();
  if (!charts.length) return { uv, islands: 0, charts: [] as readonly Id[][], coverage: 0, packingError: undefined, fallbackPatches };
  const width = (chart: Chart) => chart.high[0] - chart.low[0];
  const height = (chart: Chart) => chart.high[1] - chart.low[1];
  const extent = charts.reduce((max, chart) => Math.max(max, width(chart), height(chart)), 1e-12);
  // Keep equally sized charts ordered by their source IDs despite floating-point noise in projection.
  const heightRank = (chart: Chart) => Math.round(height(chart) / extent * 1e9);
  charts.sort((a, b) => heightRank(b) - heightRank(a) || Number(a.patches[0].slice(1)) - Number(b.patches[0].slice(1)));
  const sizes: Vec2[] = charts.map(chart => [width(chart), height(chart)]);
  const packed = settings.packing && packUvIslands(charts, projected, meshes, settings.packing);
  const packingError = settings.packing && !packed
    ? `${charts.length} islands cannot fit with ${settings.packing.padding} px padding at ${settings.packing.resolution} px. Increase the resolution or reduce the padding.` : undefined;
  const { scale: step, placements, side } = packed ? { ...packed, side: 1 } : shelfLayout(sizes, extent);
  for (const [i, chart] of charts.entries()) {
    const { x, y, rotated } = placements[i];
    for (const id of chart.patches) uv.set(id, projected.get(id)!.map(point => {
      const u = point[0] - chart.low[0], v = point[1] - chart.low[1];
      return rotated ? [(x + (height(chart) - v) * step) / side, (y + u * step) / side] : [(x + u * step) / side, (y + v * step) / side];
    }));
  }
  const density = step / side;
  const coverage = settings.packing?.method === 'polygons' && packed
    ? uvBoundsCoverage(sizes.map(([width, height], i) => {
      const { x, y, rotated } = placements[i];
      return { low: [x, y], high: [x + (rotated ? height : width) * density, y + (rotated ? width : height) * density] };
    }))
    : sizes.reduce((sum, [w, h]) => sum + w * density * h * density, 0);
  return { uv, islands: charts.length, charts: charts.map(chart => chart.patches), coverage, packingError, fallbackPatches };
}

function shelfLayout(sizes: readonly Vec2[], extent: number) {
  const pad = extent * 0.0125;
  const shelfWidth = Math.max(extent + pad * 2, Math.sqrt(sizes.reduce((area, [w, h]) => area + (w + 2 * pad) * (h + 2 * pad), 0)));
  const placements: { x: number; y: number; rotated: boolean }[] = [];
  let x = 0, y = 0, row = 0, usedWidth = 0;
  for (const [width, height] of sizes) {
    const w = width + pad * 2, h = height + pad * 2;
    if (x > 0 && x + w > shelfWidth + extent * 1e-10) { y += row; x = 0; row = 0; }
    placements.push({ x: x + pad, y: y + pad, rotated: false });
    x += w;
    row = Math.max(row, h);
    usedWidth = Math.max(usedWidth, x);
  }
  const side = Math.max(usedWidth, y + row);
  return { placements, scale: 1, side };
}

const atlasCache = new WeakMap<ConstructionGraph, { meshes: ReadonlyMap<Id, SurfaceMesh>; atlas: UvAtlas }>();
const baseAtlasCache = new WeakMap<ReadonlyMap<Id, SurfaceMesh>, { graph: ConstructionGraph; settings: UvSettings; atlas: UvAtlas }>();

export function sameUvGeneration(a: UvSettings, b: UvSettings) {
  return (a.layout ?? 'patches') === (b.layout ?? 'patches') && a.projection === b.projection && a.axis === b.axis &&
    (a.layout !== 'relaxed' || (a.sharpAngle ?? defaultSharpAngle) === (b.sharpAngle ?? defaultSharpAngle)) &&
    a.seams.size === b.seams.size && [...a.seams].every(id => b.seams.has(id)) &&
    a.packing?.resolution === b.packing?.resolution && a.packing?.padding === b.packing?.padding && a.packing?.rotate === b.packing?.rotate &&
    (a.packing?.method ?? 'bounds') === (b.packing?.method ?? 'bounds');
}

export function unwrapUv(graph: ConstructionGraph, meshes: ReadonlyMap<Id, SurfaceMesh> = generateSurfaceMeshes(graph), settings = graph.uv ?? defaultUv) {
  const cache = baseAtlasCache.get(meshes);
  const sameGeometry = cache?.graph.vertices === graph.vertices && cache.graph.edges === graph.edges && cache.graph.surfaces === graph.surfaces;
  const base = sameGeometry && sameUvGeneration(cache.settings, settings) ? cache.atlas : generateUvAtlas(graph, meshes, settings);
  if (base !== cache?.atlas) baseAtlasCache.set(meshes, { graph, settings, atlas: base });
  return applyUvEdits(base, settings.edits ?? []);
}

export function documentUvAtlas(graph: ConstructionGraph, meshes: ReadonlyMap<Id, SurfaceMesh>): UvAtlas {
  const cached = atlasCache.get(graph);
  if (cached?.meshes === meshes) return cached.atlas;
  const atlas = unwrapUv(graph, meshes);
  atlasCache.set(graph, { meshes, atlas });
  return atlas;
}

export function inspectUv(meshes: ReadonlyMap<Id, SurfaceMesh>, atlas: Pick<UvAtlas, 'uv' | 'islands'> & Partial<Pick<UvAtlas, 'coverage' | 'packingError' | 'fallbackPatches' | 'staleEdits'>>) {
  const degenerate = new Set<Id>(), outside = new Set<Id>(), overlapped = new Set<Id>();
  let maxStretch = 1;
  let overlapPairs = 0;
  const triangles: { id: Id; points: Vec2[]; low: Vec2; high: Vec2 }[] = [];
  for (const [id, mesh] of meshes) {
    const coordinates = atlas.uv.get(id)!;
    if (coordinates.some(point => point.some(value => !Number.isFinite(value) || value < 0 || value > 1))) outside.add(id);
    for (const [a, b, c, d] of mesh.quads) for (const indices of [[a, b, c], [a, c, d]]) {
      const points = indices.map(i => coordinates[i]);
      if (points.some(point => point.some(value => !Number.isFinite(value))) || Math.abs(orientUv(points[0], points[1], points[2])) <= 1e-14) {
        degenerate.add(id);
        continue;
      }
      const ratios = points.map((point, i) => {
        const j = (i + 1) % 3, next = points[j];
        return Math.hypot(point[0] - next[0], point[1] - next[1]) / magnitude(sub(mesh.vertices[indices[i]], mesh.vertices[indices[j]]));
      });
      maxStretch = Math.max(maxStretch, Math.max(...ratios) / Math.min(...ratios));
      triangles.push({ id, points, ...uvBounds(points) });
    }
  }
  visitUvOverlaps(triangles, (a, b) => { overlapPairs++; overlapped.add(a.id); overlapped.add(b.id); });
  return { islands: atlas.islands, coverage: atlas.coverage, packingError: atlas.packingError, fallbackPatches: atlas.fallbackPatches, staleEdits: atlas.staleEdits,
    degenerate: [...degenerate], outside: [...outside], overlapped: [...overlapped], overlapPairs, maxStretch };
}
