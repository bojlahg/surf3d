import { Group, Mesh, MeshStandardMaterial } from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { validateGraph } from '../core/graph.ts';
import type { ConstructionGraph } from '../core/model.ts';
import { generateSurfaceMeshes } from '../core/surfaces.ts';
import { createSurfaceGeometry } from '../view/surface-geometry.ts';

export async function exportGlb(graph: ConstructionGraph, name: string): Promise<ArrayBuffer> {
  validateGraph(graph);
  const patches = generateSurfaceMeshes(graph);
  if (!patches.size) throw new Error('Create at least one surface before exporting GLB.');
  const output = new Group();
  output.name = name;
  const material = new MeshStandardMaterial({ color: 0x8b919a, roughness: 0.72, metalness: 0 });
  const meshes = [...patches].map(([id, patch]) => {
    const mesh = new Mesh(createSurfaceGeometry(patch), material);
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
