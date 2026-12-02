import type { Id } from '../core/model.ts';
import type { inspectUv } from '../core/uv.ts';

export function appendFinding(list: HTMLElement, label: string, select?: () => void, detail?: string) {
  const row = document.createElement('li');
  if (!select) row.textContent = label;
  else {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    if (detail) button.title = detail;
    button.addEventListener('click', select);
    row.append(button);
  }
  list.append(row);
}

export function appendUvFindings(list: HTMLElement, report: ReturnType<typeof inspectUv>, select: (ids: readonly Id[]) => void) {
  function finding(label: string, ids: readonly Id[]) {
    appendFinding(list, label, ids.length ? () => select(ids) : undefined, ids.join(', '));
  }
  if (report.packingError) finding(report.packingError, []);
  if (report.overlapPairs) finding(`${report.overlapPairs} overlapping triangle pairs`, report.overlapped);
  if (report.degenerate.length) finding('Degenerate UV triangles', report.degenerate);
  if (report.outside.length) finding('UVs outside the atlas', report.outside);
  if (report.fallbackPatches?.length) finding(`${report.fallbackPatches.length} patches use fallback UVs`, report.fallbackPatches);
  if (report.staleEdits) finding(`${report.staleEdits} edited UV islands no longer match the geometry`, []);
}
