import type { ConstructionGraph, Id, UvSettings, Vec2, Vec3 } from './model.ts';
import { constructionObjects } from './objects.ts';
import { generateSurfaceMeshes, surfaceAdjacency } from './surfaces.ts';
import type { SurfaceMesh } from './surfaces.ts';
import { cross, dot, magnitude, sub } from './vector.ts';
import { packUvBounds } from './uv-packing.ts';

export const defaultUv: UvSettings = { layout: 'patches', projection: 'planar', axis: 'y', seams: new Set() };
const axisIndex = { x: 0, y: 1, z: 2 } as const;
const sideAxes = [[1, 2], [2, 0], [0, 1]] as const;
const key = (point: Vec3) => point.join(',');

interface Chart { patches: Id[]; low: Vec2; high: Vec2 }
interface ProjectedPatch { coordinates: Vec2[]; style: string; boundary: Map<string, Vec2>; period: number }

function bounds(points: Iterable<Vec2>): { low: Vec2; high: Vec2 } {
  const low = [Infinity, Infinity] as [number, number], high = [-Infinity, -Infinity] as [number, number];
  for (const p of points) for (const i of [0, 1] as const) {
    low[i] = Math.min(low[i], p[i]);
    high[i] = Math.max(high[i], p[i]);
  }
  return { low, high };
}

export function unwrapUv(graph: ConstructionGraph, meshes: ReadonlyMap<Id, SurfaceMesh> = generateSurfaceMeshes(graph), settings = graph.uv ?? defaultUv) {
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
  const charts: Chart[] = [];
  const pending = new Set(projection.keys());
  for (const id of pending) {
    const chart = new Set([id]);
    for (const patch of chart) {
      pending.delete(patch);
      for (const neighbor of neighbors.get(patch) ?? []) {
        if (pending.has(neighbor) && !(separate.get(neighbor) ?? []).some(other => chart.has(other))) chart.add(neighbor);
      }
    }
    const patches = [...chart];
    const points = patches.flatMap(patch => projection.get(patch)!.coordinates);
    charts.push({ patches, ...bounds(points) });
  }
  const uv = new Map<Id, Vec2[]>();
  if (!charts.length) return { uv, islands: 0, charts: [] as readonly Id[][], coverage: 0, packingError: undefined };
  const width = (chart: Chart) => chart.high[0] - chart.low[0];
  const height = (chart: Chart) => chart.high[1] - chart.low[1];
  const extent = charts.reduce((max, chart) => Math.max(max, width(chart), height(chart)), 1e-12);
  // Keep equally sized charts ordered by their source IDs despite floating-point noise in projection.
  const heightRank = (chart: Chart) => Math.round(height(chart) / extent * 1e9);
  charts.sort((a, b) => heightRank(b) - heightRank(a) || Number(a.patches[0].slice(1)) - Number(b.patches[0].slice(1)));
  const sizes: Vec2[] = charts.map(chart => [width(chart), height(chart)]);
  const packed = settings.packing && packUvBounds(sizes, settings.packing);
  const packingError = settings.packing && !packed
    ? `${charts.length} islands cannot fit with ${settings.packing.padding} px padding at ${settings.packing.resolution} px. Increase the resolution or reduce the padding.` : undefined;
  const { scale: step, placements, side } = packed ? { ...packed, side: 1 } : shelfLayout(sizes, extent);
  for (const [i, chart] of charts.entries()) {
    const { x, y, rotated } = placements[i];
    for (const id of chart.patches) uv.set(id, projection.get(id)!.coordinates.map(point => {
      const u = point[0] - chart.low[0], v = point[1] - chart.low[1];
      return rotated ? [(x + (height(chart) - v) * step) / side, (y + u * step) / side] : [(x + u * step) / side, (y + v * step) / side];
    }));
  }
  const density = step / side;
  const coverage = sizes.reduce((sum, [w, h]) => sum + w * density * h * density, 0);
  return { uv, islands: charts.length, charts: charts.map(chart => chart.patches), coverage, packingError };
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

export type UvAtlas = ReturnType<typeof unwrapUv>;
const atlasCache = new WeakMap<ConstructionGraph, { meshes: ReadonlyMap<Id, SurfaceMesh>; atlas: UvAtlas }>();

export function documentUvAtlas(graph: ConstructionGraph, meshes: ReadonlyMap<Id, SurfaceMesh>): UvAtlas {
  const cached = atlasCache.get(graph);
  if (cached?.meshes === meshes) return cached.atlas;
  const atlas = unwrapUv(graph, meshes);
  atlasCache.set(graph, { meshes, atlas });
  return atlas;
}

const orient = (a: Vec2, b: Vec2, p: Vec2) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);

function overlap(a: readonly Vec2[], b: readonly Vec2[]) {
  let polygon = [...a];
  const sign = Math.sign(orient(b[0], b[1], b[2]));
  for (const [i, from] of b.entries()) {
    const to = b[(i + 1) % 3];
    const input = polygon;
    polygon = [];
    for (const [j, p] of input.entries()) {
      const q = input[(j + 1) % input.length];
      const dp = sign * orient(from, to, p), dq = sign * orient(from, to, q);
      if (dp >= 0) polygon.push(p);
      if ((dp < 0) !== (dq < 0)) {
        const t = dp / (dp - dq);
        polygon.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
      }
    }
    if (polygon.length < 3) return false;
  }
  let area = 0;
  for (let i = 1; i + 1 < polygon.length; i++) area += orient(polygon[0], polygon[i], polygon[i + 1]);
  return Math.abs(area) > 1e-12;
}

export function inspectUv(meshes: ReadonlyMap<Id, SurfaceMesh>, atlas: Pick<UvAtlas, 'uv' | 'islands'> & Partial<Pick<UvAtlas, 'coverage' | 'packingError'>>) {
  const degenerate = new Set<Id>(), outside = new Set<Id>(), overlapped = new Set<Id>();
  let maxStretch = 1;
  let overlapPairs = 0;
  const triangles: { id: Id; points: Vec2[]; low: Vec2; high: Vec2 }[] = [];
  for (const [id, mesh] of meshes) {
    const coordinates = atlas.uv.get(id)!;
    if (coordinates.some(point => point.some(value => !Number.isFinite(value) || value < 0 || value > 1))) outside.add(id);
    for (const [a, b, c, d] of mesh.quads) for (const indices of [[a, b, c], [a, c, d]]) {
      const points = indices.map(i => coordinates[i]);
      if (points.some(point => point.some(value => !Number.isFinite(value))) || Math.abs(orient(points[0], points[1], points[2])) <= 1e-14) {
        degenerate.add(id);
        continue;
      }
      const ratios = points.map((point, i) => {
        const j = (i + 1) % 3, next = points[j];
        return Math.hypot(point[0] - next[0], point[1] - next[1]) / magnitude(sub(mesh.vertices[indices[i]], mesh.vertices[indices[j]]));
      });
      maxStretch = Math.max(maxStretch, Math.max(...ratios) / Math.min(...ratios));
      triangles.push({ id, points, ...bounds(points) });
    }
  }
  const resolution = Math.max(1, Math.ceil(Math.sqrt(triangles.length / 4)));
  const cells = new Map<number, number[]>();
  const grid = (value: number) => Math.max(0, Math.min(resolution - 1, Math.floor(value * resolution)));
  for (const [index, triangle] of triangles.entries()) {
    const checked = new Set<number>();
    for (let u = grid(triangle.low[0]); u <= grid(triangle.high[0]); u++) for (let v = grid(triangle.low[1]); v <= grid(triangle.high[1]); v++) {
      const cell = u * resolution + v;
      const previous = cells.get(cell) ?? [];
      for (const other of previous) {
        if (checked.has(other)) continue;
        checked.add(other);
        const test = triangles[other];
        if (triangle.low[0] >= test.high[0] || test.low[0] >= triangle.high[0] || triangle.low[1] >= test.high[1] || test.low[1] >= triangle.high[1]) continue;
        if (overlap(triangle.points, test.points)) { overlapPairs++; overlapped.add(test.id); overlapped.add(triangle.id); }
      }
      previous.push(index);
      cells.set(cell, previous);
    }
  }
  return { islands: atlas.islands, coverage: atlas.coverage, packingError: atlas.packingError,
    degenerate: [...degenerate], outside: [...outside], overlapped: [...overlapped], overlapPairs, maxStretch };
}
