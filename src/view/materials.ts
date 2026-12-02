import { SRGBColorSpace, Texture } from 'three';
import type { MeshLambertMaterial, MeshStandardMaterial } from 'three';
import { textureSideLimit } from '../core/materials.ts';
import type { Id, ObjectMaterial } from '../core/model.ts';

export interface MaterialPaint {
  color: string;
  map?: Texture;
}

export async function loadTextureImage(data: string) {
  const image = new Image();
  image.src = data;
  try { await image.decode(); }
  catch { throw new Error('Could not decode the texture image.'); }
  if (image.naturalWidth > textureSideLimit || image.naturalHeight > textureSideLimit) {
    throw new Error(`Textures can be up to ${textureSideLimit} × ${textureSideLimit} pixels.`);
  }
  return image;
}

export function materialWithAppearance<T extends MeshLambertMaterial | MeshStandardMaterial>(base: T, appearance: MaterialPaint) {
  const material = base.clone();
  material.color.set(appearance.color);
  material.map = appearance.map ?? null;
  return material;
}

export function createMaterialTextures(redraw: () => void, report: (message: string) => void) {
  const textures = new Map<string, { map?: Texture }>();
  const paints = new WeakMap<ObjectMaterial, MaterialPaint>();
  let previous: ReadonlyMap<Id, ObjectMaterial> | undefined;
  let dirty = false;
  let current: { materials: ReadonlyMap<Id, MaterialPaint>; textured: boolean } = { materials: new Map(), textured: false };

  function texture(data: string, name: string) {
    const existing = textures.get(data);
    if (existing) return existing.map;
    const entry: { map?: Texture } = {};
    textures.set(data, entry);
    void loadTextureImage(data).then(image => {
      if (textures.get(data) !== entry) return;
      // Allocate GPU storage only once the source dimensions are known.
      const map = new Texture(image);
      map.colorSpace = SRGBColorSpace;
      map.needsUpdate = true;
      entry.map = map;
      dirty = true;
      redraw();
    }).catch((error: Error) => {
      if (textures.get(data) === entry) report(`${name}. ${error.message}`);
    });
    return undefined;
  }

  return {
    update(source: ReadonlyMap<Id, ObjectMaterial> | undefined) {
      if (source === previous && !dirty) return current;
      dirty = false;
      previous = source;
      const used = new Set<string>();
      const materials = new Map<Id, MaterialPaint>();
      for (const [id, material] of source ?? []) {
        const image = material.texture;
        if (image) used.add(image.data);
        const map = image && texture(image.data, image.name);
        let paint = paints.get(material);
        if (!paint || paint.map !== map) {
          paint = { color: material.color ?? '#ffffff', map };
          paints.set(material, paint);
        }
        materials.set(id, paint);
      }
      for (const [data, entry] of textures) {
        if (used.has(data)) continue;
        entry.map?.dispose();
        textures.delete(data);
      }
      current = { materials, textured: used.size > 0 };
      return current;
    },
  };
}
