import { inspectSolids } from './check-mesh.ts';
import type { ConstructionGraph, Id } from './model.ts';
import { inspectSpatialMesh } from './spatial-checks.ts';
import type { SurfaceMesh } from './surfaces.ts';
import { documentUvAtlas, inspectUv } from './uv.ts';

export interface MeshCheckOptions {
  solid?: boolean;
  monolithic?: Parameters<typeof inspectSpatialMesh>[2];
  internal?: boolean;
  uv?: boolean;
}

export function runMeshChecks(graph: ConstructionGraph, meshes: ReadonlyMap<Id, SurfaceMesh>, options: MeshCheckOptions) {
  const targets = options.monolithic ?? [];
  const spatial = targets.length || options.internal ? inspectSpatialMesh(graph, meshes, targets, !!options.internal) : {};
  return {
    ...spatial,
    parts: options.solid ? inspectSolids(graph, meshes) : undefined,
    uv: options.uv ? inspectUv(meshes, documentUvAtlas(graph, meshes)) : undefined,
  };
}

export function uvCheckPassed(report: ReturnType<typeof inspectUv>) {
  return !report.packingError && !report.degenerate.length && !report.outside.length && !report.overlapPairs;
}
