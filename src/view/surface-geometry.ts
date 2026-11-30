import { BufferGeometry, Float32BufferAttribute } from 'three';
import type { SurfaceMesh } from '../core/surfaces.ts';
import { sub } from '../core/vector.ts';

export function createSurfaceGeometry(mesh: SurfaceMesh): BufferGeometry {
  const geometry = new BufferGeometry()
    .setAttribute('position', new Float32BufferAttribute(mesh.vertices.flatMap(point => sub(point, mesh.origin)), 3))
    .setIndex(mesh.quads.flatMap(([a, b, c, d]) => [a, b, c, a, c, d]));
  geometry.computeVertexNormals();
  return geometry;
}
