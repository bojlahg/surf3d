import { BakeUvError, dilateBakePixels, measureBakeUv, validateBakeUv } from './bake-data.ts';
import type { BakeUvGeometry, BakeUvValidation } from './bake-data.ts';
import { bakeGeometryMaps } from './geometry-bake.ts';
import type { GeometryBakeOptions, GeometryMaps } from './geometry-bake.ts';
import { buildEdgeField } from './edge-fields.ts';
import type { EdgeField } from './edge-fields.ts';
import type { PartGeometry, StudioModel, StudioPart } from './model.ts';
import { loadSurferModel } from './surfer-model.ts';
import { unwrapStudioModel } from './unwrap.ts';
import type { AutoUvSettings } from './unwrap.ts';

export interface StudioJobs {
  load: { request: { text: string }; result: StudioModel };
  validate: { request: { parts: readonly BakeUvGeometry[] }; result: BakeUvValidation };
  pad: { request: { pixels: Uint8Array<ArrayBuffer>; size: number; padding: number }; result: Uint8Array<ArrayBuffer> };
  geometry: { request: { parts: readonly StudioPart[]; targets: readonly string[]; options: GeometryBakeOptions }; result: GeometryMaps };
  edges: { request: { geometry: PartGeometry }; result: EdgeField };
  unwrap: { request: { model: StudioModel; settings: AutoUvSettings }; result: StudioModel };
}
type Request = { [K in keyof StudioJobs]: { kind: K } & StudioJobs[K]['request'] }[keyof StudioJobs];

function sendModel(model: StudioModel) {
  const buffers = new Set<ArrayBuffer>();
  for (const { geometry, projectionPositions } of model.parts) {
    for (const array of [geometry.positions, geometry.indices, geometry.uv, geometry.normals, projectionPositions]) {
      if (array?.buffer instanceof ArrayBuffer) buffers.add(array.buffer);
    }
  }
  self.postMessage({ result: model }, { transfer: [...buffers] });
}

self.addEventListener('message', ({ data }: MessageEvent<Request>) => {
  try {
    if (data.kind === 'load') {
      sendModel(loadSurferModel(data.text));
    } else if (data.kind === 'validate') {
      try {
        validateBakeUv(data.parts);
        self.postMessage({ result: { uv: measureBakeUv(data.parts) } });
      } catch (error) {
        if (!(error instanceof BakeUvError)) throw error;
        self.postMessage({ result: { error: error.message } });
      }
    } else if (data.kind === 'geometry') {
      const result = bakeGeometryMaps(data.parts, data.targets, data.options, progress => self.postMessage({ progress }));
      self.postMessage({ result }, { transfer: [result.ao.buffer, result.curvature.buffer] });
    } else if (data.kind === 'edges') {
      const result = buildEdgeField(data.geometry);
      self.postMessage({ result }, { transfer: [result.values.buffer] });
    } else if (data.kind === 'unwrap') {
      sendModel(unwrapStudioModel(data.model, data.settings, progress => self.postMessage({ progress })));
    } else {
      const { pixels, size, padding } = data;
      dilateBakePixels(pixels, size, padding);
      self.postMessage({ result: pixels }, { transfer: [pixels.buffer] });
    }
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : String(error) });
  }
});
