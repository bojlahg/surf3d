import { Camera, Color, Mesh, Scene, WebGLRenderTarget } from 'three';
import type { BufferGeometry, WebGLRenderer } from 'three';
import { studioJob } from './jobs.ts';
import { channels, createBakeMaterial } from './material-shader.ts';
import type { BakeChannel } from './material-shader.ts';
import type { MaterialAssignment, StudioPart } from './model.ts';

export interface BakeResult {
  readonly size: number;
  readonly parts: ReadonlySet<string>;
  readonly maps: ReadonlyMap<BakeChannel, Uint8Array<ArrayBuffer>>;
}

interface BakeTarget { part: StudioPart; geometry: BufferGeometry; assignment: MaterialAssignment }

export async function bakeTextures(renderer: WebGLRenderer, targets: readonly BakeTarget[], size: number, padding: number,
  signal: AbortSignal, progress: (done: number) => void): Promise<BakeResult> {
  await studioJob('validate', { parts: targets.map(({ part: { name, geometry } }) => ({ name, geometry: { uv: geometry.uv, indices: geometry.indices } })) }, signal);
  const camera = new Camera(), scene = new Scene();
  const materials = targets.map(({ geometry, assignment }) => {
    const material = createBakeMaterial(assignment);
    const mesh = new Mesh(geometry, material);
    mesh.frustumCulled = false;
    scene.add(mesh);
    return material;
  });
  const target = new WebGLRenderTarget(size, size, { depthBuffer: false });
  const maps = new Map<BakeChannel, Uint8Array<ArrayBuffer>>();
  try {
    for (const [index, channel] of channels.entries()) {
      signal.throwIfAborted();
      for (const material of materials) material.uniforms.studioChannel.value = index;
      const previous = renderer.getRenderTarget();
      const color = renderer.getClearColor(new Color()), alpha = renderer.getClearAlpha();
      try {
        renderer.setRenderTarget(target);
        renderer.setClearColor(0, 0);
        renderer.clear();
        renderer.render(scene, camera);
      } finally {
        renderer.setRenderTarget(previous);
        renderer.setClearColor(color, alpha);
      }
      const pixels = new Uint8Array(size * size * 4);
      await renderer.readRenderTargetPixelsAsync(target, 0, 0, size, size, pixels);
      signal.throwIfAborted();
      if (!index && !pixels.some((value, i) => i % 4 === 3 && value > 0)) throw new Error('No UV texels were covered at this resolution.');
      const padded = padding ? await studioJob('pad', { pixels, size, padding }, signal, [pixels.buffer]) : pixels;
      maps.set(channel, padded);
      progress(index + 1);
    }
    return { size, parts: new Set(targets.map(target => target.part.id)), maps };
  } finally {
    target.dispose();
    for (const material of materials) material.dispose();
  }
}

export function paintBakeCanvas(canvas: HTMLCanvasElement, pixels: Uint8Array, size: number) {
  canvas.width = canvas.height = size;
  const context = canvas.getContext('2d')!;
  const image = context.createImageData(size, size);
  const stride = 4 * size;
  for (let row = 0; row < size; row++) image.data.set(pixels.subarray(row * stride, (row + 1) * stride), (size - 1 - row) * stride);
  context.putImageData(image, 0, 0);
}
