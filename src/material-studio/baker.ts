import { Camera, Color, Mesh, Scene, WebGLRenderTarget } from 'three';
import type { BufferGeometry, WebGLRenderer } from 'three';
import { createBakeResolve } from './bake-resolve.ts';
import { BakeUvError } from './bake-data.ts';
import type { measureBakeUv } from './bake-data.ts';
import { studioJob } from './jobs.ts';
import { channels, createBakeMaterial, shaderChannels } from './material-shader.ts';
import type { EdgeBindings } from './material-shader.ts';
import type { DecalBindings } from './decal-render.ts';
import type { GeometryBakeOptions, GeometryMaps } from './geometry-bake.ts';
import { projectionGeometry } from './layout-plane.ts';
import type { MaterialAssignment, StudioPart } from './model.ts';
import { getPreset } from './model.ts';

export const bakeChannels = [...shaderChannels, 'Ambient occlusion', 'Curvature'] as const;
export type BakeChannel = typeof bakeChannels[number];

export interface BakeOptions {
  readonly size: number;
  readonly padding: number;
  readonly samples: 1 | 4;
  readonly utility?: boolean;
  readonly geometry?: Pick<GeometryBakeOptions, 'radius' | 'rays' | 'sampling'>;
}

export interface BakeResult {
  readonly size: number;
  readonly parts: ReadonlySet<string>;
  readonly maps: ReadonlyMap<BakeChannel, Uint8Array<ArrayBuffer>>;
  readonly uv: ReturnType<typeof measureBakeUv>;
}

interface BakeTarget { part: StudioPart; geometry: BufferGeometry; assignment: MaterialAssignment; edges?: EdgeBindings; decals?: DecalBindings }
const geometryCache = new WeakMap<readonly StudioPart[], { key: string; maps: GeometryMaps }>();

export function materialBakeChannels(assignments: readonly MaterialAssignment[], utility: boolean | undefined) {
  const presets = assignments.map(assignment => getPreset(assignment.preset));
  const output: Array<typeof shaderChannels[number]> = [...channels];
  if (presets.some(({ profile }) => profile && (profile.cutout || profile.opacity < 1))) output.push('Opacity');
  if (presets.some(({ profile }) => profile && profile.transmission > 0)) output.push('Transmission');
  if (presets.some(({ profile }) => profile?.emission)) output.push('Emission');
  if (utility) {
    output.push('Height');
    if (presets.some(({ layout }) => !!layout)) output.push('Element ID');
  }
  return output;
}

function occupiedTiles(targets: readonly BakeTarget[], zoom: number, count: number) {
  const occupied = new Uint8Array(count * count);
  const tile = (value: number) => Math.min(count - 1, Math.floor(value * zoom));
  for (const { part: { geometry: { indices, uv } } } of targets) for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i] * 2, b = indices[i + 1] * 2, c = indices[i + 2] * 2;
    const x0 = tile(Math.min(uv![a], uv![b], uv![c])), x1 = tile(Math.max(uv![a], uv![b], uv![c]));
    const y0 = tile(Math.min(uv![a + 1], uv![b + 1], uv![c + 1])), y1 = tile(Math.max(uv![a + 1], uv![b + 1], uv![c + 1]));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) occupied[y * count + x] = 1;
  }
  return [...occupied.keys()].filter(i => occupied[i]).map(i => [i % count, Math.floor(i / count)] as const);
}

export async function prepareBakeUv(parts: readonly StudioPart[], signal: AbortSignal) {
  const report = await studioJob('validate', { parts: parts.map(({ name, scale, geometry: { uv, indices, positions } }) =>
    ({ name, scale, geometry: { uv, indices, positions } })) }, signal);
  if ('error' in report) throw new BakeUvError(report.error);
  return report.uv;
}

export async function bakeTextures(renderer: WebGLRenderer, targets: readonly BakeTarget[], parts: readonly StudioPart[], options: BakeOptions,
  signal: AbortSignal, progress: (done: number, stage?: string) => void, preparedUv?: BakeResult['uv']): Promise<BakeResult> {
  const { size, padding, samples, geometry } = options;
  const uv = preparedUv ?? await prepareBakeUv(targets.map(({ part }) => part), signal);
  const camera = new Camera(), scene = new Scene();
  const materials = targets.map(({ part, geometry, assignment, edges, decals }) => {
    const projection = projectionGeometry(part.projectionPositions ?? part.geometry.positions);
    const material = createBakeMaterial(assignment, projection.plane, projection.size, edges, decals);
    const mesh = new Mesh(geometry, material);
    mesh.frustumCulled = false;
    scene.add(mesh);
    return material;
  });
  // A bounded tile keeps 4K bakes from allocating an 8K supersampled framebuffer.
  const tileSize = Math.min(1024, size), zoom = size / tileSize, tileCount = Math.ceil(zoom);
  const tiles = occupiedTiles(targets, zoom, tileCount);
  const rasterSize = samples === 4 ? 2 * tileSize : tileSize;
  const raster = new WebGLRenderTarget(rasterSize, rasterSize, { depthBuffer: false });
  const resolved = samples === 4 ? new WebGLRenderTarget(tileSize, tileSize, { depthBuffer: false }) : undefined;
  const resolver = resolved && createBakeResolve(raster.texture);
  const tilePixels = tileCount > 1 ? new Uint8Array(tileSize * tileSize * 4) : undefined;
  for (const material of materials) material.uniforms.studioUvZoom.value = zoom;
  const maps = new Map<BakeChannel, Uint8Array<ArrayBuffer>>();
  const output = materialBakeChannels(targets.map(target => target.assignment), options.utility);
  try {
    for (const [index, channel] of output.entries()) {
      signal.throwIfAborted();
      const shaderChannel = shaderChannels.indexOf(channel);
      for (const material of materials) material.uniforms.studioChannel.value = shaderChannel;
      const pixels = new Uint8Array(size * size * 4);
      for (const [i, [x, y]] of tiles.entries()) {
        signal.throwIfAborted();
        for (const material of materials) material.uniforms.studioUvOffset.value.set(-x, -y);
        const previous = renderer.getRenderTarget();
        const color = renderer.getClearColor(new Color()), alpha = renderer.getClearAlpha();
        try {
          renderer.setRenderTarget(raster);
          renderer.setClearColor(0, 0);
          renderer.clear();
          renderer.render(scene, camera);
          if (resolved && resolver) resolver.draw(renderer, resolved, shaderChannel);
        } finally {
          renderer.setRenderTarget(previous);
          renderer.setClearColor(color, alpha);
        }
        await renderer.readRenderTargetPixelsAsync(resolved ?? raster, 0, 0, tileSize, tileSize, tilePixels ?? pixels);
        signal.throwIfAborted();
        if (tilePixels) {
          const stride = tileSize * 4;
          const columns = Math.min(tileSize, size - x * tileSize), rows = Math.min(tileSize, size - y * tileSize);
          for (let row = 0; row < rows; row++) {
            pixels.set(tilePixels.subarray(row * stride, row * stride + columns * 4), ((y * tileSize + row) * size + x * tileSize) * 4);
          }
          progress(index + (i + 1) / tiles.length, `Baking ${channel.toLowerCase()} · tile ${i + 1} of ${tiles.length}…`);
        }
      }
      if (!index && !pixels.some((value, i) => i % 4 === 3 && value > 0)) throw new Error('No UV texels were covered at this resolution.');
      const padded = padding ? await studioJob('pad', { pixels, size, padding }, signal, [pixels.buffer]) : pixels;
      maps.set(channel, padded);
      progress(index + 1);
    }
  } finally {
    resolver?.dispose();
    resolved?.dispose();
    raster.dispose();
    for (const material of materials) material.dispose();
  }
  const ids = targets.map(({ part }) => part.id);
  if (geometry) {
    const settings = { size, padding, ...geometry };
    const key = JSON.stringify([ids, settings]);
    const saved = geometryCache.get(parts);
    const report = (ratio: number) => progress(output.length + ratio * 2, 'Baking ambient occlusion and curvature…');
    report(0);
    const result = saved?.key === key ? saved.maps : await studioJob('geometry', { parts, targets: ids, options: settings }, signal, [], report);
    signal.throwIfAborted();
    geometryCache.set(parts, { key, maps: result });
    maps.set('Ambient occlusion', result.ao);
    maps.set('Curvature', result.curvature);
    report(1);
  }
  return { size, parts: new Set(ids), maps, uv };
}

export function paintBakeCanvas(canvas: HTMLCanvasElement, pixels: Uint8Array, size: number) {
  canvas.width = canvas.height = size;
  const context = canvas.getContext('2d')!;
  const image = context.createImageData(size, size);
  const stride = 4 * size;
  for (let row = 0; row < size; row++) image.data.set(pixels.subarray(row * stride, (row + 1) * stride), (size - 1 - row) * stride);
  context.putImageData(image, 0, 0);
}
