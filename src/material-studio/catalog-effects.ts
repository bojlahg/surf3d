// Each detail group compiles independently and shares the same sample contract.
const groups = {
  substance: ['aggregate', 'bark', 'bloom', 'chalk', 'crystal', 'facets', 'fracture', 'grit', 'hammered', 'layers', 'metallic-flake',
    'nodes', 'ore', 'pebbles', 'pits', 'pores', 'relief', 'rings', 'salt', 'speckle', 'splinters', 'strata', 'timber', 'trowel', 'veins'],
  structure: ['braid', 'chain', 'fasteners', 'feather', 'fibers', 'flutes', 'footprint', 'grate', 'hair', 'knit', 'lace', 'lathe',
    'links', 'ornament', 'perforated', 'pile', 'rebar', 'rope', 'ruts', 'scales', 'scutes', 'shells', 'tread', 'weld'],
  weather: ['bubbles', 'chips', 'cracks', 'drips', 'droplets', 'folds', 'freckles', 'frost', 'glaze', 'grime', 'interference',
    'mold', 'mortar', 'moss', 'peeling', 'plaster', 'puddle', 'rain', 'repair', 'scar', 'scorch', 'scratches', 'soap', 'splat',
    'streak', 'verdigris', 'wet', 'wrinkles'],
  organic: ['grass', 'juiced', 'leaf', 'leaves', 'litter', 'luminous', 'melon', 'mycelium', 'stripes', 'swirls'],
  graphic: ['camo', 'fingerprint', 'graffiti', 'impact', 'label', 'lane', 'markings', 'paint', 'pixels', 'stencil',
    'text', 'toon', 'voxels', 'watercolor'],
  special: ['caustics', 'glow-cracks', 'hologram', 'lava', 'magma', 'neon', 'panel-lights', 'runes', 'shield', 'stained', 'waves'],
} as const;

export type CatalogEffect = typeof groups[keyof typeof groups][number];
const orderedGroups = Object.values(groups);
const effects = new Map<CatalogEffect, { readonly group: number; readonly index: number }>(
  orderedGroups.flatMap((names, group) => names.map((name, index) => [name, { group: group + 1, index: index + 1 }] as const)),
);

export function effectCode(effect: CatalogEffect) {
  return effects.get(effect)!;
}

export function effectIndex(effect: CatalogEffect) {
  return effectCode(effect).index;
}

export const simpleBase = {
  mineral: 0, gravel: 1, clay: 2, dirt: 3, snow: 4, timber: 5, skin: 6, fiber: 7, metal: 8,
  optic: 9, liquid: 10, decal: 11, effect: 12,
} as const;

export interface CatalogProfile {
  readonly effect?: CatalogEffect;
  readonly strength: number;
  readonly frequency: number;
  readonly transmission: number;
  readonly ior: number;
  readonly opacity: number;
  readonly emission: boolean;
  readonly cutout: boolean;
  readonly animated: boolean;
  readonly projector: boolean;
  readonly mosaic: boolean;
  readonly clearcoat: boolean;
}
