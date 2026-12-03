import { Color, DoubleSide, Matrix4, MeshBasicMaterial, MeshPhysicalMaterial, Quaternion, ShaderChunk, ShaderMaterial, Vector2, Vector3, Vector4 } from 'three';
import type { Material, Texture } from 'three';
import type { Vec3 } from '../core/model.ts';
import { catalogDetailCommon } from './catalog-detail-common.ts';
import { fishScales } from './catalog-fish-scales.ts';
import { graphicDetails, specialDetails } from './catalog-detail-graphic.ts';
import { structureDetails, substanceDetails } from './catalog-detail-surface.ts';
import { organicDetails, weatherDetails } from './catalog-detail-weather.ts';
import { effectCode } from './catalog-effects.ts';
import { catalogFoundations } from './catalog-foundations.ts';
import { layoutPlane, layoutSurface, resolveLayoutDepth } from './catalog.ts';
import type { LayoutPlane } from './catalog.ts';
import { catalogLayouts } from './catalog-layouts.ts';
import { magicCrystal } from './catalog-magic-crystal.ts';
import { catalogSurfaces } from './catalog-surfaces.ts';
import type { MaterialAssignment } from './model.ts';
import { getPreset } from './model.ts';
import { defaultSteelLayers, layeredSteelFamily, steelLayersShader } from './steel-layers.ts';
import { decalUniforms, setDecalBindings } from './decal-render.ts';
import type { DecalBindings } from './decal-render.ts';
import { decalShader } from './decal-shader.ts';
import { substances } from './substances.ts';

const brushAnisotropy = 0.56;
const crystalGroup = effectCode('magic-crystal').group;
const fishGroup = effectCode('fish-scales').group;

export interface EdgeBindings { readonly texture: Texture; readonly width: number; readonly scale: number }

const edgeVertex = /* glsl */`
  #if STUDIO_FAMILY == ${layeredSteelFamily}
    attribute float faceIndex;
    varying float studioFaceIndex;
  #endif
  #if STUDIO_DECALS
    attribute float decalFaceIndex;
    varying float studioDecalFaceIndex;
  #endif
`;
const assignFace = /* glsl */`
  #if STUDIO_FAMILY == ${layeredSteelFamily}
    studioFaceIndex = faceIndex;
  #endif
  #if STUDIO_DECALS
    studioDecalFaceIndex = decalFaceIndex;
  #endif
`;

// Both passes evaluate the material at the same object-space position and normal.
const field = /* glsl */`
uniform mat4 studioInverse;
uniform vec3 studioTint;
uniform float studioRoughness;
uniform float studioWear;
uniform float studioSeed;
uniform float studioSize;
uniform int studioVariant;
uniform bool studioBrushed;
uniform int studioAutomaticPlane;
varying vec3 studioPoint;
varying vec3 studioNormal;

struct StudioSample {
  vec3 color;
  float metal;
  float rough;
  float height;
  float coat;
  float opacity;
  float transmission;
  vec3 emission;
  vec2 element;
  float elementMask;
  vec3 elementId;
};

float studioHash(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}
float studioNoise(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = mix(studioHash(i), studioHash(i + vec3(1,0,0)), f.x);
  float b = mix(studioHash(i + vec3(0,1,0)), studioHash(i + vec3(1,1,0)), f.x);
  float c = mix(studioHash(i + vec3(0,0,1)), studioHash(i + vec3(1,0,1)), f.x);
  float d = mix(studioHash(i + vec3(0,1,1)), studioHash(i + vec3(1,1,1)), f.x);
  return mix(mix(a,b,f.y), mix(c,d,f.y), f.z);
}
float studioFbm(vec3 p) {
  return 0.58 * studioNoise(p) + 0.28 * studioNoise(p * 2.07 + 9.1) + 0.14 * studioNoise(p * 4.13 + 21.5);
}

vec3 studioProjectAxis(vec3 axis, vec3 n) {
  return axis - n * dot(n, axis);
}
vec3 studioUnitAxis(vec3 tangent) {
  return tangent / max(length(tangent), 0.00001);
}
float studioYWeight(vec3 primary) {
  return smoothstep(0.05, 0.28, length(primary));
}
float studioSurfaceNoise(vec2 q) {
  vec2 i = floor(q), f = fract(q);
  f = f * f * (3.0 - 2.0 * f);
  float a = mix(studioHash(vec3(i, 5.3)), studioHash(vec3(i + vec2(1, 0), 5.3)), f.x);
  float b = mix(studioHash(vec3(i + vec2(0, 1), 5.3)), studioHash(vec3(i + vec2(1, 1), 5.3)), f.x);
  return mix(a, b, f.y);
}
vec3 studioPlanarFrame(vec3 p, int plane) {
  if (plane == ${layoutPlane.xz}) return p.xzy;
  if (plane == ${layoutPlane.zy}) return p.zyx;
  return p;
}
float studioBoxEdge(vec2 local, vec2 halfSize, float radius) {
  radius = min(radius, 0.9 * min(halfSize.x, halfSize.y));
  vec2 d = abs(local) - halfSize + radius;
  return radius - length(max(d, 0.0)) - min(max(d.x, d.y), 0.0);
}
float studioBrushTracks(vec3 p, vec3 n, vec3 along) {
  vec3 across = cross(along, n);
  vec2 q = vec2(dot(p, across), dot(p, along));
  vec2 seed = studioSeed * vec2(0.137, 0.107);
  float tracks = studioSurfaceNoise(q * vec2(72.0, 1.6) + seed);
  float fine = studioSurfaceNoise(q * vec2(157.0, 4.4) + seed + 13.8);
  return smoothstep(0.36, 0.85, 0.78 * tracks + 0.22 * fine);
}
float studioBrushing(vec3 p, vec3 n) {
  vec3 primary = studioProjectAxis(vec3(0, 1, 0), n);
  float weight = studioYWeight(primary);
  if (weight >= 1.0) return studioBrushTracks(p, n, studioUnitAxis(primary));
  vec3 secondary = studioUnitAxis(studioProjectAxis(vec3(0, 0, 1), n));
  float fallback = studioBrushTracks(p, n, secondary);
  if (weight <= 0.0) return fallback;
  // Blend two surface patterns near the pole of the primary axis.
  return mix(fallback, studioBrushTracks(p, n, studioUnitAxis(primary)), weight);
}
${substances}
${catalogDetailCommon}
#if STUDIO_DECALS
  ${decalShader}
#endif
#if STUDIO_FAMILY == 14
  ${catalogLayouts}
#elif STUDIO_FAMILY >= 15 && STUDIO_FAMILY <= 17
  ${catalogSurfaces}
#elif STUDIO_FAMILY == 18
  ${catalogFoundations}
#elif STUDIO_FAMILY == ${layeredSteelFamily}
  ${steelLayersShader}
#endif
#if STUDIO_DETAIL_GROUP == 1
  ${substanceDetails}
#elif STUDIO_DETAIL_GROUP == 2
  ${structureDetails}
#elif STUDIO_DETAIL_GROUP == 3
  ${weatherDetails}
#elif STUDIO_DETAIL_GROUP == 4
  ${organicDetails}
#elif STUDIO_DETAIL_GROUP == 5
  ${graphicDetails}
#elif STUDIO_DETAIL_GROUP == 6
  ${specialDetails}
#elif STUDIO_DETAIL_GROUP == ${crystalGroup}
  ${magicCrystal}
#elif STUDIO_DETAIL_GROUP == ${fishGroup}
  ${fishScales}
#endif
StudioSample studioSample(vec3 point, vec3 objectNormal, float footprint) {
  vec3 p = (studioInverse * vec4(point, 1.0)).xyz;
  #if STUDIO_DETAIL_GROUP == 5
    p = studioPixelWoodPoint(p);
  #endif
  vec3 source = p;
  StudioSample s = StudioSample(studioTint, 0.0, studioRoughness, 0.0, 0.0, studioOptics.x, studioOptics.y,
    vec3(0), vec2(3), 1.0, vec3(0));
  #if STUDIO_FAMILY == 0
    s.metal = 1.0;
    if (studioBrushed) {
      vec3 n = normalize(mat3(studioInverse) * objectNormal);
      float abrasion = studioBrushing(p, n);
      s.rough += 0.11 * (abrasion - 0.35);
      s.height = -studioSize * 0.00032 * abrasion;
    }
  #elif STUDIO_FAMILY == 13
    studioGlaze(p, footprint, s);
  #elif STUDIO_FAMILY == 14
    studioLayoutSample(p, objectNormal, footprint, s);
  #elif STUDIO_FAMILY == ${layeredSteelFamily}
    studioLayeredSteel(point, p, s);
  #else
    p += studioSeed * vec3(0.137, 0.019, 0.107);
    #if STUDIO_FAMILY == 3
    studioWood(p, studioTint, studioVariant, s);
    #elif STUDIO_FAMILY == 5
    studioConcrete(p, s);
    #elif STUDIO_FAMILY == 6
    studioDecorativeStone(p, s);
    #elif STUDIO_FAMILY == 7
    studioGranite(p, s);
    #elif STUDIO_FAMILY == 8
    studioPlywood(p, s);
    #elif STUDIO_FAMILY == 9
    studioDamascus(p, s);
    #elif STUDIO_FAMILY == 10
    studioPorous(p, s);
    #elif STUDIO_FAMILY == 11
    studioRecycledPlastic(p, s);
    #elif STUDIO_FAMILY == 12
    studioFood(p, s);
    #elif STUDIO_FAMILY == 15
    studioFinishedSurface(p, s);
    #elif STUDIO_FAMILY == 16
    studioGround(p, normalize(mat3(studioInverse) * objectNormal), s);
    #elif STUDIO_FAMILY == 17
    studioTextile(p, footprint, s);
    #elif STUDIO_FAMILY == 18
    studioCatalogFoundation(p, s);
    #elif STUDIO_FAMILY == 1
    float grit = studioNoise(p * 34.0 + 7.0);
    float cloud = studioFbm(p * 2.1);
    float breakUp = 0.74 * cloud + 0.26 * studioNoise(p * 7.0);
    float chip = 1.0 - smoothstep(0.13 + 0.58 * studioWear, 0.16 + 0.58 * studioWear, breakUp);
    float corrosion = smoothstep(0.38, 0.66, cloud + 0.25 * grit);
    vec3 oxide = mix(vec3(0.08,0.022,0.009), vec3(0.30,0.095,0.026), grit);
    vec3 exposed = mix(vec3(0.38,0.41,0.43), oxide, corrosion);
    s.color = mix(studioTint * mix(0.75,1.1,0.65 * cloud + 0.35 * grit), exposed, chip);
    s.metal = chip * (1.0 - corrosion);
    s.rough = mix(studioRoughness + 0.13 * (grit - 0.5), mix(0.33,0.89,corrosion), chip);
    s.height = studioSize * (0.0018 * grit + (1.0 - chip) * 0.005 + chip * corrosion * 0.004 * grit);
    if (studioVariant == 1) {
      float track = studioNoise(p * vec3(62.0, 3.3, 62.0));
      float scratch = smoothstep(0.84, 0.94, track) * smoothstep(0.39, 0.69, cloud) * studioWear;
      float paint = 1.0 - max(chip, scratch);
      float rust = smoothstep(0.35, 0.65, 0.49 * cloud + 0.51 * studioNoise(p * 14.2) - 0.36 * scratch);
      vec3 metal = vec3(0.44, 0.48, 0.50);
      s.color = mix(mix(metal, oxide * mix(0.64, 1.24, grit), rust), studioTint * (0.77 + 0.37 * cloud), paint);
      s.metal = (1.0 - paint) * (1.0 - rust);
      s.rough = mix(mix(0.29, 0.91, rust), studioRoughness + 0.12 * (grit - 0.5), paint);
      s.height = studioSize * (0.0009 * grit + 0.006 * paint + 0.0036 * (1.0 - paint) * rust * grit);
    }
    #elif STUDIO_FAMILY == 2
    float grit = studioNoise(p * 34.0 + 7.0);
    float cloud = studioFbm(p * 2.1);
    s.color *= mix(0.32,1.55,0.55 * grit + 0.45 * cloud);
    s.rough += 0.15 * (grit - 0.5);
    s.height = studioSize * 0.007 * (0.7 * grit + 0.3 * cloud);
    #else
    float grit = studioNoise(p * 34.0 + 7.0);
    float cloud = studioFbm(p * 2.1);
    s.color *= 1.0 + 0.16 * (grit + cloud - 1.0);
    s.rough += 0.12 * (grit - 0.5);
    s.height = studioSize * 0.00224 * (0.66 * grit + 0.34 * cloud);
    #endif
  #endif
  #if STUDIO_DETAIL_GROUP > 0
    vec3 n = normalize(mat3(studioInverse) * objectNormal);
    #if STUDIO_FAMILY == 14
      float detailScale = max(studioElement.y * 3.2, 0.014);
      vec2 q = studioLayoutFrame(source).xy / detailScale;
      vec3 detailPoint = source / detailScale + studioSeed * vec3(0.137, 0.019, 0.107);
    #elif STUDIO_DETAIL_GROUP == ${fishGroup}
      vec2 q = vec2(0);
      vec3 detailPoint = source;
    #else
      // Surface motifs use the part's projection plane instead of switching planes at a bevel.
      vec2 q = studioPlanarFrame(source, studioAutomaticPlane).xy;
      vec3 detailPoint = p;
    #endif
    StudioDetailContext detail = StudioDetailContext(detailPoint, q, s.element, n, studioDetail.x, studioDetail.y,
      studioNoise(detailPoint * 54.0 + studioSeed * 0.37), studioFbm(detailPoint * 4.8 + studioSeed * 0.17),
      clamp(footprint * studioDetail.y / studioSize, 0.0005, 0.09));
    studioCatalogDetail(detail, s);
  #endif
  #if STUDIO_DECALS
    #if STUDIO_FAMILY == ${layeredSteelFamily}
      if (studioMaskView == 0 || studioDecalMaskView) studioDecals(point, objectNormal, s);
    #else
      studioDecals(point, objectNormal, s);
    #endif
  #endif
  s.rough = clamp(s.rough, 0.04, 1.0);
  return s;
}
float studioSlope(vec3 point, vec3 objectNormal, vec3 direction, float height, float footprint, float stepDistance) {
  #if STUDIO_DETAIL_GROUP == ${crystalGroup}
    return 0.0;
  #else
    #if STUDIO_FAMILY == 14
      float minimumStep = max(studioSize * 0.00025, 0.000001);
    #else
      float minimumStep = max(studioSize * 0.0015, 0.000001);
    #endif
    float stepSize = max(stepDistance, minimumStep);
    return (studioSample(point + direction * stepSize, objectNormal, footprint).height - height) / stepSize;
  #endif
}

#if STUDIO_RUBBLE_PARALLAX
vec3 studioRubbleIntersection(vec3 point, vec3 n) {
  vec3 eye = normalize(studioEye);
  float facing = dot(eye, n);
  float cosine = abs(facing);
  // Limit the sample offset at grazing angles on every cut of the 3D field.
  float weight = smoothstep(0.11, 0.30, cosine);
  if (weight < 0.001 || cosine > 0.998) return point;
  vec3 slope = (eye - n * facing) * (weight / max(cosine, 0.24));
  vec3 frame = studioLayoutFrame((studioInverse * vec4(point, 1.0)).xyz);
  vec3 direction = studioLayoutFrame(mat3(studioInverse) * slope) * studioSize;
  float top = 1.10 * studioLayoutRelief;
  float steps = mix(16.0, 8.0, cosine);
  float increment = (top + studioJoint.y) / steps;
  float previous = top;
  float lastGap = previous - studioRubbleField(frame + direction * previous).height;
  for (int i = 0; i < 16; i++) {
    float h = max(top - increment * float(i + 1), -studioJoint.y);
    float gap = h - studioRubbleField(frame + direction * h).height;
    if (gap <= 0.0) {
      // Narrow the first hit before interpolation so step transitions stay off the stone face.
      for (int j = 0; j < 3; j++) {
        float middle = 0.5 * (previous + h);
        float middleGap = middle - studioRubbleField(frame + direction * middle).height;
        if (middleGap > 0.0) {
          previous = middle;
          lastGap = middleGap;
        } else {
          h = middle;
          gap = middleGap;
        }
      }
      float hit = mix(previous, h, lastGap / max(lastGap - gap, 1e-6));
      return point + slope * (hit * studioSize);
    }
    previous = h;
    lastGap = gap;
  }
  return point;
}
#endif
`;

export function createMaterialUniforms(assignment: MaterialAssignment, automaticPlane: LayoutPlane = 'xy', objectSize: Vec3 = [1, 1, 1]) {
  const uniforms = {
    studioInverse: { value: new Matrix4() }, studioTint: { value: new Color() }, studioFamily: { value: 0 },
    studioVariant: { value: 0 }, studioBrushed: { value: false },
    studioObjectSize: { value: new Vector3(...objectSize) },
    studioRoughness: { value: 0 }, studioWear: { value: 0 }, studioSeed: { value: 0 }, studioSize: { value: 1 },
    studioElement: { value: new Vector2() }, studioJoint: { value: new Vector3() },
    studioLayout: { value: 0 }, studioLayoutSurface: { value: 0 }, studioCoated: { value: false },
    studioAutomaticPlane: { value: layoutPlane[automaticPlane] }, studioLayoutPlane: { value: layoutPlane.xy as number },
    studioLayoutDepth: { value: 0 }, studioLayoutRelief: { value: 0 },
    studioDetailGroup: { value: 0 }, studioEffect: { value: 0 }, studioDetail: { value: new Vector2(1, 1) },
    studioOptics: { value: new Vector3(1, 0, 0) }, studioIor: { value: 1.5 }, studioTime: { value: 0 },
    studioCutout: { value: false }, studioAnimated: { value: false },
    studioReferenceImage: { value: null as Texture | null }, studioHasReferenceImage: { value: false },
    studioEdges: { value: null as Texture | null }, studioEdgeTextureWidth: { value: 0 }, studioEdgeScale: { value: 1 },
    studioSteelCoverage: { value: new Vector4() }, studioSteelEdges: { value: new Vector4() },
    studioWearOpenEdges: { value: false }, studioMaskView: { value: 0 },
    ...decalUniforms(),
  };
  updateMaterialUniforms(uniforms, assignment);
  return uniforms;
}

export function setEdgeBindings(uniforms: ReturnType<typeof createMaterialUniforms>, edges?: EdgeBindings) {
  uniforms.studioEdges.value = edges?.texture ?? null;
  uniforms.studioEdgeTextureWidth.value = edges?.width ?? 0;
  uniforms.studioEdgeScale.value = edges?.scale ?? 1;
}

function specialize(material: Material, uniforms: ReturnType<typeof createMaterialUniforms>) {
  const family = uniforms.studioFamily.value, detailGroup = uniforms.studioDetailGroup.value;
  const decals = Number(uniforms.studioHasDecals.value);
  const parallax = Number(material instanceof MeshPhysicalMaterial && family === 14 && uniforms.studioLayoutSurface.value === layoutSurface.rubble);
  if (material.defines?.STUDIO_FAMILY === family && material.defines.STUDIO_DETAIL_GROUP === detailGroup
      && material.defines.STUDIO_RUBBLE_PARALLAX === parallax && material.defines.STUDIO_DECALS === decals) return;
  material.defines = { ...material.defines, STUDIO_FAMILY: family, STUDIO_DETAIL_GROUP: detailGroup, STUDIO_RUBBLE_PARALLAX: parallax, STUDIO_DECALS: decals };
  material.needsUpdate = true;
}

function configurePreview(material: Material, uniforms: ReturnType<typeof createMaterialUniforms>) {
  if (!(material instanceof MeshBasicMaterial || material instanceof MeshPhysicalMaterial)) return;
  const { x: opacity, y: transmission } = uniforms.studioOptics.value;
  const transparent = opacity < 1;
  if (transparent !== material.transparent) {
    material.transparent = transparent;
    material.depthWrite = !transparent;
    material.needsUpdate = true;
  }
  material.alphaTest = uniforms.studioCutout.value ? 0.5 : 0;
  if (material instanceof MeshPhysicalMaterial) {
    material.anisotropy = uniforms.studioBrushed.value ? brushAnisotropy : 0;
    material.clearcoat = Number(uniforms.studioCoated.value);
    material.transmission = Number(transmission > 0);
    material.ior = uniforms.studioIor.value;
  }
}

export function updateMaterialUniforms(uniforms: ReturnType<typeof createMaterialUniforms>, assignment: MaterialAssignment, ...materials: Material[]) {
  const { offset, rotation, tint, size } = assignment;
  const preset = getPreset(assignment.preset);
  uniforms.studioInverse.value.compose(new Vector3(...offset), new Quaternion(...rotation), new Vector3().setScalar(size)).invert();
  uniforms.studioTint.value.set(tint);
  uniforms.studioFamily.value = preset.family;
  uniforms.studioVariant.value = preset.variant ?? 0;
  uniforms.studioBrushed.value = preset.finish === 'brushed';
  uniforms.studioRoughness.value = assignment.roughness;
  uniforms.studioWear.value = assignment.wear;
  const steel = assignment.steelLayers ?? defaultSteelLayers;
  uniforms.studioSteelCoverage.value.set(steel.paint, steel.rust, steel.polish, steel.dirt);
  uniforms.studioSteelEdges.value.set(steel.edgeWidth, steel.edgeAngle, steel.breakup, steel.frequency);
  uniforms.studioWearOpenEdges.value = steel.boundary;
  uniforms.studioHasDecals.value = !!assignment.decals?.length;
  uniforms.studioSeed.value = assignment.seed;
  uniforms.studioSize.value = size;
  const profile = preset.profile;
  const detail = profile?.effect && effectCode(profile.effect);
  uniforms.studioDetailGroup.value = detail ? detail.group : 0;
  uniforms.studioEffect.value = detail ? detail.index : 0;
  uniforms.studioDetail.value.set(assignment.detailStrength ?? profile?.strength ?? 1, assignment.detailFrequency ?? profile?.frequency ?? 1);
  uniforms.studioOptics.value.set(profile?.opacity ?? 1, profile?.transmission ?? 0, Number(!!profile?.emission));
  uniforms.studioIor.value = profile?.ior ?? 1.5;
  uniforms.studioCutout.value = !!profile?.cutout;
  uniforms.studioAnimated.value = !!profile?.animated;
  uniforms.studioReferenceImage.value = profile?.mosaic ? assignment.referenceImage ?? null : null;
  uniforms.studioHasReferenceImage.value = uniforms.studioReferenceImage.value !== null;
  const layout = preset.layout;
  if (layout) {
    const { width, height, joint, depth, relief } = assignment.layout ?? layout;
    uniforms.studioElement.value.set(width, height);
    uniforms.studioJoint.value.set(joint, layout.recess, layout.bevel);
    uniforms.studioLayout.value = layout.shape;
    uniforms.studioLayoutSurface.value = layout.surface;
    uniforms.studioLayoutPlane.value = assignment.layoutPlane ? layoutPlane[assignment.layoutPlane] : uniforms.studioAutomaticPlane.value;
    uniforms.studioLayoutDepth.value = resolveLayoutDepth(layout, depth);
    uniforms.studioLayoutRelief.value = relief ?? layout.relief ?? 0;
  }
  uniforms.studioCoated.value = !!profile?.clearcoat || (preset.family === 3 && preset.variant === 2)
    || layout?.surface === layoutSurface.glazed || layout?.surface === layoutSurface.wood
    || layout?.surface === layoutSurface.checker || layout?.surface === layoutSurface.decorated;
  // Limit each shader program to its selected family, including the height samples used for normals.
  for (const material of materials) {
    specialize(material, uniforms);
    configurePreview(material, uniforms);
  }
}

export function createPreviewMaterial(uniforms: ReturnType<typeof createMaterialUniforms>, lit: true): MeshPhysicalMaterial;
export function createPreviewMaterial(uniforms: ReturnType<typeof createMaterialUniforms>, lit: false): MeshBasicMaterial;
export function createPreviewMaterial(uniforms: ReturnType<typeof createMaterialUniforms>, lit: boolean) {
  const material = lit ? new MeshPhysicalMaterial({
    side: DoubleSide, clearcoatRoughness: 0.21, thickness: 0.035,
  })
    : new MeshBasicMaterial({ side: DoubleSide, toneMapped: false });
  configurePreview(material, uniforms);
  specialize(material, uniforms);
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms);
    const objectEye = /* glsl */`
      #define STUDIO_CRYSTAL_DEPTH (STUDIO_DETAIL_GROUP == ${crystalGroup} && ${Number(lit)})
      #if STUDIO_RUBBLE_PARALLAX || STUDIO_CRYSTAL_DEPTH
        varying vec3 studioEye;
      #endif
    `;
    const brushAxes = /* glsl */`
      #ifdef USE_ANISOTROPY
        varying vec3 studioYView;
        varying vec3 studioZView;
      #endif
    `;
    shader.vertexShader = /* glsl */`
      ${edgeVertex}
      varying vec3 studioPoint;
      varying vec3 studioNormal;
      uniform mat4 studioInverse;
      ${objectEye}
      ${brushAxes}
      ${shader.vertexShader}
    `
      .replace('#include <begin_vertex>', /* glsl */`
        #include <begin_vertex>
        studioPoint = position;
        studioNormal = normal;
        ${assignFace}
        #if STUDIO_RUBBLE_PARALLAX || STUDIO_CRYSTAL_DEPTH
          studioEye = transpose(mat3(modelViewMatrix)) * -(modelViewMatrix * vec4(position, 1.0)).xyz;
        #endif
        #ifdef USE_ANISOTROPY
          mat3 toView = mat3(modelViewMatrix) * transpose(mat3(studioInverse));
          studioYView = normalize(toView[1]);
          studioZView = normalize(toView[2]);
        #endif
      `);
    shader.fragmentShader = `${objectEye}\n${field}\n${brushAxes}\n${shader.fragmentShader}`
      .replace('#include <color_fragment>', /* glsl */`
        #include <color_fragment>
        vec3 sampleNormal = normalize(studioNormal);
        vec3 objectDx = dFdx(studioPoint), objectDy = dFdy(studioPoint);
        float dx = length(objectDx), dy = length(objectDy);
        float footprint = 0.45 * (dx + dy);
        vec3 shadingPoint = studioPoint;
        #if STUDIO_RUBBLE_PARALLAX
          shadingPoint = studioRubbleIntersection(studioPoint, sampleNormal);
        #endif
        StudioSample appearance = studioSample(shadingPoint, sampleNormal, footprint);
        #if STUDIO_CRYSTAL_DEPTH
          if (gl_FrontFacing) appearance.emission += studioCrystalInterior(studioPoint, sampleNormal, normalize(studioEye), footprint);
        #endif
        diffuseColor.rgb = appearance.color;
        diffuseColor.a *= appearance.opacity;
      `)
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += appearance.emission;')
      .replace('#include <transmission_fragment>', ShaderChunk.transmission_fragment.replace(
        'material.transmission = transmission;', 'material.transmission = appearance.transmission;'))
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = appearance.rough;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = appearance.metal;')
      .replace('#include <normal_fragment_maps>', /* glsl */`
        // Integrate height over at least one viewport pixel to reduce undersampled specular detail.
        float hX = studioSlope(shadingPoint, sampleNormal, studioUnitAxis(objectDx), appearance.height, footprint, dx) * dx;
        float hY = studioSlope(shadingPoint, sampleNormal, studioUnitAxis(objectDy), appearance.height, footprint, dy) * dy;
        vec3 worldDx = dFdx(-vViewPosition), worldDy = dFdy(-vViewPosition);
        vec3 r1 = cross(worldDy, normal), r2 = cross(normal, worldDx);
        float det = dot(worldDx, r1);
        if (abs(det) > 1e-12) normal = normalize(abs(det) * normal - sign(det) * (hX * r1 + hY * r2));
      `)
      .replace('#include <lights_physical_fragment>', /* glsl */`
        #include <lights_physical_fragment>
        #ifdef USE_CLEARCOAT
          material.clearcoat *= appearance.coat;
        #endif
        #ifdef USE_ANISOTROPY
          vec3 primary = studioProjectAxis(studioYView, nonPerturbedNormal);
          vec3 secondary = studioUnitAxis(studioProjectAxis(studioZView, nonPerturbedNormal));
          vec3 along = studioUnitAxis(primary);
          // An unoriented line can use either sign when blending the two axes.
          if (dot(along, secondary) < 0.0) along = -along;
          along = studioUnitAxis(mix(secondary, along, studioYWeight(primary)));
          material.anisotropyT = normalize(cross(along, normal));
          material.anisotropyB = cross(normal, material.anisotropyT);
        #endif
      `);
  };
  material.customProgramCacheKey = () => lit ? 'studio-lit-v20' : 'studio-base-v20';
  return material;
}

export const channels = ['Base color', 'Metallic', 'Roughness', 'Normal'] as const;
const optionalChannels = ['Opacity', 'Transmission', 'Emission', 'Height', 'Element ID'] as const;
export const shaderChannels = [...channels, ...optionalChannels] as const;

export function createBakeMaterial(assignment: MaterialAssignment, automaticPlane?: LayoutPlane, objectSize?: Vec3, edges?: EdgeBindings,
  decals?: DecalBindings) {
  const uniforms = createMaterialUniforms(assignment, automaticPlane, objectSize);
  setEdgeBindings(uniforms, edges);
  setDecalBindings(uniforms, decals);
  return new ShaderMaterial({
    side: DoubleSide, depthTest: false, depthWrite: false, toneMapped: false,
    defines: { STUDIO_FAMILY: uniforms.studioFamily.value, STUDIO_DETAIL_GROUP: uniforms.studioDetailGroup.value, STUDIO_RUBBLE_PARALLAX: 0,
      STUDIO_DECALS: Number(uniforms.studioHasDecals.value) },
    uniforms: { ...uniforms, studioChannel: { value: 0 }, studioUvZoom: { value: 1 }, studioUvOffset: { value: new Vector2() } },
    vertexShader: /* glsl */`
      ${edgeVertex}
      varying vec3 studioPoint;
      varying vec3 studioNormal;
      uniform float studioUvZoom;
      uniform vec2 studioUvOffset;
      void main() {
        studioPoint = position;
        studioNormal = normal;
        ${assignFace}
        gl_Position = vec4(2.0 * (uv * studioUvZoom + studioUvOffset) - 1.0, 0.0, 1.0);
      }
    `,
    fragmentShader: /* glsl */`
      ${field}
      uniform int studioChannel;
      vec3 srgb(vec3 color) {
        color = clamp(color, 0.0, 1.0);
        return mix(12.92 * color, 1.055 * pow(color, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), color));
      }
      void main() {
        vec3 n = normalize(studioNormal);
        vec3 du = dFdx(studioPoint), dv = dFdy(studioPoint);
        float footprint = 0.45 * (length(du) + length(dv));
        StudioSample s = studioSample(studioPoint, n, footprint);
        vec3 value;
        if (studioChannel == ${shaderChannels.indexOf('Base color')}) value = srgb(s.color);
        else if (studioChannel == ${shaderChannels.indexOf('Metallic')}) value = vec3(s.metal);
        else if (studioChannel == ${shaderChannels.indexOf('Roughness')}) value = vec3(s.rough);
        else if (studioChannel == ${shaderChannels.indexOf('Opacity')}) value = vec3(s.opacity);
        else if (studioChannel == ${shaderChannels.indexOf('Transmission')}) value = vec3(s.transmission);
        else if (studioChannel == ${shaderChannels.indexOf('Emission')}) value = srgb(s.emission);
        else if (studioChannel == ${shaderChannels.indexOf('Height')}) value = vec3(clamp(0.5 + s.height / 0.128, 0.0, 1.0));
        else if (studioChannel == ${shaderChannels.indexOf('Element ID')}) value = s.elementId;
        else {
          vec3 t = normalize(du - n * dot(n, du));
          vec3 b = cross(n, t) * (dot(cross(n, t), dv) < 0.0 ? -1.0 : 1.0);
          vec3 detail = normalize(vec3(-studioSlope(studioPoint, n, t, s.height, footprint, 0.0),
            -studioSlope(studioPoint, n, b, s.height, footprint, 0.0), 1.0));
          value = detail * 0.5 + 0.5;
        }
        gl_FragColor = vec4(value, 1.0);
      }
    `,
  });
}
