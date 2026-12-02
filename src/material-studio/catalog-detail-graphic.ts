import { effectIndex as e } from './catalog-effects.ts';

export const graphicDetails = /* glsl */`
float studioMarking(vec2 p, float aa) {
  float stem = studioSegment(p, vec2(0, -0.44), vec2(0, 0.38));
  float chevron = min(studioSegment(p, vec2(0.0, 0.39), vec2(-0.27, 0.10)),
    studioSegment(p, vec2(0.0, 0.39), vec2(0.27, 0.10)));
  return studioInside(min(stem, chevron) - 0.061, aa);
}

float studioDigits(vec2 q, float aa) {
  float column = floor((q.x + 0.51) * 3.0);
  vec2 p = vec2(fract((q.x + 0.51) * 3.0) - 0.5, q.y * 2.4);
  // Three segmented numerals make a self-contained default label.
  float top = studioSegment(p, vec2(-0.25, 0.43), vec2(0.25, 0.43));
  float bottom = studioSegment(p, vec2(-0.25, -0.43), vec2(0.25, -0.43));
  float left = studioSegment(p, vec2(-0.29, -0.39), vec2(-0.29, 0.39));
  float right = studioSegment(p, vec2(0.29, -0.39), vec2(0.29, 0.39));
  float middle = studioSegment(p, vec2(-0.25, 0), vec2(0.25, 0));
  float one = min(right, bottom);
  float zero = min(min(top, bottom), min(left, right));
  float three = min(min(top, bottom), min(middle, right));
  float stroke = column < 1.0 ? zero : column < 2.0 ? one : three;
  return studioInside(stroke - 0.052, max(0.012, aa)) * step(0.0, column) * (1.0 - step(3.0, column));
}

void studioCatalogDetail(StudioDetailContext d, inout StudioSample s) {
  vec2 q = d.q * d.f;
  float aa = clamp(d.aa * 2.0, 0.006, 0.049);
  vec3 pigment = studioTint;
  float mask = 0.0;
  if (studioEffect == ${e('pixels')} || studioEffect == ${e('toon')} || studioEffect == ${e('voxels')}) {
    float resolution = studioEffect == ${e('voxels')} ? 7.4 : 24.0;
    vec3 grid = floor(d.p * d.f * resolution + 0.5);
    float stepNoise = studioNoise(grid * vec3(0.23, 0.19, 0.27));
    float bands = studioEffect == ${e('toon')} ? 4.0 : 6.0;
    vec3 poster = round(clamp(s.color * 1.38, 0.0, 1.0) * bands) / bands;
    s.color = mix(s.color, poster * (0.69 + 0.43 * stepNoise), d.amount);
    s.rough = mix(s.rough, round(s.rough * 4.0) * 0.25, d.amount);
    if (studioEffect == ${e('voxels')}) s.height += studioSize * stepNoise * 0.024;
    return;
  }
  if (studioEffect == ${e('camo')} || studioEffect == ${e('watercolor')}) {
    float wash = studioFbm(d.p * d.f * 5.1 + 2.3 * studioWarp(d.p * 3.8));
    if (studioEffect == ${e('camo')}) {
      pigment = wash < 0.40 ? vec3(0.066, 0.078, 0.039) : wash < 0.52 ? studioTint * 0.63
        : wash < 0.61 ? vec3(0.26, 0.23, 0.13) : studioTint * 1.51;
    } else {
      pigment = mix(vec3(0.78, 0.66, 0.44), studioTint * vec3(0.59, 1.05, 1.10), smoothstep(0.31, 0.71, wash));
      pigment *= 0.83 + 0.22 * d.grain;
    }
    s.color = mix(s.color, pigment, d.amount);
    return;
  }
  if (studioEffect == ${e('lane')}) {
    mask = studioInside(abs(q.x) - 0.077, aa) * studioInside(abs(q.y) - 0.37, aa);
    mask *= 0.79 + 0.21 * smoothstep(0.15, 0.6, d.grain);
  } else if (studioEffect == ${e('markings')}) {
    vec2 cell = studioProjector ? q : (fract(q * 2.0) - 0.5);
    mask = studioMarking(cell, aa);
  } else if (studioEffect == ${e('text')} || studioEffect == ${e('label')}) {
    mask = studioDigits(q, aa);
    if (studioEffect == ${e('label')}) {
      float card = studioInside(-studioBoxEdge(q, vec2(0.46, 0.29), 0.046), aa);
      pigment = mix(studioTint, vec3(0.071, 0.067, 0.047), mask);
      mask = card;
    }
  } else if (studioEffect == ${e('stencil')}) {
    float triangle = max(q.y - 0.37, -q.y - 0.29);
    triangle = max(triangle, abs(q.x) + 0.60 * q.y - 0.26);
    float exclamation = max(abs(q.x) - 0.026, abs(q.y - 0.038) - 0.15);
    mask = studioInside(triangle, aa) * (1.0 - max(studioInside(exclamation, aa),
      studioInside(length(q + vec2(0, 0.19)) - 0.04, aa)));
  } else if (studioEffect == ${e('fingerprint')}) {
    vec2 uv = studioSpin(q, 0.28) * vec2(1.24, 0.83);
    float r = length(uv + studioWarp(vec3(uv * 4.0, 6.0)).xy * 0.09);
    mask = studioStripe(r * 39.0, 0.13, 0.096) * studioInside(r - 0.36, 0.12);
    pigment = mix(s.color, studioTint, 0.44);
  } else if (studioEffect == ${e('impact')}) {
    float r = length(q);
    float edge = 0.09 + 0.033 * cos(9.0 * atan(q.y, q.x + 1e-8)) + 0.09 * d.grain;
    float core = studioInside(r - 0.09, aa);
    mask = studioInside(r - edge, 0.040);
    pigment = mix(studioTint * 1.6, studioTint * 0.23, core);
    s.height += studioSize * 0.016 * (mask - 2.1 * core) * d.projector;
  } else if (studioEffect == ${e('graffiti')}) {
    float a = studioSegment(q, vec2(-0.43, -0.35), vec2(-0.19, 0.26));
    float b = studioSegment(q, vec2(-0.19, 0.26), vec2(0.06, -0.24));
    float c = studioSegment(q, vec2(0.06, -0.24), vec2(0.39, 0.36));
    float stroke = min(min(a, b), c);
    mask = studioInside(stroke - 0.076, 0.045) * (0.62 + 0.38 * d.grain);
    pigment = mix(studioTint, studioRainbow(q.x + 0.23), 0.37);
  } else {
    float brush = studioSurfaceNoise(q * vec2(21.0, 66.0));
    mask = studioInside(abs(q.y + 0.23 * q.x) - 0.19 - 0.08 * brush, 0.054);
    mask *= studioInside(abs(q.x) - 0.45, 0.041) * (0.45 + 0.55 * brush);
  }
  float alpha = mask * d.amount * d.projector;
  studioLayer(s, pigment, studioRoughness, 0.0, 0.0019, alpha);
  if (studioProjector) s.mark = alpha;
}
`;

export const specialDetails = /* glsl */`
void studioCatalogDetail(StudioDetailContext d, inout StudioSample s) {
  vec2 q = d.q * d.f;
  if (studioEffect == ${e('waves')} || studioEffect == ${e('caustics')}) {
    float time = studioTime;
    float flow = sin(q.x * 17.0 + q.y * 8.0 - time * 1.90);
    float ripple = sin(-q.x * 11.0 + q.y * 23.0 + 0.67 * flow - time * 1.33);
    float wave = 0.57 * flow + 0.43 * ripple;
    if (studioEffect == ${e('waves')}) {
      s.height += studioSize * d.amount * 0.039 * wave;
      s.rough = clamp(s.rough + d.amount * 0.045 * wave, 0.04, 1.0);
      s.color *= 0.77 + 0.23 * (wave + 1.0);
    } else {
      float caustic = pow(clamp(0.73 + 0.27 * wave, 0.0, 1.0), 5.0);
      s.color *= 0.75 + d.amount * 0.69 * caustic;
    }
    return;
  }
  if (studioEffect == ${e('stained')}) {
    vec2 panel = q * 6.0;
    vec3 p = vec3(panel, 9.2);
    p.xy += 0.41 * studioWarp(p).xy;
    StudioCell mosaic = studioCells(p);
    float pick = studioHash(mosaic.id + 14.1);
    float leading = studioInside(mosaic.edge - 0.042, 0.031);
    s.color = mix(mix(studioRainbow(pick), studioTint, 0.39), vec3(0.052, 0.058, 0.059), leading);
    s.transmission *= 1.0 - leading * d.amount;
    s.height += studioSize * 0.013 * leading;
    return;
  }
  float mask = 0.0;
  vec3 glow = studioTint;
  if (studioEffect == ${e('hologram')} || studioEffect == ${e('shield')}) {
    float scan = studioStripe(q.y * 31.0 - studioTime * 4.3, 0.12, 0.096);
    float pulse = 0.52 + 0.48 * sin(q.y * 14.0 - studioTime * 2.7);
    mask = scan * (0.23 + 0.77 * pulse);
    if (studioEffect == ${e('shield')}) {
      StudioDetailContext field = d;
      field.f *= 7.0;
      float mesh = studioVoronoiCrack(field, 0.039);
      mask = max(mask * 0.36, mesh * (0.44 + 0.56 * pulse));
    }
    s.opacity *= 0.24 + 0.76 * mask;
  } else if (studioEffect == ${e('panel-lights')} || studioEffect == ${e('runes')} || studioEffect == ${e('neon')}) {
    vec2 cell = fract(q * (studioEffect == ${e('panel-lights')} ? 1.0 : 2.4)) - 0.5;
    if (studioEffect == ${e('panel-lights')}) {
      mask = studioInside(length(cell - vec2(0.26, 0.17)) - 0.024, 0.009);
      glow = vec3(0.10, 0.93, 0.49);
    } else {
      vec2 p = studioEffect == ${e('neon')} ? cell : studioSpin(cell, 0.27);
      float leg = studioSegment(p, vec2(0, -0.29), vec2(0, 0.29));
      float arm = studioSegment(p, vec2(0, 0.22), vec2(0.24, 0.035));
      float branch = studioSegment(p, vec2(0.0, -0.12), vec2(-0.22, 0.05));
      float distance = min(leg, min(arm, branch));
      if (studioEffect == ${e('neon')}) distance = abs(length(p * vec2(1.0, 1.19)) - 0.28);
      mask = studioInside(distance - 0.019, 0.022);
      s.height += studioSize * 0.014 * mask;
    }
  } else {
    StudioDetailContext field = d;
    field.f *= 4.5;
    mask = studioVoronoiCrack(field, studioEffect == ${e('magma')} ? 0.095 : 0.041);
    if (studioEffect == ${e('magma')} || studioEffect == ${e('lava')}) {
      glow = mix(vec3(0.91, 0.058, 0.004), vec3(1.0, 0.63, 0.035), d.grain);
      if (studioEffect == ${e('lava')}) glow = vec3(0.14, 0.085, 0.063);
    } else if (studioTint.r > 1.5 * studioTint.b) {
      glow = vec3(1.0, 0.23, 0.024);
    } else {
      glow = mix(studioTint, vec3(0.13, 0.51, 0.95), 0.63);
    }
    s.height -= studioSize * 0.022 * mask;
  }
  mask *= d.amount;
  studioLayer(s, glow, studioRoughness, 0.0, 0.0, mask);
  if (studioOptics.z > 0.0) s.emission += glow * (4.0 * mask);
}
`;
