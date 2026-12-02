import { uvCheckPassed } from '../core/mesh-diagnostics.ts';
import type { MeshCheckOptions } from '../core/mesh-diagnostics.ts';
import type { ConstructionGraph, Id } from '../core/model.ts';
import { sceneParts } from '../core/objects.ts';
import { appendFinding, appendUvFindings } from './diagnostic-list.ts';
import type { MeshCheckRequest, MeshCheckResponse } from './mesh-checks.worker.ts';

export interface FindingTarget {
  ids: readonly Id[];
  instance?: Id;
  internal?: boolean;
}

type Check = 'solid' | 'monolithic' | 'internal' | 'uv';

export function createMeshDiagnostics(meshes: () => MeshCheckRequest[1], select: (target: FindingTarget) => void) {
  const diagnostic = document.querySelector<HTMLDetailsElement>('#mesh-diagnostics')!;
  const check = diagnostic.querySelector<HTMLSelectElement>('#mesh-check-type')!;
  const scope = diagnostic.querySelector<HTMLSelectElement>('#mesh-check-scope')!;
  const run = diagnostic.querySelector<HTMLButtonElement>('#check-mesh')!;
  const status = diagnostic.querySelector<HTMLElement>('#mesh-report')!;
  const results = diagnostic.querySelector<HTMLElement>('#mesh-results')!;
  let graph: ConstructionGraph;
  let selection: ReadonlySet<Id> = new Set();
  let active: Worker | undefined;

  function updateControls() {
    run.disabled = check.disabled = !!active;
    scope.disabled = !!active || check.value === 'uv';
    run.textContent = check.value === 'all' ? 'Run all checks' : 'Run check';
    diagnostic.setAttribute('aria-busy', String(!!active));
  }

  function stop() {
    active?.terminate();
    active = undefined;
    updateControls();
  }

  function section(title: string, summary: string, failed: boolean) {
    const block = document.createElement('section');
    block.className = 'mesh-check-result';
    const heading = document.createElement('h3'), message = document.createElement('p');
    heading.textContent = title;
    message.textContent = summary;
    message.classList.toggle('error', failed);
    const rows = document.createElement('ul');
    rows.className = 'entity-list';
    block.append(heading, message, rows);
    results.append(block);
    return rows;
  }

  function showReport(report: Extract<MeshCheckResponse, { report: unknown }>['report'], objects?: ReadonlySet<Id>) {
    if (report.parts) {
      const parts = report.parts.filter(part => objects ? objects.has(part.id) : part.quads > 0);
      const count = parts.filter(part => part.solid).length;
      const rows = section('Solid', parts.length ? `${count} of ${parts.length} objects are solid.` : 'No surfaced objects in scope.',
        !parts.length || count !== parts.length);
      for (const part of parts) for (const issue of part.issues) {
        const instance = graph.instances?.has(part.id) ? part.id : undefined;
        const ids = issue.entities;
        const reveal = instance || ids.length ? () => select({ ids, instance }) : undefined;
        appendFinding(rows, `${part.name} · ${issue.message}`, reveal, ids.join(', '));
      }
    }
    if (report.monolithic?.length) {
      const check = report.monolithic[0];
      const text = check.ok ? 'One closed, connected shell.' : check.issue === 'NO_SURFACES' ? 'No surfaces in scope.' :
        check.issue === 'MULTIPLE_SHELLS' ? `${check.componentCount} separate shells.` : 'The shell is open or invalid.';
      const rows = section('Monolithic', text, !check.ok);
      if (!check.ok) for (const shell of check.components) {
        const focus = () => select({ ids: [shell.surface], instance: shell.source ? shell.object : undefined });
        const format = (point: readonly number[]) => point.map(value => String(Number(value.toPrecision(7)))).join(', ');
        appendFinding(rows, `${shell.name} · ${shell.object}/${shell.surface} · ${shell.solid ? 'Closed' : 'Open or invalid'}`, focus,
          `Bounds (m) · (${format(shell.bounds.min)}) to (${format(shell.bounds.max)})`);
      }
    }
    if (report.internalSurfaces) {
      const findings = objects ? report.internalSurfaces.filter(hit => objects.has(hit.object)) : report.internalSurfaces;
      const summary = findings.length === 1 ? '1 candidate.' : `${findings.length} candidates.`;
      const rows = section('Internal surfaces', findings.length ? summary : 'No fully enclosed patches found.', false);
      for (const hit of findings) {
        appendFinding(rows, `${hit.object}/${hit.surface} · ${hit.name}`, () =>
          select({ ids: [hit.surface], instance: hit.source ? hit.object : undefined, internal: true }),
        `Inside ${hit.enclosedBy.name} (${hit.enclosedBy.object}/${hit.enclosedBy.surface})`);
      }
    }
    if (report.uv) {
      const passed = uvCheckPassed(report.uv);
      const rows = section('Project UV', `${passed ? 'Passed' : 'Issues found'} · ${report.uv.islands} islands · ${report.uv.maxStretch.toFixed(2)}× maximum stretch`, !passed);
      appendUvFindings(rows, report.uv, ids => select({ ids }));
    }
  }

  run.addEventListener('click', () => {
    if (active) return;
    const includes = (name: Check) => check.value === 'all' || check.value === name;
    const objects = scope.value === 'selection' && selection.size ? sceneParts(graph, selection) : undefined;
    const selector = objects ? 'Selection' : 'Whole scene';
    const options: MeshCheckOptions = { solid: includes('solid'), uv: includes('uv'), internal: includes('internal'),
      monolithic: includes('monolithic') ? [{ selector, objects }] : undefined };
    results.replaceChildren();
    status.hidden = false;
    status.classList.remove('error');
    status.textContent = 'Running checks…';
    function fail(message: string) {
      stop();
      status.classList.add('error');
      status.textContent = message;
    }
    try {
      const worker = new Worker(new URL('./mesh-checks.worker.ts', import.meta.url), { type: 'module' });
      active = worker;
      updateControls();
      worker.onmessage = ({ data }: MessageEvent<MeshCheckResponse>) => {
        if (active !== worker) return;
        if ('error' in data) { fail(data.error); return; }
        stop();
        status.textContent = options.solid || options.monolithic || options.internal ? selector : 'Whole project';
        showReport(data.report, objects);
      };
      worker.onerror = event => {
        if (active !== worker) return;
        event.preventDefault();
        fail(event.message || 'Could not run mesh checks.');
      };
      worker.onmessageerror = () => {
        if (active === worker) fail('Could not read the mesh check results.');
      };
      // Appearance metadata is outside the diagnostics and can embed images.
      const { objectMaterials: _materials, ...geometry } = graph;
      worker.postMessage([geometry, meshes(), options] satisfies MeshCheckRequest);
    } catch (error) {
      fail(error instanceof Error ? error.message : 'Could not run mesh checks.');
    }
  });
  check.addEventListener('change', updateControls);

  return {
    refresh(next: ConstructionGraph, roots: ReadonlySet<Id>) {
      if (graph !== next) {
        stop();
        status.hidden = true;
        results.replaceChildren();
      }
      graph = next;
      selection = roots;
      diagnostic.hidden = !next.vertices.size;
    },
  };
}
