import { CanvasTexture, Euler, Quaternion, SRGBColorSpace } from 'three';
import { bakeChannels, materialBakeChannels, paintBakeCanvas } from './baker.ts';
import type { BakeChannel, BakeResult } from './baker.ts';
import { layoutShape, layoutSurface, presetCategory, resolveLayoutDepth } from './catalog.ts';
import type { LayoutPlane } from './catalog.ts';
import { automaticLayoutPlane } from './layout-plane.ts';
import { studioJob } from './jobs.ts';
import { assignPreset, defaultMaterial, getPreset, library, neutralProjection } from './model.ts';
import type { MaterialAssignment, StudioModel } from './model.ts';
import { createStudioViewport } from './viewport.ts';
import type { PreviewMode } from './viewport.ts';

const demoUrl = new URL('../../examples/game-props/field-cargo-crate.s3d', import.meta.url);
const fileLimit = 64 * 1024 * 1024;
const get = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

function start() {
  const status = get<HTMLOutputElement>('status'), uvStatus = get('uv-status');
  const open = get<HTMLButtonElement>('open-model'), demo = get<HTMLButtonElement>('load-demo'), file = get<HTMLInputElement>('model-file');
  const outline = get('objects'), filter = get<HTMLInputElement>('object-filter');
  const presets = get('library'), materialFilter = get<HTMLInputElement>('material-filter');
  const materialCategory = get<HTMLSelectElement>('material-category');
  const materialMore = get<HTMLButtonElement>('material-more');
  const inspector = get<HTMLFieldSetElement>('assignment'), empty = get('selection-empty');
  const tint = get<HTMLInputElement>('tint'), roughness = get<HTMLInputElement>('roughness'), wear = get<HTMLInputElement>('wear');
  const seed = get<HTMLInputElement>('seed'), size = get<HTMLInputElement>('material-scale');
  const elementWidth = get<HTMLInputElement>('element-width'), elementHeight = get<HTMLInputElement>('element-height');
  const elementJoint = get<HTMLInputElement>('element-joint');
  const elementDepth = get<HTMLInputElement>('element-depth'), elementPlane = get<HTMLSelectElement>('layout-plane');
  const elementRelief = get<HTMLInputElement>('element-relief');
  const detailStrength = get<HTMLInputElement>('detail-strength'), detailFrequency = get<HTMLInputElement>('detail-frequency');
  const decalFile = get<HTMLInputElement>('decal-file'), decalText = get<HTMLInputElement>('decal-text');
  const scope = get<HTMLSelectElement>('bake-scope'), resolution = get<HTMLSelectElement>('bake-resolution');
  const samples = get<HTMLSelectElement>('bake-samples'), aoSampling = get<HTMLSelectElement>('ao-sampling');
  const padding = get<HTMLInputElement>('bake-padding'), bake = get<HTMLButtonElement>('bake');
  const geometryBake = get<HTMLInputElement>('bake-geometry'), aoRadius = get<HTMLInputElement>('ao-radius'), aoRays = get<HTMLSelectElement>('ao-rays');
  const utilityBake = get<HTMLInputElement>('bake-utility');
  const preview = get<HTMLSelectElement>('preview-mode'), cancelBake = get<HTMLButtonElement>('cancel-bake');
  const previewScale = get<HTMLSelectElement>('preview-scale');
  const resultPane = get('bake-results'), channel = get<HTMLSelectElement>('baked-channel'), atlas = get<HTMLCanvasElement>('baked-atlas');
  const atlasZoom = get<HTMLSelectElement>('atlas-zoom'), atlasWindow = get('atlas-window');
  const progress = get<HTMLProgressElement>('bake-progress');
  const move = get<HTMLButtonElement>('move-gizmo'), rotate = get<HTMLButtonElement>('rotate-gizmo');
  let model: StudioModel | undefined, selected: string | undefined;
  let loading: AbortController | undefined, baking: AbortController | undefined;
  let result: BakeResult | undefined, bakeName = '';
  const assignments = new Map<string, MaterialAssignment>();
  const objectButtons = new Map<string, HTMLButtonElement>();
  const presetButtons = new Map<string, HTMLButtonElement>();
  const libraryPageSize = 72;
  let libraryLimit = libraryPageSize;

  function message(text: string, error = false) {
    status.value = text;
    status.classList.toggle('error', error);
  }

  const view = createStudioViewport(get('viewport'), id => { if (!loading && !baking) select(id); }, (id, projection) => {
    update(id, projection);
  });

  function current() { return selected ? assignments.get(selected) ?? defaultMaterial : undefined; }

  function refreshOutline() {
    const term = filter.value.toLowerCase().trim();
    for (const [id, button] of objectButtons) {
      button.parentElement!.hidden = !button.textContent!.toLowerCase().includes(term);
      button.setAttribute('aria-pressed', String(id === selected));
    }
  }

  function refreshControls() {
    const busy = !!(loading || baking);
    open.disabled = demo.disabled = busy;
    file.disabled = busy;
    inspector.disabled = busy;
    for (const button of objectButtons.values()) button.disabled = busy;
    for (const button of presetButtons.values()) button.disabled = busy || !selected;
    move.disabled = rotate.disabled = !selected || busy;
    view.setBusy(busy);
    scope.disabled = resolution.disabled = samples.disabled = padding.disabled = busy;
    geometryBake.disabled = utilityBake.disabled = busy;
    aoRadius.disabled = aoRays.disabled = aoSampling.disabled = busy || !geometryBake.checked;
    get('ao-settings').hidden = !geometryBake.checked;
    const eligible = model && !model.uvIssue && (scope.value === 'scene' || !!selected);
    bake.disabled = !eligible || busy;
    cancelBake.hidden = progress.hidden = !baking;
  }

  function showMaterial() {
    const assignment = current();
    inspector.hidden = !assignment;
    empty.hidden = !!assignment;
    for (const [id, button] of presetButtons) button.setAttribute('aria-pressed', String(!!selected && assignments.get(selected)?.preset === id));
    if (!assignment) return;
    const preset = getPreset(assignment.preset);
    get('selected-name').textContent = objectButtons.get(selected!)?.textContent ?? '';
    get('assigned-preset').textContent = assignments.has(selected!) ? [preset.code, preset.name].filter(Boolean).join(' · ') : 'Neutral preview';
    tint.value = assignment.tint;
    roughness.value = String(assignment.roughness);
    wear.value = String(assignment.wear);
    get('wear-row').hidden = preset.wear === undefined;
    get('brush-direction').hidden = preset.finish !== 'brushed';
    get('detail-settings').hidden = !preset.profile?.effect;
    detailStrength.value = String(assignment.detailStrength ?? 1);
    detailFrequency.value = String(assignment.detailFrequency ?? 1);
    const mosaic = preset.profile?.mosaic;
    get('decal-settings').hidden = !preset.profile?.projector && !mosaic;
    get('decal-text-row').hidden = !!mosaic;
    get('reference-title').textContent = mosaic ? 'Mosaic reference' : 'Projected mark';
    get('decal-open').textContent = mosaic ? 'Open target image' : 'Open decal image';
    get('decal-reset').hidden = !assignment.referenceImage;
    get('decal-reset').textContent = mosaic ? 'Reset to procedural colors' : 'Reset to procedural mark';
    decalText.value = assignment.decalText ?? '';
    size.value = String(assignment.size);
    seed.value = String(assignment.seed);
    get('layout-settings').hidden = !preset.layout;
    get('material-scale-label').textContent = preset.layout ? 'Pattern scale' : 'Scale (m)';
    size.title = preset.layout ? 'Multiplier for the element and joint dimensions' : 'Pattern size in object-local meters';
    if (preset.layout) {
      const { width, height, joint, depth, relief } = assignment.layout ?? preset.layout;
      const part = model?.parts.find(part => part.id === selected);
      elementPlane.options[0].text = part ? `Auto (${automaticLayoutPlane(part.geometry.positions).toUpperCase()})` : 'Auto';
      elementPlane.value = assignment.layoutPlane ?? '';
      elementWidth.value = String(width);
      elementHeight.value = String(height);
      elementJoint.value = String(joint);
      const rubble = preset.layout.surface === layoutSurface.rubble;
      elementDepth.min = rubble ? '0.001' : '0';
      elementDepth.title = rubble ? 'Typical size of a stone along the third axis.' : 'Depth of one solid layer. Use zero to extend the layout through the whole object.';
      elementDepth.value = String(resolveLayoutDepth(preset.layout, depth));
      get('element-depth-row').hidden = preset.layout.depth === undefined;
      elementRelief.value = String(relief ?? preset.layout.relief ?? 0);
      get('element-relief-row').hidden = preset.layout.relief === undefined;
      elementJoint.max = String(Math.min(width, height) * 0.5);
      get('parquet-dimensions').hidden = preset.layout.shape !== layoutShape.herringbone && preset.layout.shape !== layoutShape.basket;
    }
    showProjection(assignment);
  }

  function showProjection({ offset, rotation }: MaterialAssignment) {
    const angle = new Euler().setFromQuaternion(new Quaternion(...rotation));
    const list = (values: readonly number[], precision: number) => values.map(value => Number(value.toFixed(precision))).join(' · ');
    get('projection-offset').textContent = list(offset, 3);
    get('projection-rotation').textContent = list([angle.x, angle.y, angle.z].map(value => value * 180 / Math.PI), 1);
  }

  function select(id: string | undefined) {
    selected = id;
    view.select(id);
    refreshOutline();
    showMaterial();
    refreshControls();
  }

  function setResult(next?: BakeResult) {
    result = next;
    resultPane.hidden = !next;
    channel.replaceChildren(...bakeChannels.filter(label => next?.maps.has(label)).map(label => new Option(label)));
    if (next) {
      const { uvArea, surfaceArea, stretchedFraction } = next.uv;
      const percent = Math.min(100, uvArea * 100);
      const density = surfaceArea ? ` · ~${Math.round(next.size * Math.sqrt(uvArea / surfaceArea))} px/m` : '';
      get('baked-density').textContent = `${percent.toFixed(percent < 1 ? 2 : 1)}% of atlas${density}`;
      const stretch = get('baked-stretch');
      stretch.hidden = stretchedFraction < 0.005;
      stretch.textContent = `${Math.round(stretchedFraction * 100)}% of the surface has over 4× directional UV stretch.`;
    }
    preview.options[2].disabled = !next;
    if (!next && preview.value === 'baked') {
      preview.value = 'studio';
      view.setMode('studio');
    }
    if (!next) atlas.width = atlas.height = 1;
    view.setBake(next);
    showAtlas();
  }

  function showAtlas() {
    if (result) paintBakeCanvas(atlas, result.maps.get(channel.value as BakeChannel)!, result.size);
  }

  function update(id: string, fields: Partial<MaterialAssignment>) {
    const previous = assignments.get(id) ?? defaultMaterial;
    const assignment = { ...previous, ...fields };
    assignments.set(id, assignment);
    view.setAssignment(id, assignment);
    if (previous.referenceImage !== assignment.referenceImage) previous.referenceImage?.dispose();
    if (selected === id && (fields.offset || fields.rotation)) showProjection(assignment);
    if (result?.parts.has(id)) {
      setResult();
      message('Material changed. Bake again to update its maps.');
    }
  }

  function install(incoming: StudioModel, isDemo: boolean) {
    model = incoming;
    for (const assignment of assignments.values()) assignment.referenceImage?.dispose();
    assignments.clear();
    setResult();
    for (const [i, part] of incoming.parts.entries()) if (isDemo) {
      const name = part.name.toLowerCase();
      const preset = /shell|lid/.test(name) ? 'aged' : name.includes('runner') ? 'rubber' : name.includes('lever') ? 'copper' : 'steel';
      assignments.set(part.id, assignPreset(preset, neutralProjection, i * 9));
    }
    view.install(incoming, assignments);
    objectButtons.clear();
    outline.replaceChildren();
    for (const part of incoming.parts) {
      const row = document.createElement('li'), button = document.createElement('button');
      button.type = 'button';
      button.textContent = button.title = part.name;
      button.dataset.part = part.id;
      button.addEventListener('click', () => select(part.id));
      row.append(button);
      outline.append(row);
      objectButtons.set(part.id, button);
    }
    filter.value = '';
    get('model-name').textContent = model.name;
    get('object-count').textContent = String(model.parts.length);
    const uvCount = model.parts.filter(part => !!part.geometry.uv).length;
    uvStatus.textContent = model.uvIssue ?? `${uvCount} / ${model.parts.length} objects have UV0`;
    select(model.parts[0].id);
    message(`Opened ${model.name}.`);
  }

  async function load(getModel: (signal: AbortSignal) => Promise<StudioModel>, isDemo = false) {
    const controller = new AbortController();
    loading?.abort();
    loading = controller;
    refreshControls();
    message('Loading model…');
    try {
      const incoming = await getModel(controller.signal);
      controller.signal.throwIfAborted();
      install(incoming, isDemo);
    } catch (error) {
      if (!controller.signal.aborted) message(error instanceof Error ? error.message : String(error), true);
    } finally {
      if (loading === controller) { loading = undefined; refreshControls(); }
    }
  }

  const loadDemo = () => load(async signal => {
    const response = await fetch(demoUrl, { signal });
    if (!response.ok) throw new Error('Could not load the demo crate.');
    return studioJob('load', { text: await response.text() }, signal);
  }, true);

  async function runBake() {
    if (!model || loading || baking || model.uvIssue || !padding.reportValidity() || !aoRadius.reportValidity()) return;
    const parts = scope.value === 'scene' ? model.parts : model.parts.filter(part => part.id === selected);
    if (!parts.length) return;
    const controller = new AbortController();
    baking = controller;
    progress.value = 0;
    const count = materialBakeChannels(parts.map(part => assignments.get(part.id) ?? defaultMaterial), utilityBake.checked).length
      + (geometryBake.checked ? 2 : 0);
    progress.max = count;
    const geometry = geometryBake.checked ? { radius: aoRadius.valueAsNumber || 0, rays: Number(aoRays.value),
      sampling: aoSampling.value === 'full' ? 'full' as const : 'interpolated' as const } : undefined;
    refreshControls();
    message('Checking the current UV layout…');
    try {
      const baked = await view.bake(parts.map(part => part.id), model.parts,
        { size: Number(resolution.value), padding: padding.valueAsNumber, samples: samples.value === '4' ? 4 : 1,
          geometry, utility: utilityBake.checked },
        controller.signal, (done, stage) => {
        progress.value = done;
        message(stage ?? `Baked ${done} of ${count} maps…`);
      });
      controller.signal.throwIfAborted();
      bakeName = scope.value === 'scene' ? model.name : parts[0].name;
      setResult(baked);
      message(`Baked ${baked.maps.size} maps at ${baked.size} × ${baked.size}.`);
    } catch (error) {
      if (controller.signal.aborted) message('Bake cancelled.');
      else message(error instanceof Error ? error.message : String(error), true);
    } finally {
      baking = undefined;
      refreshControls();
    }
  }

  const categories = [...new Set(library.map(presetCategory))].sort();
  materialCategory.append(...categories.map(category => new Option(category)));
  for (const item of library) {
    const row = document.createElement('li'), button = document.createElement('button'), swatch = document.createElement('span');
    button.type = 'button';
    button.dataset.preset = item.id;
    button.dataset.category = presetCategory(item);
    button.title = [item.code, item.name].filter(Boolean).join(' · ');
    swatch.className = `swatch swatch-${item.id}`;
    swatch.style.setProperty('--swatch', item.color);
    swatch.setAttribute('aria-hidden', 'true');
    button.append(swatch, item.name);
    button.addEventListener('click', () => {
      if (!selected) return;
      const previous = current()!;
      const samePreset = previous.preset === item.id;
      const { offset, rotation, seed } = previous;
      const projection = item.profile?.projector && !getPreset(previous.preset).profile?.projector
        ? view.decalProjection(selected) : { offset, rotation };
      update(selected, { layout: undefined, layoutPlane: item.layout ? previous.layoutPlane : undefined, decalText: samePreset ? previous.decalText : undefined,
        referenceImage: samePreset ? previous.referenceImage : undefined, ...assignPreset(item.id, projection, seed) });
      showMaterial();
    });
    row.append(button);
    presets.append(row);
    presetButtons.set(item.id, button);
  }

  function filterMaterials() {
    const term = materialFilter.value.trim().toLowerCase();
    const category = materialCategory.value;
    let count = 0;
    for (const [id, button] of presetButtons) {
      const matchesCategory = !category || button.dataset.category === category;
      const matchesSearch = `${button.textContent} ${id} ${button.dataset.category}`.toLowerCase().includes(term);
      if (matchesCategory && matchesSearch) count++;
      button.parentElement!.hidden = !(matchesCategory && matchesSearch && count <= libraryLimit);
    }
    get('material-empty').hidden = count > 0;
    get('material-count').textContent = count ? `${Math.min(count, libraryLimit)} of ${count} materials` : '';
    materialMore.hidden = count <= libraryLimit;
  }
  function resetMaterialFilter() { libraryLimit = libraryPageSize; filterMaterials(); }
  materialFilter.addEventListener('input', resetMaterialFilter);
  materialCategory.addEventListener('change', resetMaterialFilter);
  materialMore.addEventListener('click', () => { libraryLimit += libraryPageSize; filterMaterials(); });
  filterMaterials();
  open.addEventListener('click', () => file.click());
  demo.addEventListener('click', loadDemo);
  file.addEventListener('change', () => {
    const source = file.files?.[0];
    file.value = '';
    if (source) void load(async signal => {
      if (source.size > fileLimit) throw new Error('Choose a model smaller than 64 MiB.');
      if (/\.glb$/i.test(source.name)) {
        const { loadGlbModel } = await import('./glb-model.ts');
        return loadGlbModel(await source.arrayBuffer(), source.name.slice(0, -4));
      }
      if (!/\.(s3d|surfer3d)$/i.test(source.name)) throw new Error('Choose an S3D or GLB model.');
      return studioJob('load', { text: await source.text() }, signal);
    });
  });
  filter.addEventListener('input', refreshOutline);
  preview.addEventListener('change', () => view.setMode(preview.value as PreviewMode));
  previewScale.addEventListener('change', () => view.setPreviewScale(Number(previewScale.value)));
  get('frame-model').addEventListener('click', view.frame);
  function gizmoMode(mode: 'translate' | 'rotate') {
    view.setGizmoMode(mode);
    move.setAttribute('aria-pressed', String(mode === 'translate'));
    rotate.setAttribute('aria-pressed', String(mode === 'rotate'));
  }
  move.addEventListener('click', () => gizmoMode('translate'));
  rotate.addEventListener('click', () => gizmoMode('rotate'));
  const space = get<HTMLSelectElement>('gizmo-space');
  space.addEventListener('change', () => view.setGizmoSpace(space.value as 'local' | 'world'));
  get('reset-projection').addEventListener('click', () => { if (selected) update(selected, neutralProjection); });
  tint.addEventListener('input', () => { if (selected) update(selected, { tint: tint.value }); });
  roughness.addEventListener('input', () => { if (selected) update(selected, { roughness: roughness.valueAsNumber }); });
  wear.addEventListener('input', () => { if (selected) update(selected, { wear: wear.valueAsNumber }); });
  detailStrength.addEventListener('input', () => { if (selected) update(selected, { detailStrength: detailStrength.valueAsNumber }); });
  detailFrequency.addEventListener('change', () => {
    if (selected && detailFrequency.checkValidity()) update(selected, { detailFrequency: detailFrequency.valueAsNumber });
    else showMaterial();
  });
  function referenceTexture(canvas: HTMLCanvasElement) {
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    texture.anisotropy = 4;
    return texture;
  }
  function clearReference() {
    if (!selected) return;
    update(selected, { referenceImage: undefined, decalText: undefined });
    showMaterial();
  }
  get('decal-reset').addEventListener('click', clearReference);
  get('decal-open').addEventListener('click', () => decalFile.click());
  decalText.addEventListener('change', () => {
    if (!selected || !getPreset(current()!.preset).profile?.projector) return;
    const label = decalText.value.trim();
    if (!label) { clearReference(); return; }
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1024;
    const context = canvas.getContext('2d')!;
    context.font = '700 220px system-ui';
    context.fillStyle = '#ffffff';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillText(label, 512, 512, 910);
    update(selected, { referenceImage: referenceTexture(canvas), decalText: label });
    showMaterial();
  });
  decalFile.addEventListener('change', async () => {
    const source = decalFile.files?.[0], id = selected, preset = current()?.preset, sourceModel = model;
    decalFile.value = '';
    if (!id || !preset || !source) return;
    const profile = getPreset(preset).profile;
    if (!profile?.projector && !profile?.mosaic) return;
    try {
      if (source.size > 16 * 1024 * 1024) throw new Error('Choose an image smaller than 16 MiB.');
      const bitmap = await createImageBitmap(source);
      try {
        if (model !== sourceModel || assignments.get(id)?.preset !== preset || baking) return;
        const canvas = document.createElement('canvas');
        const sourceExtent = Math.max(bitmap.width, bitmap.height);
        const extent = Math.min(2048, sourceExtent);
        canvas.width = canvas.height = extent;
        const scale = extent / sourceExtent, width = bitmap.width * scale, height = bitmap.height * scale;
        canvas.getContext('2d')!.drawImage(bitmap, (extent - width) * 0.5, (extent - height) * 0.5, width, height);
        update(id, { referenceImage: referenceTexture(canvas), decalText: undefined });
        if (id === selected) showMaterial();
      } finally { bitmap.close(); }
    } catch (error) { message(error instanceof Error ? error.message : String(error), true); }
  });
  for (const [input, field] of [[size, 'size'], [seed, 'seed']] as const) input.addEventListener('change', () => {
    if (selected && input.value && input.checkValidity()) update(selected, { [field]: input.valueAsNumber });
    else showMaterial();
  });
  elementPlane.addEventListener('change', () => {
    if (selected && current()?.layout) update(selected, { layoutPlane: (elementPlane.value || undefined) as LayoutPlane | undefined });
  });
  for (const input of [elementWidth, elementHeight, elementJoint, elementDepth, elementRelief]) input.addEventListener('change', () => {
    const assignment = current();
    if (selected && input.checkValidity() && assignment?.layout) {
      const width = elementWidth.valueAsNumber, height = elementHeight.valueAsNumber;
      const joint = Math.min(elementJoint.valueAsNumber, Math.min(width, height) * 0.5);
      const defaults = getPreset(assignment.preset).layout!;
      const depth = defaults.depth === undefined ? undefined : elementDepth.valueAsNumber;
      const relief = defaults.relief === undefined ? undefined : elementRelief.valueAsNumber;
      update(selected, { layout: { width, height, joint, depth, relief } });
    }
    showMaterial();
  });
  scope.addEventListener('change', refreshControls);
  geometryBake.addEventListener('change', refreshControls);
  bake.addEventListener('click', runBake);
  cancelBake.addEventListener('click', () => baking?.abort());
  channel.addEventListener('change', showAtlas);
  atlasZoom.addEventListener('change', () => { atlasWindow.dataset.zoom = atlasZoom.value; });
  get('download-map').addEventListener('click', () => {
    if (!result) return;
    const name = bakeName.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').trim();
    const suffix = channel.value.toLowerCase().replaceAll(' ', '-');
    atlas.toBlob(blob => {
      if (!blob) return message('The browser could not encode the PNG.', true);
      const url = URL.createObjectURL(blob), link = document.createElement('a');
      link.href = url;
      link.download = `${name}-${suffix}.png`;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
    }, 'image/png');
  });
  void loadDemo();
}

try { start(); }
catch (error) {
  const status = get<HTMLOutputElement>('status');
  status.value = error instanceof Error ? error.message : String(error);
  status.classList.add('error');
}
