import type { ConstructionGraph } from '../core/model.ts';

export type MeshFormat = 'fbx' | 'glb' | 'obj' | 'ply';

export async function exportMesh(graph: ConstructionGraph, name: string, format: MeshFormat): Promise<Blob> {
  switch (format) {
    case 'fbx': {
      const { exportFbx } = await import('./fbx-export.ts');
      return new Blob([exportFbx(graph, name)], { type: 'application/octet-stream' });
    }
    case 'glb': {
      const { exportGlb } = await import('./glb-export.ts');
      return new Blob([await exportGlb(graph, name)], { type: 'model/gltf-binary' });
    }
    case 'obj': {
      const { exportObj } = await import('./polygon-export.ts');
      return new Blob([exportObj(graph)], { type: 'text/plain' });
    }
    case 'ply': {
      const { exportPly } = await import('./polygon-export.ts');
      return new Blob([exportPly(graph)], { type: 'application/octet-stream' });
    }
  }
}
