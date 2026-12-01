import { BufferGeometry, Float32BufferAttribute, Group, Mesh, MeshStandardMaterial } from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import type { ConstructionGraph } from '../core/model.ts';
import { unwrapUv } from '../core/uv.ts';
import { sub } from '../core/vector.ts';
import { createSurfaceGeometry } from '../view/surface-geometry.ts';
import { exportSurfaces, meshComponents } from './mesh-data.ts';

export async function exportGlb(graph: ConstructionGraph, name: string, weld = false): Promise<ArrayBuffer> {
  const patches = exportSurfaces(graph);
  const atlas = graph.uv ? unwrapUv(graph, patches) : undefined;
  const output = new Group();
  output.name = name;
  const material = new MeshStandardMaterial({ color: 0x8b919a, roughness: 0.72, metalness: 0 });
  const meshes = weld ? meshComponents(graph, patches).map(({ mesh: data, id, origin }) => {
    const positions: number[] = [], uvs: number[] = [], indices: number[] = [];
    const seen = new Map<string, number>();
    for (const { surface, quad, local } of data.faces) {
      const corners = quad.map((vertex, i) => {
        const uv = atlas?.uv.get(surface)?.[local[i]];
        // GLB uses one index for position, normal, and UV, so UV cuts require an index split.
        const key = uv ? `${vertex}:${uv.map(Math.fround).join(',')}` : String(vertex);
        const previous = seen.get(key);
        if (previous !== undefined) return previous;
        const index = positions.length / 3;
        positions.push(...sub(data.positions[vertex], origin));
        if (uv) uvs.push(...uv);
        seen.set(key, index);
        return index;
      });
      const [a, b, c, d] = corners;
      indices.push(a, b, c, a, c, d);
    }
    const geometry = new BufferGeometry().setAttribute('position', new Float32BufferAttribute(positions, 3)).setIndex(indices);
    if (atlas) geometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
    geometry.computeVertexNormals();
    const mesh = new Mesh(geometry, material);
    mesh.position.fromArray(origin);
    mesh.name = `Shell ${id.slice(1)}`;
    output.add(mesh);
    return mesh;
  }) : [...patches].map(([id, patch]) => {
    const geometry = createSurfaceGeometry(patch);
    if (atlas) geometry.setAttribute('uv', new Float32BufferAttribute(atlas.uv.get(id)!.flat(), 2));
    const mesh = new Mesh(geometry, material);
    mesh.position.fromArray(patch.origin);
    mesh.name = `Surface ${id.slice(1)}`;
    output.add(mesh);
    return mesh;
  });
  try {
    const result = await new GLTFExporter().parseAsync(output, { binary: true });
    if (!(result instanceof ArrayBuffer)) throw new Error('The exporter did not produce a binary GLB.');
    return result;
  } finally {
    for (const mesh of meshes) mesh.geometry.dispose();
    material.dispose();
  }
}
