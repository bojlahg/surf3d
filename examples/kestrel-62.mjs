import { readFileSync, writeFileSync } from 'node:fs';
import { ShapeUtils, Vector2 } from 'three';
import { createDocument } from '../src/project/document.ts';
import { parseProject, serializeProject } from '../src/project/file.ts';
import { constructionObjects } from '../src/core/objects.ts';

const operations = [];
const tireRadius = .385;
const tireCenter = [.778, tireRadius, -1.28];
const axleLength = 2.56;
const frontZ = -2.060;
const rearZ = 1.980;
const lampX = .479;
const lampY = .634;
const grilleY = .350;
const fasciaEdges = new Set();
const bodyProfile = [
  [frontZ, .698, .784, .247], [-2.040, .748, .830, .197], [-1.999, .804, .872, .174],
  [-1.934, .849, .906, .160], [-1.821, .882, .932, .153], [-1.585, .924, .950, .151],
  [-1.280, .944, .966, .154], [-1.010, .924, .986, .161], [-.620, .884, 1.019, .174],
  [-.303, .862, 1.022, .180], [.138, .856, .999, .182], [.601, .884, .967, .177],
  [.854, .921, .957, .166], [1.280, .962, .958, .158], [1.506, .944, .949, .153],
  [1.641, .922, .931, .156], [1.745, .901, .925, .164], [1.856, .868, .947, .178],
  [1.926, .830, .963, .206], [1.961, .789, .951, .231], [rearZ, .755, .907, .274],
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
function frontInset(x, y) {
  const corner = Math.max(0, (Math.abs(x) - .610) / .090);
  const upper = Math.max(0, (y - .700) / .084);
  const lower = Math.max(0, (.326 - y) / .092);
  return .026 * corner ** 2 + .012 * upper ** 2 + .019 * lower ** 2;
}
function rearInset(x, y) {
  const corner = Math.max(0, (Math.abs(x) - .639) / .116);
  const upper = Math.max(0, (y - .747) / .160);
  const lower = Math.max(0, (.481 - y) / .220);
  return .013 * corner ** 2 + .012 * upper ** 2 + .033 * lower ** 2;
}
function bodySection(z) {
  const [, width, deck, floor] = between(bodyProfile, z);
  const lip = Math.max(floor + .024, wheelOpening(z));
  const height = deck - lip;
  const [, cabinTop, cabinWidth, cabinCrown] = between(greenhouse, z);
  const top = z >= greenhouse[0][0] && z <= greenhouse.at(-1)[0] ? Math.max(deck, cabinTop) : deck;
  const rise = top - deck;
  const blend = Math.min(1, rise / .085);
  const crown = .49 * width * (1 - blend) + cabinCrown * blend;
  const belt = .76 * width * (1 - blend) + cabinWidth * blend;
  const section = symmetricZ(z, [[0, top], [.68 * crown, top - .003], [crown, top - .010 - .033 * rise],
    [.55 * crown + .45 * belt, deck - .010 + .54 * rise], [belt, deck - .014],
    [.899 * width, deck - .030], [.976 * width, lip + height * .79], [width, lip + height * .49],
    [.984 * width, lip + height * .20], [.948 * width, lip], [.647 * width, lip - .010],
    [.594 * width, floor], [0, floor - .013]]);
  const nose = Math.max(0, 1 - (z - frontZ) / .223);
  const tail = Math.max(0, 1 - (rearZ - z) / .235);
  // Use the end profile at each station so the rails remain ordered as the fascia rounds inward.
  return section.map(([x, y]) => [x, y, z + nose * frontInset(x * nose, y * nose + .54 * (1 - nose))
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
  rows[0].forEach((id, i, loop) => fasciaEdge(id, loop[(i + 1) % loop.length]));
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

function fasciaEdgeId(from, to) {
  return [from, to].sort().join(' to ');
}
function fasciaEdge(from, to) {
  const id = fasciaEdgeId(from, to);
  if (!fasciaEdges.has(id)) {
    add({ op: 'edge', id, from, to });
    fasciaEdges.add(id);
  }
  return id;
}
function frontFascia(outline, outer) {
  const openings = [-lampX, lampX].map(x => Array.from({ length: 16 }, (_, i) => {
    const angle = 2 * Math.PI * i / 16;
    return [x + .126 * Math.cos(angle), lampY + .126 * Math.sin(angle)];
  }));
  openings.push(capsule(0, grilleY, 1.082, .085).reverse());
  const pockets = openings.map((opening, i) => {
    const mouth = opening.map(([x, y]) => [x, y, frontZ + frontInset(x, y)]);
    const backing = opening.map(([x, y]) => [x, y, frontZ + .070]);
    const rows = rings(`Fascia pocket ${i + 1}`, [mouth, backing]);
    rows[0].forEach((id, j, loop) => fasciaEdge(id, loop[(j + 1) % loop.length]));
    loft(`Fascia pocket ${i + 1}`, rows, { caps: false });
    add({ op: 'cap', outer: rows[1], refinement: 0 });
    return rows[0];
  });
  const ids = [...outer, ...pockets.flat()];
  const vectors = points => points.map(([x, y]) => new Vector2(x, y));
  const triangles = ShapeUtils.triangulateShape(vectors(outline), openings.map(vectors));
  // Grow the fascia from the existing boundaries so each patch can inherit its winding.
  while (triangles.length) {
    const i = triangles.findIndex(triangle => triangle.some((a, j) => fasciaEdges.has(fasciaEdgeId(ids[a], ids[triangle[(j + 1) % 3]]))));
    if (i < 0) throw new Error('Disconnected front fascia triangulation.');
    const points = triangles.splice(i, 1)[0].map(index => ids[index]);
    add({ op: 'surface', edges: points.map((id, j) => fasciaEdge(id, points[(j + 1) % 3])), shape: 'flat', refinement: 0 });
  }
}

function details() {
  for (const [side, x] of [['R', lampX], ['L', -lampX]]) {
    turned(`Headlight bezel ${side}`, 'z', [x, lampY, frontZ],
      [[.014, .105], [.014, .122], [.042, .121], [.042, .105]], { segments: 16, closed: true });
    turned(`Headlight lens ${side}`, 'z', [x, lampY, frontZ], [[.017, .096], [.040, .102]], { segments: 16 });
    tinyLoft(`Tail lamp ${side}`, [rearZ - .001, rearZ + .007], capsule(x, .628, .285, .081));
  }
  tinyLoft('Lower grille', [frontZ + .025, frontZ + .050], capsule(0, grilleY, 1.065, .072));
  tinyLoft('Front splitter', [frontZ + .001, frontZ + .003], capsule(0, .266, .91, .018));
  for (const [side, sign] of [['R', 1], ['L', -1]]) {
    const center = [.484, .766];
    const profile = capsule(center[0], center[1], .144, .022);
    const exterior = (y, z, gap) => {
      const crossSection = bodySection(z).slice(4, 10);
      const upper = crossSection.findLastIndex(([, at]) => at >= y);
      const [a, b] = crossSection.slice(Math.max(0, Math.min(upper, crossSection.length - 2)));
      const t = Math.max(0, Math.min(1, (y - a[1]) / (b[1] - a[1])));
      return [sign * (a[0] + (b[0] - a[0]) * t + gap), y, z];
    };
    const sections = [.007, .025].map(gap => profile.map(([z, y]) => exterior(y, z, gap)));
    loft(`Door handle ${side}`, rings(`Handle ${side}`, sections), { flip: sign > 0 });
    const frame = [[.904, -.474], [.895, .623], [.315, .539], [.327, -.461]];
    const controls = [
      [[.903, -.167], [.898, .309]], [[.780, .673], [.394, .616]],
      [[.313, .212], [.325, -.133]], [[.408, -.551], [.812, -.532]],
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
function wheel() {
  const radialScale = tireRadius / .325;
  const wheelPart = (name, profile, options) => turned(name, 'x', tireCenter,
    profile.map(([offset, radius]) => [offset, radius * radialScale]), options);
  wheelPart('Tire', [[-.130, .225], [-.132, .267], [-.104, .307], [-.072, .325],
    [.062, .325], [.106, .308], [.132, .268], [.130, .225]], { closed: true, segments: 16 });
  wheelPart('Rim barrel', [[-.126, .195], [-.127, .215], [-.116, .221], [.116, .221],
    [.127, .215], [.126, .195]], { closed: true });
  wheelPart('Hub', [[-.114, .056], [-.100, .060], [.100, .060], [.114, .056]], { segments: 10 });
  wheelPart('Brake rotor', [[-.035, .065], [-.035, .181], [.031, .181], [.031, .065]], { closed: true });
  const [x, y, z] = tireCenter;
  const spoke = [.085, .109].map(offset => [[.064, -.019], [.064, .019], [.184, .012], [.188, -.012]]
    .map(([r, width]) => [x + offset, y + r * radialScale, z + width * radialScale]));
  loft('Wheel spoke', rings('Spoke', spoke));
}
function makeRecipe() {
  body();
  details();
  wheel();
  add({ op: 'group', id: 'Kestrel 62', children: ['Coachwork',
    'Headlight bezel R', 'Headlight bezel L', 'Headlight lens R', 'Headlight lens L', 'Lower grille', 'Front splitter',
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
