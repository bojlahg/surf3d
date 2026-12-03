import type { BakeScope } from './bake-data.ts';
import type { MaterialAssignment } from './model.ts';
import type { FaceGroup } from './face-groups.ts';
import { getPreset } from './model.ts';
import { layeredSteelFamily } from './steel-layers.ts';
import { decalChannels, maxDecals } from './decals.ts';
import type { Decal } from './decals.ts';
import type { AutoUvSettings } from './unwrap.ts';

export const modelFileLimit = 64 * 1024 * 1024;
export const projectFileLimit = 128 * 1024 * 1024;

export interface ProjectSource {
  readonly name: string;
  readonly format: 'glb' | 's3d';
  readonly bytes: Uint8Array<ArrayBuffer>;
}

export type StoredAssignment = Omit<MaterialAssignment, 'referenceImage'> & { readonly referenceImage?: string };

export interface ProjectBakeProfile extends AutoUvSettings {
  readonly scope: BakeScope;
  readonly samples: 1 | 4;
  readonly utility: boolean;
  readonly geometry?: { readonly radius: number; readonly rays: number; readonly sampling: 'interpolated' | 'full' };
}

export interface StudioProject {
  readonly source: ProjectSource;
  readonly groups: readonly FaceGroup[];
  readonly assignments: ReadonlyMap<string, StoredAssignment>;
  readonly autoUv?: AutoUvSettings;
  readonly bakeProfile?: ProjectBakeProfile;
  readonly selectedRegion?: string;
}

const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const string = (value: unknown, max: number): value is string => typeof value === 'string' && !!value.trim() && value.length <= max;
const bounded = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
const vector = (value: unknown, length: number): value is number[] =>
  Array.isArray(value) && value.length === length && value.every(x => typeof x === 'number' && Number.isFinite(x));
const imagePrefix = 'data:image/png;base64,';

function validDecals(value: unknown): value is readonly Decal[] {
  if (!Array.isArray(value) || value.length > maxDecals) return false;
  const ids = new Set<string>();
  for (const decal of value) {
    if (!object(decal) || !string(decal.id, 128) || ids.has(decal.id) || !string(decal.name, 120)
        || typeof decal.face !== 'number' || !Number.isSafeInteger(decal.face) || decal.face < 0
        || !vector(decal.barycentric, 3) || !decal.barycentric.every(weight => bounded(weight, -1e-6, 1 + 1e-6))
        || Math.abs(decal.barycentric.reduce((a, b) => a + b, 0) - 1) > 1e-5 || !vector(decal.offset, 3)
        || !bounded(decal.size, 0.001, 1000) || !bounded(decal.depth, 0.0001, 10) || !bounded(decal.aspect, 0.01, 100)
        || !bounded(decal.opacity, 0, 1) || !bounded(decal.angle, 1, 85) || !bounded(decal.roll, -360, 360)
        || !string(decal.tint, 7) || !/^#[0-9a-f]{6}$/i.test(decal.tint)
        || !decalChannels.some(channel => channel === decal.channel)
        || decal.image !== undefined && (!string(decal.image, 4 * 1024 * 1024) || !decal.image.startsWith(imagePrefix))) return false;
    ids.add(decal.id);
  }
  return true;
}

function encode(bytes: Uint8Array) {
  const chunks: string[] = [];
  // A multiple of three keeps all intermediate Base64 chunks unpadded.
  const size = 24_576;
  for (let i = 0; i < bytes.length; i += size) chunks.push(btoa(String.fromCharCode(...bytes.subarray(i, i + size))));
  return chunks.join('');
}

function decode(data: string) {
  const size = 32_768;
  const padding = data.endsWith('==') ? 2 : Number(data.endsWith('='));
  if (data.length % 4 || data.length / 4 * 3 - padding > modelFileLimit) throw new Error('Invalid embedded model size.');
  const bytes = new Uint8Array(data.length / 4 * 3 - padding);
  let offset = 0;
  for (let i = 0; i < data.length; i += size) {
    const block = atob(data.slice(i, i + size));
    for (let j = 0; j < block.length; j++) bytes[offset++] = block.charCodeAt(j);
    if (block.length % 3 && i + size < data.length) throw new Error('Invalid embedded model encoding.');
  }
  if (offset !== bytes.length) throw new Error('Invalid embedded model encoding.');
  return bytes;
}

export function readAssignment(value: unknown): StoredAssignment {
  if (!object(value) || !string(value.preset, 100) || !string(value.tint, 7) || !/^#[0-9a-f]{6}$/i.test(value.tint)
      || !bounded(value.roughness, 0.04, 1) || !bounded(value.wear, 0, 1) || !bounded(value.size, 0.001, 10_000)
      || !bounded(value.seed, 0, 9999) || !Number.isInteger(value.seed) || !vector(value.offset, 3) || !vector(value.rotation, 4)
      || Math.abs(Math.hypot(...value.rotation) - 1) > 1e-4) throw new Error('Invalid material assignment.');
  const preset = getPreset(value.preset);
  if (value.decals !== undefined && !validDecals(value.decals)) throw new Error('Invalid decal settings.');
  const layers = value.steelLayers;
  if (layers !== undefined && (preset.family !== layeredSteelFamily || !object(layers)
      || !['paint', 'rust', 'polish', 'dirt', 'breakup'].every(key => bounded(layers[key], 0, 1))
      || !bounded(layers.edgeWidth, 0.0001, 10) || !bounded(layers.edgeAngle, 1, 165) || !bounded(layers.frequency, 0.1, 100)
      || typeof layers.boundary !== 'boolean')) throw new Error('Invalid steel layer settings.');
  const { layout, layoutPlane, detailStrength, detailFrequency, referenceImage } = value;
  if (layout !== undefined && (!preset.layout || !object(layout) || !bounded(layout.width, 0.001, 100) || !bounded(layout.height, 0.001, 100)
      || !bounded(layout.joint, 0, Math.min(layout.width, layout.height) * 0.5)
      || layout.depth !== undefined && !bounded(layout.depth, 0, 100) || layout.relief !== undefined && !bounded(layout.relief, 0, 0.2))) {
    throw new Error('Invalid material layout.');
  }
  if (layoutPlane !== undefined && (layoutPlane !== 'xy' && layoutPlane !== 'xz' && layoutPlane !== 'zy' || !preset.layout)
      || detailStrength !== undefined && !bounded(detailStrength, 0, 1)
      || detailFrequency !== undefined && !bounded(detailFrequency, 0.1, 10)
      || referenceImage !== undefined && (!preset.profile?.mosaic || !string(referenceImage, 24 * 1024 * 1024) || !referenceImage.startsWith(imagePrefix))) {
    throw new Error('Invalid material options.');
  }
  return value as unknown as StoredAssignment;
}

function readAtlas(value: unknown): AutoUvSettings {
  if (!object(value) || !bounded(value.resolution, 256, 4096) || ![256, 512, 1024, 2048, 4096].includes(value.resolution)
      || !bounded(value.padding, 0, 32) || !Number.isInteger(value.padding)) throw new Error('Invalid atlas settings.');
  return { resolution: value.resolution, padding: value.padding };
}

function readBakeProfile(value: unknown): ProjectBakeProfile {
  const atlas = readAtlas(value);
  if (!object(value) || value.scope !== 'object' && value.scope !== 'scene' && value.scope !== 'region' || value.samples !== 1 && value.samples !== 4
      || typeof value.utility !== 'boolean') throw new Error('Invalid bake profile.');
  const { geometry } = value;
  if (geometry === undefined) return { ...atlas, scope: value.scope, samples: value.samples, utility: value.utility };
  if (!object(geometry) || !bounded(geometry.radius, 0, Number.MAX_VALUE) || !bounded(geometry.rays, 8, 32)
      || ![8, 16, 32].includes(geometry.rays) || geometry.sampling !== 'interpolated' && geometry.sampling !== 'full') {
    throw new Error('Invalid geometry bake settings.');
  }
  return { ...atlas, scope: value.scope, samples: value.samples, utility: value.utility,
    geometry: { radius: geometry.radius, rays: geometry.rays, sampling: geometry.sampling } };
}

export function parseStudioProject(text: string): StudioProject {
  const file: unknown = JSON.parse(text);
  if (!object(file) || file.format !== 'Surfer3D Material Studio' || file.version !== 1) throw new Error('Unsupported Material Studio project version.');
  const source = file.source;
  if (!object(source) || (source.format !== 's3d' && source.format !== 'glb') || !string(source.name, 512)
      || !string(source.data, Math.ceil(modelFileLimit / 3) * 4) || !Array.isArray(file.groups) || !Array.isArray(file.assignments)) {
    throw new Error('Invalid Material Studio project.');
  }
  const groups = file.groups.map((group: unknown): FaceGroup => {
    if (!object(group) || !string(group.id, 128) || !string(group.partId, 256) || !string(group.name, 120)
        || !Array.isArray(group.faces) || !group.faces.length || !group.faces.every(id => Number.isSafeInteger(id) && id >= 0)) {
      throw new Error('Invalid polygon group.');
    }
    return { id: group.id, partId: group.partId, name: group.name, faces: group.faces };
  });
  const assignments = new Map<string, StoredAssignment>();
  for (const item of file.assignments) {
    if (!Array.isArray(item) || item.length !== 2 || !string(item[0], 256) || assignments.has(item[0])) throw new Error('Invalid assignment identifier.');
    assignments.set(item[0], readAssignment(item[1]));
  }
  const autoUv = file.autoUv === undefined ? undefined : readAtlas(file.autoUv);
  const bakeProfile = file.bakeProfile === undefined ? undefined : readBakeProfile(file.bakeProfile);
  const { selectedRegion } = file;
  if (selectedRegion !== undefined && !string(selectedRegion, 256)) throw new Error('Invalid selected region.');
  return { source: { format: source.format, name: source.name, bytes: decode(source.data) }, groups, assignments,
    ...(autoUv && { autoUv }), ...(bakeProfile && { bakeProfile }), ...(selectedRegion && { selectedRegion }) };
}

export function serializeStudioProject({ source, groups, assignments, autoUv, bakeProfile, selectedRegion }: StudioProject) {
  return JSON.stringify({ format: 'Surfer3D Material Studio', version: 1,
    source: { name: source.name, format: source.format, data: encode(source.bytes) }, groups, assignments: [...assignments], autoUv, bakeProfile, selectedRegion });
}
