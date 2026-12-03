import type { ObjectTransform, Vec3 } from '../core/model.ts';
import type { Texture } from 'three';
import { catalogPresets } from './catalog.ts';
import type { LayoutDimensions, LayoutPlane, Preset } from './catalog.ts';
import { buildFullCatalog } from './catalog-recipes.ts';
import { defaultSteelLayers, layeredSteelFamily } from './steel-layers.ts';
import type { SteelLayers } from './steel-layers.ts';
import type { Decal } from './decals.ts';

export interface PartGeometry {
  readonly positions: Float32Array;
  readonly indices: Uint32Array;
  readonly normals?: Float32Array;
  readonly uv?: Float32Array;
}

export interface StudioPart {
  readonly id: string;
  readonly name: string;
  readonly geometry: PartGeometry;
  readonly position: Vec3;
  readonly rotation?: ObjectTransform['quaternion'];
  readonly scale?: number;
  readonly sourceId?: string;
  readonly sourceFaces?: Uint32Array;
  readonly projectionPositions?: Float32Array;
}

export interface StudioModel {
  readonly name: string;
  readonly parts: readonly StudioPart[];
  readonly uvIssue?: string;
}

export interface MaterialAssignment {
  readonly preset: string;
  readonly tint: string;
  readonly roughness: number;
  readonly wear: number;
  readonly seed: number;
  readonly size: number;
  readonly offset: Vec3;
  readonly rotation: ObjectTransform['quaternion'];
  readonly layout?: LayoutDimensions;
  readonly layoutPlane?: LayoutPlane;
  readonly detailStrength?: number;
  readonly detailFrequency?: number;
  readonly referenceImage?: Texture;
  readonly steelLayers?: SteelLayers;
  readonly decals?: readonly Decal[];
}

export const neutralProjection = { offset: [0, 0, 0], rotation: [0, 0, 0, 1] } as const;

// Family numbers identify the reusable substances in the GLSL evaluator.
const originalPresets: readonly Preset[] = [
  { id: 'enamel', name: 'Green enamel', color: '#4e8e74', family: 1, roughness: 0.36, size: 0.23, wear: 0.06 },
  { id: 'aged', name: 'Weathered enamel', color: '#57866e', family: 1, roughness: 0.47, size: 0.19, wear: 0.43 },
  { id: 'layered-steel', name: 'Layered painted steel', color: '#53876a', family: layeredSteelFamily, roughness: 0.39, size: 0.23, wear: 0.74, category: 'Metals' },
  { id: 'steel', name: 'Brushed steel', color: '#afbac3', family: 0, roughness: 0.3, size: 0.22, finish: 'brushed' },
  { id: 'copper', name: 'Brushed copper', color: '#c58c63', family: 0, roughness: 0.29, size: 0.19, finish: 'brushed' },
  { id: 'iron', name: 'Oxidized iron', color: '#995135', family: 2, roughness: 0.83, size: 0.22 },
  { id: 'oak', name: 'Natural oak', color: '#bc9060', family: 3, roughness: 0.59, size: 0.26 },
  { id: 'rubber', name: 'Black rubber', color: '#3a4247', family: 4, roughness: 0.81, size: 0.08 },
  { id: 'stone', name: 'Cast concrete', color: '#a5a194', family: 5, roughness: 0.84, size: 0.24 },
  { id: 'marble', name: 'White veined marble', color: '#d9d8d0', family: 6, roughness: 0.29, size: 0.42 },
  { id: 'onyx', name: 'Honey onyx', color: '#d1a463', family: 6, variant: 1, roughness: 0.32, size: 0.31 },
  { id: 'agate', name: 'Banded agate', color: '#708eab', family: 6, variant: 2, roughness: 0.24, size: 0.34 },
  { id: 'granite', name: 'Pink granite', color: '#c39686', family: 7, roughness: 0.55, size: 0.105 },
  { id: 'plywood', name: 'Birch plywood', color: '#d0a373', family: 8, roughness: 0.65, size: 0.17 },
  { id: 'damascus', name: 'Etched Damascus steel', color: '#adb4bd', family: 9, roughness: 0.31, size: 0.24 },
  { id: 'pumice', name: 'Pumice', color: '#aaa89d', family: 10, roughness: 0.89, size: 0.13 },
  { id: 'foam', name: 'Expanded polystyrene', color: '#e6e6df', family: 10, variant: 1, roughness: 0.82, size: 0.098 },
  { id: 'sponge', name: 'Open-cell sponge', color: '#c99b36', family: 10, variant: 2, roughness: 0.88, size: 0.14 },
  { id: 'recycled', name: 'Recycled plastic', color: '#587a82', family: 11, roughness: 0.51, size: 0.13 },
  { id: 'steak', name: 'Marbled meat', color: '#9c322e', family: 12, roughness: 0.53, size: 0.22 },
  { id: 'salami', name: 'Salami', color: '#a84a38', family: 12, variant: 1, roughness: 0.69, size: 0.15 },
  { id: 'cheese', name: 'Swiss cheese', color: '#e6b950', family: 12, variant: 2, roughness: 0.62, size: 0.18 },
  { id: 'bread', name: 'Bread crumb', color: '#d1a575', family: 12, variant: 3, roughness: 0.91, size: 0.16 },
  { id: 'ceramic', name: 'Crackle-glazed ceramic', color: '#8cb4a3', family: 13, roughness: 0.23, size: 0.20, wear: 0.32 },
  { id: 'vitreous', name: 'Chipped vitreous enamel', color: '#396675', family: 13, variant: 1, roughness: 0.25, size: 0.25, wear: 0.46 },
  ...catalogPresets,
];

export const library: readonly Preset[] = [...originalPresets, ...buildFullCatalog(originalPresets)];
const presetsById = new Map(library.map(preset => [preset.id, preset]));

export function getPreset(id: string): Preset {
  const preset = presetsById.get(id);
  if (!preset) throw new Error(`Unknown material preset: ${id}`);
  return preset;
}

export function assignPreset(id: string, projection = neutralProjection as Pick<MaterialAssignment, 'offset' | 'rotation'>,
  seed = 0): MaterialAssignment {
  const preset = getPreset(id);
  const base = { ...projection, preset: id, seed, tint: preset.color, roughness: preset.roughness, size: preset.size, wear: preset.wear ?? 0,
    detailStrength: preset.profile?.strength, detailFrequency: preset.profile?.frequency };
  if (!preset.layout) return preset.family === layeredSteelFamily ? { ...base, steelLayers: defaultSteelLayers } : base;
  const { width, height, joint, depth, relief } = preset.layout;
  return { ...base, layout: { width, height, joint, depth, ...(relief === undefined ? {} : { relief }) } };
}

export const defaultMaterial: MaterialAssignment = { ...assignPreset('rubber'), tint: '#9ca1a7', roughness: 0.68 };
