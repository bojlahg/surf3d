import type { ConstructionGraph } from '../core/model.ts';
import { BinaryWriter } from './binary-writer.ts';
import { assembleMesh } from '../core/assembled-mesh.ts';
import { unwrapUv } from '../core/uv.ts';
import { exportSurfaces, meshComponents, vertexNormals } from './mesh-data.ts';

export function exportObj(graph: ConstructionGraph, weld = false): string {
  const patches = exportSurfaces(graph);
  const assembled = weld ? assembleMesh(graph, patches) : undefined;
  const atlas = graph.uv ? unwrapUv(graph, patches) : undefined;
  const lines = ['# Surfer3D', '# Y-up, meters'];
  if (assembled) for (const position of assembled.positions) lines.push(`v ${position.join(' ')}`);
  let offset = 1;
  for (const [id, mesh] of patches) {
    lines.push(`${weld ? 'g' : 'o'} Surface_${id.slice(1)}`);
    if (!assembled) for (const position of mesh.vertices) lines.push(`v ${position.join(' ')}`);
    for (const normal of vertexNormals(mesh)) lines.push(`vn ${normal.join(' ')}`);
    if (atlas) for (const point of atlas.uv.get(id)!) lines.push(`vt ${point.join(' ')}`);
    const indices = assembled?.indices.get(id);
    for (const quad of mesh.quads) {
      lines.push(`f ${quad.map(i => {
        const attribute = offset + i;
        const position = indices ? indices[i] + 1 : attribute;
        return `${position}/${atlas ? attribute : ''}/${attribute}`;
      }).join(' ')}`);
    }
    offset += mesh.vertices.length;
  }
  return `${lines.join('\n')}\n`;
}

export function exportPly(graph: ConstructionGraph, weld = false): ArrayBuffer {
  const raw = exportSurfaces(graph);
  const patches = weld ? meshComponents(graph, raw).map(({ mesh, id }) => ({ vertices: mesh.positions, quads: mesh.faces.map(face => face.quad), normal: raw.get(id)!.normal })) : [...raw.values()];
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
