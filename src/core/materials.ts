import type { BaseColorTexture, ConstructionGraph, Id, ObjectMaterial } from './model.ts';
import { constructionObjects } from './objects.ts';

export const textureByteLimit = 8 * 1024 * 1024;
export const textureSideLimit = 4096;

export type ObjectMaterialUpdate = { color?: string; texture?: BaseColorTexture | null } | null;

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid object material.');
  return value as Record<string, unknown>;
}

export function readObjectMaterial(value: unknown): ObjectMaterial {
  const { color, texture } = record(value);
  if (color !== undefined && (typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color))) {
    throw new Error('Enter an RGB color in #RRGGBB format.');
  }
  const baseColor = typeof color === 'string' ? color.toLowerCase() : undefined;
  if (texture === undefined) {
    if (!baseColor) throw new Error('A material needs a color or a texture.');
    return { color: baseColor };
  }
  const { name, data } = record(texture);
  if (typeof name !== 'string' || !name.trim() || name.length > 160 || typeof data !== 'string') {
    throw new Error('Invalid embedded texture.');
  }
  if (data.length > Math.ceil(textureByteLimit / 3) * 4 + 'data:image/jpeg;base64,'.length) {
    throw new Error('Textures can be up to 8 MiB.');
  }
  const comma = data.indexOf(',');
  const mime = data.slice(0, comma);
  const bytes = data.slice(comma + 1);
  const signature = mime === 'data:image/png;base64' ? 'iVBORw0KGgo' : mime === 'data:image/jpeg;base64' ? '/9j/' : '';
  if (!signature || !bytes.startsWith(signature) || bytes.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(bytes)) {
    throw new Error('Use a PNG or JPEG texture embedded in the project.');
  }
  const padding = bytes.endsWith('==') ? 2 : bytes.endsWith('=') ? 1 : 0;
  if (bytes.length * 3 / 4 - padding > textureByteLimit) throw new Error('Textures can be up to 8 MiB.');
  return { ...(baseColor ? { color: baseColor } : {}), texture: { name, data } };
}

export function readObjectMaterials(graph: ConstructionGraph, entries: Iterable<readonly [Id, unknown]>) {
  const materials = new Map<Id, ObjectMaterial>();
  const { objects } = constructionObjects(graph);
  for (const [id, value] of entries) {
    const part = objects.get(id);
    if (!part || part.group || part.instance) throw new Error(`Material for ${id} must target a construction object.`);
    materials.set(id, readObjectMaterial(value));
  }
  return materials;
}
