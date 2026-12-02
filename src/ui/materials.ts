import { textureByteLimit } from '../core/materials.ts';
import type { BaseColorTexture, ConstructionGraph, Id, ObjectMaterial } from '../core/model.ts';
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
  apply: (id: Id, material: ObjectMaterial | null) => void,
  report: (message: string) => void,
) {
  const section = document.querySelector<HTMLDetailsElement>('#object-material')!;
  const form = section.querySelector<HTMLFormElement>('#material-color-form')!;
  const color = section.querySelector<HTMLInputElement>('#material-color')!;
  const file = section.querySelector<HTMLInputElement>('#material-texture')!;
  const load = section.querySelector<HTMLButtonElement>('#material-load-texture')!;
  const name = section.querySelector<HTMLOutputElement>('#material-texture-name')!;
  const remove = section.querySelector<HTMLButtonElement>('#material-remove-texture')!;
  const reset = section.querySelector<HTMLButtonElement>('#material-reset')!;
  let graph: ConstructionGraph | undefined;
  let target: Id | undefined;
  let material: ObjectMaterial | undefined;
  let reading = false;

  form.addEventListener('submit', event => {
    event.preventDefault();
    if (target && color.value !== material?.color) apply(target, { ...material, color: color.value });
  });
  load.addEventListener('click', () => file.click());
  file.addEventListener('change', async () => {
    const selected = file.files?.[0], object = target, revision = graph;
    file.value = '';
    if (!selected || !object || reading) return;
    reading = load.disabled = true;
    try {
      const texture = await readTextureFile(selected);
      if (graph === revision && target === object) apply(object, { ...material, texture });
    } catch (error) {
      if (graph === revision && target === object) report(error instanceof Error ? error.message : String(error));
    } finally {
      reading = load.disabled = false;
    }
  });
  remove.addEventListener('click', () => {
    if (target) apply(target, material?.color ? { color: material.color } : null);
  });
  reset.addEventListener('click', () => { if (target) apply(target, null); });

  return {
    refresh(next: ConstructionGraph, selected: ReadonlySet<Id>) {
      const id = selected.size === 1 ? selected.values().next().value! : undefined;
      const part = id && constructionObjects(next).objects.get(id);
      const object = part && !part.group && !part.instance ? part.id : undefined;
      const current = object ? next.objectMaterials?.get(object) : undefined;
      if (target !== object || material !== current) color.value = current?.color ?? '#ffffff';
      graph = next;
      target = object;
      material = current;
      section.hidden = !target;
      remove.hidden = name.hidden = !material?.texture;
      reset.hidden = !material;
      name.value = material?.texture?.name ?? '';
    },
  };
}
