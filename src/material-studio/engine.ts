import type { WebGLRenderer } from 'three';
import { bakeTextures } from './baker.ts';
import type { BakeOptions } from './baker.ts';
import { createDecalBindings } from './decal-render.ts';
import type { Decal } from './decals.ts';
import type { EdgeField } from './edge-fields.ts';
import { studioRegions } from './face-groups.ts';
import type { FaceGroup } from './face-groups.ts';
import { studioJob } from './jobs.ts';
import { assignPreset, defaultMaterial, getPreset } from './model.ts';
import type { MaterialAssignment, PartGeometry, StudioModel } from './model.ts';
import { modelFileLimit, readAssignment, serializeStudioProject } from './project-file.ts';
import type { ProjectSource, StoredAssignment } from './project-file.ts';
import { createPartGeometry, indexSurfaceFaces, uploadEdgeField } from './render-geometry.ts';
import { layeredSteelFamily } from './steel-layers.ts';
import type { AutoUvSettings } from './unwrap.ts';

export type { AutoUvSettings, BakeOptions, Decal, FaceGroup, MaterialAssignment, StudioModel };
export { assignPreset, getPreset, library } from './model.ts';
export { exportBakedGlb, packOrm, packUnityUrp } from './baked-export.ts';
export { loadGlbModel } from './glb-model.ts';

function validateMesh(model: StudioModel) {
  const ids = new Set<string>();
  if (!model.parts.length) throw new Error('Load at least one mesh part.');
  for (const { id, geometry: { positions, indices, uv, normals }, position, rotation, scale } of model.parts) {
    const count = positions.length / 3;
    if (!id || ids.has(id) || !Number.isInteger(count) || !count || !indices.length || indices.length % 3
        || !positions.every(Number.isFinite) || indices.some(index => index >= count)
        || uv && (uv.length !== count * 2 || !uv.every(Number.isFinite))
        || normals && (normals.length !== positions.length || !normals.every(Number.isFinite))
        || !position.every(Number.isFinite) || rotation && (!rotation.every(Number.isFinite) || Math.abs(Math.hypot(...rotation) - 1) > 1e-4)
        || scale !== undefined && (!Number.isFinite(scale) || scale <= 0)) throw new Error(`Invalid mesh part: ${id || '(unnamed)'}`);
    ids.add(id);
  }
}

export function createMaterialEngine(renderer: WebGLRenderer) {
  const events = new EventTarget(), assignments = new Map<string, MaterialAssignment>();
  const images = new Map<string, HTMLCanvasElement>(), edgeCache = new WeakMap<PartGeometry, EdgeField>();
  let original: StudioModel | undefined, generated: StudioModel | undefined, regions: StudioModel | undefined;
  let source: ProjectSource | undefined, groups: readonly FaceGroup[] = [], autoUv: AutoUvSettings | undefined;
  let busy = false;
  const emit = (name: string, detail?: unknown) => events.dispatchEvent(new CustomEvent(name, { detail }));
  const ensureIdle = () => { if (busy) throw new Error('A Material Studio job is already running.'); };
  const requireMesh = () => { if (!original) throw new Error('Load a mesh before assigning materials or baking.'); return original; };

  function region(id: string) {
    const part = regions?.parts.find(part => part.id === id);
    if (!part) throw new Error(`Unknown material region: ${id}`);
    return part;
  }

  function store(id: string, candidate: MaterialAssignment) {
    ensureIdle();
    const part = region(id);
    readAssignment({ ...candidate, referenceImage: undefined });
    for (const decal of candidate.decals ?? []) {
      if (part.sourceFaces ? !part.sourceFaces.includes(decal.face) : decal.face >= part.geometry.indices.length / 3) {
        throw new Error('The decal anchor is outside its material region.');
      }
      if (decal.image && !images.has(decal.image)) throw new Error('Register the decal image before using it.');
    }
    assignments.set(id, candidate);
    emit('materialChanged', { id, assignment: candidate });
    return candidate;
  }

  async function analyzeGeometry(id: string, signal = new AbortController().signal) {
    const part = region(id);
    const mesh = requireMesh().parts.find(source => source.id === (part.sourceId ?? part.id))!;
    const cached = edgeCache.get(mesh.geometry);
    if (cached) return cached;
    emit('analysisProgress', { id: mesh.id, ratio: 0 });
    const result = await studioJob('edges', { geometry: mesh.geometry }, signal);
    edgeCache.set(mesh.geometry, result);
    emit('analysisProgress', { id: mesh.id, ratio: 1 });
    return result;
  }

  return {
    events,
    get model() { return regions; },
    loadMesh(mesh: StudioModel, embeddedSource?: ProjectSource) {
      ensureIdle();
      validateMesh(mesh);
      if (embeddedSource && (!embeddedSource.bytes.length || embeddedSource.bytes.length > modelFileLimit)) throw new Error('Invalid portable source size.');
      original = regions = mesh;
      source = embeddedSource;
      generated = autoUv = undefined;
      groups = [];
      assignments.clear();
      images.clear();
      emit('meshChanged', regions);
    },
    createGroup(partId: string, faces: readonly number[], name: string) {
      ensureIdle();
      const id = `group-${crypto.randomUUID()}`, group = { id, partId, faces: [...faces], name };
      const existing = assignments.get(partId);
      const next = [...groups, group];
      const prepared = studioRegions(generated ?? requireMesh(), next);
      if (existing) {
        const moved = new Set(faces);
        assignments.set(id, { ...existing, decals: existing.decals?.filter(decal => moved.has(decal.face)) });
        if (existing.decals?.length) assignments.set(partId, { ...existing, decals: existing.decals.filter(decal => !moved.has(decal.face)) });
      }
      groups = next;
      regions = prepared;
      emit('meshChanged', regions);
      return group;
    },
    assignMaterial(id: string, preset: string, overrides: Partial<Omit<MaterialAssignment, 'preset'>> = {}) {
      const existing = assignments.get(id);
      const pose = existing && { offset: existing.offset, rotation: existing.rotation };
      return store(id, { ...assignPreset(preset, pose, existing?.seed), decals: existing?.decals, ...overrides });
    },
    setMaterialParameters(id: string, fields: Partial<Omit<MaterialAssignment, 'preset'>>) {
      return store(id, { ...(assignments.get(id) ?? defaultMaterial), ...fields });
    },
    addDecal(id: string, decal: Decal, image?: HTMLCanvasElement) {
      ensureIdle();
      const assignment = assignments.get(id) ?? defaultMaterial;
      const previous = decal.image && images.get(decal.image);
      if (image && decal.image) images.set(decal.image, image);
      try { return store(id, { ...assignment, decals: [...(assignment.decals ?? []), decal] }); }
      catch (error) {
        if (image && decal.image) {
          if (previous) images.set(decal.image, previous);
          else images.delete(decal.image);
        }
        throw error;
      }
    },
    analyzeGeometry,
    async unwrap(settings: AutoUvSettings, signal = new AbortController().signal) {
      ensureIdle();
      const input = requireMesh();
      busy = true;
      try {
        const prepared = await studioJob('unwrap', { model: input, settings }, signal, [], ratio => emit('analysisProgress', { ratio }));
        regions = studioRegions(prepared, groups);
        generated = prepared;
        autoUv = settings;
        emit('meshChanged', regions);
        return regions;
      } catch (error) { emit('error', error); throw error; }
      finally { busy = false; }
    },
    async bake(options: BakeOptions, ids?: readonly string[], signal = new AbortController().signal) {
      ensureIdle();
      requireMesh();
      const parts = regions!.parts;
      const targets = ids ? [...new Set(ids)].map(region) : parts;
      if (!targets.length || ![256, 512, 1024, 2048, 4096].includes(options.size)
          || !Number.isInteger(options.padding) || options.padding < 0 || options.padding > 32
          || options.samples !== 1 && options.samples !== 4) throw new Error('Invalid material bake options.');
      const dispose: Array<() => void> = [];
      const textures = new Map<EdgeField, ReturnType<typeof uploadEdgeField>>();
      busy = true;
      try {
        const prepared = [];
        for (const part of targets) {
          const assignment = assignments.get(part.id) ?? defaultMaterial;
          const edge = getPreset(assignment.preset).family === layeredSteelFamily ? await analyzeGeometry(part.id, signal) : undefined;
          let texture = edge && textures.get(edge);
          if (edge && !texture) {
            const uploaded = uploadEdgeField(edge);
            textures.set(edge, uploaded);
            dispose.push(() => uploaded.dispose());
            texture = uploaded;
          }
          const decals = assignment.decals?.length ? createDecalBindings(part, assignment.decals, images) : undefined;
          if (decals) dispose.push(() => { decals.atlas?.dispose(); decals.membership.dispose(); });
          const geometry = createPartGeometry(part.geometry);
          dispose.push(() => geometry.dispose());
          const indexed = edge || decals ? indexSurfaceFaces(geometry, part) : geometry;
          if (indexed !== geometry) dispose.push(() => indexed.dispose());
          prepared.push({ part, assignment, geometry: indexed, decals, edges: edge && texture && { texture, width: edge.width, scale: part.scale ?? 1 } });
        }
        return await bakeTextures(renderer, prepared, parts, options, signal, (done, stage) => emit('bakeProgress', { done, stage }));
      } catch (error) { emit('error', error); throw error; }
      finally { for (const close of dispose) close(); busy = false; }
    },
    saveProject() {
      if (!source) throw new Error('Supply the original S3D or GLB bytes to save a portable project.');
      const stored = new Map<string, StoredAssignment>();
      for (const [id, { referenceImage, ...assignment }] of assignments) {
        stored.set(id, { ...assignment, referenceImage: (referenceImage?.image as HTMLCanvasElement | undefined)?.toDataURL('image/png') });
      }
      return new Blob([serializeStudioProject({ source, groups, assignments: stored, autoUv })], { type: 'application/json' });
    },
  };
}
