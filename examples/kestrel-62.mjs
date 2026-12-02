import { readFileSync, writeFileSync } from 'node:fs';
import { BufferGeometry, DoubleSide, Float32BufferAttribute, Mesh, MeshBasicMaterial, Raycaster, ShapeUtils, Vector2, Vector3 } from 'three';
import { buildRecipe } from '../src/project/recipe.ts';
import { assembleMesh } from '../src/core/assembled-mesh.ts';
import { createDocument } from '../src/project/document.ts';
import { parseProject, serializeProject } from '../src/project/file.ts';
import { constructionObjects } from '../src/core/objects.ts';

const operations = [];
const tireRadius = .385;
const tireCenter = [.778, tireRadius, -1.28];
const axleLength = 2.56;
const frontZ = -2.060;
const rearZ = 1.980;
const lampX = .485;
const lampY = .602;
const lampScale = 1.15;
const grilleY = .350;
const namedEdges = new Set();
const shoulderSpread = [0, 0, 0, 0, 0, .15, .27, .37, .21, .059];
const bodyProfile = [
  [frontZ, .675, .791, .252], [-2.040, .736, .833, .202], [-1.999, .804, .872, .174],
  [-1.934, .849, .906, .160], [-1.821, .882, .932, .153], [-1.585, .924, .950, .151],
  [-1.280, .944, .966, .154], [-1.010, .924, .986, .161], [-.620, .884, 1.019, .174],
  [-.303, .862, 1.022, .180], [.138, .856, .999, .182], [.601, .884, .967, .177],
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

function add(op) { operations.push(op); }
function between(table, z) {
  let i = 0;
  while (i + 2 < table.length && table[i + 1][0] < z) i++;
  const a = table[i], b = table[i + 1], t = Math.max(0, Math.min(1, (z - a[0]) / (b[0] - a[0])));
  return a.map((value, j) => value + (b[j] - value) * t);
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
    if (i === 0 || i === sections.length - 1) return 0;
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
function rearInset(x, y) {
  const corner = Math.max(0, (Math.abs(x) - .639) / .116);
  const upper = Math.max(0, (y - .747) / .160);
  const lower = Math.max(0, (.481 - y) / .220);
  return .022 * corner ** 2 + .022 * upper ** 2 + .103 * lower ** 2;
}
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
  const axleDistance = Math.min(Math.abs(z + 1.28), Math.abs(z - 1.28));
  const flare = Math.exp(-((axleDistance / .54) ** 2));
  const hood = Math.max(0, Math.min(1, (-.62 - z) / .28, (z - frontZ) / .17));
  const section = symmetricZ(z, [[0, top - hood * .044], [.68 * crown, top - .003 - hood * .045], [crown, top - .010 - .033 * rise - hood * .054],
    [.55 * crown + .45 * belt, deck - .010 + .54 * rise], [belt, deck - .014],
    [.865 * width, deck - .032 + flare * .052], [.964 * width + flare * .022, lip + height * .75 + flare * .045], [width + flare * .038, lip + height * .51],
    [.983 * width + flare * .060, lip + height * .24], [.972 * width + flare * .074, lip + .016 + height * .043],
    [.948 * width + flare * .058, lip], [.647 * width, lip - .010],
    [.594 * width, floor], [0, floor - .013]]);
  const axleOffset = z - (z < 0 ? -1.28 : 1.28);
  const tail = Math.max(0, 1 - (rearZ - z) / .235);
  // Spread the upper arch rails fore and aft as well as outward to round the ends of each wing.
  const archSpread = axleOffset * Math.exp(-((axleOffset / .53) ** 4));
  return section.map(([x, y], index) => [x, y, z + archSpread * (shoulderSpread[Math.min(index, section.length - index)] ?? 0)
    - tail * rearInset(x * tail, y * tail + .60 * (1 - tail))]);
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
      if (j >= 9 && j < count - 9) continue;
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
    return [x + lampScale * .126 * Math.cos(angle), lampY + lampScale * .126 * Math.sin(angle)];
  }));
  openings.push(capsule(0, grilleY, 1.082, .085).reverse());
  const pockets = openings.map((opening, i) => {
    const mouth = opening.map(([x, y]) => [x, y, frontZ]);
    const backing = opening.map(([x, y]) => [x, y, frontZ + .115]);
    const rows = rings(`Fascia pocket ${i + 1}`, [mouth, backing]);
    rows[0].forEach((id, j, loop) => namedEdge(id, loop[(j + 1) % loop.length]));
    loft(`Fascia pocket ${i + 1}`, rows, { caps: false });
    add({ op: 'cap', outer: rows[1], refinement: 0 });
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

function details(projectToBody) {
  for (const [side, x] of [['R', lampX], ['L', -lampX]]) {
    const optic = (part, profile, closed = false) => turned(`Headlight ${part} ${side}`, 'z', [x, lampY, frontZ],
      profile.map(([offset, radius]) => [offset, radius * lampScale]), { segments: 16, closed });
    optic('bezel', [[.010, .105], [.010, .122], [.042, .121], [.042, .105]], true);
    optic('lens', [[-.004, .024], [.001, .061], [.014, .093], [.030, .102], [.035, .098]]);
    optic('reflector', [[.095, .008], [.091, .039], [.075, .076], [.047, .102], [.053, .102], [.081, .076], [.097, .039], [.101, .008]], true);
    optic('bulb', [[.055, .009], [.062, .019], [.072, .019], [.080, .010]]);
    const tailName = `Tail lamp ${side}`;
    const tailRows = [.002, .009].map(gap => capsule(x, .628, .285, .081)
      .map(([px, py]) => projectToBody([px, py, 3], [0, 0, -1], gap)));
    loft(tailName, rings(tailName, tailRows));
  }
  tinyLoft('Lower grille', [frontZ + .025, frontZ + .050], capsule(0, grilleY, 1.065, .072));

  for (const [side, sign] of [['R', 1], ['L', -1]]) {
    const center = [.484, .844];
    const profile = capsule(center[0], center[1], .144, .022);
    const exterior = (y, z, gap) => projectToBody([sign * 1.3, y, z], [-sign, 0, 0], gap);
    const sections = [.007, .025].map(gap => profile.map(([z, y]) => exterior(y, z, gap)));
    loft(`Door handle ${side}`, rings(`Handle ${side}`, sections), { flip: sign > 0 });
    const frame = [[.977, -.393], [.947, .612], [.315, .539], [.327, -.461]];
    const controls = [
      [[.976, -.147], [.959, .339]], [[.841, .676], [.365, .633]],
      [[.310, .212], [.319, -.399]], [[.343, -.548], [.924, -.531]],
    ];
    const seam = frame.flatMap((point, i) => {
      const end = frame[(i + 1) % frame.length];
      return Array.from({ length: 8 }, (_, j) => {
        const t = j / 8, inverse = 1 - t;
        const [y, z] = point.map((value, axis) => inverse ** 3 * value
          + 3 * inverse ** 2 * t * controls[i][0][axis]
          + 3 * inverse * t ** 2 * controls[i][1][axis] + t ** 3 * end[axis]);
        return exterior(y, z, .016);
      });
    });
    const [loop] = rings(`Door seam ${side}`, [seam]);
    loop.forEach((id, i) => add({ op: 'edge', id: `Door seam ${side} edge ${i}`, from: id, to: loop[(i + 1) % loop.length] }));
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
    if (!hit) throw new Error('Glass outline falls outside the coachwork.');
    return hit.point.addScaledVector(ray.ray.direction, -gap).toArray();
  }
  function pane(name, across, along, point, reverse = false) {
    names.push(name);
    const sections = Array.from({ length: along + 1 }, (_, j) => {
      const v = (reverse ? along - j : j) / along;
      const strip = gap => Array.from({ length: across + 1 }, (_, i) => point(i / across, v, gap));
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
  }
  for (const front of [true, false]) {
    pane(front ? 'Windshield' : 'Rear glass', 16, 16, (u, v, gap) => {
      const lateral = 2 * u - 1;
      const rounding = Math.max(0, 1 - Math.min(v, 1 - v) * 10) ** 2;
      const width = (front ? .540 + .068 * (1 - v) : .501 - .072 * v) - .032 * rounding;
      const z = front ? -.585 + .542 * v + (.132 - .051 * v) * lateral ** 2 : .952 + .630 * v - .066 * lateral ** 2;
      return project([width * lateral, 2, z], [0, -1, 0], gap);
    });
  }
  for (const [suffix, sign] of [['L', -1], ['R', 1]]) {
    for (const panel of ['Door glass', 'Pillar trim', 'Quarter glass']) {
      pane(`${panel} ${suffix}`, 6, panel === 'Pillar trim' ? 2 : 14, (u, v, gap) => {
        const rounding = Math.max(0, 1 - Math.min(u, 1 - u) * 6) ** 2;
        const pillar = .603 + .024 * u;
        const spans = {
          'Door glass': [-.385 + .386 * u ** 1.22 + .042 * rounding + .054 * u ** 9, pillar - .004 - .010 * rounding],
          'Pillar trim': [pillar, pillar + .025],
          'Quarter glass': [pillar + .030 + .010 * rounding, 1.160 - .292 * u ** 1.65 - .042 * rounding],
        };
        const [start, end] = spans[panel];
        const z = start + (end - start) * v;
        const deck = between(bodyProfile, z)[2], roof = between(greenhouse, z)[1];
        const sill = deck + .012 + .044 * Math.exp(-(((z - 1.25) / .48) ** 4));
        const corner = panel === 'Quarter glass' ? .040 * v ** 2 : 0;
        const y = sill + (roof - .053 - corner - sill) * u;
        return project([sign * 1.3, y, z], [-sign, 0, 0], gap);
      }, sign > 0);
    }
  }
  return { names, projectToBody: project };
}
function wheel() {
  const radialScale = tireRadius / .325;
  const wheelPart = (name, profile, options) => turned(name, 'x', tireCenter,
    profile.map(([offset, radius]) => [offset, radius * radialScale]), options);
  wheelPart('Tire', [[-.128, .225], [-.133, .232], [-.135, .251], [-.132, .273], [-.124, .282], [-.106, .304], [-.082, .321], [-.061, .325],
    [.061, .325], [.082, .321], [.106, .304], [.124, .282], [.132, .273], [.135, .251], [.133, .232], [.128, .225]], { closed: true, segments: 16 });
  wheelPart('Rim barrel', [[-.124, .195], [-.132, .202], [-.131, .216], [-.116, .2245], [.116, .2245],
    [.131, .216], [.132, .202], [.124, .195]], { closed: true, segments: 16 });
  wheelPart('Hub', [[-.120, .038], [-.116, .054], [-.100, .060], [.100, .060], [.116, .054], [.120, .038]], { segments: 16 });
  wheelPart('Brake rotor', [[-.035, .065], [-.035, .181], [.031, .181], [.031, .065]], { closed: true });
  const [x, y, z] = tireCenter;
  const spoke = [.085, .105, .109].map((offset, i) => {
    const bevel = i === 2 ? .003 : 0;
    return [[.062, -.020 + bevel], [.062, .020 - bevel], [.087, .023 - bevel],
      [.184, .017 - bevel], [.192, .012 - bevel], [.192, -.011 + bevel], [.184, -.016 + bevel], [.084, -.023 + bevel]]
      .map(([r, width]) => [x + offset, y + r * radialScale, z + width * radialScale]);
  });
  loft('Wheel spoke', rings('Spoke', spoke));
}
function makeRecipe() {
  body();
  const { names: panes, projectToBody } = glazing();
  details(projectToBody);
  wheel();
  add({ op: 'group', id: 'Glazing', children: panes });
  add({ op: 'group', id: 'Kestrel 62', children: ['Coachwork', 'Glazing',
    'Headlight bezel R', 'Headlight bezel L', 'Headlight lens R', 'Headlight lens L', 'Lower grille',
    'Headlight reflector R', 'Headlight reflector L', 'Headlight bulb R', 'Headlight bulb L',
    'Tail lamp R', 'Tail lamp L', 'Door handle R', 'Door handle L', 'Door seam R:0/0', 'Door seam L:0/0'] });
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
  for (const part of constructionObjects(doc.graph).objects.values()) if (!part.group && part.edges.size && !part.surfaces.size) {
    const point = doc.graph.vertices.get(part.vertices.values().next().value).position;
    dispatch({ type: 'rename-object', id: part.id, name: point[0] > 0 ? 'Door seam R' : 'Door seam L' });
  }
  const spoke = id('Wheel spoke');
  dispatch({ type: 'radial-array', settings: { source: spoke, axis: 'x', center: tireCenter, count: 8, sweep: 360, linked: true } });
  const spokes = id('Linked Radial Array');
  dispatch({ type: 'rename-object', id: spokes, name: 'Spokes' });
  const wheelParts = [id('Tire'), id('Rim barrel'), id('Hub'), id('Brake rotor')];
  const originals = [...wheelParts, ...constructionObjects(doc.graph).children.get(spokes)];
  function attach(child, parent) { dispatch({ type: 'reparent-object', id: child, parent }); }
  const first = group('Front right wheel', car);
  for (const source of wheelParts) attach(source, first);
  attach(spokes, first);
  for (const [name, offset] of [['Front left wheel', [-2 * tireCenter[0], 0, 0]],
    ['Rear right wheel', [0, 0, axleLength]], ['Rear left wheel', [-2 * tireCenter[0], 0, axleLength]]]) {
    const wheel = group(name, car), wheelSpokes = group('Spokes', wheel);
    for (const [i, source] of originals.entries()) {
      const copy = `i${doc.nextIds.instance ?? 1}`;
      const placement = i >= wheelParts.length && offset[0] < 0 ? [offset[0] - .194, offset[1], offset[2]] : offset;
      dispatch({ type: 'create-instance', id: source, offset: placement });
      const label = constructionObjects(doc.graph).objects.get(source).name;
      dispatch({ type: 'rename-object', id: copy, name: label });
      attach(copy, i < wheelParts.length ? wheel : wheelSpokes);
    }
  }
  return { ...project, graph: doc.graph, nextIds: doc.nextIds };
}

const [command, input, output] = process.argv.slice(2);
if (command === 'recipe' && input) writeFileSync(input, JSON.stringify(makeRecipe(), null, 2));
else if (command === 'place' && input && output) writeFileSync(output, serializeProject(placeWheels(parseProject(readFileSync(input, 'utf8')))));
else throw new Error('Use recipe output.json or place input.s3d output.s3d.');
