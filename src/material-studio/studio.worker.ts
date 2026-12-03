import { dilateBakePixels, measureBakeUv, validateBakeUv } from './bake-data.ts';
import type { BakeUvGeometry } from './bake-data.ts';
import { bakeGeometryMaps } from './geometry-bake.ts';
import type { GeometryBakeOptions, GeometryMaps } from './geometry-bake.ts';
import { buildEdgeField } from './edge-fields.ts';
import type { EdgeField } from './edge-fields.ts';
import type { PartGeometry, StudioModel, StudioPart } from './model.ts';
import { loadSurferModel } from './surfer-model.ts';

export interface StudioJobs {
  load: { request: { text: string }; result: StudioModel };
  validate: { request: { parts: readonly BakeUvGeometry[] }; result: ReturnType<typeof measureBakeUv> };
  pad: { request: { pixels: Uint8Array<ArrayBuffer>; size: number; padding: number }; result: Uint8Array<ArrayBuffer> };
  geometry: { request: { parts: readonly StudioPart[]; targets: readonly string[]; options: GeometryBakeOptions }; result: GeometryMaps };
  edges: { request: { geometry: PartGeometry }; result: EdgeField };
}
type Request = { [K in keyof StudioJobs]: { kind: K } & StudioJobs[K]['request'] }[keyof StudioJobs];

self.addEventListener('message', ({ data }: MessageEvent<Request>) => {
  try {
    if (data.kind === 'load') {
      const model = loadSurferModel(data.text);
      const buffers = new Set<ArrayBuffer>();
      for (const { geometry } of model.parts) {
        for (const array of [geometry.positions, geometry.indices, geometry.uv]) if (array) buffers.add(array.buffer as ArrayBuffer);
      }
      self.postMessage({ result: model }, { transfer: [...buffers] });
    } else if (data.kind === 'validate') {
      validateBakeUv(data.parts);
      self.postMessage({ result: measureBakeUv(data.parts) });
    } else if (data.kind === 'geometry') {
      const result = bakeGeometryMaps(data.parts, data.targets, data.options, progress => self.postMessage({ progress }));
      self.postMessage({ result }, { transfer: [result.ao.buffer, result.curvature.buffer] });
    } else if (data.kind === 'edges') {
      const result = buildEdgeField(data.geometry);
      self.postMessage({ result }, { transfer: [result.values.buffer] });
    } else {
      const { pixels, size, padding } = data;
      dilateBakePixels(pixels, size, padding);
      self.postMessage({ result: pixels }, { transfer: [pixels.buffer] });
    }
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : String(error) });
  }
});
