import { runMeshChecks } from '../core/mesh-diagnostics.ts';

export type MeshCheckRequest = Parameters<typeof runMeshChecks>;
export type MeshCheckResponse = { report: ReturnType<typeof runMeshChecks> } | { error: string };

self.addEventListener('message', (event: MessageEvent<MeshCheckRequest>) => {
  let response: MeshCheckResponse;
  try { response = { report: runMeshChecks(...event.data) }; }
  catch (error) { response = { error: error instanceof Error ? error.message : String(error) }; }
  self.postMessage(response);
});
