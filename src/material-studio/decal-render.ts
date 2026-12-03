import { CanvasTexture, Color, DataTexture, LinearFilter, SRGBColorSpace, Vector4 } from 'three';
import type { Texture } from 'three';
import { decalChannels, decalFrame, maxDecals } from './decals.ts';
import type { Decal } from './decals.ts';
import { faceNeighborhood } from './face-groups.ts';
import type { StudioPart } from './model.ts';

export interface DecalProjection {
  readonly decal: Decal;
  readonly frame: ReturnType<typeof decalFrame>;
  readonly index: number;
}

export interface DecalBindings {
  readonly decals: readonly Decal[];
  readonly atlas: Texture | null;
  readonly membership: DataTexture;
  readonly width: number;
  readonly projections: readonly DecalProjection[];
}

export function createDecalBindings(part: StudioPart, decals: readonly Decal[], images: ReadonlyMap<string, HTMLCanvasElement>, previous?: DecalBindings) {
  const count = part.geometry.indices.length / 3;
  const width = Math.ceil(Math.sqrt(count)), height = Math.ceil(count / width);
  const projections = decals.flatMap((decal, index) => {
    const face = part.sourceFaces?.indexOf(decal.face) ?? decal.face;
    if (face < 0 || face >= count) return [];
    return [{ decal, frame: decalFrame(part.geometry, face, decal), index }];
  });
  if (!projections.length) return undefined;
  const reuseMembership = previous && previous.decals.length === decals.length && decals.every(({ face, angle }, i) =>
    face === previous.decals[i].face && angle === previous.decals[i].angle);
  const reuseAtlas = previous && previous.decals.length === decals.length && decals.every(({ image }, i) => image === previous.decals[i].image);

  function buildMembership() {
    const allowed = new Uint8Array(width * height * maxDecals);
    for (const { decal, index } of projections) {
      const face = part.sourceFaces?.indexOf(decal.face) ?? decal.face;
      for (const allowedFace of faceNeighborhood(part.geometry, new Set([face]), decal.angle)) allowed[allowedFace * maxDecals + index] = 255;
    }
    const texture = new DataTexture(allowed, width, height);
    texture.needsUpdate = true;
    return texture;
  }

  function buildAtlas() {
    if (!decals.some(decal => !!decal.image)) return null;
    const atlas = document.createElement('canvas');
    atlas.width = atlas.height = 1024;
    const context = atlas.getContext('2d')!;
    for (const [index, { image }] of decals.entries()) {
      const canvas = image && images.get(image);
      if (canvas) context.drawImage(canvas, (index % 2) * 512, Math.floor(index / 2) * 512, 512, 512);
    }
    const texture = new CanvasTexture(atlas);
    texture.colorSpace = SRGBColorSpace;
    texture.minFilter = LinearFilter;
    texture.generateMipmaps = false;
    return texture;
  }

  return { decals, projections, width, membership: reuseMembership ? previous.membership : buildMembership(),
    atlas: reuseAtlas ? previous.atlas : buildAtlas() };
}

export function decalUniforms() {
  const vectors = () => Array.from({ length: maxDecals }, () => new Vector4());
  return { studioDecalCount: { value: 0 }, studioDecalFaceWidth: { value: 1 }, studioDecalAtlas: { value: null as Texture | null },
    studioDecalFaces: { value: null as Texture | null }, studioDecalMaskView: { value: false }, studioHasDecals: { value: false },
    studioDecalOrigin: { value: vectors() }, studioDecalU: { value: vectors() }, studioDecalV: { value: vectors() },
    studioDecalFront: { value: vectors() }, studioDecalTint: { value: vectors() } };
}

export function setDecalBindings(uniforms: ReturnType<typeof decalUniforms>, bindings?: DecalBindings) {
  uniforms.studioDecalCount.value = bindings?.decals.length ?? 0;
  uniforms.studioDecalFaceWidth.value = bindings?.width ?? 1;
  uniforms.studioDecalAtlas.value = bindings?.atlas ?? null;
  uniforms.studioDecalFaces.value = bindings?.membership ?? null;
  for (const item of uniforms.studioDecalU.value) item.w = 0;
  if (!bindings) return;
  for (const { decal, frame, index } of bindings.projections) {
    uniforms.studioDecalOrigin.value[index].set(...frame.origin, decal.depth);
    uniforms.studioDecalU.value[index].set(...frame.u, decal.opacity);
    uniforms.studioDecalV.value[index].set(...frame.v, Math.cos(decal.angle * Math.PI / 180));
    uniforms.studioDecalFront.value[index].set(...frame.n, decalChannels.indexOf(decal.channel));
    const tint = new Color(decal.tint);
    uniforms.studioDecalTint.value[index].set(tint.r, tint.g, tint.b, Number(!!decal.image));
  }
}
