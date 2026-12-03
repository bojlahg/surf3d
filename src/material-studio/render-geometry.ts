import { BufferAttribute, BufferGeometry, DataTexture, FloatType } from 'three';
import type { EdgeField } from './edge-fields.ts';
import type { PartGeometry, StudioPart } from './model.ts';

export function createPartGeometry(source: PartGeometry) {
  const geometry = new BufferGeometry().setAttribute('position', new BufferAttribute(source.positions, 3))
    .setIndex(new BufferAttribute(source.indices, 1));
  if (source.normals) geometry.setAttribute('normal', new BufferAttribute(source.normals, 3));
  else geometry.computeVertexNormals();
  if (source.uv) geometry.setAttribute('uv', new BufferAttribute(source.uv, 2));
  return geometry;
}

export function indexSurfaceFaces(geometry: BufferGeometry, part: StudioPart) {
  const expanded = geometry.index ? geometry.toNonIndexed() : geometry.clone();
  const count = expanded.getAttribute('position').count;
  // A triangle carries both the stable source face ID and its index inside this assignment.
  const faces = Float32Array.from({ length: count }, (_, i) => Math.floor(i / 3));
  const originals = part.sourceFaces ? faces.map(face => part.sourceFaces![face]) : faces;
  expanded.setAttribute('faceIndex', new BufferAttribute(originals, 1));
  expanded.setAttribute('decalFaceIndex', new BufferAttribute(faces, 1));
  return expanded;
}

export function uploadEdgeField(field: EdgeField) {
  const texture = new DataTexture(field.values, field.width, field.height, undefined, FloatType);
  texture.needsUpdate = true;
  return texture;
}
