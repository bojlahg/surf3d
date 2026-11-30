import { BufferGeometry, Float32BufferAttribute } from 'three';
import type { SurfaceMesh } from '../core/surfaces.ts';

export function createSurfaceGeometry(mesh: SurfaceMesh): BufferGeometry {
  const geometry = new BufferGeometry()
    .setAttribute('position', new Float32BufferAttribute(mesh.vertices.flat(), 3))
    .setIndex(mesh.quads.flatMap(([a, b, c, d]) => [a, b, c, a, c, d]));
  geometry.computeVertexNormals();
  return geometry;
}
