import { BufferAttribute, BufferGeometry, CanvasTexture, DoubleSide, Group, Mesh, MeshPhysicalMaterial, SRGBColorSpace } from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import type { BakeResult } from './baker.ts';
import { paintBakeCanvas } from './baker.ts';
import { sourceNormals } from './face-groups.ts';
import type { StudioPart } from './model.ts';

export function packOrm(result: BakeResult) {
  const metal = result.maps.get('Metallic')!, rough = result.maps.get('Roughness')!, ao = result.maps.get('Ambient occlusion');
  const orm = new Uint8Array(metal.length);
  for (let i = 0; i < orm.length; i += 4) {
    orm[i] = ao?.[i] ?? 255;
    orm[i + 1] = rough[i];
    orm[i + 2] = metal[i];
    orm[i + 3] = 255;
  }
  return orm;
}

export function packUnityUrp(result: BakeResult) {
  const metal = result.maps.get('Metallic')!, rough = result.maps.get('Roughness')!, ao = result.maps.get('Ambient occlusion');
  const mask = new Uint8Array(metal.length);
  for (let i = 0; i < mask.length; i += 4) {
    mask[i] = metal[i];
    mask[i + 1] = ao?.[i] ?? 255;
    mask[i + 3] = 255 - rough[i];
  }
  return mask;
}

export async function exportBakedGlb(name: string, parts: readonly StudioPart[], bake: BakeResult) {
  const textures: CanvasTexture[] = [];
  function texture(pixels: Uint8Array<ArrayBuffer>, srgb = false) {
    const canvas = document.createElement('canvas');
    paintBakeCanvas(canvas, pixels, bake.size);
    const map = new CanvasTexture(canvas);
    // The GLB writes top-down PNGs and converts the UVs to the same origin.
    map.flipY = false;
    if (srgb) map.colorSpace = SRGBColorSpace;
    textures.push(map);
    return map;
  }
  const opacity = bake.maps.get('Opacity'), emission = bake.maps.get('Emission'), transmission = bake.maps.get('Transmission');
  const base = bake.maps.get('Base color')!;
  const color = opacity ? base.slice() : base;
  if (opacity) for (let i = 0; i < color.length; i += 4) color[i + 3] = opacity[i];
  const orm = texture(packOrm(bake));
  const material = new MeshPhysicalMaterial({ side: DoubleSide, map: texture(color, true), normalMap: texture(bake.maps.get('Normal')!),
    metalness: 1, roughness: 1, metalnessMap: orm, roughnessMap: orm, aoMap: bake.maps.has('Ambient occlusion') ? orm : null,
    transparent: !!opacity, emissive: emission ? 0xffffff : 0, emissiveMap: emission ? texture(emission, true) : null,
    transmission: Number(!!transmission), transmissionMap: transmission ? texture(transmission) : null });
  const output = new Group();
  output.name = name;
  try {
    for (const part of parts) if (bake.parts.has(part.id)) {
      const { geometry: source } = part;
      const uv = source.uv!.slice();
      for (let i = 1; i < uv.length; i += 2) uv[i] = 1 - uv[i];
      const geometry = new BufferGeometry().setAttribute('position', new BufferAttribute(source.positions, 3))
        .setAttribute('normal', new BufferAttribute(sourceNormals(source), 3))
        .setAttribute('uv', new BufferAttribute(uv, 2)).setIndex(new BufferAttribute(source.indices, 1));
      const mesh = new Mesh(geometry, material);
      mesh.name = part.name;
      mesh.position.fromArray(part.position);
      if (part.rotation) mesh.quaternion.fromArray(part.rotation);
      mesh.scale.setScalar(part.scale ?? 1);
      output.add(mesh);
    }
    if (!output.children.length) throw new Error('The current bake has no exportable geometry.');
    const result = await new GLTFExporter().parseAsync(output, { binary: true });
    if (!(result instanceof ArrayBuffer)) throw new Error('The exporter did not produce a binary GLB.');
    return new Blob([result], { type: 'model/gltf-binary' });
  } finally {
    for (const texture of textures) texture.dispose();
    for (const mesh of output.children) (mesh as Mesh).geometry.dispose();
    material.dispose();
  }
}
