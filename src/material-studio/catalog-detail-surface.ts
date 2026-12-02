import { effectIndex as e } from './catalog-effects.ts';

export const substanceDetails = /* glsl */`
void studioTreeBark(StudioDetailContext d, inout StudioSample s) {
  // Local Y is the trunk axis. All layers use the same warped 3D point on every face.
  vec3 p = d.p * d.f;
  vec3 warp = studioWarp(p * vec3(5.4, 1.54, 5.4) + 17.2);
  vec3 grainPoint = p + warp * vec3(0.154, 0.039, 0.154);
  float age = studioFbm(p * vec3(4.2, 1.7, 4.2) + 8.3);
  float ridges = studioFbm(grainPoint * vec3(12.6, 1.54, 12.6) + 37.5);
  // Contours of a slowly varying field split and merge without a fixed spacing along the trunk.
  float edge = abs(ridges - mix(0.43, 0.55, age));
  float attenuation = 1.0 - smoothstep(0.009, 0.056, d.aa);
  float fibers = studioFbm(grainPoint * vec3(48.0, 6.2, 48.0));
  float coarse = studioNoise(grainPoint * vec3(21.0, 3.7, 21.0) + 26.0);
  float relief = mix(0.5, fibers, attenuation);
  float fissureWidth = mix(0.009, 0.023, coarse);
  float aa = min(0.036, d.aa * 1.55);
  float surface = smoothstep(max(0.0, fissureWidth - aa), fissureWidth + 0.043 + aa, edge);
  float crown = smoothstep(0.012, 0.176, edge);
  float split = (1.0 - smoothstep(0.015, 0.12, abs(coarse - 0.41)))
    * smoothstep(0.48, 0.74, age) * surface * attenuation;
  float scaledColor = mix(0.56, 1.38, age) * mix(0.68, 1.19, relief);
  vec3 outer = studioTint * scaledColor;
  outer += vec3(0.091, 0.085, 0.068) * smoothstep(0.57, 0.93, age + 0.26 * relief);
  vec3 inner = studioTint * vec3(0.34, 0.27, 0.22) * mix(0.74, 1.12, coarse);
  vec3 color = mix(inner, outer * (1.0 - 0.48 * split), surface);
  float height = 0.037 * crown * mix(0.62, 1.10, age) + 0.015 * (relief - 0.5)
    - 0.022 * (1.0 - surface) - 0.010 * split;
  s.color = mix(s.color, color, d.amount);
  s.rough = mix(s.rough, min(1.0, studioRoughness + 0.12 * (1.0 - surface) + 0.11 * (relief - 0.5)), d.amount);
  s.height = mix(s.height, studioSize * height, d.amount);
}

void studioCatalogDetail(StudioDetailContext d, inout StudioSample s) {
  if (studioEffect == ${e('tree-bark')}) {
    studioTreeBark(d, s);
    return;
  }
  vec3 p = d.p * d.f;
  vec2 q = d.q * d.f;
  float height = 0.0, shade = 0.0, rough = 0.0;
  if (studioEffect == ${e('strata')} || studioEffect == ${e('layers')} || studioEffect == ${e('rings')}) {
    float slope = studioEffect == ${e('strata')} ? 0.18 : 0.0;
    float axis = studioEffect == ${e('rings')} ? length(p.xz) : p.y + p.x * slope;
    float steps = studioEffect == ${e('layers')} ? 27.0 : 6.3;
    float layers = fract(axis * steps + (studioEffect == ${e('layers')} ? 0.12 : 0.8) * d.cloud);
    float dark = smoothstep(0.43, 0.76, layers);
    shade = 0.25 - dark * 0.55;
    height = 0.007 * (1.0 - dark);
  } else if (studioEffect == ${e('timber')} || studioEffect == ${e('bark')} || studioEffect == ${e('splinters')}) {
    float branch = studioFbm(p * vec3(26.0, 2.4, 26.0) + 1.2 * studioWarp(p * 4.0));
    float cut = studioNoise(p * vec3(43.0, 9.0, 43.0));
    if (studioEffect == ${e('splinters')}) {
      StudioCell chunk = studioCells(p * vec3(9.0, 18.0, 14.0));
      float pick = studioHash(chunk.id);
      cut *= smoothstep(0.04, 0.18, chunk.edge);
      s.color = mix(s.color, studioTint * (0.53 + 0.96 * pick), d.amount * cut);
    }
    shade = 0.62 * (branch - 0.54) + 0.75 * (cut - 0.5);
    height = (studioEffect == ${e('bark')} ? 0.032 : 0.010) * branch * branch;
  } else if (studioEffect == ${e('fracture')} || studioEffect == ${e('crystal')} || studioEffect == ${e('facets')}) {
    StudioCell cell = studioCells(p * (studioEffect == ${e('facets')} ? 4.1 : 9.0));
    float variation = studioHash(cell.id + 13.1);
    vec3 tint = mix(studioTint * 0.43, studioTint * 1.36 + vec3(0.035, 0.044, 0.055), variation);
    if (studioEffect == ${e('crystal')}) tint = mix(tint, studioRainbow(variation + d.cloud * 0.30) * 0.66, 0.13);
    s.color = mix(s.color, tint, d.amount * 0.74);
    height = studioEffect == ${e('fracture')} ? 0.022 * min(cell.edge, 0.35) : 0.004 * cell.distance;
    rough = 0.31 * (variation - 0.5);
  } else if (studioEffect == ${e('hammered')} || studioEffect == ${e('relief')}) {
    StudioCell cell = studioCells(p * (studioEffect == ${e('hammered')} ? 13.0 : 6.8));
    float bowl = 1.0 - smoothstep(0.07, 0.63, cell.distance);
    height = 0.029 * (studioEffect == ${e('hammered')} ? -bowl : bowl);
    shade = 0.24 * (bowl - 0.45);
    rough = -0.14 * bowl;
  } else if (studioEffect == ${e('veins')}) {
    vec3 warped = p + studioWarp(p * 4.6) * 0.83;
    float vein = studioInside(abs(sin((warped.y + 0.22 * warped.x + 0.21 * warped.z) * 17.0)) - 0.07, 0.18);
    s.color = mix(s.color, studioTint * vec3(0.23, 0.33, 0.34), vein * d.amount);
    height = vein * 0.0018;
  } else if (studioEffect == ${e('nodes')} || studioEffect == ${e('trowel')}) {
    float ridge = studioEffect == ${e('nodes')}
      ? studioStripe(p.y * 2.1 + 0.10 * d.cloud, 0.045, 0.12)
      : studioSurfaceNoise(vec2(q.x * 3.0 + cos(q.y * 13.0), q.y * 22.0));
    shade = 0.44 * (ridge - 0.56);
    height = 0.016 * ridge;
    rough = 0.18 * (ridge - 0.26);
  } else if (studioEffect == ${e('grit')} || studioEffect == ${e('chalk')} || studioEffect == ${e('bloom')}) {
    float grain = studioNoise(p * (studioEffect == ${e('grit')} ? 103.0 : 22.0));
    float chalk = smoothstep(0.52, 0.79, 0.63 * d.cloud + 0.37 * grain);
    if (studioEffect != ${e('grit')}) s.color = mix(s.color, mix(s.color, vec3(0.64), 0.32), d.amount * chalk);
    shade = (grain - 0.5) * (studioEffect == ${e('grit')} ? 0.38 : 0.16);
    height = (studioEffect == ${e('bloom')} ? 0.0007 : 0.0048) * grain;
    rough = 0.14 * chalk;
  } else {
    bool pores = studioEffect == ${e('pores')} || studioEffect == ${e('pits')};
    bool metalGrain = studioEffect == ${e('ore')} || studioEffect == ${e('metallic-flake')};
    float rate = (studioEffect == ${e('pebbles')} ? 9.5 : pores ? 31.0 : metalGrain ? 34.0 : 22.0);
    StudioCell cell = studioCells(p * rate + 0.32 * studioWarp(p * rate * 1.8));
    float pick = studioHash(cell.id + 9.2);
    float radius = studioEffect == ${e('salt')} ? 0.49 : 0.21 + 0.24 * pick;
    if (studioEffect == ${e('speckle')}) radius *= 0.71;
    float fill = studioInside(cell.distance - radius, 0.072) * smoothstep(0.09, 0.33, pick);
    if (pores) {
      shade = -(studioEffect == ${e('pits')} ? 0.62 : 0.39) * fill;
      height = -0.013 * fill;
      rough = 0.20 * fill;
    } else if (metalGrain) {
      vec3 grain = mix(studioTint * 0.52, vec3(0.55, 0.36, 0.17), pick);
      if (studioEffect == ${e('metallic-flake')}) s.coat = max(s.coat, 0.82);
      studioLayer(s, grain, 0.39 - 0.15 * pick, studioEffect == ${e('ore')} ? 1.0 : s.metal, 0.002, fill * d.amount);
    } else {
      vec3 chip = studioEffect == ${e('salt')} ? vec3(0.78, 0.76, 0.65)
        : mix(studioTint * 0.45, studioTint * 1.42 + vec3(0.055, 0.031, 0.016), pick);
      studioLayer(s, chip, mix(studioRoughness, 0.68, 0.32), s.metal, 0.009, fill * d.amount);
    }
  }
  s.color *= 1.0 + d.amount * shade;
  s.rough += d.amount * rough;
  s.height += studioSize * d.amount * height;
}
`;

export const structureDetails = /* glsl */`
void studioCatalogDetail(StudioDetailContext d, inout StudioSample s) {
  vec2 q = d.q * d.f;
  vec2 face = studioTilePoint(d);
  float mask = 0.0, height = 0.014;
  vec3 pigment = studioTint * 0.69;
  bool layered = false;
  if (studioEffect == ${e('perforated')} || studioEffect == ${e('grate')} || studioEffect == ${e('chain')} || studioEffect == ${e('links')} || studioEffect == ${e('lace')}) {
    if (studioEffect == ${e('perforated')}) {
      vec2 grid = q * 8.1;
      grid.x += 0.5 * mod(floor(grid.y), 2.0);
      mask = smoothstep(0.22, 0.245 + d.aa, length(fract(grid) - 0.5));
    } else if (studioEffect == ${e('grate')}) {
      vec2 frame = q * vec2(8.0, 6.0);
      mask = max(studioStripe(frame.x, 0.12, 0.034), studioStripe(frame.y, 0.12, 0.034));
    } else if (studioEffect == ${e('chain')}) {
      mask = max(studioStripe((q.x - q.y) * 3.8, 0.062, 0.05), studioStripe((q.x + q.y) * 3.8, 0.066, 0.05));
    } else if (studioEffect == ${e('links')}) {
      vec2 cell = vec2(q.x * 3.0, q.y * 4.0);
      cell.x += 0.5 * mod(floor(cell.y), 2.0);
      vec2 a = fract(cell) - 0.5;
      float ring = abs(length(a * vec2(1.0, 1.6)) - 0.36);
      mask = studioInside(ring - 0.07, 0.037 + d.aa);
    } else {
      vec2 tile = fract(q * 3.3) - 0.5;
      float petals = 0.23 + 0.15 * cos(6.0 * atan(tile.y, tile.x + 1e-8));
      mask = max(studioInside(abs(length(tile) - petals) - 0.024, 0.04), studioStripe(q.y * 3.3, 0.044, 0.032));
    }
    s.opacity *= mix(mask, 1.0, smoothstep(0.016, 0.06, d.aa));
    s.height += studioSize * height * d.amount * mask;
    return;
  }
  if (studioEffect == ${e('tread')} || studioEffect == ${e('ruts')} || studioEffect == ${e('rebar')}) {
    vec2 cell = fract(q * vec2(3.2, 5.4)) - 0.5;
    if (mod(floor(q.y * 5.4), 2.0) > 0.0) cell.y = -cell.y;
    float rib = studioStripe((q.y + q.x * 0.19) * 9.0, 0.14, 0.08);
    float ridges = studioInside(studioSegment(cell, vec2(-0.27, -0.25), vec2(0.27, 0.25)) - 0.07, 0.09);
    if (studioEffect == ${e('rebar')}) {
      mask = rib;
      pigment = mix(studioTint * 0.50, vec3(0.27, 0.20, 0.16), 0.70);
      height = 0.025;
      layered = true;
    }
    else if (studioEffect == ${e('ruts')}) {
      mask = smoothstep(0.17, 0.50, abs(sin(q.x * 9.6 + 0.20 * sin(q.y * 4.0)))) * (0.51 + 0.49 * ridges);
      height = -0.024;
    } else if (s.metal > 0.5) {
      vec2 diamond = studioSpin(cell, mod(floor(q.y * 5.4), 2.0) > 0.0 ? 0.78 : -0.78);
      float edges = abs(diamond.x) / 0.40 + abs(diamond.y) / 0.11;
      mask = studioInside(edges - 0.95, 0.18);
    } else mask = ridges * smoothstep(0.10, 0.24, abs(fract(q.x * 3.2) - 0.5));
  } else if (studioEffect == ${e('flutes')} || studioEffect == ${e('lathe')}) {
    float axis = studioEffect == ${e('lathe')} ? length(d.p.xz) * d.f : q.x;
    mask = 0.5 + 0.5 * cos(axis * studioTau * (studioEffect == ${e('lathe')} ? 18.0 : 7.2));
    height = studioEffect == ${e('lathe')} ? 0.0024 : 0.022;
  } else if (studioEffect == ${e('weld')} || studioEffect == ${e('fasteners')}) {
    float heat = studioInside(abs(q.x + 0.05 * sin(q.y * 19.0)) - 0.028, 0.053);
    if (studioEffect == ${e('fasteners')}) {
      vec2 hole = abs(face) - vec2(0.76, 0.67);
      vec2 h = abs(hole);
      float ring = max(h.x, 0.5 * h.x + 0.866 * h.y);
      mask = studioInside(ring - 0.12, 0.025);
      mask *= 0.63 + 0.37 * smoothstep(0.015, 0.036, abs(hole.y - hole.x * 0.5));
    } else mask = heat * (0.56 + 0.44 * sin((q.y - 0.9 * abs(q.x)) * 76.0));
    pigment = mix(studioTint, vec3(0.35, 0.39, 0.42), 0.66);
    height = 0.023;
    layered = true;
  } else if (studioEffect == ${e('scales')} || studioEffect == ${e('scutes')} || studioEffect == ${e('shells')} || studioEffect == ${e('feather')}) {
    float frequency = studioEffect == ${e('scutes')} ? 7.2 : 13.0;
    vec2 tile = q * vec2(frequency, frequency * 0.85);
    tile.x += mod(floor(tile.y), 2.0) * 0.5;
    vec2 p = fract(tile) - 0.5;
    float arc = length(vec2(p.x, p.y + 0.51)) - 0.69;
    if (studioEffect == ${e('scutes')}) arc = abs(studioCellEdge2(tile)) - 0.12;
    if (studioEffect == ${e('shells')}) arc = abs(fract(length(q * vec2(1.0, 1.35)) * frequency) - 0.5) - 0.21;
    if (studioEffect == ${e('feather')}) arc = abs(fract(p.y * 4.0 - abs(p.x) * 2.8) - 0.5) - 0.2;
    mask = studioInside(arc, 0.08);
    height = 0.023;
    pigment = studioTint * (0.51 + 0.74 * studioHash(vec3(floor(tile), studioSeed)));
  } else if (studioEffect == ${e('ornament')}) {
    vec2 a = abs(face);
    float border = studioInside(abs(max(a.x, a.y) - 0.81) - 0.026, 0.045);
    float angle = atan(face.y, face.x + 1e-8);
    float petal = studioInside(abs(length(face) - 0.29 - 0.18 * cos(8.0 * angle)) - 0.040, 0.052);
    mask = max(border, petal);
    pigment = studioTint * 0.45 + vec3(0.035, 0.085, 0.11);
    layered = true;
  } else {
    vec2 yarn = q * vec2(15.0, 9.0);
    float wave = sin(yarn.y * studioTau + 1.5 * sin(yarn.x * studioTau));
    if (studioEffect == ${e('knit')}) {
      float loop = length(vec2(fract(yarn.x) - 0.5, (fract(yarn.y + 0.16 * cos(yarn.x * studioTau)) - 0.5) * 0.72));
      mask = studioInside(abs(loop - 0.29) - 0.065, 0.075);
    } else if (studioEffect == ${e('braid')} || studioEffect == ${e('rope')}) {
      mask = 0.5 + 0.5 * sin((yarn.y + yarn.x * 0.69 + 0.25 * sin(yarn.x * studioTau)) * studioTau);
      if (studioEffect == ${e('braid')}) mask *= 0.74 + 0.26 * wave;
    } else {
      float fuzz = studioNoise(vec3(q * vec2(131.0, studioEffect == ${e('hair')} ? 4.8 : 17.0), d.p.z));
      mask = mix(fuzz, 0.75 + 0.25 * wave, studioEffect == ${e('pile')} ? 0.30 : 0.53);
      height = studioEffect == ${e('pile')} ? 0.008 : 0.004;
    }
    mask *= 1.0 - smoothstep(0.012, 0.064, d.aa);
  }
  float a = d.amount * mask * s.elementMask;
  if (layered) {
    studioLayer(s, pigment, studioRoughness, s.metal > 0.3 ? 0.91 : s.metal, height, a);
  } else {
    s.color = mix(s.color, pigment * (1.16 + 0.18 * d.grain), a * 0.69);
    s.height += studioSize * height * a;
    s.rough += 0.14 * (mask - 0.5) * d.amount;
  }
}
`;
