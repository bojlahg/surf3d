import { emptyGraph } from '../project/document.ts';
import type { createDocument } from '../project/document.ts';
import { parseProject, projectExtension, serializeProject } from '../project/file.ts';
import type { ProjectFile } from '../project/file.ts';
import type { Unit } from '../core/model.ts';
import type { MeshFormat } from '../io/mesh-export.ts';
import type { createEditorDialogs } from './dialogs.ts';

function download(data: Blob, filename: string) {
  const url = URL.createObjectURL(data);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function filename(name: string, extension: string) {
  const stem = name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/, '').trim() || 'Untitled';
  return `${stem}.${extension}`;
}

function newProjectId(): string {
  const crypto = globalThis.crypto;
  return crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint8Array(16)), value => value.toString(16).padStart(2, '0')).join('');
}

export function createProjectActions(
  model: ReturnType<typeof createDocument>,
  dialogs: ReturnType<typeof createEditorDialogs>,
  units: () => Unit,
  resetWorkspace: (projectUnits: Unit) => void,
  notify: (message: string, error?: boolean) => void,
) {
  const newButton = document.querySelector<HTMLButtonElement>('#project-new')!;
  const openButton = document.querySelector<HTMLButtonElement>('#project-open')!;
  const exportButton = document.querySelector<HTMLButtonElement>('#project-export')!;
  const formatSelect = document.querySelector<HTMLSelectElement>('#mesh-format')!;
  const fileInput = document.querySelector<HTMLInputElement>('#project-file')!;
  const nameOutput = document.querySelector<HTMLOutputElement>('#project-name')!;
  const marker = document.querySelector<HTMLElement>('#project-unsaved')!;
  let projectId = newProjectId();
  let name = 'Untitled';
  let cleanGraph = model.graph;
  let cleanUnits = units();
  let opening = false;
  let exporting = false;

  const dirty = () => model.graph !== cleanGraph || units() !== cleanUnits;
  const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);

  function warnBeforeUnload(event: BeforeUnloadEvent) {
    event.preventDefault();
    event.returnValue = '';
  }

  function refresh() {
    nameOutput.value = name;
    nameOutput.title = name;
    marker.hidden = !dirty();
    if (marker.hidden) window.removeEventListener('beforeunload', warnBeforeUnload);
    else window.addEventListener('beforeunload', warnBeforeUnload);
    newButton.disabled = openButton.disabled = opening;
    exportButton.disabled = exporting || model.graph.surfaces.size === 0;
    formatSelect.disabled = exporting;
  }

  function snapshot(): ProjectFile {
    return { projectId, name, units: units(), graph: model.graph, nextIds: model.nextIds };
  }

  function confirmReplace() {
    return !dirty() || dialogs.confirm({
      title: 'Discard unsaved changes?',
      message: `Changes to “${name}” will be lost.`,
      accept: 'Discard', danger: true,
    });
  }

  function install(project: ProjectFile) {
    model.replace(project.graph, project.nextIds);
    name = project.name;
    projectId = project.projectId;
    cleanGraph = model.graph;
    cleanUnits = project.units;
    resetWorkspace(project.units);
    refresh();
  }

  const projectName = (value: string) => value.trim().replace(/\.(s3d|surfer3d)$/i, '').trim();

  async function save(saveAs = false) {
    const proposed = saveAs ? await dialogs.askText({
      title: 'Save project as',
      label: 'Project name',
      value: name,
      accept: 'Save',
      validate: value => projectName(value) ? undefined : 'Enter a project name.',
    }) : name;
    if (proposed === null) return;
    const nextName = projectName(proposed);
    if (!nextName) {
      notify('Enter a project name.', true);
      return;
    }
    const project = { ...snapshot(), name: nextName };
    try {
      const target = filename(nextName, projectExtension);
      download(new Blob([serializeProject(project)], { type: 'application/json' }), target);
      name = nextName;
      cleanGraph = project.graph;
      cleanUnits = project.units;
      refresh();
      notify(`Saved ${target}.`);
    } catch (error) { notify(`Save failed. ${errorText(error)}`, true); }
  }

  newButton.addEventListener('click', async () => {
    if (opening || !(await confirmReplace())) return;
    install({
      projectId: newProjectId(), name: 'Untitled', units: 'm', graph: emptyGraph(),
      nextIds: { vertex: 1, edge: 1, surface: 1 },
    });
    notify('New project.');
  });
  openButton.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file || opening) return;
    opening = true;
    refresh();
    try {
      const project = parseProject(await file.text());
      if (!(await confirmReplace())) return;
      install(project);
      notify(`Opened ${file.name}.`);
    } catch (error) { notify(`Open failed. ${errorText(error)}`, true); }
    finally {
      opening = false;
      refresh();
    }
  });
  document.getElementById('project-save')!.addEventListener('click', () => save());
  document.getElementById('project-save-as')!.addEventListener('click', () => save(true));
  exportButton.addEventListener('click', async () => {
    if (exporting) return;
    const project = snapshot();
    const format = formatSelect.value as MeshFormat;
    exporting = true;
    refresh();
    try {
      const { exportMesh } = await import('../io/mesh-export.ts');
      const data = await exportMesh(project.graph, project.name, format);
      const target = filename(project.name, format);
      download(data, target);
      notify(`Exported ${target}.`);
    } catch (error) { notify(`${format.toUpperCase()} export failed. ${errorText(error)}`, true); }
    finally {
      exporting = false;
      refresh();
    }
  });

  return { refresh };
}
