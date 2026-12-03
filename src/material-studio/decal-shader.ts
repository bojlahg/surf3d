import { maxDecals } from './decals.ts';

export const decalShader = /* glsl */`
uniform int studioDecalCount;
uniform bool studioDecalMaskView;
uniform sampler2D studioDecalAtlas;
uniform sampler2D studioDecalFaces;
uniform int studioDecalFaceWidth;
uniform vec4 studioDecalOrigin[${maxDecals}];
uniform vec4 studioDecalU[${maxDecals}];
uniform vec4 studioDecalV[${maxDecals}];
uniform vec4 studioDecalFront[${maxDecals}];
uniform vec4 studioDecalTint[${maxDecals}];
varying float studioDecalFaceIndex;

void studioDecals(vec3 point, vec3 normal, inout StudioSample s) {
  if (studioDecalCount == 0) return;
  int face = int(studioDecalFaceIndex + 0.5);
  vec4 allowed = texelFetch(studioDecalFaces, ivec2(face % studioDecalFaceWidth, face / studioDecalFaceWidth), 0);
  float combined = 0.0;
  for (int i = 0; i < ${maxDecals}; i++) {
    if (i >= studioDecalCount || allowed[i] < 0.5) continue;
    vec3 offset = point - studioDecalOrigin[i].xyz;
    vec3 front = studioDecalFront[i].xyz;
    float d = abs(dot(offset, front));
    float depth = studioDecalOrigin[i].w;
    float facing = dot(normal, front);
    float angleLimit = studioDecalV[i].w;
    if (d >= depth || facing <= angleLimit) continue;
    vec2 uv = vec2(dot(offset, studioDecalU[i].xyz), dot(offset, studioDecalV[i].xyz)) + 0.5;
    if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) continue;
    vec4 texel;
    if (studioDecalTint[i].a > 0.5) {
      vec2 tile = vec2(float(i % 2), 1.0 - float(i / 2));
      texel = texture(studioDecalAtlas, 0.5 * (tile + mix(vec2(1.0 / 512.0), vec2(511.0 / 512.0), uv)));
    } else {
      float breakUp = studioNoise(vec3(uv * vec2(14.0, 27.0), 16.5));
      float streak = abs(uv.y - 0.5 + 0.07 * sin(uv.x * 9.0) + 0.032 * (breakUp - 0.5));
      float ends = smoothstep(0.02, 0.16, uv.x) * (1.0 - smoothstep(0.73, 0.98, uv.x));
      texel = vec4(vec3(0.63), ends * (1.0 - smoothstep(0.044, 0.14, streak)));
    }
    float strength = texel.a * studioDecalU[i].w * (1.0 - smoothstep(0.65 * depth, depth, d));
    strength *= smoothstep(angleLimit, min(angleLimit + 0.10, 0.999), facing);
    combined = max(combined, strength);
    int channel = int(studioDecalFront[i].w + 0.5);
    if (channel == 0) s.color = mix(s.color, texel.rgb * studioDecalTint[i].rgb, strength);
    else if (channel == 1) s.height -= 0.002 * strength;
    else if (channel == 2) s.rough = mix(s.rough, texel.r, strength);
    else if (channel == 3) s.metal = mix(s.metal, texel.r, strength);
  }
  if (studioDecalMaskView) s.color = vec3(combined);
}
`;
