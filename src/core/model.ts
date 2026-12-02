export type Id = string;
export type Vec3 = readonly [number, number, number];
export type Vec2 = readonly [number, number];
export type Quad = readonly [number, number, number, number];
export type Unit = 'm' | 'cm' | 'mm';

export interface Vertex {
  readonly id: Id;
  readonly position: Vec3;
}

interface EdgeEndpoints {
  readonly id: Id;
  readonly startVertexId: Id;
  readonly endVertexId: Id;
}

export type Handle = 'start' | 'end';

export type Edge = EdgeEndpoints & (
  | { readonly curve: 'line' }
  | { readonly curve: 'cubicBezier'; readonly controlFromStart: Vec3; readonly controlFromEnd: Vec3 }
);

export type GuideT = 0 | 0.5 | 1;
export interface GuideSample { readonly t: GuideT; readonly offset: Vec3 }

export interface DirectedEdge {
  readonly edgeId: Id;
  readonly reversed: boolean;
  readonly surfaceGuide?: readonly GuideSample[];
}

export type SurfaceShape = 'flat' | 'guided' | 'convex' | 'concave';
export type SurfaceTopology = 'grid' | 'radial' | 'minimal';
export type Refinement = 0 | 1 | 2;
export interface UvPackingSettings {
  readonly resolution: number;
  readonly padding: number;
  readonly rotate: boolean;
  readonly method?: 'bounds' | 'polygons';
}
export type UvIslandEdit = ReadonlyMap<Id, readonly Vec2[]>;
export interface UvSettings {
  readonly layout?: 'relaxed' | 'patches' | 'joined';
  readonly sharpAngle?: number;
  readonly projection: 'planar' | 'cylindrical' | 'spherical';
  readonly axis: 'x' | 'y' | 'z';
  readonly seams: ReadonlySet<Id>;
  readonly packing?: UvPackingSettings;
  readonly edits?: readonly UvIslandEdit[];
}

export interface Surface {
  readonly id: Id;
  readonly boundary: readonly DirectedEdge[];
  readonly shape: SurfaceShape;
  readonly topology: SurfaceTopology;
  readonly bulge: number;
  readonly refinement: Refinement;
  // Boundary sample indices. Null records the three-quad triangular fallback.
  readonly minimalPartition?: readonly Quad[] | null;
  readonly normalFlipped: boolean;
}

export interface ConstructionGraph {
  readonly vertices: ReadonlyMap<Id, Vertex>;
  readonly edges: ReadonlyMap<Id, Edge>;
  readonly surfaces: ReadonlyMap<Id, Surface>;
  readonly objectNames?: ReadonlyMap<Id, string>;
  readonly objectGroups?: ReadonlySet<Id>;
  readonly objectParents?: ReadonlyMap<Id, Id>;
  readonly objectMaterials?: ReadonlyMap<Id, ObjectMaterial>;
  readonly instances?: ReadonlyMap<Id, ObjectInstance>;
  readonly uv?: UvSettings;
}

export interface BaseColorTexture {
  readonly name: string;
  readonly data: string;
}

export interface ObjectMaterial {
  readonly color?: string;
  readonly texture?: BaseColorTexture;
}

export interface ObjectTransform {
  readonly translation: Vec3;
  readonly quaternion: readonly [number, number, number, number];
  readonly scale: number;
}

export interface ObjectInstance {
  readonly source: Id;
  readonly transform: ObjectTransform;
}

export type ObjectTransformMode = 'translate' | 'rotate' | 'scale';

export interface EntityRef {
  kind: 'vertex' | 'edge' | 'surface';
  id: Id;
}

export type Endpoint = { kind: 'vertex'; id: Id } | { kind: 'point'; position: Vec3 };
export type MoveTarget = { kind: 'vertex'; id: Id } | { kind: 'vertices'; ids: ReadonlySet<Id>; pivot: Vec3 }
  | { kind: 'handle'; id: Id; handle: Handle }
  | { kind: 'guide'; id: Id; edgeId: Id; t: GuideT };
