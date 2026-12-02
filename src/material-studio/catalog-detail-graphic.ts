import { effectIndex as e } from './catalog-effects.ts';

export const graphicDetails = /* glsl */`
vec3 studioPixelWoodPoint(vec3 p) {
  if (studioEffect != ${e('pixel-wood')}) return p;
  // Sampling the wood once at each cell center gives every point in the cell the same grain.
  float density = 12.0 * studioDetail.y;
  return (floor(p * density) + 0.5) / density;
}

void studioCatalogDetail(StudioDetailContext d, inout StudioSample s) {
  if (studioEffect == ${e('pixel-wood')}) {
    vec3 luminance = vec3(0.2126, 0.7152, 0.0722);
    float level = dot(s.color, luminance) / max(dot(studioTint, luminance), 0.001);
    float tone = floor(7.0 * clamp((level - 0.28) / 1.02, 0.0, 0.9999)) / 6.0;
    vec3 dark = studioTint * vec3(0.41, 0.34, 0.29);
    vec3 light = studioTint * vec3(1.45, 1.36, 1.22) + vec3(0.030, 0.018, 0.009);
    s.color = mix(s.color, mix(dark, light, tone), d.amount);
    s.rough = studioRoughness;
    // A flat normal keeps cell boundaries as color steps instead of bumps in the wood.
    s.height = 0.0;
    return;
  }
  if (studioEffect == ${e('camo')} || studioEffect == ${e('watercolor')}) {
    float wash = studioFbm(d.p * d.f * 5.1 + 2.3 * studioWarp(d.p * 3.8));
    vec3 pigment;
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
  float resolution = studioEffect == ${e('voxels')} ? 7.4 : 24.0;
  vec3 grid = floor(d.p * d.f * resolution + 0.5);
  float stepNoise = studioNoise(grid * vec3(0.23, 0.19, 0.27));
  float bands = studioEffect == ${e('toon')} ? 4.0 : 6.0;
  vec3 poster = round(clamp(s.color * 1.38, 0.0, 1.0) * bands) / bands;
  s.color = mix(s.color, poster * (0.69 + 0.43 * stepNoise), d.amount);
  s.rough = mix(s.rough, round(s.rough * 4.0) * 0.25, d.amount);
  if (studioEffect == ${e('voxels')}) s.height += studioSize * stepNoise * 0.024;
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
    // Each scan plane keeps one phase across the whole part, including bevels and UV seams.
    vec3 p = d.p * d.f;
    float interval = 31.0 * d.aa;
    float scan = studioStripe(p.y * 31.0 - studioTime * 4.3, 0.12, 0.096 + min(0.08, interval * 0.32));
    scan = mix(scan, 0.336, smoothstep(0.19, 0.62, interval));
    float pulse = 0.52 + 0.48 * sin(p.y * 14.0 - studioTime * 2.7);
    mask = scan * (0.23 + 0.77 * pulse);
    if (studioEffect == ${e('shield')}) {
      vec3 frame = mat3(0.80, 0.36, -0.48, 0.0, 0.80, 0.60, 0.60, -0.48, 0.64) * (p * 7.0);
      vec3 warped = frame + 0.21 * studioWarp(frame * 1.14 + 34.8);
      StudioVoronoiCell cell = studioVoronoiCell(warped, vec3(19.4, 32.7, 74.1));
      float border = 0.58 * studioVoronoiDistanceGap(cell);
      float aa = min(0.037, 1.8 * d.aa);
      float mesh = 1.0 - smoothstep(max(0.0, 0.022 - aa), 0.047 + aa, border);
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
    // Use one material-space field for the fissures, glow, and relief across the entire part.
    vec3 p = d.p * (4.5 * d.f);
    vec3 warped = p + 0.68 * studioWarp(p * 1.07 + 19.7) + 0.10 * studioWarp(p * 3.4 + 51.6);
    StudioVoronoiCell cell = studioVoronoiCell(warped, vec3(22.1, 39.8, 75.6));
    float border = 0.58 * studioVoronoiDistanceGap(cell);
    bool molten = studioEffect == ${e('magma')};
    float width = (molten ? 0.071 : 0.039) * mix(0.74, 1.26, d.cloud);
    float aa = min(0.027, d.aa * 1.72);
    mask = 1.0 - smoothstep(max(0.0, 0.61 * width - aa), 1.22 * width + aa, border);
    if (molten) {
      float center = 1.0 - smoothstep(0.0, width, border);
      float heat = smoothstep(0.25, 0.75, studioNoise(p * 2.6 + 18.7));
      glow = mix(vec3(0.89, 0.065, 0.004), vec3(1.0, 0.58, 0.036), center * (0.52 + 0.48 * heat));
    } else if (studioEffect == ${e('lava')}) {
      glow = vec3(0.14, 0.085, 0.063);
    } else if (studioTint.r > 1.5 * studioTint.b) {
      glow = vec3(1.0, 0.23, 0.024);
    } else {
      glow = mix(studioTint, vec3(0.13, 0.51, 0.95), 0.63);
    }
    s.height -= studioSize * 0.022 * mask * d.amount;
  }
  mask *= d.amount;
  studioLayer(s, glow, studioRoughness, 0.0, 0.0, mask);
  if (studioOptics.z > 0.0) s.emission += glow * (4.0 * mask);
}
`;
