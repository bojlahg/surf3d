import { constructionObjects, identityTransform, objectRotation } from '../core/objects.ts';
import type { ConstructionGraph, Id, ObjectTransform, ObjectTransformMode, Unit } from '../core/model.ts';

function get<T extends HTMLElement>(id: string): T { return document.getElementById(id) as T; }

export function createObjectEditor(
  rename: (name: string) => void,
  apply: (transform: ObjectTransform) => boolean,
  modeChanged: () => void,
  copies: {
    mirror(id: Id, axis: 'x' | 'y' | 'z', offset: number, weld: boolean): void;
    link(id: Id, offset: ObjectTransform['translation']): void;
    editSource(id: Id): void;
    unique(id: Id): void;
    remove(id: Id): void;
  },
) {
  const section = get('object-section');
  const title = get('object-title');
  const nameForm = get<HTMLFormElement>('object-name-form');
  const name = get<HTMLInputElement>('object-name');
  const transformForm = get<HTMLFormElement>('object-transform-form');
  const modeSelect = get<HTMLSelectElement>('object-mode');
  const vector = get('object-vector');
  const units = get('object-transform-units');
  const scaleRow = get('object-scale-row');
  const [x, y, z] = [...vector.querySelectorAll('input')];
  const factor = scaleRow.querySelector('input')!;
  const copyPanel = get<HTMLDetailsElement>('object-copies');
  const mirrorForm = get<HTMLFormElement>('mirror-form');
  const mirrorOffset = mirrorForm.elements.namedItem('offset') as HTMLInputElement;
  const instanceForm = get<HTMLFormElement>('instance-form');
  const offsets = [...instanceForm.querySelectorAll<HTMLInputElement>('input[type="number"]')];
  const instanceActions = get('instance-actions');
  const sourceLabel = get('instance-source');
  let revision: ConstructionGraph | undefined;
  let selection: ReadonlySet<Id> | undefined;
  let unit: Unit = 'm';
  let unitScale = 1;
  let copySource: Id | undefined;
  let instanceSource: Id | undefined;

  const mode = () => modeSelect.value as ObjectTransformMode;
  function updateFields() {
    const scaling = mode() === 'scale';
    vector.hidden = units.hidden = scaling;
    for (const field of [x, y, z]) field.disabled = scaling;
    scaleRow.hidden = !scaling;
    factor.disabled = !scaling;
    if (!scaling) units.textContent = mode() === 'rotate' ? 'World rotation (°)' : `World offset (${unit})`;
  }
  function resetValues() {
    for (const field of [x, y, z]) field.value = '0';
    factor.value = '1';
  }
  modeSelect.addEventListener('change', () => { resetValues(); updateFields(); modeChanged(); });
  nameForm.addEventListener('submit', event => { event.preventDefault(); rename(name.value); });
  transformForm.addEventListener('submit', event => {
    event.preventDefault();
    const transform = identityTransform();
    if (mode() === 'scale' && apply({ ...transform, scale: factor.valueAsNumber })) resetValues();
    if (mode() === 'rotate' && apply({ ...transform, quaternion: objectRotation([x.valueAsNumber, y.valueAsNumber, z.valueAsNumber]) })) resetValues();
    if (mode() === 'translate' && apply({ ...transform, translation: [x.valueAsNumber / unitScale, y.valueAsNumber / unitScale, z.valueAsNumber / unitScale] })) resetValues();
  });
  mirrorForm.addEventListener('submit', event => {
    event.preventDefault();
    if (!copySource || instanceSource) return;
    const axis = (mirrorForm.elements.namedItem('axis') as HTMLSelectElement).value as 'x' | 'y' | 'z';
    const weld = (mirrorForm.elements.namedItem('weld') as HTMLInputElement).checked;
    copies.mirror(copySource, axis, mirrorOffset.valueAsNumber / unitScale, weld);
  });
  instanceForm.addEventListener('submit', event => {
    event.preventDefault();
    if (copySource) copies.link(copySource, [offsets[0].valueAsNumber / unitScale, offsets[1].valueAsNumber / unitScale, offsets[2].valueAsNumber / unitScale]);
  });
  get('instance-edit-source').addEventListener('click', () => { if (instanceSource) copies.editSource(instanceSource); });
  get('instance-unique').addEventListener('click', () => { if (copySource && instanceSource) copies.unique(copySource); });
  get('instance-delete').addEventListener('click', () => { if (copySource && instanceSource) copies.remove(copySource); });

  return {
    mode,
    setMode(value: ObjectTransformMode) {
      modeSelect.value = value;
      resetValues();
      updateFields();
    },
    refresh(graph: ConstructionGraph, selected: ReadonlySet<Id>, canTransform: boolean, displayUnit: Unit, scale: number) {
      const { objects } = constructionObjects(graph);
      if (revision !== graph || selection !== selected) {
        title.textContent = selected.size === 1 ? objects.get(selected.values().next().value!)!.name : `${selected.size} objects selected`;
        if (selected.size === 1) name.value = title.textContent;
        if (selection !== selected) resetValues();
        selection = selected;
        revision = graph;
      }
      section.hidden = !selected.size;
      nameForm.hidden = selected.size !== 1;
      transformForm.hidden = !canTransform;
      const part = selected.size === 1 ? objects.get(selected.values().next().value!) : undefined;
      copySource = part && !part.group ? part.id : undefined;
      instanceSource = part?.instance?.source;
      copyPanel.hidden = !copySource;
      instanceActions.hidden = sourceLabel.hidden = !instanceSource;
      mirrorForm.hidden = !!instanceSource;
      sourceLabel.textContent = instanceSource ? `Source · ${objects.get(instanceSource)!.name}` : '';
      if (unit !== displayUnit && mode() === 'translate') {
        for (const field of [x, y, z]) if (Number.isFinite(field.valueAsNumber)) field.value = String(field.valueAsNumber / unitScale * scale);
      }
      if (unitScale !== scale) for (const field of [mirrorOffset, ...offsets]) {
        if (Number.isFinite(field.valueAsNumber)) field.value = String(field.valueAsNumber / unitScale * scale);
      }
      unit = displayUnit;
      unitScale = scale;
      get('mirror-offset-label').textContent = `Plane offset (${unit})`;
      get('instance-offset-label').textContent = `Linked copy offset (${unit})`;
      updateFields();
    },
  };
}
