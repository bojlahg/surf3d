import { Color, DoubleSide, Matrix4, MeshBasicMaterial, MeshStandardMaterial, Quaternion, ShaderMaterial, Vector3 } from 'three';
import type { MaterialAssignment } from './model.ts';
import { library } from './model.ts';

// Both passes evaluate the same object-space field. UVs are used only to position the bake fragments.
const field = /* glsl */`
uniform mat4 studioInverse;
uniform vec3 studioTint;
uniform float studioRoughness;
uniform float studioWear;
uniform float studioSeed;
uniform float studioSize;
uniform int studioFamily;
varying vec3 studioPoint;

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
StudioSample studioSample(vec3 point) {
  vec3 p = (studioInverse * vec4(point, 1.0)).xyz + studioSeed * vec3(0.137, 0.019, 0.107);
  float grain = studioNoise(p * vec3(54.0, 1.4, 54.0));
  float grit = studioNoise(p * 34.0 + 7.0);
  float cloud = studioFbm(p * 2.1);
  StudioSample s = StudioSample(studioTint, 0.0, studioRoughness, 0.0);
  if (studioFamily == 0) {
    s.color *= mix(0.65, 1.1, grain);
    s.metal = 1.0;
    s.rough += 0.22 * (grain - 0.5);
    s.height = studioSize * 0.0015 * grain;
  } else if (studioFamily == 1) {
    float breakUp = 0.74 * cloud + 0.26 * studioNoise(p * 7.0);
    float chip = 1.0 - smoothstep(0.13 + 0.58 * studioWear, 0.16 + 0.58 * studioWear, breakUp);
    float corrosion = smoothstep(0.38, 0.66, cloud + 0.25 * grit);
    vec3 oxide = mix(vec3(0.08,0.022,0.009), vec3(0.30,0.095,0.026), grit);
    vec3 exposed = mix(vec3(0.38,0.41,0.43) * mix(0.72,1.1,grain), oxide, corrosion);
    s.color = mix(studioTint * mix(0.75,1.1,0.65 * cloud + 0.35 * grit), exposed, chip);
    s.metal = chip * (1.0 - corrosion);
    s.rough = mix(studioRoughness + 0.13 * (grit - 0.5), mix(0.33,0.89,corrosion), chip);
    s.height = studioSize * (0.0018 * grit + (1.0 - chip) * 0.005 + chip * corrosion * 0.004 * grit);
  } else if (studioFamily == 2) {
    s.color *= mix(0.32,1.55,0.55 * grit + 0.45 * cloud);
    s.rough += 0.15 * (grit - 0.5);
    s.height = studioSize * 0.007 * (0.7 * grit + 0.3 * cloud);
  } else if (studioFamily == 3) {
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
float studioSlope(vec3 point, vec3 direction, float height) {
  float stepSize = max(studioSize * 0.0015, 0.000001);
  return (studioSample(point + direction * stepSize).height - height) / stepSize;
}
`;

export function createMaterialUniforms(assignment: MaterialAssignment) {
  const uniforms = {
    studioInverse: { value: new Matrix4() }, studioTint: { value: new Color() }, studioFamily: { value: 0 },
    studioRoughness: { value: 0 }, studioWear: { value: 0 }, studioSeed: { value: 0 }, studioSize: { value: 1 },
  };
  updateMaterialUniforms(uniforms, assignment);
  return uniforms;
}

export function updateMaterialUniforms(uniforms: ReturnType<typeof createMaterialUniforms>, assignment: MaterialAssignment) {
  const { offset, rotation, tint, size } = assignment;
  uniforms.studioInverse.value.compose(new Vector3(...offset), new Quaternion(...rotation), new Vector3().setScalar(size)).invert();
  uniforms.studioTint.value.set(tint);
  uniforms.studioFamily.value = library.find(item => item.id === assignment.preset)!.family;
  uniforms.studioRoughness.value = assignment.roughness;
  uniforms.studioWear.value = assignment.wear;
  uniforms.studioSeed.value = assignment.seed;
  uniforms.studioSize.value = size;
}

export function createPreviewMaterial(uniforms: ReturnType<typeof createMaterialUniforms>, lit: boolean) {
  const material = lit ? new MeshStandardMaterial({ side: DoubleSide }) : new MeshBasicMaterial({ side: DoubleSide, toneMapped: false });
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = `varying vec3 studioPoint;\n${shader.vertexShader}`
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nstudioPoint = position;');
    shader.fragmentShader = `${field}\n${shader.fragmentShader}`
      .replace('#include <color_fragment>', '#include <color_fragment>\nStudioSample appearance = studioSample(studioPoint);\ndiffuseColor.rgb = appearance.color;')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = appearance.rough;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = appearance.metal;')
      .replace('#include <normal_fragment_maps>', /* glsl */`
        vec3 objectDx = dFdx(studioPoint), objectDy = dFdy(studioPoint);
        float hX = studioSlope(studioPoint, normalize(objectDx), appearance.height) * length(objectDx);
        float hY = studioSlope(studioPoint, normalize(objectDy), appearance.height) * length(objectDy);
        vec3 worldDx = dFdx(-vViewPosition), worldDy = dFdy(-vViewPosition);
        vec3 r1 = cross(worldDy, normal), r2 = cross(normal, worldDx);
        float det = dot(worldDx, r1);
        if (abs(det) > 1e-12) normal = normalize(abs(det) * normal - sign(det) * (hX * r1 + hY * r2));
      `);
  };
  material.customProgramCacheKey = () => lit ? 'studio-lit-v1' : 'studio-base-v1';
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
      varying vec3 studioNormal;
      vec3 srgb(vec3 color) {
        color = clamp(color, 0.0, 1.0);
        return mix(12.92 * color, 1.055 * pow(color, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), color));
      }
      void main() {
        StudioSample s = studioSample(studioPoint);
        vec3 value;
        if (studioChannel == 0) value = srgb(s.color);
        else if (studioChannel == 1) value = vec3(s.metal);
        else if (studioChannel == 2) value = vec3(s.rough);
        else {
          vec3 n = normalize(studioNormal);
          vec3 du = dFdx(studioPoint), dv = dFdy(studioPoint);
          vec3 t = normalize(du - n * dot(n, du));
          vec3 b = cross(n, t) * (dot(cross(n, t), dv) < 0.0 ? -1.0 : 1.0);
          vec3 detail = normalize(vec3(-studioSlope(studioPoint, t, s.height), -studioSlope(studioPoint, b, s.height), 1.0));
          value = detail * 0.5 + 0.5;
        }
        gl_FragColor = vec4(value, 1.0);
      }
    `,
  });
}
