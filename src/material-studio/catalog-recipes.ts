import { catalogEntries } from './catalog-entries.ts';
import { simpleBase } from './catalog-effects.ts';
import type { CatalogEffect } from './catalog-effects.ts';
import { layoutShape, layoutSurface, masonryDepth } from './catalog.ts';
import type { LayoutPreset, Preset } from './catalog.ts';

const categories = {
  MAS: 'Masonry', PAT: 'Tile and flooring', STO: 'Stone and concrete', WOD: 'Wood and engineered wood',
  MET: 'Metals and coatings', POL: 'Polymers and rubber', GLS: 'Glass and ice', CER: 'Ceramics and enamel',
  FAB: 'Fabric, leather and paper', TER: 'Terrain and vegetation', ORG: 'Organic surfaces', FOD: 'Food and wax',
  LIQ: 'Liquids and weather', STY: 'Stylized and effects', B: 'Brick bonds',
} as const;

export type CatalogRow = readonly [
  code: `${keyof typeof categories}${number}`, name: string, base: string, effect?: CatalogEffect, color?: string,
  roughness?: number, size?: number, strength?: number, frequency?: number,
];

const templates: Record<string, LayoutPreset> = {};
function grid(id: string, shape: LayoutPreset['shape'], surface: LayoutPreset['surface'], width: number, height: number,
  joint: number, recess = joint * 0.42, bevel = joint * 0.30) {
  templates[id] = { shape, surface, width, height, joint, recess, bevel };
}
const s = layoutShape, m = layoutSurface;
grid('common-brick', s.common, m.clay, 0.25, 0.065, 0.010);
grid('garden-brick', s.garden, m.clay, 0.25, 0.065, 0.010);
grid('herringbone-brick', s.herringbone, m.clay, 0.23, 0.11, 0.010);
grid('basket-brick', s.basket, m.clay, 0.23, 0.11, 0.010);
grid('chevron-brick', s.chevron, m.clay, 0.25, 0.085, 0.008);
grid('soldier-brick', s.stack, m.clay, 0.065, 0.25, 0.010);
grid('header-brick', s.header, m.clay, 0.25, 0.065, 0.010);
grid('hand-brick', s.uneven, m.oldClay, 0.25, 0.076, 0.014, 0.008, 0.005);
grid('thin-brick', s.running, m.clay, 0.24, 0.043, 0.006);
grid('arch-brick', s.arch, m.clay, 0.11, 0.15, 0.009);
grid('ashlar', s.uneven, m.stone, 0.55, 0.28, 0.009);
grid('slate-course', s.uneven, m.stone, 0.27, 0.052, 0.004);
grid('dry-stone', s.irregular, m.stone, 0.27, 0.19, 0.003, 0.013, 0.007);
grid('cobble', s.irregular, m.stone, 0.15, 0.13, 0.016, 0.012, 0.007);
grid('stone-paver', s.running, m.stone, 0.24, 0.13, 0.008);
grid('interlock-paver', s.interlock, m.stone, 0.20, 0.12, 0.006);
grid('square-tile', s.stack, m.neutral, 0.20, 0.20, 0.005, 0.002, 0.002);
grid('decorated-tile', s.stack, m.decorated, 0.20, 0.20, 0.005, 0.002, 0.0015);
grid('slab-tile', s.stack, m.neutral, 0.54, 0.39, 0.003, 0.002, 0.0015);
grid('scallop-tile', s.scallop, m.glazed, 0.12, 0.095, 0.004);
grid('lantern-tile', s.lantern, m.glazed, 0.14, 0.14, 0.005);
grid('small-tile', s.stack, m.glazed, 0.034, 0.033, 0.002);
grid('chevron-parquet', s.chevron, m.wood, 0.36, 0.070, 0.002, 0.0015, 0.001);
grid('long-board', s.plank, m.wood, 0.62, 0.094, 0.002, 0.0013, 0.0014);
grid('deck-board', s.plank, m.wood, 0.91, 0.11, 0.006);
grid('stave-board', s.stack, m.wood, 0.09, 0.85, 0.004);
grid('large-panel', s.stack, m.neutral, 0.60, 0.41, 0.009);
grid('slat-panel', s.stack, m.wood, 0.53, 0.044, 0.006);
grid('metal-grid', s.stack, m.metal, 0.14, 0.08, 0.012);
grid('road-slab', s.stack, m.block, 1.40, 0.84, 0.012);
grid('cedar-shingle', s.running, m.wood, 0.14, 0.18, 0.004, 0.006, 0.002);
grid('slate-roof', s.running, m.stone, 0.21, 0.24, 0.004, 0.008, 0.002);
grid('shingle-roof', s.running, m.neutral, 0.28, 0.16, 0.003, 0.004, 0.002);

type SimpleFoundation = readonly [variant: number, transmission?: number, ior?: number, opacity?: number];
const foundations: Record<string, SimpleFoundation> = {
  'dark-mineral': [simpleBase.mineral], gravel: [simpleBase.gravel], 'clay-body': [simpleBase.clay],
  dirt: [simpleBase.dirt], snow: [simpleBase.snow], 'wood-chip': [simpleBase.timber], skin: [simpleBase.skin],
  velvet: [simpleBase.fiber], wicker: [simpleBase.fiber], 'dark-metal': [simpleBase.metal],
  glass: [simpleBase.optic, 0.96, 1.50], ice: [simpleBase.optic, 0.78, 1.31],
  quartz: [simpleBase.optic, 0.64, 1.54], jade: [simpleBase.optic, 0.24, 1.64],
  'clear-resin': [simpleBase.optic, 0.87, 1.49], 'clear-film': [simpleBase.optic, 0.79, 1.45],
  water: [simpleBase.liquid, 0.87, 1.333], gel: [simpleBase.liquid, 0.42, 1.38],
  fx: [simpleBase.effect],
};
const emitting = new Set<CatalogEffect>(['glow-cracks', 'magic-crystal', 'neon', 'hologram', 'shield', 'runes', 'magma', 'luminous', 'panel-lights']);
const cutouts = new Set<CatalogEffect>(['perforated', 'grate', 'chain', 'links', 'lace']);
const coated = new Set<CatalogEffect>(['glaze', 'metallic-flake', 'soap', 'fish-scales', 'alien-chitin']);

export function buildFullCatalog(existing: readonly Preset[]): readonly Preset[] {
  const originals = new Map(existing.map(preset => [preset.id, preset]));
  return catalogEntries.map(([code, name, base, effect, color, roughness, size, strength = 0.55, frequency = 1]) => {
    const category = categories[code.replace(/\d+$/, '') as keyof typeof categories];
    const original = originals.get(base);
    const baseLayout = templates[base] ?? original?.layout;
    const solid = code.startsWith('MAS') || /^B\d/.test(code);
    const layout = baseLayout && { ...baseLayout, depth: solid ? masonryDepth(baseLayout.surface) : undefined };
    const foundation = foundations[base];
    if (!original && !layout && !foundation) throw new Error(`Unknown catalog foundation ${base} for ${code}`);
    const opacity = effect === 'hologram' ? 0.35 : effect === 'shield' ? 0.51 : foundation?.[3] ?? 1;
    return {
      ...original, code, name, category, id: code.toLowerCase(), layout,
      family: original?.family ?? (layout ? 14 : 18), variant: original?.variant ?? foundation?.[0],
      color: color ?? original?.color ?? (base === 'glass' ? '#c0d2d3' : '#ad6450'),
      roughness: roughness ?? original?.roughness ?? (base === 'glass' ? 0.09 : 0.74),
      size: layout ? 1 : size ?? original?.size ?? 0.24,
      wear: original?.wear ?? (layout && effect ? strength * 0.42 : undefined),
      profile: {
        effect, strength, frequency, opacity, ior: foundation?.[2] ?? 1.5,
        transmission: foundation?.[1] ?? 0,
        emission: !!effect && emitting.has(effect),
        cutout: !!effect && cutouts.has(effect),
        clearcoat: !!effect && coated.has(effect),
        animated: effect === 'waves' || effect === 'rain' || effect === 'hologram' || effect === 'shield',
        mosaic: code === 'PAT09' || code === 'PAT10',
      },
    };
  });
}
