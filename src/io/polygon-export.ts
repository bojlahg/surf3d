import type { ConstructionGraph } from '../core/model.ts';
import { BinaryWriter } from './binary-writer.ts';
import { exportSurfaces, vertexNormals } from './mesh-data.ts';

export function exportObj(graph: ConstructionGraph): string {
  const patches = exportSurfaces(graph);
  const lines = ['# Surfer3D', '# Y-up, meters'];
  let offset = 1;
  for (const [id, mesh] of patches) {
    lines.push(`o Surface_${id.slice(1)}`);
    for (const position of mesh.vertices) lines.push(`v ${position.join(' ')}`);
    for (const normal of vertexNormals(mesh)) lines.push(`vn ${normal.join(' ')}`);
    for (const quad of mesh.quads) {
      lines.push(`f ${quad.map(i => `${offset + i}//${offset + i}`).join(' ')}`);
    }
    offset += mesh.vertices.length;
  }
  return `${lines.join('\n')}\n`;
}

export function exportPly(graph: ConstructionGraph): ArrayBuffer {
  const patches = [...exportSurfaces(graph).values()];
  const vertices = patches.reduce((count, mesh) => count + mesh.vertices.length, 0);
  const faces = patches.reduce((count, mesh) => count + mesh.quads.length, 0);
  if (vertices > 0x7fffffff) throw new Error('This mesh exceeds the PLY vertex index range.');
  const header = new TextEncoder().encode([
    'ply', 'format binary_little_endian 1.0', 'comment Surfer3D Y-up meters',
    `element vertex ${vertices}`, 'property double x', 'property double y', 'property double z',
    'property float nx', 'property float ny', 'property float nz',
    `element face ${faces}`, 'property list uchar int vertex_indices', 'end_header', '',
  ].join('\n'));
  const output = new BinaryWriter(header.length + vertices * 36 + faces * 17);
  output.bytes(header);
  for (const mesh of patches) {
    const normals = vertexNormals(mesh);
    for (const [i, point] of mesh.vertices.entries()) {
      for (const coordinate of point) output.f64(coordinate);
      for (const coordinate of normals[i]) output.f32(coordinate);
    }
  }
  let offset = 0;
  for (const mesh of patches) {
    for (const quad of mesh.quads) {
      output.u8(quad.length);
      for (const index of quad) output.i32(offset + index);
    }
    offset += mesh.vertices.length;
  }
  return output.finish();
}
