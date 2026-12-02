import type { CatalogProfile } from './catalog-effects.ts';

export const layoutShape = {
  running: 0, stack: 1, english: 2, flemish: 3, hex: 4, herringbone: 5, basket: 6,
  irregular: 7, roof: 8, penny: 9, plank: 10, checker: 11,
  common: 12, garden: 13, chevron: 14, header: 15, uneven: 16, scallop: 17, lantern: 18, interlock: 19, arch: 20,
} as const;

export const layoutSurface = {
  clay: 0, oldClay: 1, clinker: 2, block: 3, glazed: 4, wood: 5, stone: 6,
  roof: 7, marble: 8, terracotta: 9, checker: 10, mosaic: 11, neutral: 12, metal: 13, rubble: 14, decorated: 15,
} as const;

export const layoutPlane = { xy: 0, xz: 1, zy: 2 } as const;
export type LayoutPlane = keyof typeof layoutPlane;

export const finishVariant = { powder: 0, abs: 1, paintedWood: 2, anodized: 3, rubberStuds: 4, paintLayers: 5, panel: 6 } as const;
export const groundVariant = { asphalt: 0, wetAsphalt: 1, plaster: 2, sand: 3, mossyRock: 4, terrazzo: 5, crackedClay: 6 } as const;
export const textileVariant = { plain: 0, denim: 1, leather: 2, carbon: 3, paper: 4 } as const;

type Value<T> = T[keyof T];

export interface LayoutDimensions {
  readonly width: number;
  readonly height: number;
  readonly joint: number;
  readonly depth?: number;
  readonly relief?: number;
}

export interface LayoutPreset extends LayoutDimensions {
  readonly shape: Value<typeof layoutShape>;
  readonly surface: Value<typeof layoutSurface>;
  readonly recess: number;
  readonly bevel: number;
}

export function masonryDepth(surface: LayoutPreset['surface']) {
  if (surface === layoutSurface.block) return 0.19;
  if (surface === layoutSurface.stone || surface === layoutSurface.rubble) return 0.14;
  return 0.12;
}

export function resolveLayoutDepth(layout: LayoutPreset, depth = layout.depth): number {
  if (layout.surface === layoutSurface.rubble && !(depth && depth > 0)) return masonryDepth(layout.surface);
  return depth ?? 0;
}

export interface Preset {
  readonly id: string;
  readonly name: string;
  readonly color: string;
  readonly family: number;
  readonly roughness: number;
  readonly size: number;
  readonly wear?: number;
  readonly finish?: 'brushed';
  readonly variant?: number;
  readonly layout?: LayoutPreset;
  readonly code?: string;
  readonly category?: string;
  readonly profile?: CatalogProfile;
}

function pattern(
  preset: Omit<Preset, 'family' | 'size' | 'layout'>,
  shape: Value<typeof layoutShape>, surface: Value<typeof layoutSurface>,
  [width, height, joint, recess, bevel]: readonly [number, number, number, number, number],
  relief?: number,
): Preset {
  const depth = surface <= layoutSurface.block || surface === layoutSurface.stone || surface === layoutSurface.rubble
    ? masonryDepth(surface) : undefined;
  return { ...preset, family: 14, size: 1, layout: { shape, surface, width, height, joint, recess, bevel, depth, relief } };
}

const brick = [0.25, 0.065, 0.010, 0.004, 0.002] as const;
const tile = [0.20, 0.10, 0.004, 0.002, 0.003] as const;
const parquet = [0.40, 0.08, 0.002, 0.001, 0.0015] as const;

export const catalogPresets: readonly Preset[] = [
  { id: 'clean-steel', name: 'Clean steel', family: 0, color: '#bbc3ca', roughness: 0.27, size: 0.22 },
  { id: 'rusted-painted-steel', name: 'Painted, rusted steel', family: 1, variant: 1, color: '#517281', roughness: 0.38, size: 0.32, wear: 0.58 },
  { id: 'brushed-aluminum', name: 'Brushed aluminum', family: 0, color: '#cbd0d4', roughness: 0.26, size: 0.16, finish: 'brushed' },
  { id: 'powder-coat', name: 'Powder-coated metal', family: 15, variant: finishVariant.powder, color: '#40545e', roughness: 0.51, size: 0.16, wear: 0.08 },
  { id: 'matte-abs', name: 'Matte ABS plastic', family: 15, variant: finishVariant.abs, color: '#555e66', roughness: 0.65, size: 0.15 },
  { id: 'anodized-aluminum', name: 'Anodized aluminum', family: 15, variant: finishVariant.anodized, color: '#407a8b', roughness: 0.29, size: 0.21 },
  { id: 'stud-rubber', name: 'Studded rubber flooring', family: 15, variant: finishVariant.rubberStuds, color: '#555b59', roughness: 0.82, size: 0.075, wear: 0.25 },
  { id: 'pine', name: 'Knotty pine', family: 3, variant: 1, color: '#d8ad6b', roughness: 0.53, size: 0.23 },
  { id: 'varnished-oak', name: 'Varnished oak', family: 3, variant: 2, color: '#a97342', roughness: 0.24, size: 0.23 },
  { id: 'painted-wood', name: 'Worn painted wood', family: 15, variant: finishVariant.paintedWood, color: '#65837b', roughness: 0.48, size: 0.29, wear: 0.55 },
  { id: 'layered-paint', name: 'Worn multilayer paint', family: 15, variant: finishVariant.paintLayers, color: '#385c89', roughness: 0.38, size: 0.26, wear: 0.50 },
  { id: 'sci-fi-panel', name: 'Sci-fi access panel', family: 15, variant: finishVariant.panel, color: '#506572', roughness: 0.34, size: 0.48 },
  pattern({ id: 'brick-running', name: 'New red brick · Running', color: '#b95d42', roughness: 0.76 }, layoutShape.running, layoutSurface.clay, brick),
  pattern({ id: 'brick-aged', name: 'Old red brick · Running', color: '#a46953', roughness: 0.83, wear: 0.52 }, layoutShape.running, layoutSurface.oldClay, brick),
  pattern({ id: 'brick-stack', name: 'Red brick · Stack', color: '#b95d42', roughness: 0.76 }, layoutShape.stack, layoutSurface.clay, brick),
  pattern({ id: 'brick-english', name: 'Red brick · English', color: '#b95d42', roughness: 0.76 }, layoutShape.english, layoutSurface.clay, brick),
  pattern({ id: 'brick-clinker', name: 'Dark clinker brick · Flemish', color: '#6d4136', roughness: 0.43 }, layoutShape.flemish, layoutSurface.clinker, [0.23, 0.065, 0.007, 0.004, 0.002]),
  pattern({ id: 'concrete-block', name: 'White concrete block', color: '#cfccc2', roughness: 0.84, wear: 0.20 }, layoutShape.running, layoutSurface.block, [0.49, 0.19, 0.010, 0.005, 0.002]),
  pattern({ id: 'flagstone', name: 'Irregular flagstone', color: '#8e8a7a', roughness: 0.80, wear: 0.30 }, layoutShape.irregular, layoutSurface.stone, [0.34, 0.27, 0.017, 0.009, 0.010]),
  pattern({ id: 'dry-stack-relief', name: 'Dry-stack masonry · Raised stone', color: '#8b8070', roughness: 0.84 }, layoutShape.irregular, layoutSurface.rubble, [0.31, 0.22, 0.019, 0.023, 0.027], 0.048),
  pattern({ id: 'glazed-subway', name: 'Multishade glazed subway tile', color: '#a4bec0', roughness: 0.21 }, layoutShape.running, layoutSurface.glazed, tile),
  pattern({ id: 'glazed-hex', name: 'Glazed hexagonal tile', color: '#6e9b9d', roughness: 0.24 }, layoutShape.hex, layoutSurface.glazed, [0.16, 0.16, 0.004, 0.002, 0.002]),
  pattern({ id: 'penny-tile', name: 'Penny-round ceramic mosaic', color: '#6793a5', roughness: 0.25 }, layoutShape.penny, layoutSurface.glazed, [0.030, 0.030, 0.004, 0.002, 0.001]),
  pattern({ id: 'checkerboard-tile', name: 'Checkerboard floor', color: '#28343a', roughness: 0.37 }, layoutShape.checker, layoutSurface.checker, [0.21, 0.21, 0.004, 0.002, 0.003]),
  pattern({ id: 'stone-mosaic', name: 'Gradient stone mosaic', color: '#476d93', roughness: 0.46 }, layoutShape.stack, layoutSurface.mosaic, [0.025, 0.025, 0.003, 0.002, 0.001]),
  pattern({ id: 'marble-tile', name: 'White marble slabs', color: '#d7d9d6', roughness: 0.25 }, layoutShape.stack, layoutSurface.marble, [0.46, 0.40, 0.004, 0.002, 0.002]),
  pattern({ id: 'terracotta-tile', name: 'Unglazed terracotta tile', color: '#b3674b', roughness: 0.79, wear: 0.20 }, layoutShape.stack, layoutSurface.terracotta, [0.25, 0.25, 0.007, 0.004, 0.003]),
  pattern({ id: 'parquet-plank', name: 'Varnished straight parquet', color: '#be8958', roughness: 0.29 }, layoutShape.plank, layoutSurface.wood, parquet),
  pattern({ id: 'parquet-herringbone', name: 'Herringbone parquet', color: '#b88455', roughness: 0.29 }, layoutShape.herringbone, layoutSurface.wood, parquet),
  pattern({ id: 'parquet-basket', name: 'Basket-weave parquet', color: '#b88455', roughness: 0.29 }, layoutShape.basket, layoutSurface.wood, [0.24, 0.08, 0.002, 0.001, 0.0015]),
  pattern({ id: 'roof-terracotta', name: 'Overlapping clay roof tiles', color: '#a75c44', roughness: 0.78, wear: 0.28 }, layoutShape.roof, layoutSurface.roof, [0.22, 0.28, 0.005, 0.014, 0.005]),
  { id: 'worn-asphalt', name: 'Worn asphalt', family: 16, variant: groundVariant.asphalt, color: '#535559', roughness: 0.91, size: 0.44, wear: 0.38 },
  { id: 'wet-asphalt', name: 'Rain-soaked asphalt', family: 16, variant: groundVariant.wetAsphalt, color: '#56585b', roughness: 0.89, size: 0.48, wear: 0.35 },
  { id: 'lime-plaster', name: 'Troweled lime plaster', family: 16, variant: groundVariant.plaster, color: '#c9bfac', roughness: 0.82, size: 0.22, wear: 0.18 },
  { id: 'terrazzo', name: 'Polished terrazzo', family: 16, variant: groundVariant.terrazzo, color: '#c4b6a3', roughness: 0.26, size: 0.18 },
  { id: 'rippled-sand', name: 'Wind-rippled sand', family: 16, variant: groundVariant.sand, color: '#c1a47d', roughness: 0.92, size: 0.23 },
  { id: 'snowy-moss-rock', name: 'Snowy, mossy rock', family: 16, variant: groundVariant.mossyRock, color: '#72746e', roughness: 0.84, size: 0.30, wear: 0.45 },
  { id: 'cracked-clay', name: 'Cracked dry clay', family: 16, variant: groundVariant.crackedClay, color: '#a38061', roughness: 0.93, size: 0.26 },
  { id: 'plain-weave', name: 'Plain-weave fabric', family: 17, variant: textileVariant.plain, color: '#9a7155', roughness: 0.83, size: 0.055 },
  { id: 'denim', name: 'Indigo denim twill', family: 17, variant: textileVariant.denim, color: '#435c84', roughness: 0.78, size: 0.065 },
  { id: 'worn-leather', name: 'Worn grain leather', family: 17, variant: textileVariant.leather, color: '#946547', roughness: 0.52, size: 0.14, wear: 0.52 },
  { id: 'carbon-fiber', name: 'Carbon-fiber twill', family: 17, variant: textileVariant.carbon, color: '#4b5157', roughness: 0.26, size: 0.067 },
  { id: 'paper', name: 'Uncoated fibrous paper', family: 17, variant: textileVariant.paper, color: '#d1c7b1', roughness: 0.87, size: 0.10 },
];

export function presetCategory(preset: Preset): string {
  if (preset.category) return preset.category;
  if (preset.layout) {
    if (preset.layout.surface <= layoutSurface.block || preset.layout.surface === layoutSurface.stone || preset.layout.surface === layoutSurface.rubble) return 'Masonry';
    if (preset.layout.surface === layoutSurface.wood) return 'Wood and flooring';
    return preset.layout.surface === layoutSurface.roof ? 'Roofing' : 'Tile and mosaic';
  }
  if (preset.family === 15) {
    if (preset.variant === finishVariant.paintedWood) return 'Wood and flooring';
    if (preset.variant === finishVariant.abs || preset.variant === finishVariant.rubberStuds) return 'Polymers and rubber';
    return 'Metals and coatings';
  }
  if (preset.family === 16) return 'Stone and ground';
  if (preset.family === 17) return 'Fabric, leather and paper';
  if ([0, 1, 2, 9].includes(preset.family)) return 'Metals and coatings';
  if ([3, 8].includes(preset.family)) return 'Wood and flooring';
  if ([5, 6, 7, 10].includes(preset.family) && (!preset.variant || preset.family !== 10)) return 'Stone and ground';
  if (preset.family === 12) return 'Organics and food';
  if (preset.family === 13) return 'Ceramics and enamel';
  return 'Polymers and rubber';
}
