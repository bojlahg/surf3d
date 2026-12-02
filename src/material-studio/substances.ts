// These fields use material-space coordinates.
export const substances = /* glsl */`
vec3 studioHash3(vec3 cell) {
  vec3 p = fract(cell * vec3(0.1031, 0.11369, 0.13787));
  p += dot(p, p.yxz + 33.33);
  return fract((p.xxy + p.yxx) * p.zyx);
}
vec3 studioWarp(vec3 p) {
  return vec3(studioNoise(p + 9.8), studioNoise(p + 18.7), studioNoise(p - 11.2)) - 0.5;
}
struct StudioCell { float distance; float edge; vec3 id; };
StudioCell studioCells(vec3 p) {
  vec3 base = floor(p), local = fract(p), closest = base;
  float first = 10.0, second = 10.0;
  for (int i = -1; i <= 1; i++) for (int j = -1; j <= 1; j++) for (int k = -1; k <= 1; k++) {
    vec3 offset = vec3(float(i), float(j), float(k));
    vec3 cell = base + offset;
    vec3 delta = offset + 0.10 + 0.80 * studioHash3(cell) - local;
    float distance = dot(delta, delta);
    if (distance < first) { second = first; first = distance; closest = cell; }
    else second = min(second, distance);
  }
  return StudioCell(sqrt(first), sqrt(second) - sqrt(first), closest);
}
float studioCellEdge2(vec2 p) {
  vec2 base = floor(p), local = fract(p);
  float first = 10.0, second = 10.0;
  for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) {
    vec2 offset = vec2(float(x), float(y));
    vec2 delta = offset + 0.08 + 0.84 * studioHash3(vec3(base + offset, 53.2)).xy - local;
    float distance = dot(delta, delta);
    if (distance < first) { second = first; first = distance; }
    else second = min(second, distance);
  }
  return sqrt(second) - sqrt(first);
}

void studioWood(vec3 p, vec3 woodTint, int profile, inout StudioSample s) {
  bool pine = profile == 1;
  bool varnish = profile == 2;
  p.xz += 0.15 * studioWarp(p * vec3(1.5, 0.55, 1.5)).xz;
  float density = pine ? 1.18 : 0.73;
  float knotRow = floor(p.y * density + 0.5);
  vec3 knotId = studioHash3(vec3(knotRow, 7.1, 19.8));
  vec2 radial = vec2(cos(6.28318 * knotId.x), sin(6.28318 * knotId.x));
  vec3 branch = vec3(radial.x, 0.24 + knotId.y * 0.5, radial.y);
  branch = normalize(branch);
  vec3 toKnot = p - vec3(radial.x * 0.42, knotRow / density, radial.y * 0.42);
  float along = dot(toKnot, branch);
  float knotDistance = length(toKnot - branch * along);
  float knot = (1.0 - smoothstep(0.045, 0.25, knotDistance)) * (1.0 - smoothstep(0.22, 1.0, abs(along)));
  knot *= smoothstep(pine ? 0.18 : 0.36, pine ? 0.31 : 0.49, knotId.z)
    * (1.0 - smoothstep(pine ? 0.28 : 0.38, pine ? 0.52 : 0.66, abs(p.y - knotRow / density)));
  vec3 grainPoint = p + branch * (knot * 0.36);
  float pores = studioNoise(grainPoint * vec3(62.0, 1.35, 62.0));
  float radius = length(grainPoint.xz);
  float annual = fract(radius * (pine ? 6.5 : 9.0) + 0.66 * studioNoise(grainPoint * vec3(4.0, 0.52, 4.0)) + 1.7 * knot);
  float latewood = smoothstep(0.59, 0.87, annual) * (1.0 - smoothstep(0.91, 1.0, annual));
  float sapwood = smoothstep(0.71, 0.95, radius + 0.12 * studioNoise(p * 1.4));
  float decay = smoothstep(0.60, 0.79, studioFbm(p * vec3(3.4, 1.7, 3.4) + 17.0) + 0.11 * knot);
  vec3 healthy = mix(woodTint, woodTint * 0.65 + vec3(0.26, 0.20, 0.12), sapwood);
  healthy *= (1.14 - 0.51 * latewood) * mix(0.73, 1.08, pores) * (1.0 - 0.49 * knot);
  s.color = mix(healthy, healthy * vec3(0.29, 0.42, 0.31), decay * 0.92);
  s.rough += 0.095 * (latewood - pores) + 0.20 * decay;
  s.height = studioSize * (0.0025 * pores - 0.0018 * latewood - 0.013 * decay);
  if (varnish) {
    s.color *= vec3(1.13, 1.02, 0.87);
    s.height *= 0.32;
    s.coat = 0.84;
  }
}

void studioConcrete(vec3 p, inout StudioSample s) {
  vec3 q = p * 8.5 + 0.26 * studioWarp(p * 17.0);
  StudioCell cell = studioCells(q);
  float pick = studioHash(cell.id + 11.6);
  float size = mix(0.14, 0.51, studioHash(cell.id + 3.3));
  float aggregate = (1.0 - smoothstep(size - 0.045, size + 0.035, cell.distance)) * step(0.22, pick);
  float sand = studioNoise(p * 96.0 + 4.5);
  float cement = studioFbm(p * 4.0);
  vec3 rock = mix(vec3(0.070, 0.075, 0.073), vec3(0.54, 0.49, 0.39), pick);
  rock *= mix(0.69, 1.21, studioNoise(p * 32.0));
  s.color = mix(studioTint * mix(0.60, 1.18, 0.61 * sand + 0.39 * cement), rock, aggregate);
  s.rough += 0.13 * (sand - 0.5) - 0.13 * aggregate;
  s.height = studioSize * (0.0037 * sand + 0.0043 * aggregate);
}

void studioDecorativeStone(vec3 p, inout StudioSample s) {
  vec3 q = p + 0.86 * studioWarp(p * 1.4) + 0.21 * studioWarp(p * 5.5);
  float cloud = studioFbm(p * 2.4);
  float sediment = q.y + 0.32 * sin(q.x * 2.2 + q.z * 1.9) + 0.21 * cloud;
  if (studioVariant == 2) {
    vec3 center = floor(q / 2.8 + 0.5) * 2.8;
    float radius = length((q - center) * vec3(0.90, 1.32, 1.08));
    float bands = 0.5 + 0.5 * sin(radius * 37.0 + 1.9 * cloud);
    float fine = 0.5 + 0.5 * sin(radius * 96.0 + 0.7 * cloud);
    vec3 light = mix(studioTint * 1.6, vec3(0.66, 0.70, 0.73), 0.54);
    s.color = mix(studioTint * vec3(0.28, 0.49, 0.61), light, smoothstep(0.15, 0.87, 0.83 * bands + 0.17 * fine));
    s.color *= mix(0.58, 1.14, smoothstep(0.06, 0.58, radius));
    s.rough += 0.11 * (0.5 - bands);
  } else if (studioVariant == 1) {
    float bands = 0.5 + 0.5 * sin(17.2 * sediment + 1.4 * sin(sediment * 4.0));
    float honey = smoothstep(0.22, 0.82, bands * 0.74 + cloud * 0.26);
    s.color = mix(studioTint * vec3(0.44, 0.30, 0.24), studioTint * 0.7 + vec3(0.23, 0.17, 0.10), honey);
    s.rough += 0.12 * (0.5 - bands);
  } else {
    float phase = abs(sin(sediment * 7.4 + cloud * 1.15));
    float veins = (1.0 - smoothstep(0.024, 0.24, phase)) * smoothstep(0.22, 0.63, cloud);
    float wisps = (1.0 - smoothstep(0.03, 0.19, abs(sin(18.0 * sediment + 2.2 * cloud)))) * 0.21;
    vec3 ground = studioTint * mix(0.76, 1.07, cloud);
    s.color = mix(ground, vec3(0.066, 0.078, 0.094), clamp(veins * 1.31 + wisps, 0.0, 0.93));
    s.rough += 0.10 * veins;
  }
  s.height = studioSize * 0.0009 * cloud;
}

void studioGranite(vec3 p, inout StudioSample s) {
  StudioCell cell = studioCells(p * 6.5 + 0.44 * studioWarp(p * 13.0));
  float mineral = studioHash(cell.id + 3.4);
  vec3 crystal = mineral < 0.23 ? vec3(0.035, 0.033, 0.032) : mineral < 0.52 ? vec3(0.69, 0.66, 0.60)
    : mineral < 0.81 ? studioTint : vec3(0.33, 0.31, 0.31);
  float facets = studioNoise(p * 39.0 + studioHash3(cell.id) * 7.0);
  float seam = smoothstep(0.014, 0.11, cell.edge);
  s.color = crystal * mix(0.55, 1.0, seam) * mix(0.68, 1.24, facets);
  s.rough += 0.22 * (mineral - 0.5) + 0.13 * (1.0 - seam);
  s.height = studioSize * 0.0035 * (0.72 * seam + 0.28 * facets) * (0.56 + 0.44 * mineral);
}

void studioPlywood(vec3 p, inout StudioSample s) {
  float thickness = p.y * 18.0 + 0.057 * studioNoise(p * vec3(12.0, 1.0, 12.0));
  float layer = floor(thickness);
  float glue = 1.0 - smoothstep(0.025, 0.10, min(fract(thickness), 1.0 - fract(thickness)));
  float across = mod(layer, 2.0);
  vec3 grain = across > 0.5 ? p.zyx : p;
  float fibers = studioNoise(grain * vec3(45.0, 11.0, 1.7) + layer * 5.4);
  float stripe = studioNoise(grain * vec3(11.0, 5.4, 0.71));
  vec3 veneer = studioTint * mix(0.61, 1.09, across) * mix(0.76, 1.19, 0.66 * fibers + 0.34 * stripe);
  s.color = mix(veneer, studioTint * vec3(0.30, 0.24, 0.19), glue * 0.88);
  s.rough += 0.085 * (fibers - glue);
  s.height = studioSize * (0.0014 * fibers - 0.0026 * glue);
}

void studioDamascus(vec3 p, inout StudioSample s) {
  float twist = 3.1 * p.y + 0.61 * sin(p.z * 2.3);
  float sine = sin(twist), cosine = cos(twist);
  vec2 section = mat2(cosine, -sine, sine, cosine) * p.xz;
  float layer = section.x * 35.0 + 7.0 * sin(section.y * 3.6 + p.y * 3.1) + 3.9 * studioFbm(p * 3.6);
  float etch = smoothstep(-0.08, 0.34, sin(layer));
  float fine = studioNoise(p * 68.0);
  s.color = studioTint * mix(0.23, 1.04, etch) * mix(0.91, 1.08, fine);
  s.metal = 1.0;
  s.rough += 0.25 * (1.0 - etch) + 0.063 * (fine - 0.5);
  s.height = -studioSize * 0.0012 * (1.0 - etch);
}

void studioPorous(vec3 p, inout StudioSample s) {
  vec3 q = p * (studioVariant == 1 ? 11.0 : 7.5) + (studioVariant == 1 ? 0.08 : 0.42) * studioWarp(p * 14.0);
  StudioCell cell = studioCells(q);
  float random = studioHash(cell.id + 6.9);
  float density = studioFbm(p * 2.7);
  float grain = studioNoise(p * 65.0);
  float radius = mix(0.20, 0.60, random) * mix(0.72, 1.26, density);
  float voids = 1.0 - smoothstep(radius * 0.50, radius, cell.distance);
  if (studioVariant == 1) {
    float fused = smoothstep(0.012, 0.16, cell.edge);
    s.color *= mix(0.59, 1.07, fused) * mix(0.92, 1.06, random);
    s.height = studioSize * (0.010 * fused - 0.006 * cell.distance);
    s.rough += 0.16 * (1.0 - fused);
    return;
  }
  if (studioVariant == 2) {
    radius = mix(0.36, 0.78, random) * mix(0.84, 1.17, density);
    voids = 1.0 - smoothstep(radius * 0.44, radius, cell.distance);
  }
  s.color *= mix(0.62, 1.22, density) * mix(0.13, 1.0, 1.0 - voids) * mix(0.80, 1.12, grain);
  s.height = studioSize * (0.004 * grain - (studioVariant == 2 ? 0.042 : 0.030) * voids);
  s.rough += 0.14 * voids;
}

void studioRecycledPlastic(vec3 p, inout StudioSample s) {
  vec3 q = p * vec3(10.0, 5.5, 11.0) + 0.32 * studioWarp(p * 14.0);
  StudioCell cell = studioCells(q);
  float mixId = studioHash(cell.id + 2.3);
  float radius = mix(0.17, 0.62, studioHash(cell.id + 8.8));
  float fleck = (1.0 - smoothstep(radius - 0.075, radius + 0.02, cell.distance)) * step(0.34, mixId);
  float flow = studioFbm(vec3(p.x * 5.5, p.y * 0.70, p.z * 5.5) + 1.2 * studioWarp(p * 1.6));
  float streak = smoothstep(0.51, 0.72, flow);
  vec3 granule = mixId < 0.50 ? vec3(0.56, 0.14, 0.056) : mixId < 0.65 ? vec3(0.62, 0.49, 0.27)
    : mixId < 0.82 ? vec3(0.055, 0.25, 0.20) : vec3(0.085, 0.17, 0.39);
  s.color = mix(mix(studioTint * 0.68, studioTint * 1.56, streak), granule, fleck);
  s.rough += 0.18 * fleck - 0.09 * streak;
  s.height = studioSize * (0.0022 * fleck + 0.0015 * streak);
}

float studioCheesePoreDistance(vec3 p) {
  vec3 q = p * 4.8 + 0.045 * studioWarp(p * 14.0);
  vec3 base = floor(q), local = fract(q);
  // Bubbles outside the neighboring cells are beyond this distance even at their largest radius.
  float distance = 0.25;
  const float blend = 0.055;
  for (int i = -1; i <= 1; i++) for (int j = -1; j <= 1; j++) for (int k = -1; k <= 1; k++) {
    vec3 offset = vec3(float(i), float(j), float(k));
    vec3 id = base + offset;
    float pick = studioHash(id + 29.1);
    if (pick < 0.11) continue;
    vec3 center = offset + 0.10 + 0.80 * studioHash3(id);
    float bubble = length(center - local) - mix(0.19, 0.62, pick);
    // Compare bubble surfaces instead of centers, and round the join where two pores meet.
    float overlap = max(blend - abs(distance - bubble), 0.0);
    distance = min(distance, bubble) - overlap * overlap / (4.0 * blend);
  }
  return distance;
}

void studioFood(vec3 p, inout StudioSample s) {
  float tissue = studioFbm(p * 4.5), grain = studioNoise(p * 69.0);
  if (studioVariant == 0) {
    vec3 q = p + 0.97 * studioWarp(p * 2.8) + 0.24 * studioWarp(p * 8.5);
    float web = abs(sin((q.y + 0.44 * sin(q.x * 2.9 + q.z * 2.3)) * 12.0));
    float fat = (1.0 - smoothstep(0.065, 0.43, web)) * smoothstep(0.26, 0.64, tissue + 0.16);
    s.color = mix(studioTint * mix(0.44, 1.38, tissue), vec3(0.83, 0.72, 0.59) * mix(0.85, 1.0, tissue), fat);
    s.height = studioSize * (0.0028 * grain + 0.0039 * fat);
    s.rough -= 0.16 * fat;
    return;
  }
  if (studioVariant == 2) {
    float distance = studioCheesePoreDistance(p);
    // Fixed transition widths give small and large pores the same rounded rim.
    float wall = 1.0 - smoothstep(-0.086, 0.018, distance);
    float bowl = 1.0 - smoothstep(-0.24, 0.018, distance);
    float cavity = 0.53 * wall + 0.47 * bowl;
    float microGrain = mix(grain, 0.5, 0.72 * wall);
    s.color = studioTint * mix(0.68, 1.22, tissue) * mix(1.0, 0.32, cavity) * mix(0.91, 1.07, microGrain);
    s.rough += 0.12 * bowl;
    s.height = studioSize * (0.0028 * microGrain - 0.027 * cavity);
    return;
  }
  float frequency = studioVariant == 1 ? 9.5 : 9.2;
  StudioCell cell = studioCells(p * frequency + 0.49 * studioWarp(p * 21.0));
  float random = studioHash(cell.id + 29.1);
  float radius = mix(0.22, 0.62, random) * mix(0.74, 1.18, tissue);
  float region = (1.0 - smoothstep(radius * 0.67, radius, cell.distance)) * step(0.11, random);
  if (studioVariant == 1) {
    float pepper = smoothstep(0.79, 0.94, grain);
    s.color = mix(studioTint * mix(0.56, 1.37, tissue + 0.11 * grain), vec3(0.75, 0.57, 0.43), region);
    s.color *= 1.0 - 0.47 * pepper;
    s.height = studioSize * (0.004 * grain + 0.004 * region);
  } else {
    s.color = studioTint * mix(0.68, 1.22, tissue) * mix(0.13, 1.0, 1.0 - region);
    s.color *= mix(0.87, 1.09, grain);
    s.rough += 0.14 * region;
    s.height = studioSize * (0.005 * grain - 0.038 * region);
  }
}

struct StudioVoronoiCell {
  vec3 id;
  vec3 local;
  vec3 separation;
  float distanceGap;
};

StudioVoronoiCell studioVoronoiCell(vec3 p, vec3 seed) {
  vec3 base = floor(p), local = fract(p);
  vec3 nearest = vec3(0), runnerUp = vec3(0), id = base;
  float first = 10.0, second = 10.0;
  // Keep seeds near cell centers so the search includes the relevant neighbors near a boundary.
  for (int i = -1; i <= 1; i++) for (int j = -1; j <= 1; j++) for (int k = -1; k <= 1; k++) {
    vec3 offset = vec3(float(i), float(j), float(k));
    vec3 cell = base + offset;
    vec3 delta = offset + mix(vec3(0.31), vec3(0.69), studioHash3(cell + seed)) - local;
    float distance2 = dot(delta, delta);
    if (distance2 < first) {
      second = first;
      runnerUp = nearest;
      first = distance2;
      nearest = delta;
      id = cell;
    } else if (distance2 < second) {
      second = distance2;
      runnerUp = delta;
    }
  }
  return StudioVoronoiCell(id, -nearest, runnerUp - nearest, second - first);
}

float studioVoronoiBorder(StudioVoronoiCell cell, vec3 pitch) {
  return cell.distanceGap / (2.0 * length(cell.separation / pitch));
}

float studioVoronoiDistanceGap(StudioVoronoiCell cell) {
  // The distance gap stays continuous when a different neighbor becomes second closest.
  return length(cell.local - cell.separation) - length(cell.local);
}

void studioGlaze(vec3 point, float footprint, inout StudioSample s) {
  // The glaze is a surface finish, but its crack and chip masks share one 3D coordinate field.
  vec3 p = point + studioSeed * vec3(0.17, 0.067, 0.095);
  float frequency = 11.0;
  StudioVoronoiCell cell = studioVoronoiCell(p * frequency + 0.68 * studioWarp(p * 6.7), vec3(17.9));
  float border = studioVoronoiBorder(cell, vec3(1.0));
  float halfWidth = 0.030;
  float radius = max(0.009, 0.5 * frequency * footprint / studioSize);
  float covered = max(0.0, min(border + radius, halfWidth) - max(border - radius, -halfWidth));
  float crack = mix(covered / (2.0 * radius), 0.15, smoothstep(0.22, 0.61, radius));
  float weakness = 1.0 - smoothstep(0.015, 0.090, border);
  float chipNoise = 0.82 * studioNoise(p * 5.0 + 9.2) + 0.18 * studioNoise(p * 20.0);
  float chip = smoothstep(0.92 - 0.28 * studioWear, 0.96 - 0.28 * studioWear, chipNoise + 0.067 * weakness);
  chip *= smoothstep(0.0, 0.11, studioWear);
  float shade = studioNoise(p * 4.3);
  vec3 glaze = studioTint * mix(0.77, 1.15, shade) * (1.0 - 0.55 * crack);
  vec3 substrate = (studioVariant == 1 ? vec3(0.076, 0.062, 0.049) : vec3(0.44, 0.29, 0.17)) * (0.61 + 0.53 * shade);
  s.color = mix(glaze, substrate, chip);
  s.rough = mix(studioRoughness + 0.29 * crack, 0.81, chip);
  float crackRelief = crack * (1.0 - smoothstep(0.035, 0.15, radius));
  s.height = studioSize * (0.0009 * shade - 0.0012 * crackRelief * (1.0 - chip) - 0.011 * chip);
}
`;
