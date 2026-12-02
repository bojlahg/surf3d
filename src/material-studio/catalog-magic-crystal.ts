export const magicCrystal = /* glsl */`
struct StudioCrystalFracture {
  float core;
  float halo;
};

const vec3 studioCrystalGlow = vec3(0.038, 0.61, 0.83);

vec3 studioCrystalFrame(vec3 p) {
  // Oblique material axes keep the cleavage planes from lining up with the usual model faces.
  return vec3(dot(p, vec3(0.80, 0.0, 0.60)), dot(p, vec3(0.36, 0.80, -0.48)),
    dot(p, vec3(-0.48, 0.60, 0.64))) * (1.72 * studioDetail.y);
}

float studioCrystalLine(float distance, float halfWidth, float radius) {
  return max(0.0, min(distance + radius, halfWidth) - max(distance - radius, -halfWidth)) / (2.0 * radius);
}

StudioCrystalFracture studioCrystalFracture(vec3 q, float aa) {
  StudioVoronoiCell cell = studioVoronoiCell(q, vec3(37.4, 105.8, 56.3));
  if (studioVoronoiBorder(cell, vec3(1)) > 0.29) return StudioCrystalFracture(0.0, 0.0);

  // The midpoint and oriented normal belong to the pair and agree on both sides of the fracture.
  vec3 local = cell.local - 0.5 * cell.separation;
  vec3 random = studioHash3(floor((q - local) * 4.0 + 0.5) + 19.3);
  vec3 normal = normalize(cell.separation);
  if (dot(normal, vec3(0.37, 0.61, 0.72)) < 0.0) normal = -normal;
  vec3 tangent = normalize(cross(normal, abs(normal.y) < 0.85 ? vec3(0, 1, 0) : vec3(0, 0, 1)));
  vec3 bitangent = cross(normal, tangent);
  vec2 plane = studioSpin(vec2(dot(local, tangent), dot(local, bitangent)), studioTau * random.y);
  float reach = mix(0.31, 0.59, random.z);
  // Clip each cleavage plane into a tapered patch so the lines end instead of outlining every cell.
  float extent = abs(plane.x) / reach + abs(plane.y) * mix(1.8, 3.4, random.x);
  float taper = (1.0 - smoothstep(0.67, 1.04, extent)) * smoothstep(0.13, 0.45, random.x);
  float offset = dot(local, normal);
  float kink = abs(plane.x + 0.14 * plane.y) * (0.24 * random.z - 0.12) + 0.088 * plane.y;
  float distance = abs(offset + kink);
  float width = mix(0.0035, 0.009, random.z) * mix(0.43, 1.0, taper);
  float core = studioCrystalLine(distance, width, aa) * taper;
  float halo = (1.0 - smoothstep(width, 0.069, distance)) * taper;

  // A shorter angled offshoot leaves the main plane and fades at its tip.
  float along = plane.x + 0.18 * plane.y;
  float fork = smoothstep(-0.08, 0.015, along) * (1.0 - smoothstep(0.10, 0.33, along));
  float branchDistance = abs(offset + kink - 0.31 * max(0.0, along + 0.04));
  core = max(core, studioCrystalLine(branchDistance, width * 0.56, aa) * taper * fork * 0.62);
  return StudioCrystalFracture(core, halo);
}

void studioCatalogDetail(StudioDetailContext d, inout StudioSample s) {
  vec3 q = studioCrystalFrame(d.p);
  StudioCrystalFracture fracture = studioCrystalFracture(q, max(0.002, d.aa * 0.86));
  float plume = studioNoise(q * vec3(1.8, 0.75, 2.8) + 26.0);
  float growth = 0.5 + 0.5 * sin(dot(q, vec3(12.0, 4.0, -8.0)) + 1.7 * d.cloud);
  float band = pow(growth, 6.0) * smoothstep(0.45, 0.84, plume);
  vec3 body = studioTint * (0.46 + 0.78 * plume + 0.32 * band);
  body += studioTint.bgr * vec3(0.12, 0.19, 0.42) * d.cloud;
  vec3 edge = studioTint * 0.52 + studioCrystalGlow * 0.32;
  s.color = mix(body, edge, d.amount * (0.62 * fracture.core + 0.15 * fracture.halo));
  s.transmission *= 0.92 - d.amount * (0.40 * fracture.core + 0.19 * fracture.halo);
  s.emission = studioCrystalGlow * (d.amount * (0.92 * fracture.core + 0.068 * fracture.halo));
  s.rough = studioRoughness;
  // The cleavage is inside the crystal. The polished exterior follows the geometry normal.
  s.height = 0.0;
}

vec3 studioCrystalInterior(vec3 point, vec3 normal, vec3 eye, float footprint) {
  float facing = dot(normal, eye);
  if (facing <= 0.1 || studioDetail.x <= 0.0) return vec3(0);
  vec3 direction = refract(-eye, normal, 1.0 / studioIor);
  vec3 inside = point + direction * min(0.044, studioSize * 0.15);
  vec3 p = (studioInverse * vec4(inside, 1.0)).xyz + studioSeed * vec3(0.137, 0.019, 0.107);
  float radius = max(0.009, 1.15 * footprint * studioDetail.y / studioSize);
  StudioCrystalFracture fracture = studioCrystalFracture(studioCrystalFrame(p), radius);
  return studioCrystalGlow * (studioDetail.x * smoothstep(0.10, 0.42, facing))
    * (0.19 * fracture.core + 0.060 * fracture.halo);
}
`;
