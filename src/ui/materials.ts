import { textureByteLimit } from '../core/materials.ts';
import type { ObjectMaterialUpdate } from '../core/materials.ts';
import type { BaseColorTexture, ConstructionGraph, Id } from '../core/model.ts';
import { constructionObjects } from '../core/objects.ts';
import { loadTextureImage } from '../view/materials.ts';

async function readTextureFile(file: File): Promise<BaseColorTexture> {
  if (file.size > textureByteLimit) throw new Error('Textures can be up to 8 MiB.');
  const header = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  const pngSignature = [137, 80, 78, 71, 13, 10, 26, 10];
  const png = pngSignature.every((byte, i) => header[i] === byte);
  const jpeg = header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff;
  if (!png && !jpeg) throw new Error('Choose a PNG or JPEG texture.');
  const data = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(new Error('Could not read the texture file.'));
    reader.readAsDataURL(file.slice(0, file.size, png ? 'image/png' : 'image/jpeg'));
  });
  await loadTextureImage(data);
  return { name: file.name.slice(0, 160), data };
}

export function createMaterialEditor(
  apply: (ids: readonly Id[], material: ObjectMaterialUpdate) => void,
  report: (message: string) => void,
) {
  const section = document.querySelector<HTMLDetailsElement>('#object-material')!;
  const form = section.querySelector<HTMLFormElement>('#material-color-form')!;
  const color = section.querySelector<HTMLInputElement>('#material-color')!;
  const colorLabel = section.querySelector<HTMLElement>('#material-color-label')!;
  const linkedNote = section.querySelector<HTMLElement>('#material-linked-note')!;
  const file = section.querySelector<HTMLInputElement>('#material-texture')!;
  const load = section.querySelector<HTMLButtonElement>('#material-load-texture')!;
  const name = section.querySelector<HTMLOutputElement>('#material-texture-name')!;
  const remove = section.querySelector<HTMLButtonElement>('#material-remove-texture')!;
  const reset = section.querySelector<HTMLButtonElement>('#material-reset')!;
  let graph: ConstructionGraph | undefined;
  let selection: ReadonlySet<Id> | undefined;
  let targets: readonly Id[] = [];
  let reading = false;

  form.addEventListener('submit', event => {
    event.preventDefault();
    if (targets.some(id => color.value !== graph?.objectMaterials?.get(id)?.color)) apply(targets, { color: color.value });
  });
  load.addEventListener('click', () => file.click());
  file.addEventListener('change', async () => {
    const selected = file.files?.[0], objects = targets, revision = graph;
    file.value = '';
    if (!selected || !objects.length || reading) return;
    reading = load.disabled = true;
    try {
      const texture = await readTextureFile(selected);
      if (graph === revision && targets === objects) apply(objects, { texture });
    } catch (error) {
      if (graph === revision && targets === objects) report(error instanceof Error ? error.message : String(error));
    } finally {
      reading = load.disabled = false;
    }
  });
  remove.addEventListener('click', () => {
    if (targets.length) apply(targets, { texture: null });
  });
  reset.addEventListener('click', () => { if (targets.length) apply(targets, null); });

  return {
    refresh(next: ConstructionGraph, selected: ReadonlySet<Id>) {
      if (graph === next && selection === selected) return;
      const { objects, children } = constructionObjects(next);
      const included = new Set(selected);
      const descendants = new Set([...selected].filter(id => objects.get(id)!.group));
      for (const id of descendants) for (const child of children.get(id) ?? []) {
        descendants.add(child);
        included.add(child);
      }
      const ids = new Set<Id>();
      let linked = false;
      for (const id of included) {
        const object = objects.get(id)!;
        if (object.group) continue;
        linked ||= !!object.instance;
        ids.add(object.instance?.source ?? id);
      }
      const nextTargets = [...ids];
      const materials = nextTargets.map(id => next.objectMaterials?.get(id));
      const firstColor = materials[0]?.color;
      const mixedColors = materials.some(material => material?.color !== firstColor);
      const changed = nextTargets.length !== targets.length || nextTargets.some((id, i) =>
        id !== targets[i] || materials[i] !== graph?.objectMaterials?.get(id));
      if (changed) color.value = mixedColors ? '#ffffff' : firstColor ?? '#ffffff';
      colorLabel.textContent = mixedColors ? 'Base color (mixed)' : 'Base color';

      const textures = materials.map(material => material?.texture);
      const firstTexture = textures[0];
      const mixedTextures = textures.some(texture => texture?.data !== firstTexture?.data || texture?.name !== firstTexture?.name);
      remove.hidden = name.hidden = !textures.some(Boolean);
      name.value = mixedTextures ? 'Mixed textures' : firstTexture?.name ?? '';
      reset.hidden = !materials.some(Boolean);
      linkedNote.hidden = !linked;
      section.hidden = !ids.size;
      graph = next;
      selection = selected;
      targets = nextTargets;
    },
  };
}
