import { readFileSync, writeFileSync } from 'node:fs';
import { createDocument } from '../src/project/document.ts';
import { parseProject, serializeProject } from '../src/project/file.ts';
import { constructionObjects } from '../src/core/objects.ts';

const operations = [];
const tireCenter = [.786, .325, -1.28];
const axleLength = 2.56;
const bodyProfile = [
  [-2.060, .747, .676, .221], [-2.015, .798, .732, .180], [-1.910, .842, .766, .149],
  [-1.700, .881, .791, .145], [-1.560, .910, .807, .145], [-1.280, .930, .824, .145],
  [-1.020, .919, .809, .145], [-.850, .893, .783, .145], [-.720, .881, .777, .145],
  [-.380, .867, .778, .145], [.140, .867, .775, .141], [.590, .890, .774, .146],
  [.850, .917, .782, .146], [1.100, .943, .806, .146], [1.280, .945, .812, .147],
  [1.570, .927, .762, .150], [1.720, .889, .724, .154], [1.925, .849, .728, .165],
  [2.015, .808, .761, .202], [2.055, .772, .744, .234],
];
const greenhouse = [
  [-.820, .785, .785, .647, .455],
  [-.736, .798, .833, .683, .586], [-.653, .795, .900, .699, .571],
  [-.480, .795, 1.073, .697, .545], [-.294, .795, 1.194, .693, .526],
  [-.130, .795, 1.252, .688, .539], [.133, .795, 1.267, .682, .541],
  [.208, .795, 1.266, .680, .539], [.244, .795, 1.264, .678, .536],
  [.381, .795, 1.245, .673, .521], [.577, .795, 1.179, .666, .492],
  [.742, .795, 1.071, .650, .464], [.926, .806, .905, .625, .466],
  [1.012, .820, .854, .593, .508],
  [1.089, .805, .805, .650, .483],
];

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
  return between([[0, .709], [.14, .676], [.246, .614], [.313, .543], [.361, .439], [.389, .338], [.407, .230], [.429, .166], [.45, .166]], distance)[1];
}
function body() {
  const spans = [...new Set([...bodyProfile.map(row => row[0]), ...greenhouse.map(row => row[0]), ...[-1.28, 1.28].flatMap(axle =>
    [.14, .246, .313, .361, .389, .407, .429].flatMap(offset => [axle - offset, axle + offset]))])].sort((a, b) => a - b);
  // Keep generous Z separation between body shoulder stations and nearby arch stations.
  const stations = spans.filter((z, i) => i === 0 || z - spans[i - 1] >= .015);
  const sections = stations.map(z => {
    const [, width, deck, floor] = between(bodyProfile, z);
    const lip = Math.max(floor + .024, wheelOpening(z));
    const height = deck - lip;
    const [, , cabinTop, cabinWidth, cabinCrown] = between(greenhouse, z);
    const top = z >= greenhouse[0][0] && z <= greenhouse.at(-1)[0] ? Math.max(deck, cabinTop) : deck;
    const rise = top - deck;
    const blend = Math.min(1, rise / .08);
    const crown = .49 * width * (1 - blend) + cabinCrown * blend;
    const belt = .76 * width * (1 - blend) + cabinWidth * blend;
    return symmetricZ(z, [[0, top], [.68 * crown, top - .003], [crown, top - .008 - .04 * rise],
      [.55 * crown + .45 * belt, deck - .009 + .56 * rise], [belt, deck - .011],
      [.86 * width, deck - .021], [.97 * width, lip + height * .70], [width, lip + height * .43], [.99 * width, lip + height * .20],
      [.96 * width, lip], [.70 * width, lip - .009], [.616 * width, floor], [0, floor - .012]]);
  });
  const rows = rings('Body', sections);
  smoothRails('Body', sections, rows);
  loft('Coachwork', rows);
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

function details() {
  for (const [side, x] of [['R', .516], ['L', -.516]]) {
    turned(`Headlight bezel ${side}`, 'z', [x, .529, -2.073], [[-.014, .111], [.011, .109]], { segments: 12 });
    turned(`Headlight lens ${side}`, 'z', [x, .529, -2.09], [[-.010, .084], [.002, .097]], { segments: 12 });
    tinyLoft(`Tail lamp ${side}`, [2.057, 2.082], capsule(x, .521, .32, .065));
  }
  tinyLoft('Lower grille', [-2.086, -2.062], capsule(0, .316, 1.037, .070));
  tinyLoft('Front splitter', [-2.078, -2.062], capsule(0, .247, 1.13, .017));
  for (const [side, sign, base] of [['R', 1, .884], ['L', -1, -.884]]) {
    const center = [-.151, .64];
    const profile = capsule(center[0], center[1], .144, .022);
    const sections = [base, base + sign * .018].map(x => profile.map(([z, y]) => [x, y, z]));
    loft(`Door handle ${side}`, rings(`Handle ${side}`, sections), { flip: sign > 0 });
    const exterior = (y, z) => [sign * (between(bodyProfile, z)[1] + .0025), y, z];
    const frame = [[.705, -.670], [.705, .557], [.226, .432], [.228, -.688]];
    const controls = [
      [[.716, -.30], [.718, .34]], [[.603, .607], [.262, .558]],
      [[.220, .17], [.225, -.51]], [[.266, -.772], [.629, -.763]],
    ];
    const ids = frame.map(([y, z], i) => {
      const id = `Door seam ${side}:${i}`;
      add({ op: 'vertex', id, position: exterior(y, z) });
      return id;
    });
    for (let i = 0; i < ids.length; i++) add({ op: 'edge', id: `Door seam ${side} edge ${i}`,
      from: ids[i], to: ids[(i + 1) % ids.length], controls: controls[i].map(([y, z]) => exterior(y, z)) });
  }
}
function wheel() {
  turned('Tire', 'x', tireCenter, [[-.130, .225], [-.132, .267], [-.104, .307], [-.072, .325],
    [.062, .325], [.106, .308], [.132, .268], [.130, .225]], { closed: true });
  turned('Rim barrel', 'x', tireCenter, [[-.126, .195], [-.127, .215], [-.116, .221], [.116, .221],
    [.127, .215], [.126, .195]], { closed: true });
  turned('Hub', 'x', tireCenter, [[-.114, .056], [-.100, .060], [.100, .060], [.114, .056]], { segments: 10 });
  turned('Brake rotor', 'x', tireCenter, [[-.035, .065], [-.035, .181], [.031, .181], [.031, .065]], { closed: true });
  const [x, y, z] = tireCenter;
  const spoke = [.085, .109].map(offset => [[.064, -.019], [.064, .019], [.184, .012], [.188, -.012]]
    .map(([r, width]) => [x + offset, y + r, z + width]));
  loft('Wheel spoke', rings('Spoke', spoke));
}
function makeRecipe() {
  body();
  details();
  wheel();
  add({ op: 'group', id: 'Kestrel 62', children: ['Coachwork',
    'Headlight bezel R', 'Headlight bezel L', 'Headlight lens R', 'Headlight lens L', 'Lower grille', 'Front splitter',
    'Tail lamp R', 'Tail lamp L', 'Door handle R', 'Door handle L', 'Door seam R:0', 'Door seam L:0'] });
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
