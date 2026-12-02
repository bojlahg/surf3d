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
const lampScale = 1.10;
const grilleY = .284;
const headlightSegments = 32;
const namedEdges = new Set();

const bodyProfile = [
  [frontZ, .788, .778, .205], [-2.029, .815, .809, .187], [-1.987, .839, .837, .173],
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
const frontArch = [[-arch[1][0], arch[1][1]], ...arch];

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

function smoothRails(name, sections, aliases, stations) {
  // Monotone Hermite tangents follow the arches without overshooting a rail station.
  function slope(i, j, d) {
    if (i === 0 || i === sections.length - 1) {
      const from = sections[i === 0 ? 0 : i - 1][j], to = sections[i === 0 ? 1 : i][j];
      return (to[d] - from[d]) / (i === 0 ? stations[1] - stations[0] : stations[i] - stations[i-1]);
    }
    const a = sections[i - 1][j], b = sections[i][j], c = sections[i + 1][j];
    const before = (b[d] - a[d]) / (stations[i] - stations[i-1]), after = (c[d] - b[d]) / (stations[i+1] - stations[i]);
    return before * after > 0 ? 2 * before * after / (before + after) : 0;
  }
  for (let i = 0; i + 1 < sections.length; i++) for (let j = 0; j < sections[i].length; j++) {
    const a = sections[i][j], b = sections[i + 1][j], dz = (stations[i+1] - stations[i]) / 3;
    add({ op: 'edge', id: `${name}:rail:${i}/${j}`, from: aliases[i][j], to: aliases[i + 1][j],
      controls: [a.map((v,d) => v + slope(i,j,d) * dz), b.map((v,d) => v - slope(i+1,j,d) * dz)] });
  }
}
function wheelOpening(z) {
  const distance = Math.min(Math.abs(z + 1.28), Math.abs(z - 1.28));
  const opening = between(z < 0 ? frontArch : arch, distance)[1];
  return opening - (z < 0 ? .035 * smoothStep((opening - .19) / .48) : 0);
}
// The nose is convex in plan and rolls under below the lamps. Blend to the
// tangent plane of each optic so its tilted lens seats evenly in the recess.
function lampPlane(x, y) {
  return .030 + .185 * (Math.abs(x) - lampX) + .052 * (y - lampY);
}
function noseDepth(x, y) {
  const radius = Math.hypot(Math.abs(x) - lampX, y - lampY);
  const bumper = .033 * (1 - smoothStep((y - .185) / .235));
  const face = .012 + .079 * (Math.abs(x) / .82) ** 4 + .022 * ((y - .51) / .40) ** 2 + bumper;
  return lampPlane(x, y) + smoothStep((radius - .161) / .098) * (face - lampPlane(x, y));
}
const tailSetback = [.057,.057,.057,.060,.068,.083,.079,.023,0,.033,.080,.093,.115,.115];
const tailProfile = [
  [.270, 1.881], [.330, 1.940], [.385, 1.978], [.448, 1.994], [.480, 1.995],
  [.536, 1.984], [.618, 1.963], [.745, 1.959], [.864, 1.952], [.918, 1.959],
  [.961, 1.969], [.980, 1.964], [1.018, 1.925], [1.080, 1.910],
];
function rearDepth(x, y) {
  const lateral = x / .69;
  return between(tailProfile, y)[1] - .026 * lateral ** 2 - .025 * lateral ** 6;
}
const coarseRails = Array.from({ length: 26 }, (_, i) => i);
const sideDivisions = [6,4,3,2,2];
const coachRails = coarseRails.flatMap(i => {
  const n = sideDivisions[Math.min(i,25-i) - 5] ?? 1;
  return Array.from({ length: n }, (_, j) => i + j/n);
});
function bodySection(z, rails = coarseRails) {
  const [, width, deckHeight, floor] = between(bodyProfile, z);
  const hood = smoothStep((-.55 - z) / .30);
  const deck = deckHeight - hood * (.019 + .024 * Math.exp(-(((z + 1.80) / .33) ** 2)));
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
    const band = wheelOpening((z < 0 ? -1.28 : 1.28) + distance / (1 + spread / .45));
    return Math.max(lip, band) + lift * Math.max(0, (band - tireRadius) / .439);
  }
  const dish = hood * (.045 + .022 * fade);
  const mix = (ordinary, wing) => ordinary + fade * (wing - ordinary);
  const lateral = (scale, wing) => mix(scale * width, wing + (z > 0 ? .012 : 0));
  const shoulder = deck - .036;
  const archCrown = archBand(.14, .088) + .016;
  // The four outer rails are concentric in side elevation. Their lateral offsets
  // turn the sheet over the tire and blend it back into the narrower door skin.
  const brow = lampX + .043 * smoothStep((z - frontZ) / 1.40);
  const towardBrow = (ordinary, sculpted) => ordinary + hood * (sculpted - ordinary);
  const section = symmetricZ(z, [[0, top - dish], [towardBrow(.68 * crown, brow - .27), top - .006 - dish],
    [towardBrow(crown, brow - .11), top - .012 - .033 * rise - .98 * dish],
    [towardBrow(.55 * crown + .45 * belt, brow - .070), deck - .013 + .54 * rise - hood * .034],
    [towardBrow(belt, brow), deck - .017 + hood * .014], [lateral(.865, .775), mix(shoulder, deck - .004) - hood * .022],
    [lateral(.956, .831), mix(lip + height * .79, Math.max(archCrown + .018, .60 * shoulder + .40 * archCrown))],
    [lateral(.994, .862), mix(lip + height * .57, archCrown)],
    [lateral(1.0, .925), mix(lip + height * .27, archBand(.09, .073) + .010)],
    [lateral(.983, .966), mix(lip + .023 + height * .053, archBand(.035, .032) + .006)],
    [lateral(.946, .961), lip], [.626 * width, lip - (z < 0 ? .002 : .010)],
    [.557 * width, floor], [0, floor - .013]]);
  const tail = smoothStep(1 - (rearZ - z) / .375);
  const nose = 1 - smoothStep((z - frontZ) / .39);
  const cabinSweep = .200 * Math.exp(-(((z + .35) / .445) ** 2))
    - .231 * Math.exp(-(((z - 1.35) / .44) ** 2));
  const sideBlend = smoothStep((z - frontZ) / .25) * smoothStep((rearZ - z) / .25);
  const coarse = rails === coarseRails ? undefined : bodySection(z);
  return rails.map(index => {
    const j = Math.floor(index), t = index-j;
    const [sx,sy] = section[j], [ex,ey] = section[(j+1)%section.length];
    let x = sx + (ex-sx)*t, y = sy + (ey-sy)*t;
    const rail = Math.min(index, section.length - index);
    if (rail >= 5 && rail <= 10) {
      // Use the same flare at every point on a concentric wheel arch.
      const radius = Math.hypot(distance, Math.max(0, y - tireRadius));
      const roll = 1 - smoothStep((radius - .417) / .228);
      const base = width - (z < 0 ? .128 : .070) * Math.exp(-((distance / .67) ** 2));
      const bodyX = base * between(flank, (y - floor) / (deck - floor))[1];
      const front = z < 0;
      let roundX = bodyX + .101 * roll;
      if (front) {
        // In side elevation the stamping is elliptical above the axle and
        // runs down into the sill on either side. Its outer edge is a crease.
        const h = (y - floor) / (deck - floor);
        const sidewall = .948 + .048 * (1 - (2*h - 1) ** 2) - .082 * smoothStep((h - .79) / .21);
        const r = Math.hypot(distance / .439, Math.max(0, y - .332) / .457);
        const t = Math.max(0, Math.min(1, (r - 1) / .31));
        // The forward leg curls further inboard than the trailing leg. The
        // three-quarter view exposes this return while the side outline stays fixed.
        const returnWidth = .055 + .059 * smoothStep((-axleOffset - .10) / .24);
        const tuck = .093 * (1 - smoothStep((y - .18) / .42)) * fade
          + returnWidth * smoothStep((distance - .09) / .25) * (1 - smoothStep((distance - .49) / .26))
          * (1 - .52 * smoothStep((y - .42) / .50)) * (1 - .92 * smoothStep((r - 1.04) / .26));
        // Round the outer edge over the final strip to keep reflections continuous.
        const pressing = .60 * (1 - smoothStep(t)) + .40 * (1 - t*t) * smoothStep((1 - t) / .22);
        roundX = base * sidewall + .112 * pressing - tuck;
      }
      roundX -= .009 * Math.max(0,rail-9);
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
    y -= .023 * nose * (1 - smoothStep((Math.abs(x) - .28) / .30)) * smoothStep((y - .52) / .21);
    if (rail <= 6) {
      const dx = Math.abs(x) - lampX;
      const browHeight = lampY + Math.sqrt(Math.max(0, .177 ** 2 - dx ** 2));
      y += nose * Math.max(0, browHeight - y);
    }
    const k = Math.floor(rail);
    const setback = tailSetback[k] + (rail-k) * ((tailSetback[k+1] ?? tailSetback[k]) - tailSetback[k]);
    const point = [x, y, z + nose * noseDepth(x, y) - tail * setback];
    if (!coarse || t === 0) return point;
    const active = smoothStep((z-frontZ)/.20) * smoothStep((-.46-z)/.25);
    return point.map((v,d) => {
      const chord = coarse[j][d] + t * (coarse[(j+1)%coarse.length][d] - coarse[j][d]);
      return chord + active * (v-chord);
    });
  });
}
function body() {
  const stations = bodyProfile.map(row => row[0]);
  const frontStations = Array.from({ length: 31 }, (_, i) => -1.98 + .045 * i);
  for (const z of [...greenhouse.map(row => row[0]), ...[-1.28, 1.28].flatMap(axle =>
    arch.slice(1).flatMap(([offset]) => [axle - offset, axle + offset]))]) {
    if (stations.every(other => Math.abs(other - z) >= .014)) stations.push(z);
  }
  for (const z of frontStations) if (stations.every(other => Math.abs(other - z) >= .020)) stations.push(z);
  stations.sort((a, b) => a - b);
  function panelBlock(name, spans, rails) {
    const sections = spans.map(z => bodySection(z, rails));
    if (spans.at(-1) === rearZ) {
      const returns = sections.at(-1).map(([x, y, z]) => rearDepth(x, y) - z);
      for (const [i, section] of sections.entries()) {
        const blend = smoothStep((spans[i] - 1.84) / (rearZ - 1.84));
        section.forEach((point, j) => { point[2] += blend * returns[j]; });
      }
    }
    const rows = rings(name, sections);
    for (let i = 1; i < sections.length - 1; i++) {
      const section = sections[i].map(point => new Vector3(...point));
      const count = section.length;
      const tangent = j => section[j].clone().sub(section[(j + count - 1) % count]).normalize()
        .add(section[(j + 1) % count].clone().sub(section[j]).normalize()).normalize();
      for (let j = 0; j < count; j++) {
        const rail = Math.min(rails[j], 26 - (rails[j+1] ?? 26));
        if (rail >= 9 || (spans[i] > -.64 && rail === 3)) continue;
        const k = (j + 1) % count, distance = section[j].distanceTo(section[k]) * .26 * smoothStep((spans[i] - frontZ) / .045);
        add({ op: 'edge', id: `${name} shoulder:${i}/${j}`, from: rows[i][j], to: rows[i][k], controls: [
          section[j].clone().addScaledVector(tangent(j), distance).toArray(),
          section[k].clone().addScaledVector(tangent(k), -distance).toArray(),
        ] });
      }
    }
    for (const row of [rows[0], rows.at(-1)]) row.forEach((id,i) => namedEdge(id,row[(i+1)%row.length]));
    smoothRails(name, sections, rows, spans);
    loft(name, rows, { caps: false });
    return { sections, rows };
  }
  const split = stations.findIndex(z => z >= -.62);
  const front = panelBlock('Coachwork', stations.slice(0,split+1), coachRails);
  const rear = panelBlock('Rear coachwork', stations.slice(split+1), coarseRails);
  // End the extra fender rows ahead of the door rather than carrying their
  // control points into every section of the cabin and tail.
  const dense = front.rows.at(-1), sparse = rear.rows[0];
  function bridge(ids) {
    const edges = ids.map((id,j) => namedEdge(id, ids[(j+1)%ids.length]));
    add({ op: 'surface', edges, shape: ids.length === 3 ? 'flat' : 'guided', refinement: 0 });
  }
  for (const i of coarseRails) {
    const next = (i+1)%sparse.length;
    const group = dense.slice(coachRails.indexOf(i), next ? coachRails.indexOf(next) : dense.length);
    group.push(dense[coachRails.indexOf(next)]);
    if (group.length === 2) bridge([group[0], sparse[i], sparse[next], group[1]]);
    else {
      const middle = Math.floor(group.length/2);
      group.slice(1).forEach((id,j) => bridge([group[j], j < middle ? sparse[i] : sparse[next], id]));
      bridge([group[middle], sparse[i], sparse[next]]);
    }
  }
  rearFascia(rear.rows.at(-1), rear.sections.at(-1));
  frontFascia(front.sections[0], front.rows[0], coachRails.indexOf(8));
}

function rearFascia(shellRim, shellPoints) {
  // Eight columns and five rows have 26 perimeter edges, matching the last
  // coachwork station one for one. Start at the top center and walk clockwise.
  const xs = [-.566, -.421, -.272, -.136, 0, .136, .272, .421, .566];
  const heights = [.955, .866, .778, .606, .454, .350];
  const outline = [];
  for (let col = 4; col <= 8; col++) outline.push([0, col]);
  for (let row = 1; row <= 5; row++) outline.push([row, 8]);
  for (let col = 7; col >= 0; col--) outline.push([5, col]);
  for (let row = 4; row >= 0; row--) outline.push([row, 0]);
  for (let col = 1; col < 4; col++) outline.push([0, col]);
  const positions = heights.map((y, row) => xs.map(x => {
    const across = x / xs.at(-1);
    const width = row === 0 ? .80 : 1;
    const cornerLift = row === heights.length - 1 ? .052 : -.007;
    const px = width * x, py = y + cornerLift * across ** 2;
    return [px, py, rearDepth(px, py)];
  }));
  const grid = rings('Tail panel', positions);
  const rim = outline.map(([row, col]) => grid[row][col]);
  const quad = ids => add({ op: 'surface', shape: 'guided', refinement: 0,
    edges: ids.map((id, i) => namedEdge(id, ids[(i + 1) % 4])) });
  // Use the same crowned section through the quarter returns, lamp panel and
  // lower valance. Tangents are taken along the actual XY span of each edge.
  function skinEdge(a, b, from, to) {
    const dx = b[0] - a[0], dy = b[1] - a[1];
    function handle([x, y, z], sign) {
      const dz = (rearDepth(x + dx * .001, y + dy * .001) - rearDepth(x - dx * .001, y - dy * .001)) / .002;
      return [x + sign * dx / 3, y + sign * dy / 3, z + sign * dz / 3];
    }
    namedEdge(from, to, [handle(a, 1), handle(b, -1)]);
  }
  for (const [row, points] of positions.entries()) {
    for (const [col, p] of points.entries()) {
      if (col > 0) skinEdge(points[col-1], p, grid[row][col-1], grid[row][col]);
      if (row > 0 && !(row === 4 && col > 2 && col < 6)) {
        skinEdge(positions[row-1][col], p, grid[row-1][col], grid[row][col]);
      }
    }
  }
  const rimPoints = outline.map(([row, col]) => positions[row][col]);
  const rolls = [.30, .65].map(t => rimPoints.map(([x, y], i) => {
    const [sx, sy] = shellPoints[i];
    const px = sx + t * (x - sx), py = sy + t * (y - sy);
    return [px, py, rearDepth(px, py)];
  }));
  const rollIds = rings('Tail return', rolls);
  const sections = [shellPoints, ...rolls, rimPoints], ids = [shellRim, ...rollIds, rim];
  for (let row = 1; row < ids.length; row++) {
    for (const [i, p] of sections[row].entries()) {
      skinEdge(sections[row-1][i], p, ids[row-1][i], ids[row][i]);
      if (row < ids.length-1) {
        const j = (i+1) % rim.length;
        skinEdge(p, sections[row][j], ids[row][i], ids[row][j]);
      }
    }
  }
  loft('Tail return', ids, { caps: false });
  // Leave the middle four cells in the bumper open for the rolled plate recess.
  for (let row = 0; row < heights.length - 1; row++) {
    for (let col = 0; col < xs.length - 1; col++) {
      if (row === 3 && col >= 2 && col < 6) continue;
      quad([grid[row][col], grid[row][col+1], grid[row+1][col+1], grid[row+1][col]]);
    }
  }
  const opening = [...grid[3].slice(2, 7), ...grid[4].slice(2, 7).reverse()];
  const folds = [[.004, .003, .002], [.013, .011, -.010], [.021, .017, -.028], [.025, .020, -.030]];
  const pocket = folds.map(([insetX, insetY, dz]) =>
    [3, 4].flatMap(row => (row === 3 ? xs.slice(2,7) : xs.slice(2,7).reverse()).map(x => {
      const px = x * (1 - insetX / xs[6]);
      const across = px / xs.at(-1);
      const py = heights[row] + (row === 3 ? -insetY : insetY) - .007 * across ** 2;
      return [px, py, rearDepth(px, py) + dz];
    })));
  const rows = rings('Plate recess', pocket);
  for (const [row, contour] of pocket.entries()) {
    contour.forEach((p, i) => {
      const j = (i+1) % contour.length;
      skinEdge(p, contour[j], rows[row][i], rows[row][j]);
    });
  }
  const floor = rows.at(-1);
  for (let i = 1; i < 4; i++) skinEdge(pocket.at(-1)[i], pocket.at(-1)[9-i], floor[i], floor[9-i]);
  // The hole border is clockwise in XY, as is the outer coachwork section.
  loft('Plate recess walls', [opening, ...rows], { caps: false });
  for (let i = 0; i < 4; i++) quad([floor[i], floor[i+1], floor[8-i], floor[9-i]]);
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
function capsule(x, y, width, height) {
  const r = height / 2;
  return [1, -1].flatMap(sign => Array.from({ length: 5 }, (_, i) => {
    const angle = sign === 1 ? Math.PI / 2 - Math.PI * i / 4 : -Math.PI / 2 - Math.PI * i / 4;
    return [x + sign * (width / 2 - r) + r * Math.cos(angle), y + r * Math.sin(angle)];
  }));
}

function grilleContour(width, height, y = grilleY) {
  const ends = capsule(0, y, width, height);
  return ends.flatMap(([x, py], i) => {
    const [nextX] = ends[(i + 1) % ends.length];
    if (Math.abs(nextX - x) < width / 2) return [[x, py]];
    return Array.from({ length: 12 }, (_, j) => [x + (nextX - x) * j / 12, py]);
  });
}

function edgeAlias(from, to) {
  return [from, to].sort().join(' to ');
}
function namedEdge(from, to, controls) {
  const id = edgeAlias(from, to);
  if (!namedEdges.has(id)) {
    add({ op: 'edge', id, from, to, controls });
    namedEdges.add(id);
  }
  return id;
}

function bridgeContours(outline, hole) {
  const triangles = ShapeUtils.triangulateShape(outline, [hole]);
  const points = [...outline, ...hole];
  const turn = (i,j,k) => {
    const a = points[i], b = points[j], c = points[k];
    return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  };
  function angle(i,j,k) {
    const a = points[i].clone().sub(points[j]), b = points[k].clone().sub(points[j]);
    return Math.atan2(Math.abs(a.cross(b)), a.dot(b));
  }
  // Ear clipping preserves both perimeters but can span most of the bumper in
  // one thin triangle. Flip interior diagonals in XY before lifting the skin.
  let changed;
  do {
    changed = false;
    const edges = new Map();
    for (const [index, tri] of triangles.entries()) {
      for (let j = 0; j < 3; j++) {
        const a = tri[j], b = tri[(j+1)%3], c = tri[(j+2)%3];
        const key = a < b ? `${a}/${b}` : `${b}/${a}`;
        const prior = edges.get(key);
        if (!prior) { edges.set(key, { index, opposite: c }); continue; }
        const d = prior.opposite;
        if (turn(c,d,a) * turn(c,d,b) >= 0 || angle(a,c,b) + angle(a,d,b) <= Math.PI + 1e-8) continue;
        triangles[index] = [c,a,d];
        triangles[prior.index] = [c,d,b];
        changed = true;
        break;
      }
      if (changed) break;
    }
  } while (changed);
  return triangles;
}
function frontFascia(outline, outer, split) {
  const openings = [-lampX, lampX].map(x => Array.from({ length: headlightSegments }, (_, i) => {
    const angle = 2 * Math.PI * i / headlightSegments;
    return [x + lampScale * .139 * Math.cos(angle), lampY + lampScale * .139 * Math.sin(angle)];
  }));
  openings.push(grilleContour(1.30, .085).reverse());
  const pockets = openings.map((opening, i) => {
    const mouth = opening.map(([x, y]) => [x, y, frontZ + noseDepth(x, y)]);
    const backing = mouth.map(([x, y, z]) => [x, y, z + .146]);
    const sections = [mouth];
    if (i < 2) {
      const center = i === 0 ? -lampX : lampX;
      for (const [radius, depth] of [[.982,.005], [.953,.017], [.939,.032]]) {
        sections.push(mouth.map(([x,y,z]) => [center + (x-center)*radius, lampY + (y-lampY)*radius, z+depth]));
      }
    } else {
      for (const [scale, depth] of [[.98,.004],[.91,.013]]) {
        sections.push(mouth.map(([x,y,z]) => [x * (.94 + .06 * scale), grilleY + (y - grilleY) * scale, z + depth]));
      }
    }
    sections.push(backing);
    const rows = rings(`Fascia pocket ${i + 1}`, sections);
    rows[0].forEach((id, j, loop) => namedEdge(id, loop[(j + 1) % loop.length]));
    loft(`Fascia pocket ${i + 1}`, rows, { caps: false });
    add({ op: 'cap', outer: rows.at(-1), refinement: 0 });
    return rows[0];
  });
  // Divide the stamping at the grille brow and centerline. Interior rows around
  // each opening carry the curvature even across the broad painted nose.
  const splitY = outline[split][1];
  const cross = Array.from({ length: 9 }, (_, j) => {
    if (j === 0 || j === 8) {
      const i = j === 0 ? outline.length - split : split;
      return { id: outer[i], xy: outline[i].slice(0, 2) };
    }
    return node('Bumper', j, outline[split][0] * (j - 4) / 4, splitY);
  });
  function node(name, i, x, y) {
    const id = `${name}:${i}`;
    add({ op: 'vertex', id, position: [x,y,frontZ + noseDepth(x,y)] });
    return { id, xy: [x,y] };
  }
  const center = [.48,.59].map((y,i) => node('Nose center',i,0,y));
  const boundary = outer.map((id,i) => ({ id, xy: outline[i].slice(0,2) }));
  const cells = [
    [boundary[0], ...boundary.slice(1-split).reverse(), ...cross.slice(0,5), ...center],
    [...boundary.slice(0,split), ...cross.slice(4).reverse(), ...center],
    [...boundary.slice(split+1,outline.length - split), ...cross],
  ];
  const vectors = points => points.map(([x, y]) => new Vector2(x, y));
  const facets = [];
  for (const [i, cell] of cells.entries()) {
    const opening = openings[i];
    const cx = i === 2 ? 0 : i === 0 ? -lampX : lampX;
    const cy = i === 2 ? grilleY : lampY;
    const rim = cell.map(({xy}) => new Vector2(...xy));
    const centerPoint = new Vector2(cx, cy);
    const guides = opening.map(([x,y]) => {
      if (i === 2) return [1.065 * x, y + (y - cy) * (y < cy ? .22 : 1.03)];
      const direction = new Vector2(x - cx, y - cy);
      let distance = Infinity;
      for (const [j, a] of rim.entries()) {
        const edge = rim[(j + 1) % rim.length].clone().sub(a);
        const delta = a.clone().sub(centerPoint);
        const denom = direction.cross(edge);
        if (Math.abs(denom) < 1e-10) continue;
        const t = delta.cross(edge) / denom, u = delta.cross(direction) / denom;
        if (t > 0 && u >= -1e-8 && u <= 1 + 1e-8) distance = Math.min(distance, t);
      }
      if (!(distance > 1 && Number.isFinite(distance))) throw new Error(`Nose opening ${i+1} outside cell at ${x}, ${y}.`);
      return [cx + direction.x * distance, cy + direction.y * distance];
    });
    const guidesAt = t => opening.map(([x,y],j) => {
      const px = x + t * (guides[j][0] - x), py = y + t * (guides[j][1] - y);
      return [px,py,frontZ + noseDepth(px,py)];
    });
    const bands = [.78,.42,.15].map(guidesAt);
    const rows = rings(`Nose pressing ${i+1}`, bands);
    rows[0].forEach((id,j,row) => namedEdge(id,row[(j + 1) % row.length]));
    loft(`Nose pressing ${i+1}`, [...rows,pockets[i]], { caps: false });
    const ids = [...cell.map(p => p.id), ...rows[0]];
    const triangles = bridgeContours(rim,vectors(bands[0]));
    facets.push(...triangles.map(tri => tri.map(j => ids[j])));
  }
  // Grow the fascia from the existing boundaries so each patch can inherit its winding.
  while (facets.length) {
    const i = facets.findIndex(triangle => triangle.some((a, j) => namedEdges.has(edgeAlias(a, triangle[(j + 1) % 3]))));
    if (i < 0) throw new Error('Disconnected front fascia triangulation.');
    const points = facets.splice(i, 1)[0];
    add({ op: 'surface', edges: points.map((id, j) => namedEdge(id, points[(j + 1) % 3])), shape: 'flat', refinement: 0 });
  }
}

function details(projectToBody, plate) {
  for (const [side, x] of [['R', lampX], ['L', -lampX]]) {
    const optic = (part, profile, closed = false) => {
      const name = `Headlight ${part} ${side}`;
      const sections = profile.map(([depth, radius]) => Array.from({ length: headlightSegments }, (_, i) => {
        const a = 2 * Math.PI * i / headlightSegments;
        const px = x + radius * lampScale * Math.cos(a), py = lampY + radius * lampScale * Math.sin(a);
        return [px, py, frontZ + lampPlane(px,py) + .025 + depth];
      }));
      loft(name, rings(name, sections), { closed, caps: !closed, flip: true });
    };
    optic('bezel', [[.010, .105], [.010, .122], [.042, .121], [.042, .105]], true);
    optic('lens', [[-.004, .024], [.001, .061], [.014, .093], [.030, .102], [.035, .098]]);
    optic('reflector', [[.095, .008], [.091, .039], [.075, .076], [.047, .102], [.053, .102], [.081, .076], [.097, .039], [.101, .008]], true);
    optic('bulb', [[.055, .009], [.062, .019], [.072, .019], [.080, .010]]);
    for (const [name, width, height, radius, back, edge, crown] of [
      ['Tail lamp bezel', .372, .111, .043, .004, .010, .004],
      ['Tail lamp', .353, .092, .037, .017, .023, .007],
    ]) {
      plate(`${name} ${side}`, 12, 4, (u, v, gap) => {
        const dx = -.5 * width * Math.cos(Math.PI * u);
        const corner = Math.max(0, Math.abs(dx) - (width / 2 - radius));
        const halfHeight = height / 2 - radius + Math.sqrt(Math.max(0, radius ** 2 - corner ** 2));
        const dy = (2 * v - 1) * halfHeight;
        const border = Math.min(width / 2 - Math.abs(dx), halfHeight - Math.abs(dy));
        const face = edge + crown * smoothStep(border / .021);
        const depth = back + (face - back) * (gap - .008) / .004;
        return projectToBody([Math.sign(x) * .455 + dx, .714 + dy + .038 * Math.sign(x) * dx, 3], [0, 0, -1], depth);
      }, { reverse: true });
    }
  }
  for (const [name, width, height, y, depth, thickness] of [
    ['Lower grille', 1.286, .069, grilleY, .031, .016],
    ['Upper grille louver', 1.264, .006, grilleY + .011, .010, .014],
    ['Lower grille louver', 1.264, .006, grilleY - .011, .010, .014],
  ]) {
    const sections = Array.from({ length: 33 }, (_, i) => {
      const x = -.5 * width * Math.cos(Math.PI * i / 32);
      const end = Math.max(0, 1 - (width / 2 - Math.abs(x)) / (height / 2));
      const h = height / 2 * Math.sqrt(1 - .96 * end ** 2);
      return [[y-h,depth],[y+h,depth],[y+h,depth+thickness],[y-h,depth+thickness]]
        .map(([py,d]) => [x,py,frontZ + noseDepth(x,py) + d]);
    });
    loft(name, rings(name, sections), { flip: true });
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
    if (axle < 0) {
      const midpoints = offsets.slice(1).map((dz,i) => (dz + offsets[i]) / 2);
      offsets.push(...midpoints);
      offsets.sort((a,b) => a-b);
    }
    const sections = offsets.map(dz => {
      const z = axle + dz, lip = bodySection(z)[10];
      const top = lip[1] - (axle < 0 ? .008 : .022) - .028 * smoothStep((z - 1.58) / .11), outer = lip[0] - .004;
      const inside = top - (axle < 0 ? .003 : .012);
      return [[.640, top], [outer, top], [outer, inside], [.640, inside]].map(([x,y]) => [sign * x, y, lip[2]]);
    });
    loft(name, rings(name, sections), { flip: sign < 0 });
    const backing = name.replace('liner', 'liner backing');
    const inside = sections.map(row => {
      const [,top,z] = row[0];
      return [[.629, top], [.636, top], [.636, .145], [.629, .145]].map(([x,y]) => [sign * x,y,z]);
    });
    loft(backing, rings(backing, inside), { flip: sign < 0 });
    names.push(name, backing);
    // The front fender is pressed directly into the coachwork from the headlamp
    // brow to the sill. Its wheel opening shares edges with the inner return.
    if (axle < 0) continue;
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
    names.push(wing);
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
    'Tail lamp R', 'Tail lamp L', 'Tail lamp bezel R', 'Tail lamp bezel L', 'Door skin R', 'Door skin L', 'Door seal R', 'Door seal L',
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
