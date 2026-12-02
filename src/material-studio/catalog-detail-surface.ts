import { effectIndex as e } from './catalog-effects.ts';
import { layoutSurface } from './catalog.ts';

export const substanceDetails = /* glsl */`
void studioTreeBark(StudioDetailContext d, inout StudioSample s) {
  // The elongated cells follow the trunk's local Y axis on every cut of the material.
  vec3 point = d.p * d.f;
  vec2 sideways = studioSpin(point.xz, 0.58);
  vec3 p = vec3(sideways.x, point.y, sideways.y);
  vec3 rates = vec3(8.1, 1.73, 5.2);
  vec3 q = p * rates;
  q.xz += 0.83 * studioWarp(p * vec3(4.5, 1.55, 4.5) + 17.2).xz;
  q.y += 1.58 * studioNoise(p * vec3(5.3, 0.84, 5.3) + 31.2) + dot(q.xz, vec2(0.27, -0.21));
  q += 0.13 * studioWarp(p * vec3(24.0, 13.0, 24.0) + 41.7);
  StudioVoronoiCell plate = studioVoronoiCell(q, vec3(12.1, 16.8, 53.7));
  vec3 pick = studioHash3(plate.id + 26.4);
  float edge = studioVoronoiBorder(plate, rates.x / rates);

  // Separate a dark furrow, broken edge, and nearly flat plate face by their distance from the split.
  float fine = studioNoise(p * vec3(122.0, 91.0, 122.0) + 72.9);
  float plateGrain = studioNoise(p * vec3(41.0, 23.0, 37.0) + 19.2);
  float weather = studioFbm(p * vec3(7.8, 4.2, 7.8) + 8.3);
  // Taper fissures through intact bark. Crosswise splits are shallower than lengthwise furrows.
  float ridgeBoundary = smoothstep(0.42, 0.64, max(abs(plate.separation.x), abs(plate.separation.z)));
  float broken = smoothstep(0.27, 0.69, studioNoise(p * vec3(10.5, 2.9, 9.8) + 56.3));
  float depth = mix(0.12 + 0.54 * broken, 0.27 + 0.73 * broken, ridgeBoundary);
  float furrow = mix(0.022, 0.058, weather) * mix(0.55, 1.0, depth);
  float shoulder = mix(0.074, 0.151, pick.x) + 0.045 * plateGrain;
  float face = smoothstep(furrow, furrow + 0.52 * shoulder, edge);
  float crown = smoothstep(furrow * 0.35, furrow + shoulder, edge);
  float lip = face * (1.0 - crown) * smoothstep(0.32, 0.74, plateGrain);

  float fineWeight = 1.0 - smoothstep(0.005, 0.027, d.aa);
  float fibers = studioNoise(p * vec3(105.0, 14.0, 105.0) + 49.8);
  float flake = smoothstep(0.46, 0.68, plateGrain + 0.23 * (fine - 0.5));
  float split = studioStripe(dot(q.xz, vec2(0.93, 0.36)) * 2.3 + 0.35 * pick.y, 0.027, 0.048)
    * smoothstep(0.54, 0.78, studioNoise(q * vec3(2.0, 2.7, 2.0) + 11.0)) * face * fineWeight;
  vec3 ground = studioTint * (0.72 + 0.28 * weather + 0.16 * flake);
  vec3 outer = ground * (0.74 + 0.48 * pick.y);
  outer += studioTint * vec3(0.27, 0.31, 0.34) * flake * weather;
  outer *= 1.0 + fineWeight * (0.32 * (fine - 0.5) + 0.18 * (fibers - 0.5)) - 0.54 * split;
  outer = mix(outer, studioTint * vec3(1.32, 0.99, 0.72), lip * 0.55);
  vec3 inner = studioTint * vec3(0.24, 0.21, 0.19) * (0.78 + 0.38 * plateGrain);
  float moss = smoothstep(0.61, 0.83, weather) * smoothstep(0.36, 0.69, plateGrain);
  inner = mix(inner, studioTint * vec3(0.36, 0.56, 0.23), moss * 0.58);
  vec3 color = mix(mix(ground, inner, depth), outer, face);

  float tilt = dot(plate.local.xz, (pick.xz - 0.5)) * 0.008;
  float height = mix(0.008 - 0.015 * depth, 0.008 + 0.008 * pick.z + tilt, crown)
    + face * (0.0037 * (flake - 0.5) + fineWeight * (0.0021 * (fine - 0.5) + 0.0013 * (fibers - 0.5)))
    - 0.004 * split;
  s.color = mix(s.color, color, d.amount);
  s.rough = mix(s.rough, studioRoughness + 0.07 * (1.0 - face) + 0.055 * (flake - 0.5), d.amount);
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
void studioScuteShell(StudioDetailContext d, bool alien, inout StudioSample s) {
  vec3 p = d.p * d.f;
  vec3 frame = mat3(0.80, 0.36, -0.48, 0.0, 0.80, 0.60, 0.60, -0.48, 0.64) * p;
  frame *= vec3(5.8, 4.3, 6.1);
  // A continuous 3D field gives the same plates to every surface and UV island.
  vec3 q = frame + 0.59 * studioWarp(frame * 0.87 + 17.2);
  StudioVoronoiCell cell = studioVoronoiCell(q, vec3(15.3, 48.1, 32.7));
  // The distance gap stays continuous when a different neighbor becomes second closest.
  float border = 0.58 * (length(cell.local - cell.separation) - length(cell.local));
  vec3 pick = studioHash3(cell.id + 28.7);
  float aa = min(0.080, d.aa * 2.7);
  float face = smoothstep(0.031, 0.084 + aa, border);
  float shoulder = face * (1.0 - smoothstep(0.089, 0.20 + aa, border));
  float dome = smoothstep(0.038, 0.31 + aa, border) * (1.0 - min(0.35, 0.42 * dot(cell.local, cell.local)));
  float fade = 1.0 - smoothstep(0.034, 0.085, d.aa);
  float grain = studioNoise(q * vec3(23.0, 35.0, 23.0) + 34.6);
  float layers = 0.5 + 0.5 * sin(26.0 * length(cell.local * vec3(1.1, 0.76, 1.0)) + 0.55 * grain);
  float shellTexture = (0.19 * (grain - 0.5) + 0.10 * (layers - 0.5)) * fade;
  vec3 plate = studioTint * mix(0.67, 1.43, pick.y);
  if (alien) {
    float hue = smoothstep(0.26, 0.75, studioFbm(frame * 0.79 + 54.5));
    vec3 sheen = mix(vec3(0.041, 0.17, 0.17), vec3(0.15, 0.048, 0.20), hue);
    plate = mix(plate, sheen, 0.47) + 0.14 * sheen * shoulder;
    s.coat = d.amount * fade * face * (0.50 + 0.26 * shoulder);
  }
  plate *= 0.85 + 0.23 * dome + shellTexture;
  vec3 joint = studioTint * vec3(0.16, 0.13, 0.18) * (0.80 + 0.32 * d.cloud);
  float strength = d.amount * fade;
  s.color = mix(s.color, mix(joint, plate, face), strength);
  s.rough = mix(s.rough, mix(0.84, studioRoughness + 0.14 * shellTexture - 0.10 * shoulder, face), strength);
  // Cell-specific height vanishes in the joint, so the change of ownership cannot tear the relief.
  float height = -0.005 * (1.0 - face) + 0.023 * dome * (0.77 + 0.30 * pick.x) + 0.004 * shellTexture * face;
  s.height = mix(s.height, studioSize * height, strength);
}

void studioCatalogDetail(StudioDetailContext d, inout StudioSample s) {
  if (studioEffect == ${e('alien-chitin')} || studioEffect == ${e('scutes')}) {
    studioScuteShell(d, studioEffect == ${e('alien-chitin')}, s);
    return;
  }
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
  } else if (studioEffect == ${e('scales')} || studioEffect == ${e('shells')} || studioEffect == ${e('feather')}) {
    float frequency = 13.0;
    vec2 tile = q * vec2(frequency, frequency * 0.85);
    tile.x += mod(floor(tile.y), 2.0) * 0.5;
    vec2 p = fract(tile) - 0.5;
    float arc = length(vec2(p.x, p.y + 0.51)) - 0.69;
    if (studioEffect == ${e('shells')}) arc = abs(fract(length(q * vec2(1.0, 1.35)) * frequency) - 0.5) - 0.21;
    if (studioEffect == ${e('feather')}) arc = abs(fract(p.y * 4.0 - abs(p.x) * 2.8) - 0.5) - 0.2;
    mask = studioInside(arc, 0.08);
    height = 0.023;
    pigment = studioTint * (0.51 + 0.74 * studioHash(vec3(floor(tile), studioSeed)));
  } else if (studioEffect == ${e('ornament')}) {
    #if STUDIO_FAMILY == 14
      if (studioLayoutSurface == ${layoutSurface.decorated}) {
        // Print directly into the glazed face color so the pigment has no height or roughness.
        vec2 local = d.local;
        float square = max(abs(local.x), abs(local.y));
        float aa = clamp(2.0 * d.aa / (d.f * min(studioElement.x, studioElement.y)), 0.012, 0.08);
        float rim = studioInside(abs(square - 0.80) - 0.019, aa)
          + 0.65 * studioInside(abs(square - 0.91) - 0.009, aa);
        vec2 design = local * d.f;
        float radius = length(design);
        float angle = atan(design.y, design.x + 1e-8);
        float bloom = studioInside(radius - 0.31 - 0.115 * cos(8.0 * angle), aa)
          * smoothstep(0.085, 0.11 + aa, radius);
        float center = studioInside(radius - 0.052, aa);
        vec2 inner = studioSpin(abs(design) - 0.48, -0.785398);
        float leaf = studioInside(length(inner / vec2(0.19, 0.055)) - 1.0, aa * 5.0);
        float stems = studioInside(studioSegment(abs(design), vec2(0.22), vec2(0.61)) - 0.014, aa);
        float ornament = max(max(bloom, center), max(leaf, stems)) * (1.0 - smoothstep(0.71, 0.78, square));
        vec3 ink = studioTint * vec3(0.38, 0.47, 0.65);
        s.color = mix(s.color, ink, s.coat * d.amount * clamp(max(ornament, rim), 0.0, 1.0));
        return;
      }
    #endif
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
