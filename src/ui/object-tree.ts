import { constructionObjects, invalidObjectParent } from '../core/objects.ts';
import type { ConstructionGraph, Id } from '../core/model.ts';

interface TreeActions {
  select(id: Id, event: MouseEvent): void;
  rename(id: Id, name: string): boolean;
  reparent(id: Id, parent: Id | null): boolean;
  createGroup(): void;
  dissolveGroup(id: Id): void;
}

interface Row {
  item: HTMLLIElement;
  button: HTMLButtonElement;
  branch: HTMLUListElement;
  toggle: HTMLButtonElement;
}

export function createObjectTree(actions: TreeActions) {
  const tree = document.querySelector<HTMLElement>('#object-tree')!;
  const list = tree.querySelector<HTMLUListElement>('#object-list')!;
  const empty = tree.querySelector<HTMLElement>('#empty-scene')!;
  const dissolve = tree.querySelector<HTMLButtonElement>('#dissolve-object-group')!;
  const branchState = new Map<Id, boolean>();
  const rows = new Map<Id, Row>();
  let revision: ConstructionGraph | undefined;
  let selection: ReadonlySet<Id> | undefined;
  let activeGroup: Id | undefined;
  let editing: { id: Id; field: HTMLInputElement } | undefined;
  let dragging: Id | undefined;
  let dropHighlight: HTMLElement | undefined;

  function expand(id: Id, open: boolean) {
    const row = rows.get(id)!;
    branchState.set(id, open);
    row.branch.hidden = !open;
    row.toggle.setAttribute('aria-expanded', String(open));
    row.toggle.textContent = open ? '▾' : '▸';
  }

  function reveal(id: Id) {
    for (let parent = revision?.objectParents?.get(id); parent; parent = revision?.objectParents?.get(parent)) expand(parent, true);
  }

  function finishRename(commit: boolean, refocus: boolean) {
    if (!editing) return;
    const { id, field } = editing;
    editing = undefined;
    field.remove();
    rows.get(id)!.button.hidden = false;
    if (commit) actions.rename(id, field.value);
    if (refocus) rows.get(id)?.button.focus({ preventScroll: true });
  }

  function renameInline(id: Id) {
    if (!revision || !rows.has(id) || editing?.id === id) return;
    finishRename(false, false);
    reveal(id);
    const row = rows.get(id)!;
    const field = document.createElement('input');
    field.className = 'object-rename';
    field.type = 'text';
    field.maxLength = 120;
    field.setAttribute('aria-label', 'Object name');
    field.value = constructionObjects(revision).objects.get(id)!.name;
    row.button.hidden = true;
    row.button.after(field);
    editing = { id, field };
    field.addEventListener('keydown', event => {
      if (event.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'Enter' && !field.value.trim()) {
        field.setCustomValidity('Enter an object name.');
        field.reportValidity();
        return;
      }
      finishRename(event.key === 'Enter', true);
    });
    field.addEventListener('input', () => field.setCustomValidity(''));
    field.addEventListener('blur', () => { if (editing?.field === field) finishRename(false, false); });
    field.focus();
    field.select();
  }

  function rebuild(graph: ConstructionGraph) {
    const focusedId = (document.activeElement as HTMLElement | null)?.dataset.object;
    finishRename(false, false);
    rows.clear();
    const { objects, children } = constructionObjects(graph);
    for (const id of branchState.keys()) if (!objects.has(id)) branchState.delete(id);
    for (const object of objects.values()) {
      const item = document.createElement('li');
      const entry = document.createElement('div');
      entry.className = 'object-row';
      entry.dataset.node = object.id;
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.object = object.id;
      if (object.group) button.dataset.group = '';
      if (object.instance) button.dataset.instance = '';
      button.draggable = true;
      button.title = `${object.name}${object.instance ? ` · Source ${objects.get(object.instance.source)!.name}` : ''} · Double-click or F2 to rename`;
      const label = document.createElement('span');
      label.className = 'object-label';
      label.textContent = object.name;
      button.append(label);
      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.dataset.objectToggle = object.id;
      toggle.setAttribute('aria-label', `Toggle children of ${object.name}`);
      const branch = document.createElement('ul');
      branch.className = 'object-list';
      branch.setAttribute('aria-label', `Children of ${object.name}`);
      rows.set(object.id, { item, button, branch, toggle });
      entry.append(toggle, button);
      item.append(entry);
      if (children.has(object.id)) {
        item.append(branch);
        expand(object.id, branchState.get(object.id) ?? !graph.objectParents?.has(object.id));
      } else toggle.style.visibility = 'hidden';
    }
    list.replaceChildren();
    for (const [parent, ids] of children) {
      const branch = parent === null ? list : rows.get(parent)!.branch;
      for (const id of ids) branch.append(rows.get(id)!.item);
    }
    empty.hidden = objects.size > 0;
    if (focusedId) rows.get(focusedId)?.button.focus({ preventScroll: true });
  }

  function highlight(node?: HTMLElement) {
    if (node === dropHighlight) return;
    dropHighlight?.classList.remove('object-drop-target');
    dropHighlight = node;
    node?.classList.add('object-drop-target');
  }

  function dropTarget(event: DragEvent) {
    return (event.target as HTMLElement).closest<HTMLElement>('[data-node], [data-scene-root]');
  }

  function canDrop(target: HTMLElement | null) {
    if (!target || !dragging || !revision) return false;
    const parent = target.dataset.node ?? null;
    return (revision.objectParents?.get(dragging) ?? null) !== parent && !invalidObjectParent(revision, dragging, parent);
  }

  tree.querySelector('#add-object-group')!.addEventListener('click', actions.createGroup);
  dissolve.addEventListener('click', () => { if (activeGroup) actions.dissolveGroup(activeGroup); });
  list.addEventListener('click', event => {
    const target = event.target as HTMLElement;
    const toggle = target.closest<HTMLButtonElement>('button[data-object-toggle]')?.dataset.objectToggle;
    if (toggle) expand(toggle, rows.get(toggle)!.branch.hasAttribute('hidden'));
    const id = target.closest<HTMLButtonElement>('button[data-object]')?.dataset.object;
    if (id) actions.select(id, event);
  });
  list.addEventListener('dblclick', event => {
    const id = (event.target as HTMLElement).closest<HTMLButtonElement>('button[data-object]')?.dataset.object;
    if (id) renameInline(id);
  });
  tree.addEventListener('dragstart', event => {
    const id = (event.target as HTMLElement).closest<HTMLButtonElement>('button[data-object]')?.dataset.object;
    if (!id || !event.dataTransfer) return;
    dragging = id;
    event.dataTransfer.setData('text/plain', id);
    event.dataTransfer.effectAllowed = 'move';
  });
  tree.addEventListener('dragover', event => {
    if (!dragging) return;
    const target = dropTarget(event);
    const valid = canDrop(target);
    highlight(valid ? target! : undefined);
    if (!valid) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
  });
  tree.addEventListener('dragleave', event => {
    if (dropHighlight && !dropHighlight.contains(event.relatedTarget as Node | null)) highlight();
  });
  tree.addEventListener('drop', event => {
    const target = dropTarget(event);
    const id = dragging;
    const valid = canDrop(target);
    dragging = undefined;
    highlight();
    if (!valid || !id) return;
    event.preventDefault();
    const parent = target?.dataset.node ?? null;
    if (actions.reparent(id, parent) && parent !== null) expand(parent, true);
  });
  tree.addEventListener('dragend', () => { dragging = undefined; highlight(); });

  return {
    renameInline,
    reset() {
      branchState.clear();
      finishRename(false, false);
    },
    refresh(graph: ConstructionGraph, selected: ReadonlySet<Id>) {
      const changed = revision !== graph;
      if (changed) {
        revision = graph;
        rebuild(graph);
      }
      if (changed || selection !== selected) {
        for (const id of selected) if (!selection?.has(id)) reveal(id);
        for (const [id, row] of rows) row.button.setAttribute('aria-pressed', String(selected.has(id)));
        selection = selected;
      }
      const id = selected.size === 1 ? selected.values().next().value : undefined;
      activeGroup = id && graph.objectGroups?.has(id) ? id : undefined;
      dissolve.hidden = !activeGroup;
    },
  };
}
