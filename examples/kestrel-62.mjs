import { readFileSync, writeFileSync } from 'node:fs';
import { BufferGeometry, DoubleSide, Float32BufferAttribute, Mesh, MeshBasicMaterial, Raycaster, ShapeUtils, Vector2, Vector3 } from 'three';
import { buildRecipe } from '../src/project/recipe.ts';
import { assembleMesh } from '../src/core/assembled-mesh.ts';
import { createDocument } from '../src/project/document.ts';
import { parseProject, serializeProject } from '../src/project/file.ts';
import { constructionObjects, objectTarget } from '../src/core/objects.ts';

const operations = [];
const tireRadius = .385;
const tireCenter = [.778, tireRadius, -1.28];
const axleLength = 2.56;
const frontZ = -2.060;
const rearZ = 1.980;
const lampX = .608;
const lampY = .580;
const lampScale = 1.15;
const grilleY = .310;
const namedEdges = new Set();

const bodyProfile = [
  [frontZ, .788, .778, .232], [-2.054, .805, .797, .214],
  [-2.040, .821, .812, .193], [-1.999, .840, .838, .174],
  [-1.934, .858, .869, .162], [-1.821, .879, .906, .153], [-1.585, .924, .950, .151],
  [-1.280, .944, .966, .154], [-1.010, .924, .986, .161], [-.620, .884, 1.008, .174],
  [-.303, .862, .972, .180], [.138, .856, .967, .182], [.601, .884, .967, .177],
  [.854, .921, .957, .166], [1.280, .962, .958, .158], [1.506, .944, .949, .153],
  [1.641, .922, 1.002, .156], [1.745, .901, 1.007, .164], [1.856, .868, 1.029, .178],
  [1.926, .830, 1.064, .206], [1.961, .751, 1.071, .244], [rearZ, .650, 1.018, .297],
];
const greenhouse = [
  [-.636, 1.012, .690, .499], [-.540, 1.075, .714, .552], [-.313, 1.241, .720, .542],
  [-.128, 1.384, .724, .552], [.029, 1.439, .732, .572], [.217, 1.462, .735, .586],
  [.456, 1.458, .735, .586], [.658, 1.445, .734, .578], [.835, 1.423, .733, .579],
  [.976, 1.388, .744, .597], [1.139, 1.296, .752, .615], [1.319, 1.170, .754, .569],
  [1.491, 1.047, .733, .493], [1.642, .928, .704, .418],
];
const arch = [[0, .824], [.14, .797], [.25, .743], [.32, .666], [.365, .588],
  [.394, .502], [.414, .403], [.433, .306], [.452, .221], [.475, .166]];

const flank = [[0,.911], [.12,.946], [.3,.972], [.58,.991], [.78,1.012],
  [.84,1.006], [.91,.973], [.956,.932], [1,.877]];
function smoothStep(value) {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
}
function add(op) { operations.push(op); }
function between(table, z) {
  let i = 0;
  while (i + 2 < table.length && table[i + 1][0] < z) i++;
  const a = table[i], b = table[i + 1], span = b[0] - a[0];
  const t = Math.max(0, Math.min(1, (z - a[0]) / span));
  function slope(row, column) {
    const left = table[row - 1], p = table[row], right = table[row + 1];
    if (!left || !right) return (b[column] - a[column]) / span;
    const before = (p[column] - left[column]) / (p[0] - left[0]);
    const after = (right[column] - p[column]) / (right[0] - p[0]);
    return before * after > 0 ? 2 * before * after / (before + after) : 0;
  }
  // Fair the design curves before sampling them at the unrelated wheel-arch stations.
  return a.map((value, j) => value + (b[j] - value) * t*t*(3 - 2*t)
    + span * t * (1 - t) * ((1 - t) * slope(i,j) - t * slope(i+1,j)));
}
function symmetricZ(z, right) {
  return [...right, ...right.slice(1, -1).reverse().map(([x, y]) => [-x, y])].map(([x, y]) => [x, y, z]);
}
function rings(name, sections) {
  return sections.map((section, i) => section.map((position, j) => {
    const id = `${name}:${i}/${j}`;
    add({ op: 'vertex', id, position });
    return id;
  }));
}
function loft(name, rows, { caps = true, flip = false, refinement = 0, closed = false } = {}) {
  for (let i = 1; i < rows.length; i++) add({ op: 'loft', ...(i === 1 ? { id: name } : {}),
    from: rows[i - 1], to: rows[i], flip, refinement });
  if (closed) add({ op: 'loft', from: rows.at(-1), to: rows[0], flip, refinement });
  if (caps) {
    add({ op: 'cap', outer: rows[0], flip: !flip, refinement });
    add({ op: 'cap', outer: rows.at(-1), flip, refinement });
  }
}

function smoothRails(name, sections, aliases) {
  // Monotone Hermite tangents follow the arches without overshooting a rail station.
  function slope(i, j, d) {
    if (i === 0 || i === sections.length - 1) {
      const from = sections[i === 0 ? 0 : i - 1][j], to = sections[i === 0 ? 1 : i][j];
      return (to[d] - from[d]) / (to[2] - from[2]);
    }
    const a = sections[i - 1][j], b = sections[i][j], c = sections[i + 1][j];
    const before = (b[d] - a[d]) / (b[2] - a[2]), after = (c[d] - b[d]) / (c[2] - b[2]);
    return before * after > 0 ? 2 * before * after / (before + after) : 0;
  }
  for (let i = 0; i + 1 < sections.length; i++) for (let j = 0; j < sections[i].length; j++) {
    const a = sections[i][j], b = sections[i + 1][j], dz = (b[2] - a[2]) / 3;
    add({ op: 'edge', id: `${name}:rail:${i}/${j}`, from: aliases[i][j], to: aliases[i + 1][j],
      controls: [[a[0] + slope(i, j, 0) * dz, a[1] + slope(i, j, 1) * dz, a[2] + dz],
        [b[0] - slope(i + 1, j, 0) * dz, b[1] - slope(i + 1, j, 1) * dz, b[2] - dz]] });
  }
}
function wheelOpening(z) {
  const distance = Math.min(Math.abs(z + 1.28), Math.abs(z - 1.28));
  return between(arch, distance)[1];
}
const tailSetback = [.057,.057,.057,.060,.068,.083,.079,.023,0,.033,.080,.093,.115,.115];
function bodySection(z) {
  const [, width, deck, floor] = between(bodyProfile, z);
  const lip = Math.max(floor + .024, wheelOpening(z));
  const height = deck - lip;
  const [, cabinTop, cabinWidth, cabinCrown] = between(greenhouse, z);
  const top = z >= greenhouse[0][0] && z <= greenhouse.at(-1)[0] ? Math.max(deck, cabinTop) : deck;
  const rise = top - deck;
  const blend = Math.min(1, rise / .085);
  const windshieldShoulder = .082 * Math.exp(-(((z + .38) / .40) ** 4));
  const crown = (.49 * width + windshieldShoulder) * (1 - blend) + (cabinCrown + windshieldShoulder) * blend;
  const belt = .76 * width * (1 - blend) + cabinWidth * blend;
  const axleOffset = z - (z < 0 ? -1.28 : 1.28);
  const distance = Math.abs(axleOffset);
  const fade = Math.exp(-((distance / .623) ** 6));
  function archBand(spread, lift) {
    const band = between(arch, distance / (1 + spread / .45))[1];
    return Math.max(lip, band) + lift * Math.max(0, (band - tireRadius) / .439);
  }
  const hood = smoothStep((-.59 - z) / .33);
  const dish = hood * (.030 + .042 * fade);
  const mix = (ordinary, wing) => ordinary + fade * (wing - ordinary);
  const lateral = (scale, wing) => mix(scale * width, wing + (z > 0 ? .012 : 0));
  const shoulder = deck - .036;
  const archCrown = archBand(.14, .088) + .016;
  // The four outer rails are concentric in side elevation. Their lateral offsets
  // turn the sheet over the tire and blend it back into the narrower door skin.
  const section = symmetricZ(z, [[0, top - dish], [.68 * crown, top - .006 - dish],
    [crown, top - .012 - .033 * rise - .98 * dish],
    [.55 * crown + .45 * belt, deck - .013 + .54 * rise - hood * .019],
    [belt, deck - .017], [lateral(.865, .775), mix(shoulder, deck - .004)],
    [lateral(.956, .831), mix(lip + height * .79, Math.max(archCrown + .018, .60 * shoulder + .40 * archCrown))],
    [lateral(.994, .862), mix(lip + height * .57, archCrown)],
    [lateral(1.0, .925), mix(lip + height * .27, archBand(.09, .073) + .010)],
    [lateral(.983, .966), mix(lip + .023 + height * .053, archBand(.035, .032) + .006)],
    [lateral(.946, .961), lip], [.626 * width, lip - .010],
    [.557 * width, floor], [0, floor - .013]]);
  const tail = smoothStep(1 - (rearZ - z) / .375);
  const nose = Math.max(0, 1 - (z - frontZ) / .25);
  const cabinSweep = .200 * Math.exp(-(((z + .35) / .445) ** 2))
    - .231 * Math.exp(-(((z - 1.35) / .44) ** 2));
  const sideBlend = smoothStep((z - frontZ) / .25) * smoothStep((rearZ - z) / .25);
  return section.map(([x, y], index) => {
    const rail = Math.min(index, section.length - index);
    if (rail >= 5 && rail <= 10) {
      // Use the same flare at every point on a concentric wheel arch.
      const radius = Math.hypot(distance, Math.max(0, y - tireRadius));
      const roll = 1 - smoothStep((radius - .417) / .228);
      const base = width - .070 * Math.exp(-((distance / .67) ** 2));
      const bodyX = base * between(flank, (y - floor) / (deck - floor))[1];
      const roundX = bodyX + .101 * roll - (rail === 10 ? .009 : 0);
      x += (Math.sign(x) * roundX - x) * sideBlend;
    }
    // The windshield reaches the cowl first at its center. The rear glass
    // sweeps the other way, exposing the painted pillars in side elevation.
    if (rail >= 1 && rail <= 3 && rise > 0) {
      const sampleZ = z - cabinSweep * (x / .73) ** 2;
      const sweptRoof = Math.max(deck, between(greenhouse, sampleZ)[1]);
      y += (sweptRoof - top) * (rail === 3 ? .54 : .98);
    }
    // The bonnet rolls into the fascia between two higher headlamp brows.
    y -= .041 * nose * (1 - smoothStep((Math.abs(x) - .28) / .30)) * smoothStep((y - .52) / .21);
    return [x, y, z
      + nose * .100 * (y - grilleY) - tail * tailSetback[rail]];
  });
}
function body() {
  const stations = bodyProfile.map(row => row[0]);
  for (const z of [...greenhouse.map(row => row[0]), ...[-1.28, 1.28].flatMap(axle =>
    arch.slice(1).flatMap(([offset]) => [axle - offset, axle + offset]))]) {
    if (stations.every(other => Math.abs(other - z) >= .014)) stations.push(z);
  }
  stations.sort((a, b) => a - b);
  const sections = stations.map(bodySection);
  const rows = rings('Body', sections);
  for (let i = 1; i < sections.length - 1; i++) {
    const section = sections[i].map(point => new Vector3(...point));
    const count = section.length;
    const tangent = j => section[j].clone().sub(section[(j + count - 1) % count]).normalize()
      .add(section[(j + 1) % count].clone().sub(section[j]).normalize()).normalize();
    for (let j = 0; j < count; j++) {
      if ((j >= 9 && j < count - 9) || Math.min(j, count - 1 - j) === 3) continue;
      const k = (j + 1) % count, distance = section[j].distanceTo(section[k]) * .26;
      add({ op: 'edge', id: `Shoulder:${i}/${j}`, from: rows[i][j], to: rows[i][k], controls: [
        section[j].clone().addScaledVector(tangent(j), distance).toArray(),
        section[k].clone().addScaledVector(tangent(k), -distance).toArray(),
      ] });
    }
  }
  rows[0].forEach((id, i, loop) => namedEdge(id, loop[(i + 1) % loop.length]));
  smoothRails('Body', sections, rows);
  loft('Coachwork', rows, { caps: false });
  add({ op: 'cap', outer: rows.at(-1), refinement: 0 });
  frontFascia(sections[0], rows[0]);
}

function turned(name, axis, center, profile, { segments = 12, closed = false, refinement = 0 } = {}) {
  const index = { x: 0, y: 1, z: 2 }[axis];
  const rows = profile.map(([offset, radius], i) => {
    const at = [...center], id = `${name}:${i}`;
    at[index] += offset;
    add({ op: 'ring', id, radius, center: at, axis, segments });
    return id;
  });
  loft(name, rows, { caps: !closed, closed, flip: axis !== 'y', refinement });
}
function tinyLoft(name, depth, profile) {
  const sections = depth.map(z => profile.map(([x, y]) => [x, y, z]));
  loft(name, rings(name, sections));
}
function capsule(x, y, width, height) {
  const r = height / 2;
  return [1, -1].flatMap(sign => Array.from({ length: 5 }, (_, i) => {
    const angle = sign === 1 ? Math.PI / 2 - Math.PI * i / 4 : -Math.PI / 2 - Math.PI * i / 4;
    return [x + sign * (width / 2 - r) + r * Math.cos(angle), y + r * Math.sin(angle)];
  }));
}

function edgeAlias(from, to) {
  return [from, to].sort().join(' to ');
}
function namedEdge(from, to) {
  const id = edgeAlias(from, to);
  if (!namedEdges.has(id)) {
    add({ op: 'edge', id, from, to });
    namedEdges.add(id);
  }
  return id;
}
function frontFascia(outline, outer) {
  const openings = [-lampX, lampX].map(x => Array.from({ length: 16 }, (_, i) => {
    const angle = 2 * Math.PI * i / 16;
    return [x + lampScale * .139 * Math.cos(angle), lampY + lampScale * .139 * Math.sin(angle)];
  }));
  openings.push(capsule(0, grilleY, 1.275, .090).reverse());
  const pockets = openings.map((opening, i) => {
    const mouth = opening.map(([x, y]) => [x, y, frontZ + .100 * (y - grilleY)]);
    const backing = opening.map(([x, y]) => [x, y, frontZ + .151]);
    const sections = [mouth];
    if (i < 2) {
      const center = i === 0 ? -lampX : lampX;
      for (const [radius, depth] of [[.982,.005], [.953,.017], [.939,.032]]) {
        sections.push(mouth.map(([x,y,z]) => [center + (x-center)*radius, lampY + (y-lampY)*radius, z+depth]));
      }
    }
    sections.push(backing);
    const rows = rings(`Fascia pocket ${i + 1}`, sections);
    rows[0].forEach((id, j, loop) => namedEdge(id, loop[(j + 1) % loop.length]));
    loft(`Fascia pocket ${i + 1}`, rows, { caps: false });
    add({ op: 'cap', outer: rows.at(-1), refinement: 0 });
    return rows[0];
  });
  const ids = [...outer, ...pockets.flat()];
  const vectors = points => points.map(([x, y]) => new Vector2(x, y));
  const triangles = ShapeUtils.triangulateShape(vectors(outline), openings.map(vectors));
  // Grow the fascia from the existing boundaries so each patch can inherit its winding.
  while (triangles.length) {
    const i = triangles.findIndex(triangle => triangle.some((a, j) => namedEdges.has(edgeAlias(ids[a], ids[triangle[(j + 1) % 3]]))));
    if (i < 0) throw new Error('Disconnected front fascia triangulation.');
    const points = triangles.splice(i, 1)[0].map(index => ids[index]);
    add({ op: 'surface', edges: points.map((id, j) => namedEdge(id, points[(j + 1) % 3])), shape: 'flat', refinement: 0 });
  }
}

function details(projectToBody, plate) {
  for (const [side, x] of [['R', lampX], ['L', -lampX]]) {
    const optic = (part, profile, closed = false) => turned(`Headlight ${part} ${side}`, 'z', [x, lampY, frontZ + .100 * (lampY - grilleY)],
      profile.map(([offset, radius]) => [offset, radius * lampScale]), { segments: 16, closed });
    optic('bezel', [[.010, .105], [.010, .122], [.042, .121], [.042, .105]], true);
    optic('lens', [[-.004, .024], [.001, .061], [.014, .093], [.030, .102], [.035, .098]]);
    optic('reflector', [[.095, .008], [.091, .039], [.075, .076], [.047, .102], [.053, .102], [.081, .076], [.097, .039], [.101, .008]], true);
    optic('bulb', [[.055, .009], [.062, .019], [.072, .019], [.080, .010]]);
    const tailName = `Tail lamp ${side}`;
    const tailRows = [.002, .009].map(gap => capsule(Math.sign(x) * .453, .628, .285, .081)
      .map(([px, py]) => projectToBody([px, py, 3], [0, 0, -1], gap)));
    loft(tailName, rings(tailName, tailRows));
  }
  tinyLoft('Lower grille', [frontZ + .098, frontZ + .120], capsule(0, grilleY, 1.255, .074));
  for (const [part, y] of [['Upper grille louver', .012], ['Lower grille louver', -.014]]) {
    tinyLoft(part, [frontZ + .034, frontZ + .063], capsule(0, grilleY + y, 1.224, .006));
  }

  for (const [side, sign] of [['R', 1], ['L', -1]]) {
    const exterior = (y, z, gap) => projectToBody([sign * 1.3, y, z], [-sign, 0, 0], gap);
    plate(`Door skin ${side}`, 16, 16, (u, v, gap, inset) => {
      const round = .079 * (1 - Math.sqrt(1 - Math.max(0, 1 - 8 * Math.min(u, 1 - u)) ** 2));
      const start = -.508 + .127 * u ** 3 + round;
      const end = .535 + .145 * Math.sin(u * 2.05) - round;
      const z = start + (end - start) * v;
      const sill = .304 + .012 * (1 - v);
      const waist = between(bodyProfile, z)[2] - .039;
      const y = sill + u * (waist - sill);
      return exterior(.62 + (y - .62) * (1 - 2 * inset), .052 + (z - .052) * (1 - 2 * inset), gap);
    }, { reverse: sign > 0, seal: 'Door seal ' + side, door: true });
    for (const [part, width, height, inner, outer] of [
      ['Handle cup', .198, .055, .018, .022], ['Door handle', .169, .035, .025, .041],
    ]) {
      const profile = capsule(.454, .850, width, height);
      const sections = [inner, outer].map(gap => profile.map(([z, y]) => exterior(y, z, gap)));
      loft(`${part} ${side}`, rings(`${part} ${side}`, sections), { flip: sign > 0 });
    }
  }
}
function glazing() {
  // Sample the validated coachwork so pane thickness follows the actual tessellated roof.
  const body = buildRecipe({ version: 1, name: 'Glazing support', operations });
  const shell = assembleMesh(body.project.graph, body.meshes);
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(shell.positions.flat(), 3));
  geometry.setIndex(shell.faces.flatMap(({ quad: [a, b, c, d] }) => [a, b, c, a, c, d]));
  const support = new Mesh(geometry, new MeshBasicMaterial({ side: DoubleSide }));
  const ray = new Raycaster();
  const names = [];
  function project(start, direction, gap) {
    ray.set(new Vector3(...start), new Vector3(...direction));
    const hit = ray.intersectObject(support)[0];
    if (!hit) throw new Error(`Panel sample at ${start.join(", ")} falls outside the coachwork.`);
    return hit.point.addScaledVector(ray.ray.direction, -gap).toArray();
  }
  function pane(name, across, along, point, { reverse = false, seal, door = false } = {}) {
    // Keep each compressible seal outside its panel with a narrow clearance.
    const sample = (u, v, gap, inset) => {
      const height = door ? (1 - Math.cos(Math.PI * u)) / 2 : u;
      if (door) return point(height, reverse ? 1 - v : v, gap, inset);
      return point(inset + (1 - inset * 2) * height,
        reverse ? 1 - inset - (1 - inset * 2) * v : inset + (1 - inset * 2) * v, gap);
    };
    const margin = seal ? (door ? .007 : .014) : 0;
    const sections = Array.from({ length: along + 1 }, (_, j) => {
      const strip = gap => Array.from({ length: across + 1 }, (_, i) => sample(i / across, j / along, gap, margin));
      return [...strip(.012), ...strip(.008).reverse()];
    });
    const rows = rings(name, sections);
    const ends = [];
    for (const row of [rows[0], rows.at(-1)]) {
      const last = row.length - 1;
      for (let i = 0; i < across; i++) {
        const quad = [row[i], row[i + 1], row[last - i - 1], row[last - i]];
        ends.push(quad.map((id, k) => namedEdge(id, quad[(k + 1) % 4])));
      }
    }
    loft(name, rows, { caps: false });
    for (const edges of ends) add({ op: 'surface', edges, shape: 'flat', refinement: 0 });
    if (seal) {
      const perimeter = [
        ...Array.from({ length: across }, (_, i) => [i / across, 0]),
        ...Array.from({ length: along }, (_, j) => [1, j / along]),
        ...Array.from({ length: across }, (_, i) => [1 - i / across, 1]),
        ...Array.from({ length: along }, (_, j) => [0, 1 - j / along]),
      ];
      const bead = [[0, .009], [0, .014], [margin * .62, .016], [margin * .86, .013], [margin * .86, .009]]
        .map(([inset, gap]) => perimeter.map(([u,v]) => sample(u,v,gap,inset)));
      loft(seal, rings(seal, bead), { caps: false, closed: true });
    }
    return seal ? [name, seal] : [name];
  }
  for (const front of [true, false]) {
    names.push(...pane(front ? 'Windshield' : 'Rear glass', 16, 16, (u, v, gap) => {
      const lateral = 2 * u - 1;
      const rounding = Math.max(0, 1 - Math.min(v, 1 - v) * 10) ** 2;
      const width = (front ? .548 + .069 * (1 - v) : .508 + .010 * v) - .032 * rounding;
      const z = front ? -.604 + .534 * v + .154 * lateral ** 2 : .959 + .643 * v - .147 * lateral ** 2;
      return project([width * lateral, 2, z], [0, -1, 0], gap);
    }));
  }
  for (const [suffix, sign] of [['L', -1], ['R', 1]]) {
    for (const panel of ['Door glass', 'Pillar trim', 'Quarter glass']) {
      names.push(...pane(`${panel} ${suffix}`, 6, panel === 'Pillar trim' ? 2 : 14, (u, v, gap) => {
        const rounding = Math.max(0, 1 - Math.min(u, 1 - u) * 6) ** 2;
        const pillar = .573 + .025 * u;
        const spans = {
          'Door glass': [-.365 + .366 * u + .064 * u ** 7 + .029 * (1-u) ** 10, pillar - .004 - .010 * rounding],
          'Pillar trim': [pillar, pillar + .025],
          'Quarter glass': [pillar + .030 + .010 * rounding, 1.160 - .20 * u - .24 * u ** 2 - .050 * (1 - u) ** 6],
        };
        const [start, end] = spans[panel];
        const z = start + (end - start) * v;
        const sill = .987 + .012 * (z + .36) + .028 * Math.max(0, z - .62);
        const ceiling = 1.351 - .016 * (1 - v) ** 3 - (panel === 'Quarter glass' ? .013 * v : 0);
        const y = sill + (ceiling - sill) * u;
        return project([sign * 1.3, y, z], [-sign, 0, 0], gap);
      }, { reverse: sign > 0, seal: panel === 'Pillar trim' ? undefined : `${panel} seal ${suffix}` }));
    }
  }
  return { names, projectToBody: project, plate: pane };
}
function wheelhouses(project, plate) {
  const names = [];
  for (const axle of [-1.28, 1.28]) for (const sign of [-1, 1]) {
    const name = `${axle < 0 ? 'Front' : 'Rear'} wheel liner ${sign < 0 ? 'L' : 'R'}`;
    const offsets = [...arch.slice(1, -1).map(row => -row[0]).reverse(), 0, ...arch.slice(1, -1).map(row => row[0])];
    const sections = offsets.map(dz => {
      const z = axle + dz, lip = bodySection(z)[10];
      const top = lip[1] - .022 - .028 * smoothStep((z - 1.58) / .11), outer = lip[0] - .004;
      return [[.640, top], [outer, top], [outer, top - .012], [.640, top - .012]].map(([x,y]) => [sign * x, y, lip[2]]);
    });
    loft(name, rings(name, sections), { flip: sign < 0 });
    const backing = name.replace('liner', 'liner backing');
    const inside = sections.map(row => {
      const [,top,z] = row[0];
      return [[.629, top], [.636, top], [.636, .145], [.629, .145]].map(([x,y]) => [sign * x,y,z]);
    });
    loft(backing, rings(backing, inside), { flip: sign < 0 });
    const wing = name.replace('wheel liner', 'wing');
    plate(wing, 7, 32, (u, v, gap) => {
      const angle = (v - .5) * 2.64;
      const offset = .466 * Math.sin(angle) / Math.sin(1.32);
      const lip = wheelOpening(axle + offset);
      const z = axle + offset * (1.021 + (.281 - .081 * smoothStep((axle + offset - 1.58) / .15)) * u);
      const y = (lip + .011 + .016 * (offset / .466) ** 4) + .083 * smoothStep((z - 1.70) / .16) + u * (.007 + .108 * Math.max(0, (lip - tireRadius) / .439));
      const fade = .14 + .86 * smoothStep(Math.min(v, 1 - v) / .18);
      const crown = fade * (.016 * (1 - u) + .044 * Math.sin(Math.PI * u));
      return project([sign * 1.4, y, z], [-sign, 0, 0], gap + crown);
    }, { reverse: sign > 0 });
    names.push(name, backing, wing);
  }
  return names;
}
function wheel() {
  const radialScale = tireRadius / .325;
  const wheelPart = (name, profile, options) => turned(name, 'x', tireCenter,
    profile.map(([offset, radius]) => [offset, radius * radialScale]), options);
  const sidewall = [[.128, .225], [.133, .231], [.134, .237], [.132, .240], [.135, .251],
    [.132, .271], [.128, .277], [.125, .277], [.123, .282], [.106, .304], [.082, .321],
    [.065, .325], [.043, .325], [.042, .321], [.038, .321], [.037, .325]];
  wheelPart('Tire', [...sidewall.map(([x,r]) => [-x,r]), ...sidewall.toReversed()], { closed: true, segments: 24 });
  wheelPart('Rim barrel', [[-.124, .195], [-.132, .202], [-.131, .216], [-.116, .2245], [.116, .2245],
    [.131, .216], [.132, .202], [.124, .195]], { closed: true, segments: 16 });
  wheelPart('Hub', [[-.120, .038], [-.116, .054], [-.100, .060], [.100, .060], [.116, .054], [.120, .038]], { segments: 16 });
  wheelPart('Center cap', [[.121, .028], [.123, .031], [.129, .031], [.133, .025], [.135, .012]], { segments: 16 });
  wheelPart('Brake rotor', [[-.035, .065], [-.035, .181], [.031, .181], [.031, .065]], { closed: true });
  const [x, y, z] = tireCenter;
  turned('Hub bolt', 'x', [x, y + .048, z], [[.121, .007], [.123, .009], [.130, .009], [.132, .007]], { segments: 6 });
  const spoke = [[.072, .096, .022], [.089, .098, .023], [.130, .105, .022],
    [.180, .116, .020], [.215, .124, .019], [.228, .124, .021]].map(([r, offset, w]) => {
    return [[-.013, -.78*w], [-.008,-w], [.007,-w], [.012,-.78*w],
      [.012,.78*w], [.007,w], [-.008,w], [-.013,.78*w]].map(([dx,dz]) => [x + offset + dx, y + r, z + dz]);
  });
  loft('Wheel spoke', rings('Spoke', spoke));
}
function makeRecipe() {
  body();
  const { names: panes, projectToBody, plate } = glazing();
  details(projectToBody, plate);
  const liners = wheelhouses(projectToBody, plate);
  wheel();
  add({ op: 'group', id: 'Glazing', children: panes });
  add({ op: 'group', id: 'Kestrel 62', children: ['Coachwork', 'Glazing', ...liners,
    'Headlight bezel R', 'Headlight bezel L', 'Headlight lens R', 'Headlight lens L', 'Lower grille', 'Upper grille louver', 'Lower grille louver',
    'Headlight reflector R', 'Headlight reflector L', 'Headlight bulb R', 'Headlight bulb L',
    'Tail lamp R', 'Tail lamp L', 'Door skin R', 'Door skin L', 'Door seal R', 'Door seal L',
    'Door handle R', 'Door handle L', 'Handle cup R', 'Handle cup L'] });
  return { version: 1, name: 'Kestrel 62', operations };
}

function placeWheels(project) {
  const doc = createDocument();
  doc.replace(project.graph, project.nextIds);
  const id = name => [...constructionObjects(doc.graph).objects.values()].find(part => part.name === name).id;
  const dispatch = command => doc.dispatch(command);
  function group(name, parent) {
    const id = `g${doc.nextIds.group ?? 1}`;
    dispatch({ type: 'create-object-group' });
    dispatch({ type: 'rename-object', id, name });
    dispatch({ type: 'reparent-object', id, parent });
    return id;
  }
  const car = id('Kestrel 62');
  const spoke = id('Wheel spoke');
  dispatch({ type: 'radial-array', settings: { source: spoke, axis: 'x', center: tireCenter, count: 8, sweep: 360, linked: true } });
  const spokes = id('Linked Radial Array');
  dispatch({ type: 'rename-object', id: spokes, name: 'Spokes' });
  dispatch({ type: 'radial-array', settings: { source: id('Hub bolt'), axis: 'x', center: tireCenter, count: 5, sweep: 360, linked: true } });
  const bolts = id('Linked Radial Array');
  dispatch({ type: 'rename-object', id: bolts, name: 'Hub bolts' });
  const wheelParts = [id('Tire'), id('Rim barrel'), id('Hub'), id('Center cap'), id('Brake rotor')];
  function attach(child, parent) { dispatch({ type: 'reparent-object', id: child, parent }); }
  const first = group('Front right wheel', car);
  for (const source of wheelParts) attach(source, first);
  attach(spokes, first);
  attach(bolts, first);
  for (const [name, offset] of [['Front left wheel', [-2 * tireCenter[0], 0, 0]],
    ['Rear right wheel', [0, 0, axleLength]], ['Rear left wheel', [-2 * tireCenter[0], 0, axleLength]]]) {
    const wheel = group(name, car);
    const hierarchy = constructionObjects(doc.graph);
    for (const [parent, parts] of [[wheel, wheelParts], [group('Spokes', wheel), hierarchy.children.get(spokes)],
      [group('Hub bolts', wheel), hierarchy.children.get(bolts)]]) {
      for (const source of parts) {
        const copy = `i${doc.nextIds.instance ?? 1}`;
        dispatch({ type: 'create-instance', id: source, offset });
        dispatch({ type: 'rename-object', id: copy, name: hierarchy.objects.get(source).name });
        attach(copy, parent);
      }
    }
    if (offset[0] < 0) {
      const { pivot } = objectTarget(doc.graph, new Set([wheel]));
      const translation = [2 * (tireCenter[0] + offset[0] - pivot[0]), 0, 2 * (tireCenter[2] + offset[2] - pivot[2])];
      dispatch({ type: 'transform-objects', ids: [wheel], transform: { quaternion: [0, 1, 0, 0], scale: 1, translation } });
    }
  }
  return { ...project, graph: doc.graph, nextIds: doc.nextIds };
}

const [command, input, output] = process.argv.slice(2);
if (command === 'recipe' && input) writeFileSync(input, JSON.stringify(makeRecipe(), null, 2));
else if (command === 'place' && input && output) writeFileSync(output, serializeProject(placeWheels(parseProject(readFileSync(input, 'utf8')))));
else throw new Error('Use recipe output.json or place input.s3d output.s3d.');
