import { CanvasTexture, Euler, Matrix4, Quaternion, SRGBColorSpace, Vector3 } from 'three';
import type { Vec3 } from '../core/model.ts';
import { cross, sub } from '../core/vector.ts';
import { bakeChannels, materialBakeChannels, paintBakeCanvas, prepareBakeUv } from './baker.ts';
import type { BakeChannel, BakeResult } from './baker.ts';
import { BakeUvError, bakeTargetParts } from './bake-data.ts';
import type { BakeScope } from './bake-data.ts';
import { layoutShape, layoutSurface, presetCategory, resolveLayoutDepth } from './catalog.ts';
import type { LayoutPlane } from './catalog.ts';
import { faceGeometry, faceGroupEdit, faceNeighborhood, selectFaces, studioRegions } from './face-groups.ts';
import type { FaceGroup, FaceSelection } from './face-groups.ts';
import { automaticLayoutPlane, projectionGeometry } from './layout-plane.ts';
import { studioJob } from './jobs.ts';
import { assignPreset, defaultMaterial, getPreset, library, neutralProjection } from './model.ts';
import type { MaterialAssignment, StudioModel } from './model.ts';
import { modelFileLimit, parseStudioProject, projectFileLimit, serializeStudioProject } from './project-file.ts';
import type { ProjectBakeProfile, ProjectSource, StoredAssignment, StudioProject } from './project-file.ts';
import { defaultSteelLayers, layeredSteelFamily } from './steel-layers.ts';
import type { AutoUvSettings } from './unwrap.ts';
import { pickedEdge, principalAxis, trianglePoints } from './orientation.ts';
import { decalFrame, maxDecals } from './decals.ts';
import type { Decal } from './decals.ts';
import { createStudioViewport, geometryPreviewChannels, isGeometryPreviewMode } from './viewport.ts';
import type { PreviewMode } from './viewport.ts';

const demoUrl = new URL('../../examples/game-props/field-cargo-crate.s3d', import.meta.url);
const get = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
type EditState = { groups: readonly FaceGroup[]; assignments: ReadonlyMap<string, MaterialAssignment>; selected: string | undefined };
type DecalPlacement = { name: string; image?: string; canvas?: HTMLCanvasElement; aspect: number } | { move: string };

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob), link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

const fileName = (name: string) => name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').trim() || 'material-studio';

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
  const mosaicFile = get<HTMLInputElement>('mosaic-file');
  const scope = get<HTMLSelectElement>('bake-scope'), resolution = get<HTMLSelectElement>('bake-resolution');
  const samples = get<HTMLSelectElement>('bake-samples'), aoSampling = get<HTMLSelectElement>('ao-sampling');
  const padding = get<HTMLInputElement>('bake-padding'), bake = get<HTMLButtonElement>('bake');
  const autoUvButton = get<HTMLButtonElement>('auto-uv'), restoreUvButton = get<HTMLButtonElement>('source-uv'), cancelUv = get<HTMLButtonElement>('cancel-uv');
  const geometryBake = get<HTMLInputElement>('bake-geometry'), aoRadius = get<HTMLInputElement>('ao-radius'), aoRays = get<HTMLSelectElement>('ao-rays');
  const utilityBake = get<HTMLInputElement>('bake-utility');
  const preview = get<HTMLSelectElement>('preview-mode'), cancelBake = get<HTMLButtonElement>('cancel-bake');
  const maskChannel = get<HTMLSelectElement>('mask-channel');
  const previewScale = get<HTMLSelectElement>('preview-scale');
  const resultPane = get('bake-results'), channel = get<HTMLSelectElement>('baked-channel'), atlas = get<HTMLCanvasElement>('baked-atlas');
  const viewBakedModel = get<HTMLButtonElement>('view-baked-model');
  const modelTab = get<HTMLButtonElement>('model-tab'), bakeTab = get<HTMLButtonElement>('bake-tab');
  const downloadGlb = get<HTMLButtonElement>('download-glb');
  const normalY = get<HTMLSelectElement>('normal-y');
  const atlasZoom = get<HTMLSelectElement>('atlas-zoom'), atlasWindow = get('atlas-window');
  const progress = get<HTMLProgressElement>('bake-progress');
  const move = get<HTMLButtonElement>('move-gizmo'), rotate = get<HTMLButtonElement>('rotate-gizmo');
  const rotationFields = ['rotation-x', 'rotation-y', 'rotation-z'].map(id => get<HTMLInputElement>(id));
  const alignProjection = get<HTMLSelectElement>('align-projection');
  const decalPicker = get<HTMLSelectElement>('active-decal'), decalFile = get<HTMLInputElement>('decal-file');
  const decalOffset = ['u', 'v', 'n'].map(axis => get<HTMLInputElement>(`decal-offset-${axis}`));
  const objectPick = get<HTMLButtonElement>('pick-objects'), facePick = get<HTMLButtonElement>('pick-faces');
  const groupName = get<HTMLInputElement>('group-name'), newGroupName = get<HTMLInputElement>('new-group-name');
  const saveProject = get<HTMLButtonElement>('save-project'), undoButton = get<HTMLButtonElement>('undo-edit'), redoButton = get<HTMLButtonElement>('redo-edit');
  const createGroup = get<HTMLButtonElement>('create-group'), hideGroup = get<HTMLButtonElement>('hide-group'), isolateGroup = get<HTMLButtonElement>('isolate-group');
  let model: StudioModel | undefined, selected: string | undefined;
  let source: ProjectSource | undefined, sourceModel: StudioModel | undefined;
  let uvModel: StudioModel | undefined, autoUv: AutoUvSettings | undefined, unwrapping = false;
  let groups: readonly FaceGroup[] = [], faceSelection: FaceSelection | undefined, faceMode = false, isolated: string | undefined;
  let alignmentPick: 'face' | 'edge' | undefined;
  let placingDecal: DecalPlacement | undefined, selectedDecal: string | undefined;
  let projectorGizmo: string | undefined;
  const decalImages = new Map<string, HTMLCanvasElement>();
  const excluded = new Set<string>();
  const undo: EditState[] = [], redo: EditState[] = [], textures = new Set<CanvasTexture>();
  const edgeRequests = new Map<string, Promise<void>>(), edgeStatuses = new Map<string, string>();
  let edgeController = new AbortController();
  let loading: AbortController | undefined, baking: AbortController | undefined;
  let result: BakeResult | undefined, bakeName = '';
  let lastChannel: BakeChannel = 'Base color';
  let exporting = false;
  const assignments = new Map<string, MaterialAssignment>();
  const objectButtons = new Map<string, HTMLButtonElement>();
  const presetButtons = new Map<string, HTMLButtonElement>();
  const libraryPageSize = 72;
  let libraryLimit = libraryPageSize;

  function message(text: string, error = false) {
    status.value = text;
    status.classList.toggle('error', error);
  }

  const view = createStudioViewport(get('viewport'), decalImages, select, (id, projection, begin) => {
    const decal = currentDecal();
    if (id === selected && decal && projectorGizmo === decal.id) moveProjector(decal, projection, begin);
    else update(id, projection, begin);
  },
    (partId, face, action, pick) => {
      if (placingDecal && face !== undefined && pick?.barycentric) {
        applyDecalPlacement(pick.regionId, face, pick.barycentric);
        return;
      }
      if (alignmentPick && partId !== undefined && face !== undefined) {
        const region = model?.parts.find(part => part.id === selected);
        const original = sourceModel?.parts.find(part => part.id === partId);
        if (!original || (region?.sourceId ?? region?.id) !== partId) return message('Pick a polygon from the selected source object.', true);
        const points = trianglePoints(original.geometry, face), [a, b, c] = points;
        const direction = alignmentPick === 'face' ? cross(sub(b, a), sub(c, a))
          : pick?.barycentric ? pickedEdge(points, pick.barycentric) : sub(b, a);
        if (orientProjection(direction)) {
          setFaceMode(false);
          message('Aligned the local material Y axis.');
        }
        return;
      }
      if (partId !== undefined && face !== undefined) faceSelection = selectFaces(faceSelection, partId, [face], action);
      else if (action === 'replace') faceSelection = undefined;
      showFaceSelection();
    });

  function current() { return selected ? assignments.get(selected) ?? defaultMaterial : undefined; }

  function activeGroup() { return groups.find(group => group.id === selected); }
  function workingModel() { return (uvModel ?? sourceModel)!; }

  function bakeProfile(): ProjectBakeProfile {
    return { resolution: Number(resolution.value), padding: padding.valueAsNumber, scope: scope.value as BakeScope,
      samples: samples.value === '4' ? 4 : 1, utility: utilityBake.checked, geometry: geometryBake.checked
        ? { radius: aoRadius.valueAsNumber || 0, rays: Number(aoRays.value), sampling: aoSampling.value === 'full' ? 'full' : 'interpolated' } : undefined };
  }

  function showWorkspace(tab: 'model' | 'bake', focus = false) {
    const showBake = tab === 'bake';
    get('model-panel').hidden = showBake;
    get('bake-panel').hidden = !showBake;
    modelTab.setAttribute('aria-selected', String(!showBake));
    bakeTab.setAttribute('aria-selected', String(showBake));
    modelTab.tabIndex = showBake ? -1 : 0;
    bakeTab.tabIndex = showBake ? 0 : -1;
    view.setVisible(!showBake);
    if (focus) (showBake ? bakeTab : modelTab).focus();
  }

  function setPreviewMode(mode: PreviewMode) {
    preview.value = mode;
    maskChannel.hidden = mode !== 'mask';
    view.setMode(mode);
    refreshControls();
  }

  function bakedPreviewMode(): PreviewMode {
    if (channel.value === geometryPreviewChannels.ao) return 'ao';
    if (channel.value === geometryPreviewChannels.curvature) return 'curvature';
    return 'baked';
  }

  function applyBakeProfile(profile: ProjectBakeProfile) {
    resolution.value = String(profile.resolution);
    padding.value = String(profile.padding);
    scope.value = profile.scope;
    samples.value = String(profile.samples);
    utilityBake.checked = profile.utility;
    geometryBake.checked = !!profile.geometry;
    if (profile.geometry) {
      aoRadius.value = profile.geometry.radius ? String(profile.geometry.radius) : '';
      aoRays.value = String(profile.geometry.rays);
      aoSampling.value = profile.geometry.sampling;
    }
  }

  function snapshot(): EditState { return { groups, assignments: new Map(assignments), selected }; }

  function releaseTextures() {
    const retained = [...assignments.values(), ...[...undo, ...redo].flatMap(state => [...state.assignments.values()])];
    const used = new Set(retained.map(assignment => assignment.referenceImage));
    const usedDecals = new Set(retained.flatMap(assignment => assignment.decals?.map(decal => decal.image) ?? []));
    for (const texture of textures) if (!used.has(texture)) { texture.dispose(); textures.delete(texture); }
    for (const image of decalImages.keys()) if (!usedDecals.has(image)) decalImages.delete(image);
  }

  function remember() {
    undo.push(snapshot());
    if (undo.length > 40) undo.shift();
    redo.length = 0;
  }

  function showFaceSelection() {
    const part = sourceModel?.parts.find(item => item.id === faceSelection?.partId);
    const count = faceSelection?.faces.size ?? 0;
    const edit = faceGroupEdit(groups, faceSelection);
    get('face-count').textContent = part && count ? `${part.name} · ${count} selected${edit?.kind === 'conflict' ? ' · Overlapping group selection' : ''}`
      : 'Click polygons in the viewport.';
    const materialSource = edit?.kind === 'merge' ? edit.groups.find(group => group.id === selected) : undefined;
    createGroup.textContent = edit?.kind === 'split' ? 'Split selected polygons'
      : materialSource ? `Merge using ${materialSource.name} material` : edit?.kind === 'merge' ? 'Select a group material to merge' : 'Create polygon group';
    view.showFaces(faceMode ? part : undefined, faceSelection?.faces);
    refreshControls();
  }

  function setFaceMode(enabled: boolean) {
    alignmentPick = undefined;
    placingDecal = undefined;
    faceMode = enabled;
    faceSelection = undefined;
    objectPick.setAttribute('aria-pressed', String(!enabled));
    facePick.setAttribute('aria-pressed', String(enabled));
    get('face-selection').hidden = !enabled;
    view.setFaceMode(enabled);
    showFaceSelection();
  }

  function currentDecal() { return current()?.decals?.find(decal => decal.id === selectedDecal); }

  function projectorFrame(decal: Decal) {
    const region = model?.parts.find(part => part.id === selected);
    const source = sourceModel?.parts.find(part => part.id === (region?.sourceId ?? region?.id));
    return source && decalFrame(source.geometry, decal.face, decal);
  }

  function showProjector(decal?: Decal) {
    const frame = decal && projectorGizmo === decal.id ? projectorFrame(decal) : undefined;
    get('decal-gizmo').setAttribute('aria-pressed', String(!!frame));
    if (!frame) { view.setProjector(); return; }
    const basis = new Matrix4().makeBasis(new Vector3(...frame.u).normalize(), new Vector3(...frame.v).normalize(), new Vector3(...frame.n));
    view.setProjector(selected, { offset: frame.origin, rotation: new Quaternion().setFromRotationMatrix(basis).toArray() });
  }

  function moveProjector(decal: Decal, projection: Pick<MaterialAssignment, 'offset' | 'rotation'>, begin: boolean) {
    const frame = projectorFrame({ ...decal, roll: 0, offset: [0, 0, 0] });
    if (!frame) return;
    const u = new Vector3(...frame.u).normalize(), v = new Vector3(...frame.v).normalize(), n = new Vector3(...frame.n);
    const moved = new Vector3(...projection.offset).sub(new Vector3(...frame.origin));
    const rotated = new Vector3(1, 0, 0).applyQuaternion(new Quaternion(...projection.rotation));
    const roll = Math.atan2(rotated.dot(v), rotated.dot(u)) * 180 / Math.PI;
    editDecal({ offset: [moved.dot(u), moved.dot(v), moved.dot(n)], roll }, begin);
  }

  function showDecals() {
    const items = current()?.decals ?? [];
    const active = items.find(decal => decal.id === selectedDecal) ?? items[0];
    selectedDecal = active?.id;
    decalPicker.replaceChildren(...items.map(decal => new Option(decal.name, decal.id)));
    get('decal-controls').hidden = !active;
    showProjector(active);
    if (!active) return;
    decalPicker.value = active.id;
    for (const key of ['channel', 'opacity', 'size', 'depth', 'angle', 'roll', 'tint'] as const) {
      get<HTMLInputElement>(`decal-${key}`).value = String(active[key]);
    }
    for (const [i, input] of decalOffset.entries()) input.value = String(active.offset[i]);
  }

  function applyDecalPlacement(id: string, face: number, barycentric: Vec3) {
    const placement = placingDecal!, part = model?.parts.find(item => item.id === id);
    if (!part) return;
    const decalList = (assignments.get(id) ?? defaultMaterial).decals ?? [];
    if ('move' in placement) {
      if (id !== selected) return message('Pick a face on the decal’s current object or polygon group.', true);
      update(id, { decals: decalList.map(decal => decal.id === placement.move ? { ...decal, face, barycentric, offset: [0, 0, 0] } : decal) });
    } else {
      if (decalList.length >= maxDecals) return message(`This region already has ${maxDecals} decals. Pick another region or delete one.`, true);
      const bounds = projectionGeometry(part.geometry.positions).size;
      const size = Math.min(1000, Math.max(0.001, Math.max(...bounds) * 0.24));
      const decal: Decal = { id: crypto.randomUUID(), name: placement.name, image: placement.image, face, barycentric,
        channel: placement.image ? 'color' : 'height', size, aspect: placement.aspect, depth: Math.min(10, Math.max(0.0001, size * 0.08)),
        angle: 45, roll: 0, opacity: 1, tint: '#ffffff', offset: [0, 0, 0] };
      if (placement.image && placement.canvas) decalImages.set(placement.image, placement.canvas);
      update(id, { decals: [...decalList, decal] });
      selectedDecal = decal.id;
    }
    setFaceMode(false);
    select(id);
    get<HTMLDetailsElement>('decal-settings').open = true;
    message('Decal anchored to the selected surface.');
  }

  function beginDecal(placement: DecalPlacement) {
    if (loading || baking || !model) return;
    setFaceMode(true);
    placingDecal = placement;
    message('Click a surface to anchor the decal. Press Escape to cancel.');
  }

  function editDecal(fields: Partial<Decal>, checkpoint = true) {
    const id = selected, decal = currentDecal();
    if (!id || !decal) return;
    update(id, { decals: current()!.decals!.map(item => item.id === decal.id ? { ...item, ...fields } : item) }, checkpoint);
    showDecals();
  }

  function orientProjection(direction: Vec3) {
    const assignment = current();
    const target = new Vector3(...direction);
    if (!selected || !assignment || target.lengthSq() < 1e-20) { message('Could not determine a direction from this geometry.', true); return false; }
    const rotation = new Quaternion(...assignment.rotation);
    const localY = new Vector3(0, 1, 0).applyQuaternion(rotation);
    const aligned = new Quaternion().setFromUnitVectors(localY, target.normalize()).multiply(rotation).normalize();
    update(selected, { rotation: aligned.toArray() });
    return true;
  }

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
    move.disabled = rotate.disabled = !selected || busy || faceMode || isGeometryPreviewMode(preview.value)
      || excluded.has(selected) || !!(isolated && isolated !== selected);
    saveProject.disabled = !source || busy;
    autoUvButton.disabled = restoreUvButton.disabled = busy || !sourceModel;
    restoreUvButton.hidden = !uvModel;
    cancelUv.hidden = !unwrapping;
    undoButton.disabled = busy || !undo.length;
    redoButton.disabled = busy || !redo.length;
    objectPick.disabled = facePick.disabled = !model || busy;
    const edit = faceGroupEdit(groups, faceSelection);
    createGroup.disabled = !edit || busy || edit.kind === 'conflict' || edit.kind === 'merge' && !edit.groups.some(group => group.id === selected);
    get<HTMLButtonElement>('select-object-faces').disabled = busy || !(faceSelection || selected);
    get<HTMLButtonElement>('select-connected-faces').disabled = get<HTMLButtonElement>('select-flat-faces').disabled = busy || !faceSelection;
    view.setBusy(busy);
    scope.disabled = resolution.disabled = samples.disabled = padding.disabled = busy;
    geometryBake.disabled = utilityBake.disabled = busy;
    aoRadius.disabled = aoRays.disabled = aoSampling.disabled = busy || !geometryBake.checked;
    get('ao-settings').hidden = !geometryBake.checked;
    const targets = bakeTargetParts(model?.parts ?? [], scope.value as BakeScope, selected);
    const objects = new Set(targets.map(part => part.sourceId ?? part.id)).size;
    const count = scope.value === 'region' ? '1 selected region' : `${objects} ${objects === 1 ? 'object' : 'objects'}`;
    get('bake-target-info').textContent = targets.length ? `${count}${model?.uvIssue || targets.some(part => !part.geometry.uv) ? ' · Auto UV needed' : ''}`
      : model ? 'Select an object or region to bake.' : '';
    bake.disabled = !targets.length || busy;
    downloadGlb.disabled = exporting || !result;
    cancelBake.hidden = progress.hidden = !baking;
  }

  function showMaterial() {
    const assignment = current();
    inspector.hidden = !assignment;
    empty.hidden = !!assignment;
    for (const [id, button] of presetButtons) button.setAttribute('aria-pressed', String(!!selected && assignments.get(selected)?.preset === id));
    if (!assignment) return;
    showDecals();
    const group = activeGroup();
    get('group-settings').hidden = !group;
    groupName.value = group?.name ?? '';
    hideGroup.textContent = selected && excluded.has(selected) ? 'Show' : 'Hide';
    hideGroup.setAttribute('aria-pressed', String(!!selected && excluded.has(selected)));
    isolateGroup.setAttribute('aria-pressed', String(!!selected && isolated === selected));
    const preset = getPreset(assignment.preset);
    get('steel-settings').hidden = preset.family !== layeredSteelFamily;
    if (preset.family === layeredSteelFamily) {
      const layers = assignment.steelLayers ?? defaultSteelLayers;
      for (const key of Object.keys(defaultSteelLayers) as Array<keyof typeof defaultSteelLayers>) {
        const value = layers[key];
        const field = get<HTMLInputElement>(`steel-${key}`);
        if (typeof value === 'boolean') field.checked = value;
        else field.value = String(value);
      }
      showEdgeStatus();
    }
    get('selected-name').textContent = objectButtons.get(selected!)?.textContent ?? '';
    get('assigned-preset').textContent = assignments.has(selected!) ? [preset.code, preset.name].filter(Boolean).join(' · ') : 'Neutral preview';
    tint.value = assignment.tint;
    roughness.value = String(assignment.roughness);
    wear.value = String(assignment.wear);
    get('wear-row').hidden = preset.wear === undefined;
    get('brush-direction').hidden = preset.finish !== 'brushed';
    get('bark-direction').hidden = preset.profile?.effect !== 'tree-bark';
    get('fish-direction').hidden = preset.profile?.effect !== 'fish-scales';
    get('detail-settings').hidden = !preset.profile?.effect;
    const pixelWood = preset.profile?.effect === 'pixel-wood';
    get('detail-frequency-label').textContent = pixelWood ? 'Pixel density' : 'Detail frequency';
    detailFrequency.title = pixelWood ? 'Higher values make the pixels smaller.' : '';
    detailStrength.value = String(assignment.detailStrength ?? 1);
    detailFrequency.value = String(assignment.detailFrequency ?? 1);
    get('mosaic-settings').hidden = !preset.profile?.mosaic;
    get('mosaic-reset').hidden = !assignment.referenceImage;
    size.value = String(assignment.size);
    seed.value = String(assignment.seed);
    get('layout-settings').hidden = !preset.layout;
    get('material-scale-label').textContent = preset.layout ? 'Pattern scale' : 'Scale (m)';
    size.title = preset.layout ? 'Multiplier for the element and joint dimensions' : 'Pattern size in object-local meters';
    if (preset.layout) {
      const { width, height, joint, depth, relief } = assignment.layout ?? preset.layout;
      const part = model?.parts.find(part => part.id === selected);
      elementPlane.options[0].text = part ? `Auto (${automaticLayoutPlane(part.projectionPositions ?? part.geometry.positions).toUpperCase()})` : 'Auto';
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
    const degrees = [angle.x, angle.y, angle.z].map(value => value * 180 / Math.PI);
    get('projection-rotation').textContent = list(degrees, 1);
    for (const [i, input] of rotationFields.entries()) input.value = Number(degrees[i].toFixed(6)).toString();
  }

  function select(id: string | undefined) {
    selected = id;
    view.select(id && !excluded.has(id) && (!isolated || isolated === id) ? id : undefined);
    refreshOutline();
    showMaterial();
    refreshControls();
  }

  function setResult(next?: BakeResult, targetLabel = '') {
    result = next;
    resultPane.hidden = !next;
    get('bake-empty').hidden = !!next;
    get('open-bake-results').hidden = !next;
    const maps = bakeChannels.filter(label => next?.maps.has(label));
    channel.replaceChildren(...maps.map(label => new Option(label)));
    channel.size = Math.max(2, maps.length);
    if (next) {
      channel.value = next.maps.has(lastChannel) ? lastChannel : 'Base color';
      atlas.style.setProperty('--atlas-size', `${next.size}px`);
      get('baked-name').textContent = bakeName;
      get('baked-summary').textContent = `${targetLabel} · ${next.maps.size} maps · ${next.size} × ${next.size}`;
      const { uvArea, surfaceArea, stretchedFraction } = next.uv;
      const percent = Math.min(100, uvArea * 100);
      const density = surfaceArea ? ` · ~${Math.round(next.size * Math.sqrt(uvArea / surfaceArea))} px/m` : '';
      get('baked-density').textContent = `${percent.toFixed(percent < 1 ? 2 : 1)}% of atlas${density}`;
      const stretch = get('baked-stretch');
      stretch.hidden = stretchedFraction < 0.005;
      stretch.textContent = `${Math.round(stretchedFraction * 100)}% of the surface has over 4× directional UV stretch.`;
    }
    for (const option of preview.options) {
      if (option.value === 'baked') option.disabled = !next;
      if (isGeometryPreviewMode(option.value)) option.disabled = !next?.maps.has(geometryPreviewChannels[option.value]);
    }
    if (preview.selectedOptions[0]?.disabled) setPreviewMode('studio');
    if (!next) atlas.width = atlas.height = 1;
    view.setBake(next);
    showAtlas();
  }

  function showAtlas() {
    const name = channel.value as BakeChannel, pixels = result?.maps.get(name);
    get('normal-options').hidden = name !== 'Normal';
    if (!result || !pixels) return;
    lastChannel = name;
    get('atlas-label').textContent = name;
    const mode = bakedPreviewMode();
    viewBakedModel.textContent = mode === 'ao' ? 'View AO on model' : mode === 'curvature' ? 'View curvature on model' : 'View baked model';
    paintBakeCanvas(atlas, pixels, result.size);
  }

  function showEdgeStatus() {
    const part = model?.parts.find(part => part.id === selected);
    const id = part && (part.sourceId ?? part.id);
    get('edge-status').textContent = id ? edgeStatuses.get(id) ?? 'Analyzing geometry…' : '';
  }

  function analyzeEdges(id: string): Promise<void> {
    const part = model?.parts.find(part => part.id === id);
    if (!part || getPreset((assignments.get(id) ?? defaultMaterial).preset).family !== layeredSteelFamily) return Promise.resolve();
    const sourceId = part.sourceId ?? part.id;
    const cached = edgeRequests.get(sourceId);
    if (cached) return cached;
    const original = sourceModel!.parts.find(candidate => candidate.id === sourceId)!;
    const signal = edgeController.signal;
    const request = studioJob('edges', { geometry: original.geometry }, signal).then(field => {
      signal.throwIfAborted();
      view.setEdgeField(sourceId, field);
      const { openEdges, ambiguousEdges } = field;
      edgeStatuses.set(sourceId, openEdges || ambiguousEdges ? `${openEdges} open edges · ${ambiguousEdges} ambiguous edges` : 'Edge masks ready.');
      showEdgeStatus();
    }).catch(error => {
      if (!signal.aborted) {
        edgeStatuses.set(sourceId, error instanceof Error ? error.message : String(error));
        showEdgeStatus();
      }
      throw error;
    });
    edgeRequests.set(sourceId, request);
    return request;
  }

  function update(id: string, fields: Partial<MaterialAssignment>, checkpoint = true) {
    const previous = assignments.get(id) ?? defaultMaterial;
    const assignment = { ...previous, ...fields };
    if (checkpoint) remember();
    assignments.set(id, assignment);
    view.setAssignment(id, assignment);
    void analyzeEdges(id).catch(() => {});
    if (checkpoint || previous.referenceImage !== assignment.referenceImage) releaseTextures();
    if (selected === id && (fields.offset || fields.rotation)) showProjection(assignment);
    if (result?.parts.has(id)) {
      setResult();
      message('Material changed. Bake again to update its maps.');
    }
    refreshControls();
  }

  function display(incoming: StudioModel, wanted?: string, reframe = false) {
    model = incoming;
    setResult();
    view.install(incoming, assignments, reframe);
    view.setVisibility(excluded, isolated);
    for (const { id } of incoming.parts) void analyzeEdges(id).catch(() => {});
    objectButtons.clear();
    outline.replaceChildren();
    for (const part of incoming.parts) {
      const row = document.createElement('li'), button = document.createElement('button');
      button.type = 'button';
      button.textContent = button.title = part.name;
      button.dataset.part = part.id;
      if (part.sourceId && part.sourceId !== part.id) row.classList.add('face-group');
      button.addEventListener('click', event => {
        select(part.id);
        if (faceMode) {
          const id = part.sourceId ?? part.id;
          const action = event.altKey ? 'subtract' : event.ctrlKey || event.metaKey ? 'toggle' : event.shiftKey ? 'add' : 'replace';
          faceSelection = part.sourceFaces ? selectFaces(faceSelection, id, part.sourceFaces, action) : undefined;
          showFaceSelection();
        }
      });
      row.append(button);
      outline.append(row);
      objectButtons.set(part.id, button);
    }
    get('model-name').textContent = model.name;
    get('object-count').textContent = String(sourceModel?.parts.length ?? model.parts.length);
    const uvCount = model.parts.filter(part => !!part.geometry.uv).length;
    uvStatus.textContent = autoUv ? `Auto UV · ${autoUv.resolution}px scene atlas`
      : model.uvIssue ?? `${uvCount} / ${model.parts.length} ${groups.length ? 'regions' : 'objects'} have UV0`;
    select(model.parts.find(part => part.id === wanted)?.id ?? model.parts[0].id);
  }

  async function readModel(input: ProjectSource, signal: AbortSignal) {
    if (input.format === 's3d') return studioJob('load', { text: new TextDecoder().decode(input.bytes) }, signal);
    const { loadGlbModel } = await import('./glb-model.ts');
    return loadGlbModel(input.bytes.buffer, input.name);
  }

  async function load(getSource: (signal: AbortSignal) => Promise<ProjectSource | StudioProject>, isDemo = false) {
    const controller = new AbortController();
    loading?.abort();
    loading = controller;
    showWorkspace('model');
    refreshControls();
    message('Loading model…');
    try {
      const requested = await getSource(controller.signal);
      const saved = 'source' in requested ? requested : undefined;
      const input = 'source' in requested ? requested.source : requested;
      const incoming = await readModel(input, controller.signal);
      const nextGroups = saved?.groups ?? [];
      const generated = saved?.autoUv && await studioJob('unwrap', { model: incoming, settings: saved.autoUv }, controller.signal);
      const regions = studioRegions(generated ?? incoming, nextGroups);
      const allowed = new Set([...incoming.parts.map(part => part.id), ...nextGroups.map(group => group.id)]);
      const nextAssignments = new Map<string, MaterialAssignment>();
      const loadedImages: CanvasTexture[] = [];
      const loadedDecals = new Map<string, HTMLCanvasElement>();
      try {
        for (const [id, { referenceImage, ...assignment }] of saved?.assignments ?? []) {
          if (!allowed.has(id)) throw new Error('A material assignment references a missing object or group.');
          const texture = referenceImage ? referenceTexture(await decodeEmbeddedImage(referenceImage, 2048)) : undefined;
          if (texture) loadedImages.push(texture);
          const region = regions.parts.find(part => part.id === id);
          for (const decal of assignment.decals ?? []) {
            if (!region || (region.sourceFaces ? !region.sourceFaces.includes(decal.face) : decal.face >= region.geometry.indices.length / 3)) {
              throw new Error('A decal anchor references a missing source triangle.');
            }
            if (decal.image && !loadedDecals.has(decal.image)) loadedDecals.set(decal.image, await decodeEmbeddedImage(decal.image, 512));
          }
          nextAssignments.set(id, { ...assignment, referenceImage: texture });
        }
        controller.signal.throwIfAborted();
      } catch (error) {
        for (const texture of loadedImages) texture.dispose();
        throw error;
      }
      controller.signal.throwIfAborted();
      if (isDemo) for (const [i, part] of incoming.parts.entries()) {
        const name = part.name.toLowerCase();
        const preset = name.includes('shell') ? 'layered-steel' : name.includes('lid') ? 'aged'
          : name.includes('runner') ? 'rubber' : name.includes('lever') ? 'copper' : 'steel';
        nextAssignments.set(part.id, assignPreset(preset, neutralProjection, i * 9));
      }
      source = input;
      sourceModel = incoming;
      uvModel = generated;
      autoUv = saved?.autoUv;
      if (autoUv) { resolution.value = String(autoUv.resolution); padding.value = String(autoUv.padding); }
      if (saved?.bakeProfile) applyBakeProfile(saved.bakeProfile);
      else scope.value = 'scene';
      edgeController.abort();
      edgeController = new AbortController();
      edgeRequests.clear();
      edgeStatuses.clear();
      groups = nextGroups;
      undo.length = redo.length = 0;
      assignments.clear();
      for (const [id, assignment] of nextAssignments) assignments.set(id, assignment);
      for (const texture of loadedImages) textures.add(texture);
      decalImages.clear();
      for (const [image, canvas] of loadedDecals) decalImages.set(image, canvas);
      projectorGizmo = undefined;
      excluded.clear();
      isolated = undefined;
      filter.value = '';
      setFaceMode(false);
      display(regions, saved?.selectedRegion, true);
      releaseTextures();
      message(`Opened ${incoming.name}.`);
    } catch (error) {
      if (!controller.signal.aborted) message(error instanceof Error ? error.message : String(error), true);
    } finally {
      if (loading === controller) { loading = undefined; refreshControls(); }
    }
  }

  const loadDemo = () => load(async signal => {
    const response = await fetch(demoUrl, { signal });
    if (!response.ok) throw new Error('Could not load the demo crate.');
    return { format: 's3d', name: 'Field Cargo Crate', bytes: new Uint8Array(await response.arrayBuffer()) };
  }, true);

  async function unwrapForAtlas(settings: AutoUvSettings, signal: AbortSignal, reason?: string) {
    const stage = reason ? `${reason} Generating a shared UV atlas…` : 'Generating a shared UV atlas…';
    message(stage);
    const generated = await studioJob('unwrap', { model: sourceModel!, settings }, signal, [], ratio => {
      message(`${stage} ${Math.round(ratio * 100)}%`);
    });
    signal.throwIfAborted();
    const regions = studioRegions(generated, groups);
    uvModel = generated;
    autoUv = settings;
    display(regions, selected);
    return regions;
  }

  async function generateUv() {
    if (!sourceModel || loading || baking || !padding.reportValidity()) return;
    const controller = new AbortController();
    loading = controller;
    unwrapping = true;
    refreshControls();
    const settings = { resolution: Number(resolution.value), padding: padding.valueAsNumber };
    try {
      await unwrapForAtlas(settings, controller.signal);
      message(`Generated a ${settings.resolution} × ${settings.resolution} UV atlas.`);
    } catch (error) {
      message(controller.signal.aborted ? 'UV generation cancelled.' : error instanceof Error ? error.message : String(error), !controller.signal.aborted);
    } finally {
      loading = undefined;
      unwrapping = false;
      refreshControls();
    }
  }

  async function runBake() {
    if (!model || loading || baking || !padding.reportValidity() || !aoRadius.reportValidity()) return;
    const profile = bakeProfile();
    let bakeModel = model, parts = bakeTargetParts(bakeModel.parts, profile.scope, selected);
    if (!parts.length) return;
    const controller = new AbortController();
    baking = controller;
    progress.value = 0;
    const count = materialBakeChannels(parts.map(part => assignments.get(part.id) ?? defaultMaterial), utilityBake.checked).length
      + (profile.geometry ? 2 : 0);
    progress.max = count;
    refreshControls();
    message('Checking the current UV layout…');
    try {
      let uv: BakeResult['uv'];
      try {
        if (bakeModel.uvIssue) throw new BakeUvError(bakeModel.uvIssue);
        uv = await prepareBakeUv(parts, controller.signal);
      } catch (error) {
        if (!(error instanceof BakeUvError) || uvModel) throw error;
        const { resolution, padding } = profile;
        bakeModel = await unwrapForAtlas({ resolution, padding }, controller.signal, error.message);
        parts = bakeTargetParts(bakeModel.parts, profile.scope, selected);
        uv = await prepareBakeUv(parts, controller.signal);
      }
      await Promise.all(parts.map(({ id }) => analyzeEdges(id)));
      controller.signal.throwIfAborted();
      const baked = await view.bake(parts.map(part => part.id), bakeModel.parts,
        { size: profile.resolution, padding: profile.padding, samples: profile.samples, geometry: profile.geometry, utility: profile.utility },
        controller.signal, (done, stage) => {
        progress.value = done;
        message(stage ?? `Baked ${done} of ${count} maps…`);
      }, uv);
      controller.signal.throwIfAborted();
      const objects = new Set(parts.map(part => part.sourceId ?? part.id)).size;
      const sourceName = sourceModel?.parts.find(part => part.id === (parts[0].sourceId ?? parts[0].id))?.name;
      bakeName = profile.scope === 'scene' ? bakeModel.name : profile.scope === 'object' ? sourceName ?? parts[0].name : parts[0].name;
      setResult(baked, profile.scope === 'region' ? '1 region' : `${objects} ${objects === 1 ? 'object' : 'objects'}`);
      showWorkspace('bake', true);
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
      const { offset, rotation, seed } = previous;
      update(selected, { layout: undefined, layoutPlane: item.layout ? previous.layoutPlane : undefined,
        steelLayers: undefined, referenceImage: previous.preset === item.id ? previous.referenceImage : undefined,
        ...assignPreset(item.id, { offset, rotation }, seed) });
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
    const input = file.files?.[0];
    file.value = '';
    if (input) void load(async () => {
      if (/\.pms\.json$/i.test(input.name)) {
        if (input.size > projectFileLimit) throw new Error('Choose a Material Studio project smaller than 128 MiB.');
        return parseStudioProject(await input.text());
      }
      if (input.size > modelFileLimit) throw new Error('Choose a model smaller than 64 MiB.');
      if (!/\.(s3d|surfer3d|glb)$/i.test(input.name)) throw new Error('Choose an S3D, GLB, or Material Studio project.');
      return { format: /\.glb$/i.test(input.name) ? 'glb' : 's3d', name: input.name.replace(/\.[^.]+$/, '').slice(0, 512) || 'Model',
        bytes: new Uint8Array(await input.arrayBuffer()) };
    });
  });
  saveProject.addEventListener('click', () => {
    if (!source || !model || !padding.reportValidity() || !aoRadius.reportValidity()) return;
    try {
      const stored = new Map<string, StoredAssignment>();
      for (const [id, { referenceImage, ...assignment }] of assignments) {
        stored.set(id, { ...assignment, referenceImage: (referenceImage?.image as HTMLCanvasElement | undefined)?.toDataURL('image/png') });
      }
      const blob = new Blob([serializeStudioProject({ source, groups, assignments: stored, autoUv, bakeProfile: bakeProfile(), selectedRegion: selected })],
        { type: 'application/json' });
      if (blob.size > projectFileLimit) throw new Error('The embedded project exceeds 128 MiB.');
      download(blob, `${fileName(model.name)}.pms.json`);
      message('Saved the editable Material Studio project.');
    } catch (error) { message(error instanceof Error ? error.message : String(error), true); }
  });

  function moveHistory(from: EditState[], to: EditState[]) {
    if (loading || baking || !sourceModel || !model || !from.length) return;
    const state = from.pop()!;
    to.push(snapshot());
    const changedGroups = groups !== state.groups;
    groups = state.groups;
    const previous = new Map(assignments);
    assignments.clear();
    for (const [id, assignment] of state.assignments) assignments.set(id, assignment);
    if (changedGroups) {
      setFaceMode(false);
      isolated = undefined;
      display(studioRegions(workingModel(), groups), state.selected);
    } else {
      setResult();
      for (const { id } of model.parts) if (previous.get(id) !== assignments.get(id)) {
        view.setAssignment(id, assignments.get(id) ?? defaultMaterial);
        void analyzeEdges(id).catch(() => {});
      }
      select(state.selected);
    }
    releaseTextures();
    message(from === undo ? 'Edit undone.' : 'Edit redone.');
  }
  undoButton.addEventListener('click', () => moveHistory(undo, redo));
  redoButton.addEventListener('click', () => moveHistory(redo, undo));
  window.addEventListener('keydown', event => {
    if (event.key === 'Escape' && (placingDecal || alignmentPick)) {
      setFaceMode(false);
      message('Surface picking cancelled.');
      return;
    }
    if (!(event.ctrlKey || event.metaKey) || event.altKey || event.key.toLowerCase() !== 'z') return;
    if (event.target instanceof HTMLInputElement && ['text', 'search', 'number'].includes(event.target.type)) return;
    event.preventDefault();
    if (event.shiftKey) moveHistory(redo, undo);
    else moveHistory(undo, redo);
  });
  objectPick.addEventListener('click', () => setFaceMode(false));
  facePick.addEventListener('click', () => setFaceMode(true));
  get('select-object-faces').addEventListener('click', () => {
    const region = model?.parts.find(part => part.id === selected);
    const part = sourceModel?.parts.find(part => part.id === (faceSelection?.partId ?? region?.sourceId ?? region?.id));
    if (!part) return;
    faceSelection = { partId: part.id, faces: new Set(Uint32Array.from({ length: part.geometry.indices.length / 3 }, (_, i) => i)) };
    showFaceSelection();
  });
  for (const [id, angle] of [['select-connected-faces', 180], ['select-flat-faces', 20]] as const) get(id).addEventListener('click', () => {
    const part = sourceModel?.parts.find(part => part.id === faceSelection?.partId);
    if (!part || !faceSelection) return;
    faceSelection = { partId: part.id, faces: faceNeighborhood(part.geometry, faceSelection.faces, angle) };
    showFaceSelection();
  });
  createGroup.addEventListener('click', () => {
    if (!sourceModel || !faceSelection) return;
    const part = sourceModel.parts.find(part => part.id === faceSelection!.partId)!;
    const id = `group-${crypto.randomUUID()}`;
    const group: FaceGroup = { id, partId: part.id, name: newGroupName.value.trim() || `${part.name.slice(0, 100)} selection`,
      faces: [...faceSelection.faces].sort((a, b) => a - b) };
    try {
      const edit = faceGroupEdit(groups, faceSelection);
      if (!edit || edit.kind === 'conflict') return;
      const moved = new Set(group.faces);
      const next = [...groups];
      let inheritance = part.id, removed: readonly FaceGroup[] = [];
      if (edit.kind === 'split') {
        const source = edit.group;
        inheritance = source.id;
        next[next.indexOf(source)] = { ...source, faces: source.faces.filter(face => !moved.has(face)) };
      } else if (edit.kind === 'merge') {
        const materialSource = edit.groups.find(group => group.id === selected);
        if (!materialSource) return;
        inheritance = materialSource.id;
        removed = edit.groups;
        for (const source of removed) next.splice(next.indexOf(source), 1);
      }
      next.push(group);
      const inherited = assignments.get(inheritance);
      const decals = removed.length ? removed.flatMap(source => assignments.get(source.id)?.decals ?? []) : inherited?.decals?.filter(decal => moved.has(decal.face));
      if (decals && decals.length > maxDecals) throw new Error(`The merged group would exceed ${maxDecals} decals. Remove decals from the source groups first.`);
      const regions = studioRegions(workingModel(), next);
      remember();
      groups = next;
      if (inherited || decals?.length) assignments.set(id, { ...inherited ?? defaultMaterial, decals });
      if (!removed.length && inherited?.decals?.length) {
        assignments.set(inheritance, { ...inherited, decals: inherited.decals.filter(decal => !moved.has(decal.face)) });
      }
      for (const source of removed) { assignments.delete(source.id); excluded.delete(source.id); }
      isolated = undefined;
      newGroupName.value = '';
      setFaceMode(false);
      display(regions, id);
      releaseTextures();
      message(`Created ${group.name} from ${group.faces.length} polygons.`);
    } catch (error) { message(error instanceof Error ? error.message : String(error), true); }
  });
  groupName.addEventListener('change', () => {
    const group = activeGroup(), name = groupName.value.trim();
    if (group && sourceModel && name && name !== group.name) {
      remember();
      groups = groups.map(item => item === group ? { ...item, name } : item);
      display(studioRegions(workingModel(), groups), group.id);
      releaseTextures();
    } else if (group) groupName.value = group.name;
  });
  get('delete-group').addEventListener('click', () => {
    const group = activeGroup();
    if (!group || !sourceModel) return;
    remember();
    groups = groups.filter(item => item !== group);
    assignments.delete(group.id);
    excluded.delete(group.id);
    if (isolated === group.id) isolated = undefined;
    setFaceMode(false);
    display(studioRegions(workingModel(), groups), group.partId);
    releaseTextures();
    message(`Returned ${group.faces.length} polygons to their source object.`);
  });
  hideGroup.addEventListener('click', () => {
    if (!selected) return;
    if (excluded.has(selected)) excluded.delete(selected);
    else excluded.add(selected);
    if (isolated === selected && excluded.has(selected)) isolated = undefined;
    view.setVisibility(excluded, isolated);
    select(selected);
  });
  isolateGroup.addEventListener('click', () => {
    if (!selected) return;
    isolated = isolated === selected ? undefined : selected;
    if (isolated) excluded.delete(isolated);
    view.setVisibility(excluded, isolated);
    select(selected);
  });
  filter.addEventListener('input', refreshOutline);
  preview.addEventListener('change', () => setPreviewMode(preview.value as PreviewMode));
  maskChannel.addEventListener('change', () => view.setMask(Number(maskChannel.value)));
  for (const key of Object.keys(defaultSteelLayers) as Array<keyof typeof defaultSteelLayers>) {
    const input = get<HTMLInputElement>(`steel-${key}`);
    input.addEventListener('change', () => {
      const assignment = current();
      if (!selected || !assignment || getPreset(assignment.preset).family !== layeredSteelFamily) return;
      const layers = assignment.steelLayers ?? defaultSteelLayers;
      if (input.checkValidity()) update(selected, { steelLayers: { ...layers, [key]: key === 'boundary' ? input.checked : input.valueAsNumber } });
      else showMaterial();
    });
  }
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
  for (const input of rotationFields) input.addEventListener('change', () => {
    if (selected && rotationFields.every(field => field.checkValidity() && Number.isFinite(field.valueAsNumber))) {
      const angle = rotationFields.map(field => field.valueAsNumber * Math.PI / 180);
      update(selected, { rotation: new Quaternion().setFromEuler(new Euler(angle[0], angle[1], angle[2])).toArray() });
    } else if (current()) showProjection(current()!);
  });
  alignProjection.addEventListener('change', () => {
    const command = alignProjection.value;
    alignProjection.value = '';
    const part = model?.parts.find(item => item.id === selected);
    if (!part || !command) return;
    if (command === 'face' || command === 'edge') {
      setFaceMode(true);
      alignmentPick = command;
      message(command === 'face' ? 'Pick a polygon on the selected source object.' : 'Click near the edge of a polygon on the selected source object.');
      return;
    }
    if (command === 'principal') {
      const original = sourceModel?.parts.find(item => item.id === faceSelection?.partId);
      const sameSource = (part.sourceId ?? part.id) === original?.id;
      const geometry = original && sameSource && faceSelection
        ? faceGeometry(original.geometry, Uint32Array.from([...faceSelection.faces].sort((a, b) => a - b))) : part.geometry;
      const direction = principalAxis(geometry);
      if (direction) orientProjection(direction);
      else message('Could not determine the principal material axis.', true);
      return;
    }
    const axis = new Vector3(Number(command === 'world-x'), Number(command === 'world-y'), Number(command === 'world-z'));
    if (part.rotation) axis.applyQuaternion(new Quaternion(...part.rotation).invert());
    orientProjection(axis.toArray());
  });
  get('randomize-projection').addEventListener('click', () => {
    const assignment = current();
    if (!selected || !assignment) return;
    const offset = (): number => (Math.random() - 0.5) * assignment.size * 2;
    update(selected, { offset: [offset(), offset(), offset()], seed: Math.floor(Math.random() * 10_000) });
    showMaterial();
  });
  get('add-image-decal').addEventListener('click', () => decalFile.click());
  get('add-scratch-decal').addEventListener('click', () => beginDecal({ name: 'Scratch', aspect: 3.2 }));
  async function loadDecalImage(input: File) {
    const original = sourceModel;
    try {
      if (input.size > 16 * 1024 * 1024) throw new Error('Choose an image smaller than 16 MiB.');
      const bitmap = await createImageBitmap(input);
      try {
        if (sourceModel !== original || loading || baking) return;
        const canvas = document.createElement('canvas');
        const scale = Math.min(1, 512 / Math.max(bitmap.width, bitmap.height));
        canvas.width = Math.max(1, Math.round(bitmap.width * scale));
        canvas.height = Math.max(1, Math.round(bitmap.height * scale));
        canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        const name = input.name.replace(/\.[^.]+$/, '').trim().slice(0, 120) || 'Image decal';
        beginDecal({ name, canvas, image: canvas.toDataURL('image/png'), aspect: Math.max(0.01, Math.min(100, bitmap.width / bitmap.height)) });
      } finally { bitmap.close(); }
    } catch (error) { message(error instanceof Error ? error.message : String(error), true); }
  }
  decalFile.addEventListener('change', () => {
    const input = decalFile.files?.[0];
    decalFile.value = '';
    if (input) void loadDecalImage(input);
  });
  const imageTypes = ['image/png', 'image/jpeg', 'image/webp'];
  get('viewport').addEventListener('dragover', event => {
    if ([...event.dataTransfer?.items ?? []].some(item => imageTypes.includes(item.type))) event.preventDefault();
  });
  get('viewport').addEventListener('drop', event => {
    const image = [...event.dataTransfer?.files ?? []].find(file => imageTypes.includes(file.type));
    if (!image) return;
    event.preventDefault();
    void loadDecalImage(image);
  });
  decalPicker.addEventListener('change', () => { selectedDecal = decalPicker.value; showDecals(); });
  for (const key of ['channel', 'opacity', 'size', 'depth', 'angle', 'roll', 'tint'] as const) {
    const input = get<HTMLInputElement>(`decal-${key}`);
    input.addEventListener('change', () => {
      if (input.checkValidity()) editDecal({ [key]: key === 'channel' || key === 'tint' ? input.value : input.valueAsNumber });
      else showDecals();
    });
  }
  for (const input of decalOffset) input.addEventListener('change', () => {
    if (decalOffset.every(field => field.checkValidity())) editDecal({ offset: [decalOffset[0].valueAsNumber, decalOffset[1].valueAsNumber, decalOffset[2].valueAsNumber] });
    else showDecals();
  });
  get('move-decal-anchor').addEventListener('click', () => {
    const decal = currentDecal();
    if (decal) beginDecal({ move: decal.id });
  });
  get('decal-gizmo').addEventListener('click', () => {
    const decal = currentDecal();
    if (!decal) return;
    projectorGizmo = projectorGizmo === decal.id ? undefined : decal.id;
    showProjector(decal);
  });
  get('delete-decal').addEventListener('click', () => {
    if (!selected || !currentDecal()) return;
    update(selected, { decals: current()!.decals!.filter(decal => decal.id !== selectedDecal) });
    showDecals();
  });
  for (const [input, field] of [[tint, 'tint'], [roughness, 'roughness'], [wear, 'wear'], [detailStrength, 'detailStrength']] as const) {
    let pointer: number | undefined, first = true;
    input.addEventListener('pointerdown', event => { pointer = event.pointerId; first = true; });
    const release = (event: PointerEvent) => { if (event.pointerId === pointer) pointer = undefined; };
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', release);
    input.addEventListener('input', () => {
      if (!selected) return;
      update(selected, { [field]: input === tint ? input.value : input.valueAsNumber }, pointer === undefined || first);
      first = false;
    });
  }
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
  async function decodeEmbeddedImage(url: string, limit: number) {
    const header = atob(url.slice('data:image/png;base64,'.length, 'data:image/png;base64,'.length + 32));
    const bytes = Uint8Array.from(header, value => value.charCodeAt(0));
    const data = new DataView(bytes.buffer);
    if (bytes.length < 24 || data.getUint32(0) !== 0x89504e47 || data.getUint32(12) !== 0x49484452
        || data.getUint32(16) > limit || data.getUint32(20) > limit) throw new Error('Invalid embedded material image.');
    const bitmap = await createImageBitmap(await (await fetch(url)).blob());
    try {
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
      return canvas;
    } finally { bitmap.close(); }
  }
  function clearReference() {
    if (!selected) return;
    update(selected, { referenceImage: undefined });
    showMaterial();
  }
  get('mosaic-reset').addEventListener('click', clearReference);
  get('mosaic-open').addEventListener('click', () => mosaicFile.click());
  mosaicFile.addEventListener('change', async () => {
    const source = mosaicFile.files?.[0], id = selected, preset = current()?.preset, sourceModel = model;
    mosaicFile.value = '';
    if (!id || !preset || !source || !getPreset(preset).profile?.mosaic) return;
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
        const texture = referenceTexture(canvas);
        textures.add(texture);
        update(id, { referenceImage: texture });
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
  autoUvButton.addEventListener('click', generateUv);
  cancelUv.addEventListener('click', () => { if (unwrapping) loading?.abort(); });
  restoreUvButton.addEventListener('click', () => {
    if (!sourceModel || loading || baking) return;
    uvModel = undefined;
    autoUv = undefined;
    display(studioRegions(sourceModel, groups), selected);
    message('Restored the original UV layout.');
  });
  channel.addEventListener('change', showAtlas);
  for (const tab of [modelTab, bakeTab]) {
    tab.addEventListener('click', () => showWorkspace(tab === bakeTab ? 'bake' : 'model'));
    tab.addEventListener('keydown', event => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      showWorkspace(event.key === 'Home' || event.key !== 'End' && tab === bakeTab ? 'model' : 'bake', true);
    });
  }
  get('open-bake-results').addEventListener('click', () => showWorkspace('bake', true));
  viewBakedModel.addEventListener('click', () => {
    setPreviewMode(bakedPreviewMode());
    showWorkspace('model', true);
  });
  atlasZoom.addEventListener('change', () => { atlasWindow.dataset.zoom = atlasZoom.value; });
  get('download-map').addEventListener('click', async () => {
    if (!result) return;
    const name = fileName(bakeName);
    const suffix = channel.value.toLowerCase().replaceAll(' ', '-');
    if (channel.value === 'Normal' && normalY.value === 'down') {
      const pixels = result.maps.get('Normal')!.slice(), size = result.size;
      for (let i = 1; i < pixels.length; i += 4) pixels[i] = 255 - pixels[i];
      try {
        const { encodeDataPng } = await import('./rgba-png.ts');
        download(await encodeDataPng(pixels, size), `${name}-${suffix}-directx.png`);
      } catch (error) { message(error instanceof Error ? error.message : String(error), true); }
      return;
    }
    atlas.toBlob(blob => {
      if (!blob) return message('The browser could not encode the PNG.', true);
      download(blob, `${name}-${suffix}.png`);
    }, 'image/png');
  });
  get('download-unity').addEventListener('click', async () => {
    const output = result, name = fileName(bakeName);
    if (!output) return;
    try {
      const [{ packUnityUrp }, { encodeDataPng }] = await Promise.all([import('./baked-export.ts'), import('./rgba-png.ts')]);
      download(await encodeDataPng(packUnityUrp(output), output.size), `${name}-unity-urp.png`);
    } catch (error) { message(error instanceof Error ? error.message : String(error), true); }
  });
  get('download-orm').addEventListener('click', async () => {
    const output = result, name = fileName(bakeName);
    if (!output) return;
    try {
      const { packOrm } = await import('./baked-export.ts');
      const canvas = document.createElement('canvas');
      paintBakeCanvas(canvas, packOrm(output), output.size);
      canvas.toBlob(blob => {
        if (blob) download(blob, `${name}-orm.png`);
        else message('The browser could not encode the ORM PNG.', true);
      }, 'image/png');
    } catch (error) { message(error instanceof Error ? error.message : String(error), true); }
  });
  downloadGlb.addEventListener('click', async () => {
    if (!result || !model || exporting) return;
    const source = model, output = result, label = bakeName;
    exporting = true;
    refreshControls();
    message('Exporting the baked GLB…');
    try {
      const { exportBakedGlb } = await import('./baked-export.ts');
      download(await exportBakedGlb(label, source.parts, output), `${fileName(label)}-baked.glb`);
      if (result === output) message('Exported the baked GLB.');
    } catch (error) { if (result === output) message(error instanceof Error ? error.message : String(error), true); }
    finally { exporting = false; refreshControls(); }
  });
  void loadDemo();
}

try { start(); }
catch (error) {
  const status = get<HTMLOutputElement>('status');
  status.value = error instanceof Error ? error.message : String(error);
  status.classList.add('error');
}
