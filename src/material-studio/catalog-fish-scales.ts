export const fishScales = /* glsl */`
uniform vec3 studioObjectSize;

void studioCatalogDetail(StudioDetailContext d, inout StudioSample s) {
  // Unroll the surface around the material X axis. The gizmo sets its center and direction.
  vec3 yAxis = vec3(studioInverse[0].y, studioInverse[1].y, studioInverse[2].y);
  vec3 zAxis = vec3(studioInverse[0].z, studioInverse[1].z, studioInverse[2].z);
  vec2 radii = 0.5 * vec2(dot(abs(yAxis), studioObjectSize), dot(abs(zAxis), studioObjectSize));
  float width = max(radii.x, radii.y);
  float rate = 13.0 * d.f;
  float crosswise = (radii.x < radii.y ? d.p.z : -d.p.y) * rate;
  float columns = 0.0, back = 0.5, fade = 1.0;
  float footprint = 13.0 * 1.12 * d.aa;
  // A sheet gets a continuous planar projection along its broad side.
  if (min(radii.x, radii.y) > max(0.035 * width, 1e-6)) {
    vec2 radial = d.p.yz / radii;
    float radius = length(radial);
    float angle = atan(radial.y, radial.x + 1e-8);
    float perimeter = 0.5 * studioTau * (3.0 * (radii.x + radii.y)
      - sqrt((3.0 * radii.x + radii.y) * (radii.x + 3.0 * radii.y)));
    // An integer number of scales plus wrapped IDs closes the pattern and its variation at the seam.
    columns = max(3.0, round(perimeter * rate));
    float ellipse = (radii.y - radii.x) / (radii.x + radii.y);
    crosswise = columns * (angle + 0.45 * ellipse * sin(2.0 * angle)) / studioTau;
    back = smoothstep(-0.65, 0.85, radial.x / max(radius, 1e-6));
    fade = smoothstep(0.10, 0.46, radius);
    // Account for compression around narrow flanks before filtering the small raised edges.
    vec2 angularGradient = vec2(-radial.y, radial.x) / (radii * max(radius * radius, 0.01));
    float angularRate = columns * (1.0 + 0.90 * ellipse * cos(2.0 * angle)) / studioTau;
    footprint = max(footprint, d.aa / d.f * angularRate * length(angularGradient));
  }
  vec2 q = vec2(crosswise, d.p.x * rate * 1.12) + studioSeed * vec2(0.071, 0.113);
  float soften = clamp(footprint * 0.31 - 0.022, 0.0, 0.13);
  float relief = 0.0, rim = 0.0, shade = 0.0, weight = 0.0;
  float row = floor(q.y);
  for (int i = -1; i <= 1; i++) {
    float index = row + float(i);
    float across = q.x + 0.5 * mod(index, 2.0);
    float column = floor(across + 0.5);
    float x = abs(across - column), y = q.y - index;
    float tip = 1.39 - 1.34 * x * x;
    // A rounded free edge overlaps the low leading edge of the following row.
    float cover = smoothstep(-0.09, 0.29, y) * (1.0 - smoothstep(tip - 0.078 - soften, tip + 0.022 + soften, y))
      * (1.0 - smoothstep(0.40 - soften, 0.50, x));
    float crown = cover * (0.16 + 0.84 * smoothstep(0.12, 1.31, y)) * (1.0 - 1.5 * x * x);
    relief = max(relief, crown);
    rim = max(rim, cover * smoothstep(tip - 0.19, tip - 0.075, y));
    float id = columns > 0.0 ? mod(column, columns) : column;
    shade += cover * studioHash(vec3(id, index, studioSeed + 35.0));
    weight += cover;
  }
  float detail = d.amount * fade * (1.0 - smoothstep(0.20, 0.64, footprint));
  vec3 skin = mix(s.color * vec3(1.09, 1.06, 1.03), s.color * vec3(0.39, 0.58, 0.66), back * 0.82);
  float covered = smoothstep(0.0, 0.32, weight);
  float luster = mix(0.79, 0.84 + 0.25 * shade / max(weight, 0.001), covered) + 0.16 * relief;
  vec3 plates = skin * luster + vec3(0.04, 0.065, 0.072) * rim;
  s.color = mix(s.color, skin, d.amount * fade);
  s.color = mix(s.color, plates, detail);
  s.height = s.height * (1.0 - 0.78 * d.amount) + studioSize * 0.0063 * detail * relief;
  s.rough -= detail * (0.042 * relief + 0.058 * rim);
  s.coat = d.amount * (0.44 + 0.36 * detail * relief);
}
`;
