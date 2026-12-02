import { Color, DoubleSide, Matrix4, MeshBasicMaterial, MeshPhysicalMaterial, Quaternion, ShaderMaterial, Vector3 } from 'three';
import type { MaterialAssignment } from './model.ts';
import { library } from './model.ts';

const brushAnisotropy = 0.56;

// Both passes evaluate the material at the same object-space position and normal.
const field = /* glsl */`
uniform mat4 studioInverse;
uniform vec3 studioTint;
uniform float studioRoughness;
uniform float studioWear;
uniform float studioSeed;
uniform float studioSize;
uniform int studioFamily;
uniform bool studioBrushed;
varying vec3 studioPoint;
varying vec3 studioNormal;

struct StudioSample { vec3 color; float metal; float rough; float height; };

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
StudioSample studioSample(vec3 point, vec3 objectNormal) {
  vec3 p = (studioInverse * vec4(point, 1.0)).xyz;
  StudioSample s = StudioSample(studioTint, 0.0, studioRoughness, 0.0);
  if (studioFamily == 0) {
    s.metal = 1.0;
    if (studioBrushed) {
      vec3 n = normalize(mat3(studioInverse) * objectNormal);
      float abrasion = studioBrushing(p, n);
      s.rough = clamp(studioRoughness + 0.11 * (abrasion - 0.35), 0.04, 1.0);
      s.height = -studioSize * 0.00032 * abrasion;
    }
    return s;
  }
  p += studioSeed * vec3(0.137, 0.019, 0.107);
  float grit = studioNoise(p * 34.0 + 7.0);
  float cloud = studioFbm(p * 2.1);
  if (studioFamily == 1) {
    float breakUp = 0.74 * cloud + 0.26 * studioNoise(p * 7.0);
    float chip = 1.0 - smoothstep(0.13 + 0.58 * studioWear, 0.16 + 0.58 * studioWear, breakUp);
    float corrosion = smoothstep(0.38, 0.66, cloud + 0.25 * grit);
    vec3 oxide = mix(vec3(0.08,0.022,0.009), vec3(0.30,0.095,0.026), grit);
    vec3 exposed = mix(vec3(0.38,0.41,0.43), oxide, corrosion);
    s.color = mix(studioTint * mix(0.75,1.1,0.65 * cloud + 0.35 * grit), exposed, chip);
    s.metal = chip * (1.0 - corrosion);
    s.rough = mix(studioRoughness + 0.13 * (grit - 0.5), mix(0.33,0.89,corrosion), chip);
    s.height = studioSize * (0.0018 * grit + (1.0 - chip) * 0.005 + chip * corrosion * 0.004 * grit);
  } else if (studioFamily == 2) {
    s.color *= mix(0.32,1.55,0.55 * grit + 0.45 * cloud);
    s.rough += 0.15 * (grit - 0.5);
    s.height = studioSize * 0.007 * (0.7 * grit + 0.3 * cloud);
  } else if (studioFamily == 3) {
    float grain = studioNoise(p * vec3(54.0, 1.4, 54.0));
    vec2 warped = p.xz + vec2(studioNoise(p * 0.7), studioNoise(p * 0.7 + 11.0)) * 0.14;
    float wave = fract(length(warped) * 12.0 + 1.4 * studioNoise(p * vec3(4.0,0.4,4.0)));
    float ring = smoothstep(0.56,0.84,wave) * (1.0 - smoothstep(0.88,1.0,wave));
    s.color *= (1.12 - 0.48 * ring) * mix(0.74,1.13,grain);
    s.rough += 0.14 * (ring - grain);
    s.height = studioSize * (0.004 * grain - 0.003 * ring);
  } else {
    float amount = studioFamily == 4 ? 0.16 : 0.52;
    s.color *= 1.0 + amount * (grit + cloud - 1.0);
    s.rough += 0.12 * (grit - 0.5);
    s.height = studioSize * amount * 0.014 * (0.66 * grit + 0.34 * cloud);
  }
  s.rough = clamp(s.rough, 0.04, 1.0);
  return s;
}
float studioSlope(vec3 point, vec3 objectNormal, vec3 direction, float height) {
  float stepSize = max(studioSize * 0.0015, 0.000001);
  return (studioSample(point + direction * stepSize, objectNormal).height - height) / stepSize;
}
`;

export function createMaterialUniforms(assignment: MaterialAssignment) {
  const uniforms = {
    studioInverse: { value: new Matrix4() }, studioTint: { value: new Color() }, studioFamily: { value: 0 }, studioBrushed: { value: false },
    studioRoughness: { value: 0 }, studioWear: { value: 0 }, studioSeed: { value: 0 }, studioSize: { value: 1 },
  };
  updateMaterialUniforms(uniforms, assignment);
  return uniforms;
}

export function updateMaterialUniforms(uniforms: ReturnType<typeof createMaterialUniforms>, assignment: MaterialAssignment, preview?: MeshPhysicalMaterial) {
  const { offset, rotation, tint, size } = assignment;
  const preset = library.find(item => item.id === assignment.preset)!;
  uniforms.studioInverse.value.compose(new Vector3(...offset), new Quaternion(...rotation), new Vector3().setScalar(size)).invert();
  uniforms.studioTint.value.set(tint);
  uniforms.studioFamily.value = preset.family;
  uniforms.studioBrushed.value = preset.finish === 'brushed';
  uniforms.studioRoughness.value = assignment.roughness;
  uniforms.studioWear.value = assignment.wear;
  uniforms.studioSeed.value = assignment.seed;
  uniforms.studioSize.value = size;
  if (preview) preview.anisotropy = uniforms.studioBrushed.value ? brushAnisotropy : 0;
}

export function createPreviewMaterial(uniforms: ReturnType<typeof createMaterialUniforms>, lit: true): MeshPhysicalMaterial;
export function createPreviewMaterial(uniforms: ReturnType<typeof createMaterialUniforms>, lit: false): MeshBasicMaterial;
export function createPreviewMaterial(uniforms: ReturnType<typeof createMaterialUniforms>, lit: boolean) {
  const material = lit ? new MeshPhysicalMaterial({ side: DoubleSide, anisotropy: uniforms.studioBrushed.value ? brushAnisotropy : 0 })
    : new MeshBasicMaterial({ side: DoubleSide, toneMapped: false });
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms);
    const brushAxes = /* glsl */`
      #ifdef USE_ANISOTROPY
        varying vec3 studioYView;
        varying vec3 studioZView;
      #endif
    `;
    shader.vertexShader = `varying vec3 studioPoint;\nvarying vec3 studioNormal;\nuniform mat4 studioInverse;\n${brushAxes}\n${shader.vertexShader}`
      .replace('#include <begin_vertex>', /* glsl */`
        #include <begin_vertex>
        studioPoint = position;
        studioNormal = normal;
        #ifdef USE_ANISOTROPY
          mat3 toView = mat3(modelViewMatrix) * transpose(mat3(studioInverse));
          studioYView = normalize(toView[1]);
          studioZView = normalize(toView[2]);
        #endif
      `);
    shader.fragmentShader = `${field}\n${brushAxes}\n${shader.fragmentShader}`
      .replace('#include <color_fragment>', /* glsl */`
        #include <color_fragment>
        vec3 sampleNormal = normalize(studioNormal);
        StudioSample appearance = studioSample(studioPoint, sampleNormal);
        diffuseColor.rgb = appearance.color;
      `)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = appearance.rough;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = appearance.metal;')
      .replace('#include <normal_fragment_maps>', /* glsl */`
        vec3 objectDx = dFdx(studioPoint), objectDy = dFdy(studioPoint);
        float hX = studioSlope(studioPoint, sampleNormal, normalize(objectDx), appearance.height) * length(objectDx);
        float hY = studioSlope(studioPoint, sampleNormal, normalize(objectDy), appearance.height) * length(objectDy);
        vec3 worldDx = dFdx(-vViewPosition), worldDy = dFdy(-vViewPosition);
        vec3 r1 = cross(worldDy, normal), r2 = cross(normal, worldDx);
        float det = dot(worldDx, r1);
        if (abs(det) > 1e-12) normal = normalize(abs(det) * normal - sign(det) * (hX * r1 + hY * r2));
      `)
      .replace('#include <lights_physical_fragment>', /* glsl */`
        #include <lights_physical_fragment>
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
  material.customProgramCacheKey = () => lit ? 'studio-lit-v2' : 'studio-base-v2';
  return material;
}

export const channels = ['Base color', 'Metallic', 'Roughness', 'Normal'] as const;
export type BakeChannel = typeof channels[number];

export function createBakeMaterial(assignment: MaterialAssignment) {
  return new ShaderMaterial({
    side: DoubleSide, depthTest: false, depthWrite: false, toneMapped: false,
    uniforms: { ...createMaterialUniforms(assignment), studioChannel: { value: 0 } },
    vertexShader: /* glsl */`
      varying vec3 studioPoint;
      varying vec3 studioNormal;
      void main() {
        studioPoint = position;
        studioNormal = normal;
        gl_Position = vec4(2.0 * uv - 1.0, 0.0, 1.0);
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
        StudioSample s = studioSample(studioPoint, n);
        vec3 value;
        if (studioChannel == 0) value = srgb(s.color);
        else if (studioChannel == 1) value = vec3(s.metal);
        else if (studioChannel == 2) value = vec3(s.rough);
        else {
          vec3 du = dFdx(studioPoint), dv = dFdy(studioPoint);
          vec3 t = normalize(du - n * dot(n, du));
          vec3 b = cross(n, t) * (dot(cross(n, t), dv) < 0.0 ? -1.0 : 1.0);
          vec3 detail = normalize(vec3(-studioSlope(studioPoint, n, t, s.height), -studioSlope(studioPoint, n, b, s.height), 1.0));
          value = detail * 0.5 + 0.5;
        }
        gl_FragColor = vec4(value, 1.0);
      }
    `,
  });
}
