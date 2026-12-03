import { edgesPerFace } from './edge-fields.ts';

export const layeredSteelFamily = 19;

export const defaultSteelLayers = {
  paint: 1, rust: 0.78, polish: 0.7, dirt: 0.5,
  edgeWidth: 0.024, edgeAngle: 29, breakup: 0.42, frequency: 1, boundary: false,
};

export type SteelLayers = typeof defaultSteelLayers;

export const steelLayersShader = /* glsl */`
uniform sampler2D studioEdges;
uniform int studioEdgeTextureWidth;
uniform float studioEdgeScale;
uniform vec4 studioSteelCoverage;
uniform vec4 studioSteelEdges;
uniform bool studioWearOpenEdges;
uniform int studioMaskView;
varying float studioFaceIndex;

vec4 studioReadEdge(int index) {
  return texelFetch(studioEdges, ivec2(index % studioEdgeTextureWidth, index / studioEdgeTextureWidth), 0);
}

vec2 studioEdgeMasks(vec3 point) {
  vec2 masks = vec2(0.0);
  if (studioEdgeTextureWidth == 0) return masks;
  int offset = int(studioFaceIndex + 0.5) * ${edgesPerFace * 2};
  for (int i = 0; i < ${edgesPerFace}; i++) {
    vec4 a = studioReadEdge(offset + i * 2);
    vec4 b = studioReadEdge(offset + i * 2 + 1);
    float angle = b.w > 0.5 && studioWearOpenEdges ? 90.0 : a.w;
    if (abs(angle) < 0.001) continue;
    float sharp = smoothstep(studioSteelEdges.y - 0.001, studioSteelEdges.y + 12.0, abs(angle));
    vec3 side = b.xyz - a.xyz;
    vec3 relative = point - a.xyz;
    float along = clamp(dot(relative, side) / max(dot(side, side), 1e-20), 0.0, 1.0);
    float distance = length(relative - along * side) * studioEdgeScale;
    float nearEdge = (1.0 - smoothstep(0.0, studioSteelEdges.x, distance)) * sharp;
    if (angle > 0.0) masks.x = max(masks.x, nearEdge);
    else masks.y = max(masks.y, nearEdge);
  }
  return masks;
}

void studioLayeredSteel(vec3 point, vec3 p, inout StudioSample s) {
  vec2 edges = studioEdgeMasks(point);
  p = p * studioSteelEdges.w + studioSeed * vec3(0.137, 0.019, 0.107);
  float cloud = studioFbm(p * 4.2);
  float grain = studioNoise(p * 86.0);
  float scratches = studioNoise(p * vec3(94.0, 4.0, 73.0));
  float breakup = mix(1.0, smoothstep(0.18, 0.75, cloud + grain * 0.16), studioSteelEdges.z);
  float trim = smoothstep(0.05, 0.83, edges.x * breakup * (0.25 + 1.4 * studioWear));
  float chips = smoothstep(0.70, 0.87, cloud * 0.86 + grain * 0.18 + 0.15 * studioWear);
  float wear = clamp(studioWear * (1.5 * trim + 0.70 * chips), 0.0, 1.0);
  float paint = studioSteelCoverage.x * (1.0 - wear);
  float exposed = 1.0 - paint;
  float polish = exposed * studioSteelCoverage.z * smoothstep(0.05, 0.68, edges.x);
  float corrosion = smoothstep(0.31, 0.78, cloud * 0.78 + edges.y * 0.35 + grain * 0.18);
  float rust = exposed * studioSteelCoverage.y * corrosion * (1.0 - polish);
  float dirt = studioSteelCoverage.w * edges.y * smoothstep(0.23, 0.71, cloud + 0.17 * grain);

  vec3 steelColor = vec3(0.56, 0.59, 0.61);
  vec3 rustColor = mix(vec3(0.052, 0.015, 0.007), vec3(0.32, 0.104, 0.029), grain);
  vec3 paintColor = studioTint * (0.82 + 0.17 * cloud + 0.16 * grain);
  s.color = mix(steelColor, paintColor, paint) + (rustColor - steelColor) * rust;
  float steelRoughness = mix(0.37 + 0.09 * scratches, 0.17, polish);
  s.rough = mix(steelRoughness, studioRoughness, paint) + (0.87 - steelRoughness) * rust;
  s.metal = max(0.0, exposed - rust);
  s.height = 0.00018 * scratches + paint * (0.0013 + 0.00032 * grain) + rust * 0.0018 * grain;
  studioLayer(s, vec3(0.033, 0.027, 0.019), 0.93, 0.0, 0.0006 * grain / studioSize, dirt);

  if (studioMaskView == 1) s.color = vec3(edges.x);
  if (studioMaskView == 2) s.color = vec3(edges.y);
  if (studioMaskView == 3) s.color = vec3(wear);
  if (studioMaskView == 4) s.color = vec3(paint);
  if (studioMaskView == 5) s.color = vec3(rust);
  if (studioMaskView == 6) s.color = vec3(polish);
  if (studioMaskView == 7) s.color = vec3(dirt);
}
`;
