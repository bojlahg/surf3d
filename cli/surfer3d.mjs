import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { extname, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { buildRecipe, RecipeError } from '../src/project/recipe.ts';
import { parseProject, serializeProject, serializeUvSettings } from '../src/project/file.ts';
import { inspectSolids } from '../src/core/check-mesh.ts';
import { inspectSpatialMesh } from '../src/core/spatial-checks.ts';
import { generateSurfaceMeshes } from '../src/core/surfaces.ts';
import { constructionObjects } from '../src/core/objects.ts';
import { defaultUv, inspectUv, sameUvGeneration, unwrapUv } from '../src/core/uv.ts';
import { packEditedUv } from '../src/core/uv-edit.ts';
import { defaultUvPacking, validateUvPacking } from '../src/core/uv-packing.ts';
import { validateSharpAngle } from '../src/core/uv-charts.ts';
import { exportMesh } from '../src/io/mesh-export.ts';
import { createDocument } from '../src/project/document.ts';

const usage = `Surfer3D CLI

  build recipe.json --out model.s3d [--require-solid ID] [--dry-run] [--summary] [--json]
  inspect model.s3d [--json]
  check model.s3d [--require-solid ID] [--require-monolithic ID] [--internal-surfaces] [--uv] [--json]
  mirror model.s3d --out mirrored.s3d --object ID [--axis x|y|z] [--plane-offset M] [--weld] [--json]
  instance model.s3d --out linked.s3d --object ID --offset X,Y,Z [--json]
  uv model.s3d --out mapped.s3d [--layout relaxed|patches|joined] [--projection planar|cylindrical|spherical] [--sharp-angle DEG]
      [--axis x|y|z] [--seam EDGE_ID] [--clear-seams] [--resolution PX] [--padding PX]
      [--packing-method bounds|polygons] [--rotate|--no-rotate] [--json]
  export model.s3d --out model.glb [--require-solid ID] [--patches] [--json]

--require-solid and --seam may be repeated. Use all to require every surface object to be solid.
--require-monolithic accepts all, an object or a group and may be repeated. Each target must be one closed shell.
--internal-surfaces reports patches strictly inside another closed shell.
Export selects FBX, GLB, OBJ, or PLY from the output extension.`;

const allowed = {
  build: { out: 'value', 'require-solid': 'repeat', 'dry-run': 'flag', summary: 'flag' },
  inspect: {},
  check: { 'require-solid': 'repeat', 'require-monolithic': 'repeat', 'internal-surfaces': 'flag', uv: 'flag' },
  mirror: { out: 'value', object: 'value', axis: 'value', 'plane-offset': 'value', weld: 'flag' },
  instance: { out: 'value', object: 'value', offset: 'value' },
  uv: { out: 'value', layout: 'value', projection: 'value', axis: 'value', seam: 'repeat', 'clear-seams': 'flag',
    'sharp-angle': 'value', resolution: 'value', padding: 'value', 'packing-method': 'value', rotate: 'flag', 'no-rotate': 'flag' },
  export: { out: 'value', 'require-solid': 'repeat', patches: 'flag' },
};

function options(command, args) {
  const flags = new Map();
  let input;
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (!arg.startsWith('--')) {
      if (input) throw new Error(`Unexpected argument ${arg}.`);
      input = arg;
      continue;
    }
    const key = arg.slice(2);
    const kind = key === 'json' ? 'flag' : Object.hasOwn(allowed[command], key) ? allowed[command][key] : undefined;
    if (!kind) throw new Error(`Unknown option ${arg} for ${command}.`);
    if (kind !== 'repeat' && flags.has(key)) throw new Error(`Option ${arg} was specified more than once.`);
    const value = kind === 'flag' ? true : args[++index];
    if (kind !== 'flag' && (!value || value.startsWith('--'))) throw new Error(`Missing value for ${arg}.`);
    if (kind === 'repeat') flags.set(key, [...(flags.get(key) ?? []), value]);
    else flags.set(key, value);
  }
  if (!input) throw new Error(`Provide an input file for ${command}.`);
  return { input, flags };
}

function choice(value, valid, key) {
  if (!valid.includes(value)) throw new Error(`${key} must be one of ${valid.join(', ')}.`);
  return value;
}

function destination(input, flags, valid) {
  const output = flags.get('out');
  if (!output) throw new Error('Specify the destination with --out.');
  const source = resolve(input), target = resolve(output);
  const same = process.platform === 'win32' ? source.toLowerCase() === target.toLowerCase() : source === target;
  if (same) throw new Error('Choose a separate output file.');
  choice(extname(output).toLowerCase(), valid, 'Output extension');
  return output;
}

async function writeAtomic(path, content) {
  const target = resolve(path);
  const temp = `${target}.${randomUUID()}.tmp`;
  try {
    await writeFile(temp, content, { flag: 'wx' });
    await rename(temp, target);
  } finally {
    await rm(temp, { force: true });
  }
}

function selectParts(graph, key) {
  const { objects, children } = constructionObjects(graph);
  const matches = objects.has(key) ? [objects.get(key)] : [...objects.values()].filter(part => part.name === key);
  if (matches.length !== 1) throw new Error(matches.length ? `Object name ${key} is ambiguous. Use its ID.` : `Object ${key} was not found.`);
  const target = new Set([matches[0].id]), selected = new Set();
  for (const id of target) {
    if (objects.get(id).group) for (const child of children.get(id) ?? []) target.add(child);
    else selected.add(id);
  }
  return selected;
}

function check(graph, selectors, meshes) {
  const reports = inspectSolids(graph, meshes);
  const required = new Set();
  for (const key of selectors) {
    if (key === 'all') {
      for (const part of reports) if (part.quads) required.add(part.id);
      if (!required.size) throw new Error('No surface objects are available for a solid check.');
      continue;
    }
    const parts = selectParts(graph, key);
    if (!parts.size) throw new Error(`Group ${key} contains no geometry.`);
    for (const id of parts) required.add(id);
  }
  const parts = reports.filter(part => part.quads || required.has(part.id)).map(part => ({ ...part, requiredSolid: required.has(part.id) }));
  const ok = parts.every(part => part.requiredSolid ? part.solid : part.issues.every(issue => ['OPEN_LOOP', 'OPEN_BOUNDARY'].includes(issue.code)));
  return { ok, parts };
}

async function load(path) {
  const content = await readFile(path, 'utf8');
  try { return parseProject(content); }
  catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new RecipeError('INVALID_PROJECT', message, [], [...new Set(message.match(/\b[ves][1-9]\d*\b/g) ?? [])]);
  }
}

async function execute(command, input, flags) {
  const required = flags.get('require-solid') ?? [];
  if (command === 'build') {
    const dryRun = flags.has('dry-run');
    const out = dryRun && !flags.has('out') ? undefined : destination(input, flags, ['.s3d']);
    const result = buildRecipe(JSON.parse((await readFile(input, 'utf8')).replace(/^\uFEFF/, '')));
    const references = flags.has('summary') ? { referenceCount: Object.keys(result.references).length } : { references: result.references };
    if (required.length) {
      const report = check(result.project.graph, required, result.meshes);
      if (!report.ok) return { ...report, code: 'MESH_CHECK_FAILED', ...references };
    }
    if (!dryRun) await writeAtomic(out, serializeProject(result.project));
    return { ok: true, ...(dryRun ? { dryRun: true } : { output: out }), ...references };
  }

  const project = await load(input);
  const { graph } = project;
  if (command === 'mirror' || command === 'instance') {
    const out = destination(input, flags, ['.s3d']);
    const selector = flags.get('object');
    if (!selector) throw new Error('Specify one object with --object.');
    const { objects } = constructionObjects(graph);
    const matches = objects.has(selector) ? [objects.get(selector)] : [...objects.values()].filter(part => part.name === selector);
    if (matches.length !== 1) throw new Error(matches.length ? `Object name ${selector} is ambiguous. Use its ID.` : `Object ${selector} was not found.`);
    const id = matches[0].id;
    const doc = createDocument();
    doc.replace(graph, project.nextIds);
    const linked = `i${doc.nextIds.instance ?? 1}`;
    if (command === 'mirror') {
      doc.dispatch({ type: 'mirror-object', id, axis: choice(flags.get('axis') ?? 'x', ['x', 'y', 'z'], '--axis'),
        offset: Number(flags.get('plane-offset') ?? 0), weld: flags.has('weld') });
    } else {
      const parts = flags.get('offset')?.split(',') ?? [];
      if (parts.length !== 3 || parts.some(value => !value.trim() || !Number.isFinite(Number(value)))) {
        throw new Error('Provide three finite meter coordinates with --offset X,Y,Z.');
      }
      doc.dispatch({ type: 'create-instance', id, offset: parts.map(Number) });
    }
    await writeAtomic(out, serializeProject({ ...project, graph: doc.graph, nextIds: doc.nextIds }));
    return { ok: true, output: out, source: id, ...(command === 'instance' ? { instance: linked } : {}) };
  }
  if (command === 'inspect') {
    const { objects } = constructionObjects(graph);
    return { ok: true, name: project.name, units: project.units, objects: [...objects.values()].map(part => ({
      id: part.id, name: part.name, parent: graph.objectParents?.get(part.id) ?? null, group: part.group,
      ...(part.instance ? { instance: part.instance } : {}),
      vertices: [...part.vertices], edges: [...part.edges], surfaces: [...part.surfaces],
    })), uv: graph.uv && serializeUvSettings(graph.uv) };
  }
  if (command === 'check') {
    const meshes = generateSurfaceMeshes(graph);
    const report = check(graph, required, meshes);
    const uv = flags.has('uv') ? inspectUv(meshes, unwrapUv(graph, meshes)) : undefined;
    const targets = (flags.get('require-monolithic') ?? []).map(selector =>
      ({ selector, objects: selector === 'all' ? undefined : selectParts(graph, selector) }));
    const internal = flags.has('internal-surfaces');
    const spatial = targets.length || internal ? inspectSpatialMesh(graph, meshes, targets, internal) : {};
    const ok = report.ok && (!uv || (!uv.packingError && !uv.degenerate.length && !uv.outside.length && !uv.overlapPairs))
      && (spatial.monolithic?.every(target => target.ok) ?? true);
    return { ...report, ...spatial, ok, ...(uv ? { uv } : {}) };
  }
  if (command === 'uv') {
    const out = destination(input, flags, ['.s3d']);
    const previous = graph.uv ?? defaultUv;
    if (flags.has('rotate') && flags.has('no-rotate')) throw new Error('Choose either --rotate or --no-rotate.');
    const pack = previous.packing ?? defaultUvPacking;
    const repack = ['resolution', 'padding', 'packing-method', 'rotate', 'no-rotate'].some(flag => flags.has(flag));
    const method = flags.has('packing-method') ? choice(flags.get('packing-method'), ['bounds', 'polygons'], '--packing-method') : pack.method;
    const packing = previous.packing || repack ? {
      resolution: Number(flags.get('resolution') ?? pack.resolution), padding: Number(flags.get('padding') ?? pack.padding),
      rotate: flags.has('no-rotate') ? false : flags.has('rotate') || pack.rotate,
      ...(method === undefined ? {} : { method }),
    } : undefined;
    if (packing) validateUvPacking(packing);
    const seams = new Set([...(flags.has('clear-seams') ? [] : previous.seams), ...(flags.get('seam') ?? [])]);
    for (const edge of seams) if (!graph.edges.has(edge)) throw new Error(`UV seam edge ${edge} was not found.`);
    const sharpAngle = flags.has('sharp-angle') ? Number(flags.get('sharp-angle')) : previous.sharpAngle;
    if (sharpAngle !== undefined) validateSharpAngle(sharpAngle);
    const previousLayout = previous.layout ?? 'patches';
    const automaticLayout = flags.has('sharp-angle') ? 'relaxed' : flags.has('projection') || (flags.has('seam') && previousLayout === 'patches') ? 'joined' : previousLayout;
    const uv = {
      layout: choice(flags.get('layout') ?? automaticLayout, ['relaxed', 'patches', 'joined'], '--layout'),
      projection: choice(flags.get('projection') ?? previous.projection, ['planar', 'cylindrical', 'spherical'], '--projection'),
      axis: choice(flags.get('axis') ?? previous.axis, ['x', 'y', 'z'], '--axis'), seams, ...(packing ? { packing } : {}),
      ...(sharpAngle === undefined ? {} : { sharpAngle }),
    };
    const meshes = generateSurfaceMeshes(graph);
    if (previous.edits?.length && sameUvGeneration(previous, { ...uv, packing: previous.packing })) {
      uv.edits = repack ? packEditedUv(unwrapUv(graph, meshes), meshes, packing) : previous.edits;
      if (!uv.edits) return { ok: false, code: 'UV_PACKING_FAILED', message: 'The edited UV islands cannot fit with these packing settings.' };
    }
    const report = inspectUv(meshes, unwrapUv(graph, meshes, uv));
    if (report.packingError) return { ok: false, code: 'UV_PACKING_FAILED', message: report.packingError, uv: report };
    await writeAtomic(out, serializeProject({ ...project, graph: { ...graph, uv } }));
    return { ok: true, output: out, uv: report };
  }

  const out = destination(input, flags, ['.fbx', '.glb', '.obj', '.ply']);
  if (required.length) {
    if (flags.has('patches')) throw new Error('--require-solid uses stitched export and cannot be combined with --patches.');
    const report = check(graph, required);
    if (!report.ok) return { ...report, code: 'MESH_CHECK_FAILED' };
  }
  const format = extname(out).slice(1).toLowerCase();
  // Three's geometry-only GLB writer reads its final binary Blob through FileReader.
  if (format === 'glb' && !globalThis.FileReader) globalThis.FileReader = class {
    readAsArrayBuffer(blob) { void blob.arrayBuffer().then(result => { this.result = result; this.onloadend?.(); }); }
  };
  const data = await exportMesh(graph, project.name, format, !flags.has('patches'));
  await writeAtomic(out, Buffer.from(await data.arrayBuffer()));
  const uv = !!graph.uv && format !== 'ply';
  return { ok: true, output: out, format, stitched: !flags.has('patches'), uv, uvIndexSplitsAllowed: format === 'glb' && uv };
}

function display(report, json) {
  if (json || report.objects) { console.log(JSON.stringify(report, null, 2)); return; }
  if (report.output) console.log(`Wrote ${report.output}`);
  if (report.dryRun) console.log('Recipe validation passed.');
  if (report.message) console.error(report.message);
  for (const part of report.parts ?? []) {
    console.log(`${part.name} (${part.id}) · ${part.solid ? 'solid' : 'open or invalid'} · ${part.quads} quads`);
    for (const issue of part.issues) console.log(`  ${issue.code}: ${issue.message}${issue.entities.length ? ` ${issue.entities.join(', ')}` : ''}`);
  }
  for (const target of report.monolithic ?? []) {
    console.log(`Monolithic · ${target.selector} · ${target.ok ? 'pass' : target.issue} · ${target.componentCount} surface shells`);
    if (!target.ok) for (const shell of target.components) {
      console.log(`  ${shell.name} (${shell.object}) · ${shell.source ? `source ${shell.source}, ` : ''}${shell.surface} · ${shell.solid ? 'closed' : 'open or invalid'}`);
    }
  }
  if (report.internalSurfaces) {
    console.log(`Internal surfaces · ${report.internalSurfaces.length} candidates`);
    for (const hit of report.internalSurfaces) {
      const from = hit.source ? `${hit.object}/${hit.source}` : hit.object;
      console.log(`  ${from}/${hit.surface} (${hit.name}) inside ${hit.enclosedBy.object}/${hit.enclosedBy.surface} (${hit.enclosedBy.name})`);
    }
  }
  if (report.uv && typeof report.uv === 'object') {
    if (report.uv.packingError && report.message !== report.uv.packingError) console.error(report.uv.packingError);
    console.log(`UV · ${report.uv.islands} islands · ${Math.round(report.uv.coverage * 100)}% bounds coverage · ${report.uv.overlapPairs} overlapping triangle pairs · ${report.uv.maxStretch.toFixed(2)}× maximum stretch`);
  }
}

const [command, ...args] = process.argv.slice(2);
if (!command || command === '--help' || args.includes('--help')) console.log(usage);
else {
  const json = args.includes('--json');
  try {
    if (!Object.hasOwn(allowed, command)) throw new Error(`Unknown command ${command}. Run with --help.`);
    const { input, flags } = options(command, args);
    const report = await execute(command, input, flags);
    display(report, json);
    if (!report.ok) process.exitCode = 1;
  } catch (error) {
    display({ ok: false, code: error instanceof RecipeError ? error.code : 'ERROR', message: error instanceof Error ? error.message : String(error),
      ...(error instanceof RecipeError ? { operations: error.operations, entities: error.entities } : {}) }, json);
    process.exitCode = 2;
  }
}
