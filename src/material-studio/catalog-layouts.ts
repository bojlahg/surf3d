import { layoutPlane, layoutShape, layoutSurface } from './catalog.ts';

// Layout coordinates use meters at the default projection scale.
export const catalogLayouts = /* glsl */`
uniform vec2 studioElement;
uniform vec3 studioJoint;
uniform int studioLayout;
uniform int studioLayoutSurface;
uniform int studioLayoutPlane;
uniform float studioLayoutDepth;
uniform float studioLayoutRelief;

vec3 studioLayoutFrame(vec3 p) {
  if (studioLayoutPlane == ${layoutPlane.xz}) return p.xzy;
  if (studioLayoutPlane == ${layoutPlane.zy}) return p.zyx;
  return p;
}

struct StudioElement {
  vec2 id;
  vec2 local;
  vec2 halfSize;
  float edge;
  float profile;
};

StudioElement studioRect(vec2 id, vec2 local, vec2 pitch, float gap, float corners) {
  vec2 size = max(pitch - gap, vec2(0.001));
  vec2 halfSize = size * 0.5;
  return StudioElement(id, local, halfSize, studioBoxEdge(local, halfSize, corners), 0.0);
}

StudioElement studioCourses(vec2 q, vec2 pitch, float gap, float corners) {
  float row = floor(q.y / pitch.y);
  float y = mod(q.y, pitch.y) - 0.5 * pitch.y;
  float odd = mod(row, 2.0);
  if (studioLayout == ${layoutShape.flemish} || studioLayout == ${layoutShape.garden}) {
    float stretchers = studioLayout == ${layoutShape.garden} ? 3.0 : 1.0;
    float groupWidth = pitch.x * (stretchers + 0.5);
    float x = q.x + odd * pitch.x * 0.75;
    float group = floor(x / groupWidth);
    x -= group * groupWidth;
    float index = min(floor(x / pitch.x), stretchers);
    bool header = index == stretchers;
    float width = pitch.x * (header ? 0.5 : 1.0);
    return studioRect(vec2(group * (stretchers + 1.0) + index, row),
      vec2(x - index * pitch.x - 0.5 * width, y), vec2(width, pitch.y), gap, corners);
  }
  bool header = studioLayout == ${layoutShape.header}
    || (studioLayout == ${layoutShape.english} && odd > 0.0)
    || (studioLayout == ${layoutShape.common} && mod(row, 6.0) == 5.0);
  float width = header ? pitch.x * 0.5 : pitch.x;
  float shift = 0.0;
  if (studioLayout == ${layoutShape.running} || studioLayout == ${layoutShape.common}) shift = odd * width * 0.5;
  if (studioLayout == ${layoutShape.english}) shift = odd * pitch.x * 0.25;
  if (studioLayout == ${layoutShape.header}) shift = odd * width * 0.5;
  if (studioLayout == ${layoutShape.plank} || studioLayout == ${layoutShape.uneven}) {
    shift = studioHash(vec3(row, studioSeed, 56.3)) * pitch.x;
  }
  float x = q.x + shift;
  if (studioLayout == ${layoutShape.uneven}) {
    float index = floor(x / width);
    float position = x / width;
    float left = index + 0.46 * (studioHash(vec3(index, row, studioSeed + 24.1)) - 0.5);
    float right = index + 1.0 + 0.46 * (studioHash(vec3(index + 1.0, row, studioSeed + 24.1)) - 0.5);
    index += position < left ? -1.0 : position >= right ? 1.0 : 0.0;
    left = index + 0.46 * (studioHash(vec3(index, row, studioSeed + 24.1)) - 0.5);
    right = index + 1.0 + 0.46 * (studioHash(vec3(index + 1.0, row, studioSeed + 24.1)) - 0.5);
    return studioRect(vec2(index, row), vec2((position - 0.5 * (left + right)) * width, y),
      vec2((right - left) * width, pitch.y), gap, corners);
  }
  return studioRect(vec2(floor(x / width), row), vec2(mod(x, width) - 0.5 * width, y), vec2(width, pitch.y), gap, corners);
}

StudioElement studioParquet(vec2 q, vec2 pitch, float gap, float corners) {
  float unit = pitch.y;
  float count = clamp(floor(pitch.x / unit + 0.5), 2.0, 16.0);
  if (studioLayout == ${layoutShape.herringbone}) {
    q = mat2(0.70710678, 0.70710678, -0.70710678, 0.70710678) * q;
    vec2 grid = floor(q / unit);
    vec2 fraction = fract(q / unit);
    // Alternating diagonal bands give every point one owner among the perpendicular planks.
    float phase = mod(grid.x - grid.y, 2.0 * count);
    bool alongX = phase < count;
    float cell = alongX ? phase : 2.0 * count - 1.0 - phase;
    vec2 id = grid - (alongX ? vec2(cell, 0) : vec2(0, cell));
    vec2 local = (alongX ? fraction : fraction.yx) + vec2(cell - 0.5 * count, -0.5);
    return studioRect(id, local * unit, vec2(count, 1) * unit, gap, corners);
  }
  float blockWidth = count * unit;
  vec2 block = floor(q / blockWidth), within = mod(q, blockWidth);
  if (mod(block.x + block.y, 2.0) > 0.0) within = within.yx;
  float board = floor(within.y / unit);
  vec2 local = vec2(within.x - 0.5 * blockWidth, mod(within.y, unit) - 0.5 * unit);
  return studioRect(vec2(block.x * 16.0 + board, block.y), local, vec2(blockWidth, unit), gap, corners);
}

StudioElement studioHexagon(vec2 q, vec2 pitch, float gap) {
  vec2 scale = vec2(1.0, 1.15470054) / pitch;
  q *= scale;
  vec2 grid = vec2(1.0, 1.73205081);
  vec2 a = mod(q + 0.5 * grid, grid) - 0.5 * grid;
  vec2 b = mod(q, grid) - 0.5 * grid;
  vec2 local = dot(a, a) < dot(b, b) ? a : b;
  vec2 id = round((q - local) * 2.0 / grid);
  vec2 d = abs(local);
  float edge = (0.5 - max(d.x, dot(d, vec2(0.5, 0.8660254)))) * min(pitch.x, pitch.y) - gap * 0.5;
  return StudioElement(id, local / scale, (pitch - gap) * 0.5, edge, 0.0);
}

StudioElement studioIrregular(vec2 q, vec2 pitch, float gap) {
  q /= pitch;
  vec2 base = floor(q), local = fract(q);
  vec2 id = base, closest = vec2(0), next = vec2(0);
  float first = 10.0, second = 10.0;
  for (int i = -1; i <= 1; i++) for (int j = -1; j <= 1; j++) {
    vec2 neighbor = vec2(float(i), float(j));
    vec2 cell = base + neighbor;
    vec2 delta = neighbor + 0.20 + 0.60 * studioHash3(vec3(cell, studioSeed + 82.1)).xy - local;
    float distance = dot(delta, delta);
    if (distance < first) {
      second = first; next = closest; first = distance; closest = delta; id = cell;
    } else if (distance < second) {
      second = distance; next = delta;
    }
  }
  float edge = (second - first) / max(2.0 * length(next - closest), 0.0001);
  return StudioElement(id, -closest * pitch, 0.5 * pitch, edge * min(pitch.x, pitch.y) - gap * 0.5, 0.0);
}

float studioScallopBoundary(float x, float row) {
  float phase = (fract(x + mod(row, 2.0) * 0.5) - 0.5) * 2.0;
  return row + 0.61 * sqrt(max(0.0, 1.0 - phase * phase));
}

StudioElement studioPattern(vec2 q) {
  float gap = studioJoint.x;
  vec2 pitch = studioElement + gap;
  float corners = min(studioJoint.z, min(pitch.x, pitch.y) * 0.12);
  if (studioLayout == ${layoutShape.herringbone} || studioLayout == ${layoutShape.basket}) return studioParquet(q, pitch, gap, corners);
  if (studioLayout == ${layoutShape.hex}) return studioHexagon(q, pitch, gap);
  if (studioLayout == ${layoutShape.irregular}) return studioIrregular(q, pitch, gap);
  if (studioLayout == ${layoutShape.arch}) {
    float radius = length(q);
    float ring = floor(radius / pitch.y);
    float center = (ring + 0.5) * pitch.y;
    float count = max(3.0, round(6.283185307 * center / pitch.x));
    float spoke = (atan(q.x, q.y + 1e-10) / 6.283185307 + 0.5) * count + mod(ring, 2.0) * 0.5;
    float width = 6.283185307 * max(radius, pitch.y * 0.25) / count;
    return studioRect(vec2(mod(floor(spoke), count), ring), vec2((fract(spoke) - 0.5) * width, radius - center),
      vec2(width, pitch.y), gap, corners);
  }
  if (studioLayout == ${layoutShape.chevron}) {
    float columnWidth = 0.70710678 * pitch.x;
    float column = floor(q.x / columnWidth);
    float x = mod(q.x, columnWidth);
    float slope = mod(column, 2.0) * 2.0 - 1.0;
    float y = (q.y - slope * x) * 0.70710678;
    float strip = mod(y, pitch.y) - pitch.y * 0.5;
    float end = min(x, columnWidth - x) - gap * 0.5;
    float edge = min(end, (pitch.y - gap) * 0.5 - abs(strip));
    return StudioElement(vec2(column, floor(y / pitch.y)), vec2((x - columnWidth * 0.5) * 1.41421356, strip),
      vec2(pitch.x, pitch.y) * 0.5, edge, 0.0);
  }
  if (studioLayout == ${layoutShape.scallop}) {
    vec2 unit = q / pitch;
    float row = floor(unit.y);
    if (unit.y < studioScallopBoundary(unit.x, row)) row -= 1.0;
    float bottom = studioScallopBoundary(unit.x, row);
    float top = studioScallopBoundary(unit.x, row + 1.0);
    float column = unit.x + mod(row, 2.0) * 0.5;
    float x = fract(column) - 0.5;
    float edge = min((0.5 - abs(x)) * pitch.x, min(top - unit.y, unit.y - bottom) * pitch.y) - 0.5 * gap;
    return StudioElement(vec2(floor(column), row), vec2(x, unit.y - 0.5 * (top + bottom)) * pitch, 0.5 * pitch, edge, 0.0);
  }
  if (studioLayout == ${layoutShape.lantern} || studioLayout == ${layoutShape.interlock}) {
    float t = cos(6.283185307 * (q.y / pitch.y - 0.5));
    float bend = studioLayout == ${layoutShape.lantern} ? t : clamp(t * 2.0, -1.0, 1.0);
    q.x += pitch.x * 0.19 * bend;
  }
  StudioElement element = studioCourses(q, pitch, gap, corners);
  if (studioLayout == ${layoutShape.penny}) {
    vec2 p = q / pitch;
    float row = floor(p.y);
    p.x += mod(row, 2.0) * 0.5;
    element.id = vec2(floor(p.x), row);
    element.local = (fract(p) - 0.5) * pitch;
    element.edge = (1.0 - length(element.local / element.halfSize)) * min(element.halfSize.x, element.halfSize.y);
  }
  if (studioLayout == ${layoutShape.roof}) {
    vec2 f = element.local / (0.5 * pitch);
    float arch = max(1.0 - f.x * f.x, 0.0);
    element.profile = (0.16 + 0.84 * arch) * (1.28 - 0.62 * f.y);
  }
  return element;
}

vec3 studioGlazePalette(float random) {
  if (random < 0.18) return vec3(0.70, 0.66, 0.52);
  if (random < 0.37) return vec3(0.40, 0.51, 0.49);
  if (random < 0.55) return vec3(0.18, 0.37, 0.42);
  if (random < 0.72) return vec3(0.095, 0.24, 0.31);
  if (random < 0.88) return vec3(0.15, 0.29, 0.22);
  return vec3(0.31, 0.42, 0.30);
}

float studioLayerEdge(float z, out float layer, out float localDepth) {
  layer = 0.0;
  localDepth = z;
  if (studioLayoutDepth > 0.0) {
    float pitch = studioLayoutDepth + studioJoint.x;
    layer = floor(z / pitch + 0.5);
    localDepth -= layer * pitch;
    return 0.5 * studioLayoutDepth - abs(localDepth);
  }
  return 1e20;
}

vec3 studioElementColor(uint id) {
  return vec3(id & 255u, (id >> 8u) & 255u, id >> 16u) / 255.0;
}

vec3 studioVolumeElementColor(vec3 cell) {
  // Reserve black for mortar and encode all three indices so each stone keeps its ID across cuts.
  uint id = 1u + ((uint(mod(cell.z, 63.0)) << 18u) | ((uint(int(cell.x)) & 511u) << 9u) | (uint(int(cell.y)) & 511u));
  return studioElementColor(id);
}

void studioSetLayoutElement(StudioElement element, float layer, float face, inout StudioSample s) {
  s.element = element.local / max(element.halfSize, vec2(0.001));
  s.elementMask = face;
  if (face < 0.5) return;
  uint id = 1u + ((uint(studioLayoutPlane) << 22u) | ((uint(int(element.id.x)) & 2047u) << 11u) | (uint(int(element.id.y)) & 2047u));
  s.elementId = studioLayoutDepth > 0.0 ? studioVolumeElementColor(vec3(element.id, layer)) : studioElementColor(id);
}

struct StudioRubble {
  vec3 id;
  vec3 random;
  float edge;
  float crown;
  float height;
};

StudioRubble studioRubbleField(vec3 frame) {
  vec3 pitch = vec3(studioElement, studioLayoutDepth) + studioJoint.x;
  vec3 u = frame / pitch;
  vec3 seed = studioSeed * vec3(0.171, 0.081, 0.119);
  vec3 warped = u + 0.51 * studioWarp(u * 1.36 + seed);
  StudioVoronoiCell stone = studioVoronoiCell(warped, seed + 42.7);
  float edge = studioVoronoiBorder(stone, pitch) - 0.5 * studioJoint.x;
  vec3 random = studioHash3(stone.id + seed + 37.9);
  float shoulder = min(max(studioJoint.z * mix(0.77, 1.55, random.z), 0.001), 0.31 * min(min(pitch.x, pitch.y), pitch.z));
  float crown = pow(smoothstep(-0.22 * shoulder, shoulder, edge), 0.65);
  // Per-stone tilt and fractured planes give the rocks different heights and profiles.
  float tilt = clamp(dot(stone.local, random.yzx - 0.5) * 1.6, -1.0, 1.0);
  float facet = 1.0 - abs(2.0 * studioNoise(u * 3.0 + random) - 1.0);
  float dome = clamp(1.0 - 0.43 * dot(stone.local, stone.local), 0.64, 1.0);
  float stoneTop = studioLayoutRelief * dome * (0.23 + 0.54 * random.x + 0.17 * facet + 0.10 * tilt);
  float mortarBed = -studioJoint.y * mix(0.94, 1.0, studioNoise(u * 18.0 + seed));
  return StudioRubble(stone.id, random, edge, crown, mix(mortarBed, stoneTop, crown));
}

void studioRubbleSample(vec3 frame, float footprint, inout StudioSample s) {
  StudioRubble rock = studioRubbleField(frame);
  float aa = max(0.0001, min(footprint / studioSize, 0.48 * max(studioJoint.x, 0.002)));
  float face = smoothstep(-aa, aa, rock.edge);
  vec3 body = frame + rock.random * 5.3;
  float mottling = studioFbm(body * 37.0);
  float minerals = studioNoise(body * 119.0);
  float grain = studioNoise(frame * 260.0 + studioSeed);
  vec3 tint = studioTint * mix(vec3(0.56, 0.57, 0.62), vec3(1.19, 1.08, 0.91), rock.random.y);
  tint *= mix(0.72, 1.24, 0.79 * mottling + 0.21 * minerals);
  tint = mix(tint, tint * vec3(0.62, 0.60, 0.53), (1.0 - rock.crown) * 0.45);
  vec3 mortar = vec3(0.112, 0.099, 0.081) * mix(0.68, 1.24, grain);
  s.color = mix(mortar, tint, face);
  s.rough = mix(0.96, studioRoughness + 0.17 * (minerals - 0.5), face);
  s.height = studioSize * rock.height;
  s.elementMask = face;
  if (face >= 0.5) s.elementId = studioVolumeElementColor(rock.id);
}

void studioDecoratedTileSample(vec3 frame, vec3 frameNormal, float footprint, inout StudioSample s) {
  StudioElement tile = studioPattern(frame.xy);
  float front = smoothstep(0.70, 0.94, frameNormal.z);
  float bevel = min(studioJoint.z, 0.45 * min(tile.halfSize.x, tile.halfSize.y));
  float chips = smoothstep(0.64, 0.83, studioNoise(vec3(frame.xy * 78.0, studioSeed + 24.0)));
  float edge = tile.edge - front * studioWear * chips * bevel;
  float fill = 1.0;
  if (studioJoint.x > 0.0) {
    float aa = min(max(footprint / studioSize, 0.00009), 0.5 * studioJoint.x);
    fill = smoothstep(-aa, aa, edge);
  }
  float rim = smoothstep(0.0, bevel, edge);
  float glazed = front * rim;

  float firing = studioHash(vec3(tile.id, studioSeed + 42.3));
  float grain = studioNoise(frame * 345.0 + studioSeed);
  vec3 body = vec3(0.55, 0.425, 0.31) * mix(0.92, 1.08, firing);
  vec3 glaze = vec3(0.79, 0.735, 0.625) * mix(0.95, 1.05, firing) * mix(0.974, 1.026, grain);
  vec3 grout = vec3(0.30, 0.28, 0.245) * mix(0.90, 1.10, grain);
  s.color = mix(grout, mix(body, glaze, glazed), fill);
  s.rough = mix(0.94, mix(0.79, studioRoughness, glazed), fill);
  s.coat = fill * glazed;
  // The tile tops and grout beds are flat. Only the rim interpolates between their heights.
  s.height = -studioSize * studioJoint.y * front * (1.0 - rim);
  studioSetLayoutElement(tile, 0.0, fill, s);
}

void studioLayoutSample(vec3 p, vec3 objectNormal, float footprint, inout StudioSample s) {
  vec3 frame = studioLayoutFrame(p);
  if (studioLayoutSurface == ${layoutSurface.decorated}) {
    vec3 frameNormal = studioLayoutFrame(normalize(mat3(studioInverse) * objectNormal));
    studioDecoratedTileSample(frame, frameNormal, footprint, s);
    return;
  }
  if (studioLayoutSurface == ${layoutSurface.rubble}) {
    studioRubbleSample(frame, footprint, s);
    return;
  }
  StudioElement element = studioPattern(frame.xy);
  float layer, elementDepth;
  float edge = min(element.edge, studioLayerEdge(frame.z, layer, elementDepth));
  vec3 random = studioHash3(vec3(element.id, studioSeed + 29.3) + layer * vec3(31.7, 7.3, 11.1));
  vec3 body = vec3(element.local, elementDepth) + random * 3.7;
  float grit = studioNoise(body * 380.0);
  float firing = studioFbm(body * 24.0);
  float bevel = min(studioJoint.z, max(min(element.halfSize.x, element.halfSize.y) * 0.45, 0.0002));
  float stain = 0.0;
  float damage = 0.0;
  if (studioWear > 0.0) {
    float variation = studioFbm(vec3(frame.x * 13.0, frame.y * 3.0, 8.0 + studioSeed));
    float chips = smoothstep(0.53, 0.82, 0.67 * firing + 0.33 * random.z);
    damage = chips * studioWear * (1.0 - smoothstep(0.0, 3.2 * bevel, edge));
    edge -= bevel * damage * 2.8;
    stain = smoothstep(0.55, 0.84, variation + 0.18 * studioWear)
      * (1.0 - smoothstep(0.0, 0.026, edge)) * studioWear;
  }
  float aa = clamp(footprint / studioSize, 0.00009, max(bevel * 2.0, studioJoint.x));
  // Material from one cell can feather into its joint until the neighboring cell takes ownership.
  if (studioJoint.x > 0.0) aa = min(aa, studioJoint.x * 0.5);
  float face = smoothstep(-aa, aa, edge);
  float depth = studioJoint.y;
  float relief = smoothstep(-0.28 * bevel, bevel, edge);
  vec3 material = studioTint * mix(0.84, 1.14, random.y);
  float rough = studioRoughness + 0.10 * (random.z - 0.5);
  float height = grit * 0.00034;
  vec3 mortar = vec3(0.23, 0.216, 0.19);
  if (studioLayoutSurface <= ${layoutSurface.clinker} || studioLayoutSurface == ${layoutSurface.terracotta}
      || studioLayoutSurface == ${layoutSurface.roof}) {
    float palette = floor(random.x * 8.0) / 7.0;
    material = studioTint * mix(vec3(0.55, 0.42, 0.35), vec3(1.25, 1.13, 0.93), palette);
    material *= mix(0.73, 1.14, 0.68 * firing + 0.32 * grit);
    if (studioLayoutSurface == ${layoutSurface.oldClay}) {
      vec3 lime = vec3(0.53, 0.47, 0.36);
      material = mix(material, mix(lime, vec3(0.16, 0.18, 0.08), smoothstep(0.48, 0.64, firing)), stain * 1.45);
      material += vec3(0.045, 0.025, 0.016) * damage;
      mortar *= mix(0.72, 1.05, firing);
      depth *= 1.0 + 1.2 * stain;
    } else if (studioLayoutSurface == ${layoutSurface.clinker}) {
      rough += 0.23 * (firing - 0.35);
      material *= mix(0.67, 1.12, studioNoise(vec3(element.id.y, 4.3, studioSeed)));
    } else if (studioLayoutSurface == ${layoutSurface.roof}) {
      height += depth * element.profile;
      material *= 1.0 - 0.23 * stain;
      mortar = vec3(0.081, 0.048, 0.034);
    }
  } else if (studioLayoutSurface == ${layoutSurface.block} || studioLayoutSurface == ${layoutSurface.stone}) {
    float pore = smoothstep(0.66, 0.91, studioNoise(body * 205.0));
    material *= (1.0 - 0.33 * pore) * mix(0.82, 1.16, firing) * (1.0 - 0.35 * stain);
    height -= 0.0011 * pore;
    if (studioLayoutSurface == ${layoutSurface.stone}) {
      float stratum = sin((body.z + 0.22 * body.y + firing * 0.06) * 220.0);
      material *= 1.0 - 0.14 * stratum;
      height += grit * 0.0014 + 0.003 * firing;
      mortar = mix(vec3(0.081, 0.065, 0.042), vec3(0.13, 0.16, 0.061), stain * 1.9);
    }
  } else if (studioLayoutSurface == ${layoutSurface.wood}) {
    // The rectangle's first coordinate follows the tree axis on every plank.
    StudioSample wood = s;
    studioWood(vec3(element.local.y * 11.0 + random.x * 0.46, element.local.x * 8.0 + random.y * 5.0,
      frame.z * 11.0 + random.z * 0.36), studioTint, 0, wood);
    material = wood.color * mix(0.70, 1.30, random.y);
    height += clamp(wood.height / studioSize, -0.007, 0.003) * 0.10;
    rough = mix(s.rough, wood.rough, 0.55);
    mortar = vec3(0.052, 0.032, 0.018);
    s.coat = 0.64 * face;
  } else if (studioLayoutSurface == ${layoutSurface.marble}) {
    float angle = random.z * 6.2831853;
    mat2 spin = mat2(cos(angle), sin(angle), -sin(angle), cos(angle));
    StudioSample marble = s;
    studioDecorativeStone(vec3(spin * element.local * 4.0, frame.z * 4.0) + random * 13.0, marble);
    material = marble.color;
    rough = marble.rough;
  } else if (studioLayoutSurface == ${layoutSurface.mosaic}) {
    vec2 center = element.id * (studioElement + studioJoint.x);
    float gradient = 0.5 + 0.5 * cos(7.5 * length(center) + 2.0 * sin(center.x * 4.0));
    float band = floor(clamp(gradient * 0.88 + random.x * 0.12, 0.0, 0.999) * 8.0) / 7.0;
    material = mix(studioTint * 0.48, vec3(0.67, 0.58, 0.41), band) * mix(0.87, 1.10, firing);
  } else {
    if (studioLayoutSurface == ${layoutSurface.checker}) {
      material = mod(element.id.x + element.id.y, 2.0) < 0.5 ? studioTint : vec3(0.61, 0.57, 0.47);
    } else {
      material = studioGlazePalette(random.x) * 0.74 + studioTint * 0.26;
    }
    material *= mix(0.94, 1.07, firing);
    height = (firing - 0.5) * 0.00022 + dot(element.local, random.yz - 0.5) * 0.002;
    rough += 0.11 * (1.0 - smoothstep(0.0, bevel * 1.3, edge));
    mortar = vec3(0.34, 0.33, 0.30);
    s.coat = (studioLayoutSurface == ${layoutSurface.glazed} ? 0.83 : 0.45) * face;
  }
  if (studioHasReferenceImage) {
    // Sample the reference per cell, so a tile keeps one palette color after a UV edit.
    vec2 pitch = studioElement + studioJoint.x;
    vec2 uv = (element.id + 0.5) * pitch + 0.5;
    if (all(greaterThanEqual(uv, vec2(0))) && all(lessThanEqual(uv, vec2(1)))) {
      vec2 d = pitch * 0.24;
      vec4 reference = texture2D(studioReferenceImage, uv) * 0.4;
      reference += 0.15 * (texture2D(studioReferenceImage, uv - d) + texture2D(studioReferenceImage, uv + d)
        + texture2D(studioReferenceImage, uv + vec2(d.x, -d.y)) + texture2D(studioReferenceImage, uv + vec2(-d.x, d.y)));
      vec3 shade = floor(clamp(sqrt(max(reference.rgb, vec3(0))) * 4.0 + 0.5, 0.0, 4.0)) * 0.25;
      material = mix(material, shade * shade * (0.86 + 0.20 * random.z), reference.a);
    }
  }
  float mortarGrain = studioNoise(frame * 510.0 + studioSeed);
  s.color = mix(mortar * mix(0.76, 1.20, mortarGrain), material, face);
  s.rough = mix(0.93 + 0.05 * (mortarGrain - 0.5), rough, face);
  s.height = studioSize * (-depth + depth * relief + mix(mortarGrain * min(0.00052, depth * 0.18), height, face));
  if (studioLayoutSurface == ${layoutSurface.metal}) s.metal = face;
  studioSetLayoutElement(element, layer, face, s);
}
`;
