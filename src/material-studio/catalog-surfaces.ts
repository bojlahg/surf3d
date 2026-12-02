import { finishVariant, groundVariant, textileVariant } from './catalog.ts';

export const catalogSurfaces = /* glsl */`
void studioFinishedSurface(vec3 p, vec3 n, inout StudioSample s) {
  vec3 frame = studioFaceFrame(p, n);
  vec2 q = frame.xy;
  float fine = studioSurfaceNoise(q * 125.0);
  float fleck = studioSurfaceNoise(q * 61.0 + 17.0);
  float cloud = studioFbm(p * 3.7);
  if (studioVariant == ${finishVariant.powder}) {
    float orangePeel = smoothstep(0.16, 0.88, fleck);
    float pinhole = smoothstep(0.91, 0.99, fine) * studioWear;
    s.color *= 0.86 + 0.20 * orangePeel;
    s.rough += 0.13 * (orangePeel - 0.5);
    s.height = studioSize * (0.0023 * orangePeel - 0.0008 * pinhole);
  } else if (studioVariant == ${finishVariant.abs}) {
    float stipple = 0.80 * fine + 0.20 * fleck;
    s.color *= 0.94 + 0.12 * stipple;
    s.rough += 0.085 * (stipple - 0.5);
    s.height = studioSize * 0.0015 * stipple;
  } else if (studioVariant == ${finishVariant.anodized}) {
    s.metal = 1.0;
    s.color *= 0.89 + 0.14 * cloud + 0.06 * fine;
    s.rough += 0.10 * (fine - 0.5);
    s.height = studioSize * 0.00065 * fine;
  } else if (studioVariant == ${finishVariant.rubberStuds}) {
    vec2 grid = q * 2.8;
    grid.x += mod(floor(grid.y), 2.0) * 0.5;
    float radius = length(fract(grid) - 0.5);
    float stud = 1.0 - smoothstep(0.27, 0.40, radius + 0.05 * studioWear * cloud);
    s.color *= 0.70 + 0.34 * stud + 0.12 * fine;
    s.rough += 0.05 * (fine - 0.5) - 0.14 * stud * studioWear;
    s.height = studioSize * (0.026 * stud + 0.0025 * fine);
  } else if (studioVariant == ${finishVariant.panel}) {
    vec2 local = fract(q) - 0.5;
    vec2 cell = floor(q);
    float edge = studioBoxEdge(local, vec2(0.47), 0.08);
    float plate = smoothstep(-0.014, 0.018, edge);
    float inset = smoothstep(-0.006, 0.014, studioBoxEdge(local - vec2(-0.09, 0.17), vec2(0.22, 0.075), 0.023));
    float bolt = 1.0 - smoothstep(0.018, 0.042, length(abs(local) - 0.37));
    float indicator = 1.0 - smoothstep(0.018, 0.028, length(local - vec2(0.26, 0.17)));
    float stripes = step(0.50, fract((local.x - local.y) * 15.0)) * inset;
    s.color = mix(studioTint * (0.72 + 0.32 * studioHash(vec3(cell, studioSeed))), vec3(0.035, 0.044, 0.049), 1.0 - plate);
    s.color = mix(s.color, vec3(0.53, 0.29, 0.040), stripes);
    s.color = mix(s.color, vec3(0.25, 0.27, 0.29), bolt);
    s.color = mix(s.color, vec3(0.12, 0.72, 0.42), indicator);
    s.metal = max(plate * (1.0 - max(inset, indicator)), bolt);
    s.rough = mix(0.70, s.rough + 0.13 * (fine - 0.5), plate);
    s.height = studioSize * (0.013 * plate - 0.006 * inset + 0.007 * bolt + 0.002 * indicator);
  } else {
    float grain = studioNoise(p * vec3(37.0, 3.2, 37.0));
    float fade = 0.65 * cloud + 0.35 * grain;
    if (studioVariant == ${finishVariant.paintedWood}) {
      StudioSample wood = s;
      studioWood(p, vec3(0.42, 0.25, 0.12), 0, wood);
      // Translucent peeling edges reveal the same grain as bare wood.
      float paint = smoothstep(0.48, 0.55, fade + 0.30 - 0.52 * studioWear);
      s.color = mix(wood.color, studioTint * mix(0.67, 1.14, grain), paint);
      s.rough = mix(0.79 + 0.11 * grain, s.rough, paint);
      s.height = wood.height * mix(0.8, 0.25, paint) + studioSize * (0.003 * paint);
    } else {
      float loss = (0.55 * fade + 0.45 * studioFbm(p * 7.3 + 18.0)) * studioWear;
      float topCoat = 1.0 - smoothstep(0.17, 0.23, loss);
      float primer = 1.0 - smoothstep(0.26, 0.34, loss);
      vec3 base = mix(vec3(0.35, 0.38, 0.40), vec3(0.37, 0.19, 0.087), primer);
      s.color = mix(base, studioTint * (0.85 + 0.25 * fade), topCoat);
      s.metal = 1.0 - primer;
      s.rough = mix(mix(0.34, 0.73, primer), s.rough, topCoat);
      s.height = studioSize * (0.0007 * fine + 0.0027 * primer + 0.0023 * topCoat);
    }
  }
}

void studioGround(vec3 p, vec3 n, inout StudioSample s) {
  float cloud = studioFbm(p * 2.9);
  vec2 q = studioFaceFrame(p, n).xy;
  float grit = studioNoise(p * 108.0);
  if (studioVariant == ${groundVariant.asphalt} || studioVariant == ${groundVariant.wetAsphalt}) {
    StudioCell stone = studioCells(p * 39.0);
    float pick = studioHash(stone.id + 7.1);
    float aggregate = (1.0 - smoothstep(0.35, 0.52, stone.distance)) * smoothstep(0.37, 0.61, pick);
    float split = studioCellEdge2(q * (1.9 + studioWear) + 0.11 * studioWarp(p * 18.0).xy);
    float crack = (1.0 - smoothstep(0.006, 0.018 + 0.026 * studioWear, split)) * smoothstep(0.39, 0.59, cloud) * studioWear;
    s.color = mix(studioTint * (0.75 + 0.42 * grit), vec3(0.14, 0.134, 0.12) * (0.52 + 0.82 * pick), aggregate);
    s.color *= 1.0 - 0.72 * crack;
    s.rough += 0.10 * (grit - 0.5) - 0.08 * aggregate;
    s.height = studioSize * (0.0018 * grit + 0.0028 * aggregate - 0.009 * crack);
    if (studioVariant == ${groundVariant.wetAsphalt}) {
      float pools = smoothstep(0.48, 0.58, cloud + 0.04 * grit) * smoothstep(0.78, 0.98, n.y);
      s.color *= 1.0 - 0.41 * pools;
      s.rough = mix(s.rough, 0.085, pools);
      s.height *= 1.0 - 0.85 * pools;
    }
  } else if (studioVariant == ${groundVariant.plaster}) {
    float marks = studioNoise(vec3(q * vec2(4.5, 22.0) + 0.47 * sin(q.yx * 6.0), 4.0));
    float pits = smoothstep(0.81, 0.98, grit);
    float dirty = smoothstep(0.52, 0.76, cloud) * studioWear;
    s.color *= (0.81 + 0.23 * cloud + 0.14 * marks) * (1.0 - 0.42 * dirty - 0.18 * pits);
    s.rough += 0.13 * (marks - 0.5);
    s.height = studioSize * (0.0037 * marks - 0.0034 * pits);
  } else if (studioVariant == ${groundVariant.terrazzo}) {
    StudioCell cell = studioCells(p * 17.0 + 0.38 * studioWarp(p * 26.0));
    float pick = studioHash(cell.id + 3.3);
    float chip = (1.0 - smoothstep(0.24 + 0.23 * pick, 0.31 + 0.23 * pick, cell.distance)) * step(0.12, pick);
    vec3 mineral = pick < 0.30 ? vec3(0.12, 0.15, 0.16) : pick < 0.53 ? vec3(0.55, 0.29, 0.19)
      : pick < 0.73 ? vec3(0.68, 0.65, 0.55) : vec3(0.22, 0.34, 0.29);
    s.color = mix(studioTint * (0.89 + 0.20 * cloud), mineral * (0.83 + 0.20 * grit), chip);
    s.rough += 0.09 * (grit - 0.5) - 0.05 * chip;
    s.height = studioSize * 0.00049 * (grit - 0.34 * chip);
  } else if (studioVariant == ${groundVariant.mossyRock}) {
    float up = max(n.y, 0.0);
    float moss = smoothstep(0.48, 0.67, cloud * 0.65 + up * 0.36 + grit * 0.17);
    float snow = smoothstep(0.56, 0.79, up * 0.69 + cloud * 0.35 + 0.10 * studioWear);
    vec3 rock = studioTint * mix(0.57, 1.16, 0.47 * grit + 0.53 * cloud);
    vec3 grass = mix(vec3(0.081, 0.14, 0.033), vec3(0.29, 0.36, 0.12), grit);
    s.color = mix(mix(rock, grass, moss), vec3(0.78, 0.84, 0.87) * (0.88 + 0.17 * grit), snow);
    s.rough = mix(s.rough, 0.70, snow);
    s.height = studioSize * (0.007 * grit + 0.020 * moss + 0.033 * snow);
  } else if (studioVariant == ${groundVariant.sand}) {
    float ridges = pow(0.5 + 0.5 * sin(q.x * 39.0 + 2.7 * cloud + 2.3 * sin(q.y * 6.0)), 2.4);
    s.color *= 0.77 + 0.21 * ridges + 0.20 * grit;
    s.rough += 0.09 * (grit - 0.5);
    s.height = studioSize * (0.012 * ridges + 0.0015 * grit);
  } else {
    float edge = studioCellEdge2(q * 4.4 + 0.17 * studioWarp(p * 13.0).xy);
    float plate = smoothstep(0.022, 0.085, edge);
    s.color *= (0.53 + 0.46 * plate) * (0.82 + 0.21 * grit + 0.17 * cloud);
    s.rough += 0.09 * (grit - 0.5);
    s.height = studioSize * (0.017 * plate + 0.0027 * grit);
  }
}

void studioTextile(vec3 p, vec3 n, float footprint, inout StudioSample s) {
  vec2 q = studioFaceFrame(p, n).xy;
  if (studioVariant == ${textileVariant.leather}) {
    float crease = studioCellEdge2(q * 38.0 + 0.25 * studioWarp(p * 44.0).xy);
    float pebble = smoothstep(0.018, 0.22, crease);
    float folds = studioSurfaceNoise(q * vec2(21.0, 5.8));
    float polish = smoothstep(0.44, 0.75, folds + 0.15 * studioWear) * studioWear;
    s.color *= (0.60 + 0.35 * pebble + 0.16 * folds) * (1.0 + 0.34 * polish);
    s.rough += 0.17 * (1.0 - pebble) - 0.31 * polish;
    s.height = studioSize * 0.004 * pebble * (1.0 - 0.61 * polish);
  } else if (studioVariant == ${textileVariant.paper}) {
    float pulp = studioSurfaceNoise(q * 71.0);
    float fibers = studioSurfaceNoise(q * vec2(155.0, 29.0));
    s.color *= 0.91 + 0.16 * pulp + 0.07 * fibers;
    s.rough += 0.067 * (pulp - 0.5);
    s.height = studioSize * 0.0011 * pulp;
  } else {
    bool plain = studioVariant == ${textileVariant.plain};
    bool denim = studioVariant == ${textileVariant.denim};
    float frequency = denim ? 29.0 : 19.0;
    vec2 thread = q * frequency;
    vec2 id = floor(thread), local = fract(thread);
    bool warpOnTop = plain ? mod(id.x + id.y, 2.0) < 1.0 : mod(id.x + id.y, 4.0) < (denim ? 3.0 : 2.0);
    float ridge = sin(3.14159265 * (warpOnTop ? local.x : local.y));
    float ends = sin(3.14159265 * (warpOnTop ? local.y : local.x));
    float yarn = pow(max(0.0, ridge), 0.65) * (0.70 + 0.30 * ends);
    vec2 axes = warpOnTop ? q : q.yx;
    float fibers = studioSurfaceNoise(axes * vec2(440.0, 44.0));
    float visible = 1.0 - smoothstep(0.24, 0.72, footprint * frequency / studioSize);
    float fiberDetail = mix(0.5, fibers, 1.0 - smoothstep(0.1, 0.85, footprint * 290.0 / studioSize));
    vec3 warp = studioTint * (denim ? 0.69 : 1.05);
    vec3 weft = denim ? vec3(0.48, 0.45, 0.37) : studioTint * 0.72;
    if (!plain && !denim) weft = studioTint * 1.40;
    float yarnId = warpOnTop ? id.x : id.y;
    float dyeLot = studioHash(vec3(yarnId, warpOnTop ? 2.0 : 8.0, studioSeed));
    vec3 threadColor = (warpOnTop ? warp : weft) * (0.45 + 0.43 * yarn + 0.13 * fiberDetail + 0.14 * dyeLot);
    float warpFraction = denim ? 0.75 : 0.5;
    float dye = studioSurfaceNoise(q * vec2(3.5, 1.8));
    s.color = mix(mix(weft, warp, warpFraction) * 0.87, threadColor, visible) * (0.86 + 0.23 * dye);
    s.rough += (0.17 * (1.0 - yarn) + 0.067 * (fiberDetail - 0.5)) * visible;
    s.height = studioSize * (0.011 * yarn + 0.0010 * fiberDetail) * visible;
  }
}
`;
