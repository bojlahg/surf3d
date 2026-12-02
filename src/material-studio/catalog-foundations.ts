import { simpleBase } from './catalog-effects.ts';

export const catalogFoundations = /* glsl */`
void studioCatalogFoundation(vec3 p, inout StudioSample s) {
  float fine = studioNoise(p * 76.0);
  float cloud = studioFbm(p * 5.8);
  s.height = studioSize * (0.0012 * fine + 0.0016 * cloud);
  s.rough += 0.07 * (fine - 0.5);
  if (studioVariant == ${simpleBase.decal}) {
    s.color = vec3(0.17, 0.185, 0.19) * (0.82 + 0.26 * cloud);
    s.rough = 0.67 + 0.09 * (fine - 0.5);
  } else if (studioVariant == ${simpleBase.optic} || studioVariant == ${simpleBase.liquid}) {
    s.color *= 0.91 + 0.13 * cloud;
    s.height *= studioVariant == ${simpleBase.optic} ? 0.08 : 0.30;
  } else if (studioVariant == ${simpleBase.metal}) {
    s.color *= 0.83 + 0.22 * fine + 0.10 * cloud;
    s.metal = 1.0;
  } else if (studioVariant == ${simpleBase.gravel}) {
    StudioCell stones = studioCells(p * 11.0 + 0.16 * studioWarp(p * 18.0));
    float tint = studioHash(stones.id + 3.8);
    float seam = smoothstep(0.03, 0.20, stones.edge);
    s.color *= (0.52 + 0.74 * tint) * (0.64 + 0.36 * seam);
    s.height = studioSize * (0.0175 * seam + 0.003 * fine);
  } else if (studioVariant == ${simpleBase.skin}) {
    vec3 warm = s.color * vec3(1.20, 0.76, 0.72);
    s.color = mix(s.color * (0.93 + 0.14 * fine), warm, (1.0 - cloud) * 0.48);
    s.height *= 0.63;
  } else if (studioVariant == ${simpleBase.fiber}) {
    float strand = studioNoise(p * vec3(35.0, 8.0, 35.0));
    s.color *= 0.76 + 0.33 * strand + 0.16 * fine;
    s.height += studioSize * 0.0028 * strand;
  } else if (studioVariant == ${simpleBase.snow}) {
    s.color *= 0.86 + 0.19 * cloud + 0.09 * fine;
  } else if (studioVariant == ${simpleBase.effect}) {
    s.color *= 0.12 + 0.18 * cloud;
    s.height = 0.0;
  } else {
    float contrast = studioVariant == ${simpleBase.dirt} ? 0.37 : 0.22;
    s.color *= 1.0 + contrast * (2.0 * cloud + fine - 1.5);
  }
}
`;
