export const catalogDetailCommon = /* glsl */`
uniform int studioEffect;
uniform vec2 studioDetail;
uniform bool studioProjector;
uniform float studioTime;
uniform float studioIor;
uniform vec3 studioOptics;
uniform bool studioHasReferenceImage;
uniform sampler2D studioReferenceImage;

const float studioTau = 6.28318530718;

struct StudioDetailContext {
  vec3 p;
  vec2 q;
  vec2 local;
  vec3 n;
  float amount;
  float f;
  float grain;
  float cloud;
  float projector;
  float aa;
};

float studioInside(float distance, float width) {
  return 1.0 - smoothstep(0.0, max(width, 0.00001), distance);
}

float studioStripe(float x, float width, float aa) {
  return 1.0 - smoothstep(width, width + aa, abs(fract(x + 0.5) - 0.5));
}

float studioSegment(vec2 p, vec2 a, vec2 b) {
  vec2 d = b - a;
  return length(p - a - d * clamp(dot(p - a, d) / max(dot(d, d), 1e-6), 0.0, 1.0));
}

vec2 studioSpin(vec2 p, float a) { return mat2(cos(a), sin(a), -sin(a), cos(a)) * p; }

void studioLayer(inout StudioSample s, vec3 tint, float rough, float metallic, float height, float mask) {
  mask = clamp(mask, 0.0, 1.0);
  s.color = mix(s.color, tint, mask);
  s.rough = mix(s.rough, rough, mask);
  s.metal = mix(s.metal, metallic, mask);
  s.height += studioSize * height * mask;
}

vec2 studioTilePoint(StudioDetailContext d) {
  return length(d.local) > 2.0 ? fract(d.q * d.f) * 2.0 - 1.0 : d.local;
}

float studioVoronoiCrack(StudioDetailContext d, float width) {
  vec2 q = d.q * d.f + studioWarp(d.p * 12.0).xy * 0.14;
  return studioInside(studioCellEdge2(q) - width, width * 0.55 + d.aa);
}

vec3 studioRainbow(float phase) {
  return 0.47 + 0.37 * cos(studioTau * (phase + vec3(0.03, 0.36, 0.67)));
}
`;
