import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

function recipe(name) {
  const operations = [];
  const edges = new Map();
  const add = op => operations.push(op);
  const loop = (id, points) => points.map((position, i) => {
    const vertex = `${id}.${i}`;
    add({ op: 'vertex', id: vertex, position });
    return vertex;
  });
  function edge(from, to, controls) {
    const key = [from, to].sort().join('/');
    if (edges.has(key)) return edges.get(key);
    const id = `edge-${edges.size + 1}`;
    edges.set(key, id);
    add({ op: 'edge', id, from, to, ...(controls ? { controls } : {}) });
    return id;
  }
  function quad(vertices) {
    const boundary = vertices.map((vertex, i) => edge(vertex, vertices[(i + 1) % 4]));
    add({ op: 'surface', edges: boundary, refinement: 0 });
  }
  function loft(id, rings, { flip = false, closed = false, caps = !closed } = {}) {
    const count = closed ? rings.length : rings.length - 1;
    for (let i = 0; i < count; i++) add({ op: 'loft', id: i === 0 ? id : undefined,
      from: rings[i], to: rings[(i + 1) % rings.length], flip, refinement: 0 });
    if (caps) {
      add({ op: 'cap', outer: rings[0], flip: !flip, refinement: 0 });
      add({ op: 'cap', outer: rings.at(-1), flip, refinement: 0 });
    }
    return id;
  }
  function turn(id, axis, center, profile, { segments = 16, curved = true, closed = false } = {}) {
    const dimension = { x: 0, y: 1, z: 2 }[axis];
    const rings = profile.map(([offset, radius], i) => {
      const alias = `${id}.${i}`, position = [...center];
      position[dimension] += offset;
      add({ op: 'ring', id: alias, radius, center: position, axis, segments, curved, rotation: curved ? 0 : 30 });
      return alias;
    });
    return loft(id, rings, { flip: axis !== 'y', closed });
  }
  function group(id, children) {
    add({ op: 'group', id, children });
    return id;
  }
  return { loop, edge, quad, loft, turn, group,
    document: () => ({ version: 1, name, units: 'm', operations }) };
}

function place(axis, center, u, v, depth) {
  const coords = axis === 'x' ? [depth, u, v] : axis === 'y' ? [u, depth, v] : [u, v, depth];
  return coords.map((coord, i) => center[i] + coord);
}

function roundedLoft(build, id, axis, center, sections, options) {
  const rings = sections.map(([depth, width, height, radius], row) => {
    const w = width / 2, h = height / 2;
    const points = [[w,h-radius], [w-radius,h], [-w+radius,h], [-w,h-radius],
      [-w,-h+radius], [-w+radius,-h], [w-radius,-h], [w,-h+radius]];
    const at = (u, v) => place(axis, center, u, v, depth);
    const ring = build.loop(`${id}.${row}`, points.map(([u,v]) => at(u,v)));
    const handle = radius * 4 * (Math.SQRT2 - 1) / 3;
    for (const [i, [du,dv]] of [[0,1],[-1,0],[0,-1],[1,0]].entries()) {
      const a = 2 * i, b = a + 1;
      const [u, v] = points[a], [nextU, nextV] = points[b];
      build.edge(ring[a], ring[b], [at(u+du*handle,v+dv*handle), at(nextU+dv*handle,nextV-du*handle)]);
    }
    return ring;
  });
  return build.loft(id, rings, { flip: axis !== 'y', ...options });
}

function cargoCrate() {
  const build = recipe('Field Cargo Crate');
  const shell = roundedLoft(build, 'Molded shell', 'y', [0,0,0], [
    [.062,1.084,.657,.080], [.094,1.142,.710,.083], [.160,1.142,.710,.083],
    [.185,1.095,.660,.071], [.568,1.127,.683,.075], [.609,1.196,.758,.089],
    [.675,1.196,.758,.089], [.694,1.151,.712,.080],
  ]);
  const lid = roundedLoft(build, 'Gasketed lid', 'y', [0,0,0], [
    [.698,1.190,.747,.081], [.716,1.244,.796,.091], [.767,1.244,.796,.091],
    [.801,1.182,.739,.085], [.812,1.106,.666,.075], [.792,1.032,.594,.061],
  ]);
  const runners = [-.322,.322].map((x,i) => roundedLoft(build, `Stacking runner ${i+1}`, 'y', [x,0,0], [
    [0,.213,.601,.035], [.020,.247,.630,.045], [.057,.247,.630,.045],
  ]));
  const armor = [], catches = [];
  for (const [face, sign] of [['Front',1],['Back',-1]]) {
    for (const [i, x] of [-.425,.425].entries()) {
      const station = (depth, w, h, r) => [sign*depth,w,h,r];
      const flank = (id, y, rows) => roundedLoft(build, `${face} ${id} ${i+1}`, 'z', [x,y,0],
        rows.map(row => station(...row)), { flip: sign > 0 });
      armor.push(flank('rib', .365, [[.348,.105,.379,.020],[.367,.126,.411,.025],[.391,.092,.371,.022]]));
      catches.push(flank('latch plate', .683, [[.402,.119,.144,.021],[.413,.127,.150,.023],[.430,.103,.130,.017]]));
      catches.push(flank('latch lever', .683, [[.433,.083,.091,.014],[.451,.086,.095,.016],[.455,.075,.085,.014]]));
    }
  }
  const handles = [-1,1].map((sign,i) => roundedLoft(build, `Recessed grab ring ${i+1}`, 'x', [0,.403,0], [
    [.565,.320,.129,.038], [.583,.333,.142,.040], [.608,.302,.128,.034],
    [.609,.241,.073,.030], [.568,.235,.070,.029],
  ].map(([depth,...shape]) => [sign*depth,...shape]), { flip: sign > 0, closed: true }));
  build.group('Crate', [shell, lid, build.group('Runners', runners), build.group('Reinforcement', armor),
    build.group('Latches', catches), build.group('Grab rings', handles)]);
  return build.document();
}

function wallVent() {
  const build = recipe('Modular Wall Vent');
  const frame = roundedLoft(build, 'Cast mounting frame', 'z', [0,.403,0], [
    [0,1.064,.762,.061], [.016,1.155,.806,.069], [.076,1.155,.806,.069],
    [.124,1.103,.750,.058], [.131,1.035,.682,.044], [.105,.970,.612,.035],
    [.021,.970,.612,.035], [.008,1.016,.655,.043],
  ], { closed: true });
  const slots = 6, pitch = .088, bottom = .116, top = .690;
  const rows = [{ y: bottom, z: .105 }];
  for (let i = 0; i < slots; i++) {
    const y = bottom + .036 + i*pitch;
    rows.push({ y, z: .094 }, { y: y+.037, z: .117 }, { y: y+.051, z: .119 });
  }
  rows.push({ y: top, z: .105 });
  const xs = [-.466,-.414,-.246,0,.246,.414,.466];
  const grid = [false, true].map(back => rows.map(({y,z}, i) => {
    const taper = i === 0 || i === rows.length-1 ? .018 : 0;
    return build.loop(`Louver ${back ? 'back' : 'front'}.${i}`, xs.map((x,j) => {
      const end = j === 0 || j === xs.length-1;
      return [x - Math.sign(x)*taper, y, back ? .058 + .46*(z-.105) : end ? .100 : z];
    }));
  }));
  const [face,back] = grid;
  const lastRow = rows.length-1, lastCol = xs.length-1;
  const slotRow = row => row >= 1 && row <= (slots-1)*3+1 && (row-1)%3 === 0;
  const hole = (row,col) => slotRow(row) && col > 0 && col < lastCol-1;
  const perimeters = [back, face].map(side => [
    ...side[0].slice(0, -1), ...side.slice(0, -1).map(row => row[lastCol]), ...side[lastRow].slice(1).reverse(),
    ...side.slice(1).reverse().map(row => row[0]),
  ]);
  for (const rim of perimeters) rim.forEach((id,i) => build.edge(id,rim[(i+1)%rim.length]));
  const cartridge = build.loft('Six-slot louver cartridge', perimeters, { caps: false, flip: true });
  for (let row = 0; row < lastRow; row++) for (let col = 0; col < lastCol; col++) {
    if (!hole(row,col)) build.quad([face[row][col],face[row][col+1],face[row+1][col+1],face[row+1][col]]);
  }
  function wall(row, col, nextRow, nextCol) {
    build.quad([face[row][col],face[nextRow][nextCol],back[nextRow][nextCol],back[row][col]]);
  }
  for (let col = 1; col < lastCol-1; col++) {
    for (let row = 1; row < lastRow; row++) if (slotRow(row)) {
      wall(row,col,row,col+1);
      wall(row+1,col,row+1,col+1);
    }
  }
  for (let row = 0; row < lastRow; row++) {
    if (slotRow(row)) {
      wall(row,1,row+1,1);
      wall(row,lastCol-1,row+1,lastCol-1);
    }
  }
  for (let row = 0; row < lastRow; row++) for (let col = 0; col < lastCol; col++) {
    if (!hole(row,col)) build.quad([back[row][col],back[row][col+1],back[row+1][col+1],back[row+1][col]]);
  }
  const fasteners = [-1,1].flatMap(sx => [-1,1].map(sy => build.turn(`Mount bolt ${sx},${sy}`, 'z',
    [sx*.505,.403+sy*.329,0], [[.132,.028],[.140,.030],[.152,.026]], { segments: 6, curved: false })));
  build.group('Vent module', [frame, cartridge, build.group('Mount hardware', fasteners)]);
  return build.document();
}

function valveHandwheel(build) {
  const sectors = 24;
  const profile = [[.043,.031],[.071,.032],[.085,.022],[.208,.022],[.225,.034],[.244,.034],[.260,.018]];
  const face = [-1,1].map(sign => profile.map(([r,h], row) =>
    build.loop(`Wheel ${sign > 0 ? 'top' : 'bottom'}.${row}`, Array.from({ length: sectors }, (_,i) => {
      const a = i*2*Math.PI/sectors;
      return [r*Math.cos(a),1.038+sign*h,r*Math.sin(a)];
    }))));
  // The interrupted band forms four integral spokes. Bridge the two faces
  // around each opening as well as the outer rim and the stem bore.
  const spoke = i => i%6 === 2 || i%6 === 3;
  const holeBand = 2;
  const last = profile.length - 1;
  const [bottom,top] = face;
  function skin(rows) {
    for (let row = 0; row < last; row++) for (let i = 0; i < sectors; i++) {
      if (row === holeBand && !spoke(i)) continue;
      const next = (i+1)%sectors;
      build.quad([rows[row][i],rows[row][next],rows[row+1][next],rows[row+1][i]]);
    }
  }
  for (const [side, rows] of face.entries()) for (const [row, ring] of rows.entries()) {
    const [r,h] = profile[row];
    const y = 1.038 + (side === 0 ? -h : h);
    const span = 2*Math.PI/sectors;
    const handle = r*4/3*Math.tan(span/4);
    const point = (a, d) => [r*Math.cos(a)-d*Math.sin(a), y, r*Math.sin(a)+d*Math.cos(a)];
    ring.forEach((id,i) => build.edge(id,ring[(i+1)%sectors],[point(i*span,handle),point((i+1)*span,-handle)]));
  }
  const wheel = build.loft('Four-spoke handwheel', [bottom[0],top[0]], { caps: false, flip: true });
  skin(top);
  const wall = (row, i, targetRow, next) => build.quad([
    top[row][i],top[targetRow][next],bottom[targetRow][next],bottom[row][i],
  ]);
  for (let i = 0; i < sectors; i++) {
    const next = (i+1)%sectors;
    wall(last,i,last,next);
    if (!spoke(i)) {
      wall(holeBand,i,holeBand,next);
      wall(holeBand+1,i,holeBand+1,next);
    }
    if (spoke(i) !== spoke((i+sectors-1)%sectors)) wall(holeBand,i,holeBand+1,i);
  }
  skin(bottom);
  return wheel;
}

function gateValve() {
  const build = recipe('Flanged Gate Valve');
  const half = [[0,.342],[.112,.334],[.189,.282],[.232,.225],[.294,.183],
    [.453,.178],[.484,.193],[.496,.237],[.510,.258],[.579,.258],[.596,.242]];
  const casing = build.turn('Cast flow body', 'x', [0,.342,0], [
    ...half.slice(1).toReversed().map(([x,r]) => [-x,r]), ...half,
    [.596,.144],[.575,.124],[-.575,.124],[-.596,.144],
  ], { closed: true, segments: 20 });
  const bonnet = build.turn('Bonnet casting', 'y', [0,0,0], [
    [.688,.146],[.694,.180],[.724,.180],[.739,.158],[.755,.127],[.813,.110],
    [.835,.134],[.859,.134],[.870,.097],
  ]);
  const stem = build.turn('Valve stem', 'y', [0,0,0], [
    [.875,.083],[.909,.083],[.922,.039],[1.075,.039],[1.079,.057],[1.096,.057],[1.102,.050],
  ], { segments: 12 });
  const wheel = valveHandwheel(build);
  const flanges = [-1,1].map(sign => {
    const bolts = Array.from({ length: 8 }, (_,i) => {
      const a = (i+.5) * Math.PI / 4;
      const id = `${sign < 0 ? 'Inlet' : 'Outlet'} stud ${i+1}`;
      const dims = [[.599,.023],[.605,.025],[.626,.025],[.632,.020]];
      return build.turn(id,'x',[0,.342+.205*Math.cos(a),.205*Math.sin(a)],
        sign < 0 ? dims.toReversed().map(([d,r]) => [-d,r]) : dims, { segments: 6, curved: false });
    });
    return build.group(sign < 0 ? 'Inlet studs' : 'Outlet studs', bolts);
  });
  build.group('Valve assembly', [casing, bonnet, stem, wheel, ...flanges]);
  return build.document();
}

const [output] = process.argv.slice(2);
if (!output) throw new Error('Usage: node examples/game-props/recipes.mjs <recipe-directory>');
mkdirSync(output, { recursive: true });
for (const [file, create] of Object.entries({
  'field-cargo-crate': cargoCrate, 'modular-wall-vent': wallVent, 'flanged-gate-valve': gateValve,
})) {
  writeFileSync(join(output, `${file}.recipe.json`), JSON.stringify(create(), null, 2) + '\n');
}
