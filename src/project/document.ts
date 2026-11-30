import { distance, edgePositions, validateGraph, vertexPosition } from '../core/graph.ts';
import type { ConstructionGraph, Edge, Endpoint, EntityRef, Handle, Id, Vec3, Vertex } from '../core/model.ts';

export type Command =
  | { type: 'add-vertex'; position: Vec3 }
  | { type: 'move-vertex'; id: Id; position: Vec3 }
  | { type: 'add-edge'; start: Endpoint; end: Endpoint; controls?: readonly [Vec3, Vec3] }
  | { type: 'edit-bezier-handle'; id: Id; handle: Handle; position: Vec3 }
  | { type: 'set-edge-length'; id: Id; length: number }
  | { type: 'merge-vertices'; sourceId: Id; targetId: Id }
  | { type: 'delete'; entity: EntityRef };

interface DraftGraph {
  vertices: Map<Id, Vertex>;
  edges: Map<Id, Edge>;
  nextVertex: number;
  nextEdge: number;
}

function addVertex(draft: DraftGraph, position: Vec3): Id {
  const id = `v${draft.nextVertex++}`;
  draft.vertices.set(id, { id, position: [...position] });
  return id;
}

function resolveEndpoint(draft: DraftGraph, endpoint: Endpoint): Id {
  if (endpoint.kind === 'point') return addVertex(draft, endpoint.position);
  vertexPosition(draft, endpoint.id);
  return endpoint.id;
}

function controlOffset(draft: DraftGraph, id: Id, position: Vec3): Vec3 {
  const base = vertexPosition(draft, id);
  return [position[0] - base[0], position[1] - base[1], position[2] - base[2]];
}

function edit(draft: DraftGraph, command: Command): EntityRef | null {
  switch (command.type) {
    case 'add-vertex':
      return { kind: 'vertex', id: addVertex(draft, command.position) };
    case 'move-vertex': {
      vertexPosition(draft, command.id);
      draft.vertices.set(command.id, { id: command.id, position: [...command.position] });
      return { kind: 'vertex', id: command.id };
    }
    case 'add-edge': {
      const startVertexId = resolveEndpoint(draft, command.start);
      const endVertexId = resolveEndpoint(draft, command.end);
      const id = `e${draft.nextEdge++}`;
      const endpoints = { id, startVertexId, endVertexId };
      const edge: Edge = command.controls ? {
        ...endpoints,
        curve: 'cubicBezier',
        controlFromStart: controlOffset(draft, startVertexId, command.controls[0]),
        controlFromEnd: controlOffset(draft, endVertexId, command.controls[1]),
      } : { ...endpoints, curve: 'line' };
      draft.edges.set(id, edge);
      return { kind: 'edge', id };
    }
    case 'edit-bezier-handle': {
      const edge = draft.edges.get(command.id);
      if (edge?.curve !== 'cubicBezier') throw new Error('Select a Bézier edge to edit its handles.');
      const vertex = command.handle === 'start' ? edge.startVertexId : edge.endVertexId;
      const key = command.handle === 'start' ? 'controlFromStart' : 'controlFromEnd';
      draft.edges.set(edge.id, { ...edge, [key]: controlOffset(draft, vertex, command.position) });
      return { kind: 'edge', id: edge.id };
    }
    case 'set-edge-length': {
      const edge = draft.edges.get(command.id);
      if (!edge) throw new Error('The edge no longer exists.');
      if (edge.curve !== 'line') throw new Error('Only straight edges can be set to an exact length.');
      if (!Number.isFinite(command.length) || command.length <= 0) throw new Error('Enter a positive edge length.');
      const [start, end] = edgePositions(draft, edge);
      const factor = command.length / distance(start, end);
      const position: Vec3 = [
        start[0] + (end[0] - start[0]) * factor,
        start[1] + (end[1] - start[1]) * factor,
        start[2] + (end[2] - start[2]) * factor,
      ];
      draft.vertices.set(edge.endVertexId, { id: edge.endVertexId, position });
      return { kind: 'edge', id: edge.id };
    }
    case 'merge-vertices': {
      if (command.sourceId === command.targetId) throw new Error('Select two distinct vertices to merge.');
      vertexPosition(draft, command.sourceId);
      vertexPosition(draft, command.targetId);
      for (const edge of draft.edges.values()) {
        if (edge.startVertexId === command.sourceId || edge.endVertexId === command.sourceId) {
          draft.edges.set(edge.id, {
            ...edge,
            startVertexId: edge.startVertexId === command.sourceId ? command.targetId : edge.startVertexId,
            endVertexId: edge.endVertexId === command.sourceId ? command.targetId : edge.endVertexId,
          });
        }
      }
      draft.vertices.delete(command.sourceId);
      return { kind: 'vertex', id: command.targetId };
    }
    case 'delete': {
      const { kind, id } = command.entity;
      if (kind === 'edge') {
        if (!draft.edges.delete(id)) throw new Error('The edge no longer exists.');
      } else {
        if (!draft.vertices.delete(id)) throw new Error('The vertex no longer exists.');
        for (const edge of draft.edges.values()) {
          if (edge.startVertexId === id || edge.endVertexId === id) draft.edges.delete(edge.id);
        }
      }
      return null;
    }
  }
}

export function createDocument() {
  let graph: ConstructionGraph = { vertices: new Map(), edges: new Map() };
  let nextVertex = 1;
  let nextEdge = 1;
  const past: ConstructionGraph[] = [];
  const future: ConstructionGraph[] = [];

  return {
    get graph() { return graph; },
    get canUndo() { return past.length > 0; },
    get canRedo() { return future.length > 0; },
    dispatch(command: Command) {
      const draft: DraftGraph = { vertices: new Map(graph.vertices), edges: new Map(graph.edges), nextVertex, nextEdge };
      const selection = edit(draft, command);
      validateGraph(draft);

      past.push(graph);
      future.length = 0;
      graph = { vertices: draft.vertices, edges: draft.edges };
      nextVertex = draft.nextVertex;
      nextEdge = draft.nextEdge;
      return selection;
    },
    undo() {
      const previous = past.pop();
      if (!previous) return false;
      future.push(graph);
      graph = previous;
      return true;
    },
    redo() {
      const next = future.pop();
      if (!next) return false;
      past.push(graph);
      graph = next;
      return true;
    },
  };
}
