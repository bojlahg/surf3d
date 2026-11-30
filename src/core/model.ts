export type Id = string;
export type Vec3 = readonly [number, number, number];

export interface Vertex {
  readonly id: Id;
  readonly position: Vec3;
}

export interface Edge {
  readonly id: Id;
  readonly startVertexId: Id;
  readonly endVertexId: Id;
  readonly curve: 'line';
}

export interface ConstructionGraph {
  readonly vertices: ReadonlyMap<Id, Vertex>;
  readonly edges: ReadonlyMap<Id, Edge>;
}

export interface EntityRef {
  kind: 'vertex' | 'edge';
  id: Id;
}

export type Endpoint = { kind: 'vertex'; id: Id } | { kind: 'point'; position: Vec3 };
