export type Id = string;
export type Vec3 = readonly [number, number, number];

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

export interface ConstructionGraph {
  readonly vertices: ReadonlyMap<Id, Vertex>;
  readonly edges: ReadonlyMap<Id, Edge>;
}

export interface EntityRef {
  kind: 'vertex' | 'edge';
  id: Id;
}

export type Endpoint = { kind: 'vertex'; id: Id } | { kind: 'point'; position: Vec3 };
export type MoveTarget = { kind: 'vertex'; id: Id } | { kind: 'handle'; id: Id; handle: Handle };
