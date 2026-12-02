import { effectIndex as e } from './catalog-effects.ts';

export const weatherDetails = /* glsl */`
void studioCatalogDetail(StudioDetailContext d, inout StudioSample s) {
  vec3 p = d.p * d.f;
  vec2 q = d.q * d.f;
  float a = d.amount * d.projector;
  vec3 pigment = studioTint;
  float rough = studioRoughness, mask = 0.0, height = 0.0, metal = 0.0;
  if (studioEffect == ${e('glaze')}) {
    float coat = d.amount * s.elementMask * mix(0.78, 1.0, d.cloud);
    s.coat = max(s.coat, coat);
    s.rough = mix(s.rough, max(0.18, studioRoughness - 0.13), coat);
    s.height *= 1.0 - 0.41 * coat;
    return;
  }
  if (studioEffect == ${e('cracks')} || studioEffect == ${e('scar')}) {
    if (studioEffect == ${e('scar')}) {
      float spine = studioSegment(q + vec2(0.13 * sin(q.y * 12.0), 0), vec2(-0.18, -0.47), vec2(0.17, 0.49));
      mask = studioInside(spine - 0.035, 0.050);
      pigment *= vec3(1.26, 0.75, 0.73);
      height = 0.008;
    } else {
      StudioDetailContext field = d;
      field.f *= 3.5;
      mask = studioVoronoiCrack(field, 0.029) * smoothstep(0.37, 0.63, d.cloud + 0.11);
      height = -0.012;
      if (s.transmission > 0.1) {
        vec2 radial = q - vec2(0.13, 0.14) + 0.033 * studioWarp(p * 9.0).xy;
        float distance = length(radial);
        float angle = atan(radial.y, radial.x + 1e-7);
        float spokes = studioInside(abs(sin(angle * 5.5 + distance * 3.4)) * distance - 0.011, 0.016);
        float rings = studioStripe(distance * 4.6 + d.cloud * 0.38, 0.024, 0.047);
        mask = max(mask * 0.37, max(spokes, rings * 0.59) * studioInside(distance - 0.75, 0.20));
        pigment = mix(s.color, vec3(0.89), 0.82);
      } else pigment = s.color * 0.34;
      s.transmission *= 1.0 - 0.54 * a * mask;
    }
  } else if (studioEffect == ${e('chips')} || studioEffect == ${e('peeling')} || studioEffect == ${e('plaster')}
      || studioEffect == ${e('repair')} || studioEffect == ${e('mortar')}) {
    float rubble = studioFbm(p * 12.0);
    if (studioEffect == ${e('plaster')}) {
      mask = smoothstep(0.48, 0.635, d.cloud + 0.08 * rubble);
      pigment = vec3(0.61, 0.56, 0.45) * (0.79 + 0.29 * rubble);
      height = 0.014;
    } else if (studioEffect == ${e('mortar')} || studioEffect == ${e('repair')}) {
      mask = (1.0 - s.elementMask) * (studioEffect == ${e('repair')} ? smoothstep(0.39, 0.65, d.cloud) : 1.0);
      pigment = studioEffect == ${e('repair')} ? vec3(0.43, 0.38, 0.31) : vec3(0.21, 0.12, 0.08);
      rough = 0.88;
    } else {
      float edge = smoothstep(0.50, 1.03, max(abs(studioTilePoint(d).x), abs(studioTilePoint(d).y)));
      mask = smoothstep(0.53, 0.73, rubble * 0.72 + d.cloud * 0.28 + 0.15 * edge);
      height = -0.014;
      pigment = mix(studioTint * 0.49, studioTint * 0.81, d.grain);
      if (studioEffect == ${e('peeling')}) pigment = d.grain > 0.48 ? vec3(0.44, 0.34, 0.22) : vec3(0.33, 0.26, 0.17);
      rough = 0.76;
    }
  } else if (studioEffect == ${e('bubbles')} || studioEffect == ${e('droplets')} || studioEffect == ${e('rain')} || studioEffect == ${e('soap')}) {
    vec2 cell = q * (studioEffect == ${e('rain')} ? vec2(10.0, 6.0) : vec2(9.5, 10.5));
    if (studioEffect == ${e('rain')}) cell.y += studioTime * 3.6;
    vec2 id = floor(cell);
    vec3 random = studioHash3(vec3(id, studioSeed));
    vec2 local = fract(cell) - (0.23 + 0.54 * random.xy);
    float radius = (0.11 + 0.24 * random.z) * (studioEffect == ${e('soap')} ? 1.2 : 1.0);
    float distance = length(local * vec2(1.0, studioEffect == ${e('rain')} ? 0.38 : 1.0));
    float ring = studioInside(abs(distance - radius) - 0.024, 0.045 + d.aa);
    float dome = studioInside(distance - 0.14 * radius, radius);
    mask = (studioEffect == ${e('bubbles')} || studioEffect == ${e('soap')} ? ring : 0.55 * ring + 0.45 * dome)
      * smoothstep(0.10, 0.34, random.x);
    pigment = studioEffect == ${e('soap')} ? studioRainbow(2.3 * dome + random.z) : mix(studioTint, vec3(0.85), 0.45);
    rough = 0.15;
    height = 0.026 * dome;
    s.transmission *= 1.0 - 0.35 * a * mask;
  } else if (studioEffect == ${e('frost')} || studioEffect == ${e('mold')} || studioEffect == ${e('moss')} || studioEffect == ${e('verdigris')}) {
    StudioCell crystals = studioCells(p * vec3(12.0, 17.0, 12.0));
    float tip = studioInside(crystals.distance - 0.19, 0.32);
    float shaded = d.cloud * 0.65 + tip * 0.37 + max(d.n.y, 0.0) * 0.12;
    mask = smoothstep(0.30, 0.70, shaded);
    if (studioEffect == ${e('frost')}) pigment = mix(vec3(0.52, 0.69, 0.78), vec3(0.87, 0.91, 0.93), tip);
    else if (studioEffect == ${e('verdigris')}) pigment = mix(vec3(0.040, 0.20, 0.15), vec3(0.21, 0.42, 0.34), tip);
    else if (studioEffect == ${e('mold')}) pigment = mix(vec3(0.12, 0.19, 0.17), vec3(0.72, 0.72, 0.65), tip);
    else pigment = mix(vec3(0.045, 0.085, 0.015), vec3(0.21, 0.32, 0.068), tip);
    height = 0.017 * tip;
    rough = 0.83;
    s.transmission *= 1.0 - 0.92 * a * mask;
  } else if (studioEffect == ${e('wet')} || studioEffect == ${e('puddle')} || studioEffect == ${e('interference')}) {
    mask = smoothstep(0.40, 0.62, d.cloud + 0.13 * d.grain);
    if (studioEffect == ${e('puddle')}) {
      mask *= smoothstep(0.62, 0.99, d.n.y);
      s.transmission *= 0.24 + 0.76 * mask;
    }
    pigment = s.color * (0.52 + 0.24 * d.cloud);
    if (studioEffect == ${e('interference')}) {
      #if STUDIO_FAMILY == 13
        float bands = dot(p, vec3(9.0, -7.0, 5.0));
      #else
        float bands = q.x * 9.0 - q.y * 7.0;
      #endif
      float phase = 1.6 * d.cloud + 0.31 * sin(bands);
      pigment = mix(s.color, studioRainbow(phase), 0.45);
    }
    rough = 0.09 + 0.10 * d.cloud;
    height = 0.0016;
    metal = s.metal;
    s.coat = max(s.coat, a * mask * 0.57);
  } else if (studioEffect == ${e('wrinkles')} || studioEffect == ${e('folds')} || studioEffect == ${e('scratches')}) {
    bool scratches = studioEffect == ${e('scratches')};
    vec2 warped = q + studioWarp(p * 6.2).xy * (scratches ? 0.032 : 0.14);
    float line = studioSurfaceNoise(warped * (scratches ? vec2(155.0, 6.0) : vec2(24.0, 5.2)));
    mask = smoothstep(0.50, 0.85, line) * (0.39 + 0.61 * d.cloud);
    height = scratches ? -0.0024 : 0.022;
    pigment = s.color * (scratches ? 1.22 : 0.63);
    metal = s.metal;
    rough = min(0.94, s.rough + 0.22);
  } else {
    float vertically = studioSurfaceNoise(vec2(q.x * 27.0, q.y * 3.1));
    if (studioEffect == ${e('splat')}) {
      float radial = length(q * vec2(1.14, 1.0));
      float edge = 0.28 + 0.13 * sin(7.0 * atan(q.y, q.x + 1e-8)) + 0.17 * (d.grain - 0.5);
      mask = max(studioInside(radial - edge, 0.041),
        smoothstep(0.72, 0.91, studioNoise(p * 27.0)) * studioInside(radial - 0.54, 0.09));
    } else if (studioEffect == ${e('freckles')}) {
      mask = smoothstep(0.67, 0.92, studioNoise(p * 31.0)) * (0.35 + 0.65 * d.cloud);
      pigment *= vec3(0.61, 0.49, 0.41);
    } else if (studioEffect == ${e('streak')} || studioEffect == ${e('drips')}) {
      mask = smoothstep(0.47, 0.78, 0.76 * vertically + 0.24 * d.cloud);
      if (studioEffect == ${e('drips')}) mask *= studioInside(q.y + 0.11, 0.34);
      if (!studioProjector) pigment = studioEffect == ${e('streak')} ? s.color * 0.59 + vec3(0.25) : studioTint * 0.76;
    } else {
      mask = smoothstep(0.38, 0.72, d.cloud + 0.16 * d.grain);
      pigment = studioEffect == ${e('scorch')} ? min(studioTint, vec3(0.059, 0.044, 0.030)) : studioTint * 0.48;
      s.transmission *= 1.0 - 0.62 * a * mask;
    }
    if (!studioProjector && studioEffect == ${e('splat')}) pigment *= 1.36;
    rough = 0.76 + 0.13 * d.grain;
  }
  studioLayer(s, pigment, rough, metal, height, a * mask);
  if (studioProjector) s.mark = a * mask;
}
`;

export const organicDetails = /* glsl */`
void studioCatalogDetail(StudioDetailContext d, inout StudioSample s) {
  vec3 p = d.p * d.f;
  vec2 q = d.q * d.f;
  float mask = 0.0, height = 0.0, rough = studioRoughness;
  vec3 pigment = studioTint * 0.57;
  if (studioEffect == ${e('leaf')} || studioEffect == ${e('leaves')} || studioEffect == ${e('litter')}) {
    vec2 local = q;
    if (studioEffect != ${e('leaf')}) {
      vec2 tile = q * 7.2;
      vec3 random = studioHash3(vec3(floor(tile), studioSeed));
      local = studioSpin(fract(tile) - 0.5, studioTau * random.x) * vec2(2.1, 1.5);
      pigment *= 0.71 + 0.72 * random.z;
    }
    float middle = studioInside(abs(local.x) - 0.016, 0.021);
    float vein = studioStripe((local.y + 1.4 * abs(local.x)) * 7.2, 0.049, 0.064);
    float outline = studioInside(length(local * vec2(1.96, 0.90)) - 0.54, 0.080);
    mask = max(middle, 0.74 * vein) * outline;
    if (studioEffect != ${e('leaf')}) mask = max(mask, 0.70 * outline);
    height = 0.018 * outline;
    pigment = mix(pigment, studioTint * vec3(1.24, 1.12, 0.72), 0.57 * middle);
  } else if (studioEffect == ${e('grass')}) {
    float stems = studioSurfaceNoise(q * vec2(78.0, 12.0) + 0.72 * sin(q.y * 32.0));
    float patches = smoothstep(0.28, 0.68, d.cloud);
    mask = smoothstep(0.39, 0.74, stems + 0.16 * patches);
    pigment = studioTint * vec3(0.56 + 0.62 * stems, 0.67 + 0.54 * stems, 0.31 + 0.52 * stems);
    height = (0.009 + 0.024 * patches) * stems;
  } else if (studioEffect == ${e('juiced')} || studioEffect == ${e('swirls')}) {
    float waves = sin((p.x + 0.49 * sin(p.y * 4.9) + 0.37 * studioFbm(p * 6.0)) * 16.0);
    if (studioEffect == ${e('juiced')}) {
      float angle = atan(q.y, q.x + 1e-8);
      float rind = studioInside(abs(sin(angle * 5.0)) - 0.061, 0.092);
      float tissue = studioFbm(p * 31.0);
      mask = max(rind, smoothstep(0.54, 0.78, tissue));
      pigment = mix(studioTint * 0.88, vec3(0.90, 0.69, 0.37), rind);
      height = 0.011 * tissue;
    } else {
      mask = smoothstep(0.10, 0.88, waves);
      pigment = mix(studioTint * 0.51, vec3(0.68, 0.53, 0.37), 0.20);
      height = 0.007 * waves;
    }
  } else if (studioEffect == ${e('mycelium')} || studioEffect == ${e('luminous')}) {
    StudioDetailContext field = d;
    field.f *= studioEffect == ${e('luminous')} ? 5.6 : 9.4;
    float network = studioVoronoiCrack(field, 0.037);
    mask = network * smoothstep(0.36, 0.73, d.cloud + 0.10 * d.grain);
    pigment = studioEffect == ${e('luminous')} ? studioTint * 1.66 : vec3(0.73, 0.68, 0.57);
    if (studioEffect == ${e('luminous')}) s.emission += studioTint * 3.4 * mask * d.amount;
    height = 0.007;
  } else {
    float warp = studioFbm(p * vec3(2.8, 0.7, 3.3));
    float bands = atan(p.z, p.x + 1e-6) * (studioEffect == ${e('melon')} ? 8.0 : 3.0);
    mask = smoothstep(0.12, 0.73, sin(bands + warp * 5.6));
    height = 0.002;
  }
  studioLayer(s, pigment, rough, 0.0, height, mask * d.amount);
}
`;
