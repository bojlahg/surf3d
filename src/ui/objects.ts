import { constructionObjects, identityTransform, objectRotation } from '../core/objects.ts';
import type { ConstructionGraph, Id, ObjectTransform, ObjectTransformMode, Unit } from '../core/model.ts';

function get<T extends HTMLElement>(id: string): T { return document.getElementById(id) as T; }

export function createObjectEditor(
  rename: (name: string) => void,
  apply: (transform: ObjectTransform) => boolean,
  modeChanged: () => void,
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
  let revision: ConstructionGraph | undefined;
  let selection: ReadonlySet<Id> | undefined;
  let unit: Unit = 'm';
  let unitScale = 1;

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
      if (unit !== displayUnit && mode() === 'translate') {
        for (const field of [x, y, z]) if (Number.isFinite(field.valueAsNumber)) field.value = String(field.valueAsNumber / unitScale * scale);
      }
      unit = displayUnit;
      unitScale = scale;
      updateFields();
    },
  };
}
