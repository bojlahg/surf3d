import { BufferGeometry, CanvasTexture, Color, Float32BufferAttribute, Group, Points, PointsMaterial } from 'three';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import { sampleCurve } from '../core/curves.ts';
import { edgeCurve, sampledEdge } from '../core/graph.ts';
import type { ConstructionGraph, Edge, EntityRef, Handle, Id, MoveTarget, Vec3 } from '../core/model.ts';
import { add, sub } from '../core/vector.ts';
import { objectTransformFunctions } from '../core/objects.ts';
import type { ObjectMotion } from '../core/objects.ts';

export interface FrameworkPaint {
  selection: ReadonlyMap<Id, EntityRef>;
  hover: EntityRef | null;
  snapIds: ReadonlySet<Id>;
  draftPoints: readonly Vec3[];
  draftPath: readonly Vec3[];
  activeHandle: Handle | null;
  moving: { target: MoveTarget; position: Vec3 } | null;
  contour: ReadonlySet<Id>;
  contourColor: number;
  hiddenEdges: ReadonlySet<Id>;
  visibilityRevision: number;
  objectMotion: ObjectMotion | null;
}

const edgeColor = new Color(0x96a9b9);
const vertexColor = new Color(0xe5edf2);
const hoverColor = new Color(0xffffff);
const selectedColor = new Color(0xffbd70);
const snapColor = new Color(0x73d6c2);
const handleColor = new Color(0x82bafa);

function setLinePositions(line: LineSegments2, positions: number[]) {
  line.visible = positions.length > 0;
  if (line.visible) {
    line.geometry.dispose();
    line.geometry = new LineSegmentsGeometry().setPositions(positions);
  }
}

function polylinePositions(points: readonly Vec3[]): number[] {
  const vertices: number[] = [];
  for (let i = 1; i < points.length; i++) vertices.push(...points[i - 1], ...points[i]);
  return vertices;
}

function markerTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 32;
  const context = canvas.getContext('2d')!;
  context.fillStyle = '#28404e';
  context.beginPath();
  context.arc(16, 16, 15, 0, 2 * Math.PI);
  context.fill();
  context.fillStyle = '#fff';
  context.beginPath();
  context.arc(16, 16, 11, 0, 2 * Math.PI);
  context.fill();
  return new CanvasTexture(canvas);
}

export function createWire() {
  const group = new Group();
  const lines = new LineSegments2(new LineSegmentsGeometry(), new LineMaterial({
    linewidth: 2, vertexColors: true, depthTest: false, depthWrite: false,
  }));
  const draftLine = new LineSegments2(new LineSegmentsGeometry(), new LineMaterial({
    linewidth: 2, color: snapColor, depthTest: false, depthWrite: false,
  }));
  const dots = new Points(new BufferGeometry(), new PointsMaterial({
    size: 6, sizeAttenuation: false, vertexColors: true, map: markerTexture(),
    transparent: true, alphaTest: 0.3, depthTest: false, depthWrite: false,
  }));
  const draftDots = new Points(new BufferGeometry(), dots.material.clone());
  draftDots.material.vertexColors = false;
  draftDots.material.color.copy(snapColor);
  const guides = new LineSegments2(new LineSegmentsGeometry(), new LineMaterial({
    linewidth: 1, color: handleColor, transparent: true, opacity: 0.7, depthTest: false, depthWrite: false,
  }));
  const handles = new Points(new BufferGeometry(), new PointsMaterial({
    size: 8, sizeAttenuation: false, vertexColors: true, depthTest: false, depthWrite: false,
  }));
  lines.renderOrder = 2;
  draftLine.renderOrder = 3;
  dots.renderOrder = 4;
  draftDots.renderOrder = 4;
  guides.renderOrder = 3;
  handles.renderOrder = 5;
  group.add(lines, draftLine, dots, draftDots, guides, handles);
  for (const object of group.children) object.visible = false;
  let lastGeometry: { graph: ConstructionGraph; visibility: number } | undefined;
  let lastMove: FrameworkPaint['moving'] = null;
  let lastObjectMotion: ObjectMotion | null = null;
  const edgeRanges = new Map<Id, { start: number; end: number }>();
  const vertexIndices = new Map<Id, number>();
  let highlights = new Map<Id, Color>();

  function update(graph: ConstructionGraph, paint: FrameworkPaint) {
    const { moving, objectMotion } = paint;
    const objectPoint = objectMotion && objectTransformFunctions(objectMotion.target.pivot, objectMotion.transform).point;
    const shift = moving?.target.kind === 'vertices' ? sub(moving.position, moving.target.pivot) : undefined;
    const positionOf = (id: Id) => {
      if (moving?.target.kind === 'vertex' && moving.target.id === id) return moving.position;
      const position = graph.vertices.get(id)!.position;
      if (objectPoint && objectMotion?.target.vertices.has(id)) return objectPoint(position);
      return shift && moving?.target.kind === 'vertices' && moving.target.ids.has(id) ? add(position, shift) : position;
    };
    const boundaryColor = new Color(paint.contourColor);
    function controlPoints(edge: Edge) {
      let points = edgeCurve(graph, edge, positionOf);
      if (points.length === 4 && moving?.target.kind === 'handle' && moving.target.id === edge.id) {
        points = [points[0], moving.target.handle === 'start' ? moving.position : points[1], moving.target.handle === 'end' ? moving.position : points[2], points[3]];
      }
      return points;
    }
    if (lastGeometry?.graph !== graph || lastGeometry.visibility !== paint.visibilityRevision) {
      edgeRanges.clear();
      vertexIndices.clear();
      const positions: number[] = [];
      const colors: number[] = [];
      for (const edge of graph.edges.values()) {
        if (paint.hiddenEdges.has(edge.id)) continue;
        const samples = sampledEdge(graph, edge);
        const start = positions.length / 6;
        for (let i = 1; i < samples.length; i++) {
          positions.push(...samples[i - 1], ...samples[i]);
          colors.push(edgeColor.r, edgeColor.g, edgeColor.b, edgeColor.r, edgeColor.g, edgeColor.b);
        }
        edgeRanges.set(edge.id, { start, end: positions.length / 6 });
      }
      lines.visible = positions.length > 0;
      lines.geometry.dispose();
      lines.geometry = new LineSegmentsGeometry();
      if (lines.visible) lines.geometry.setPositions(positions).setColors(colors);
      const points: number[] = [], dotColors: number[] = [];
      for (const vertex of graph.vertices.values()) {
        vertexIndices.set(vertex.id, points.length / 3);
        points.push(...vertex.position);
        dotColors.push(vertexColor.r, vertexColor.g, vertexColor.b);
      }
      dots.geometry.dispose();
      dots.geometry = new BufferGeometry().setAttribute('position', new Float32BufferAttribute(points, 3))
        .setAttribute('color', new Float32BufferAttribute(dotColors, 3));
      dots.visible = points.length > 0;
      lines.frustumCulled = dots.frustumCulled = true;
      lastGeometry = { graph, visibility: paint.visibilityRevision };
      lastMove = null;
      lastObjectMotion = null;
      highlights.clear();
    }

    if (lastMove !== moving || lastObjectMotion !== objectMotion) {
      const vertices = new Set<Id>(), handles = new Set<Id>();
      for (const sample of [lastMove, moving]) {
        const target = sample?.target;
        if (target?.kind === 'vertex') vertices.add(target.id);
        if (target?.kind === 'vertices') for (const id of target.ids) vertices.add(id);
        if (target?.kind === 'handle') handles.add(target.id);
      }
      for (const motion of [lastObjectMotion, objectMotion]) {
        if (motion) for (const id of motion.target.vertices) vertices.add(id);
      }
      const start = lines.geometry.getAttribute('instanceStart'), end = lines.geometry.getAttribute('instanceEnd');
      let edgeChanged = false;
      for (const [id, edge] of graph.edges) {
        if (!handles.has(id) && !vertices.has(edge.startVertexId) && !vertices.has(edge.endVertexId)) continue;
        const range = edgeRanges.get(id);
        if (!range) continue;
        const samples = objectPoint && objectMotion?.target.edges.has(id) ? sampledEdge(graph, edge).map(objectPoint) :
          moving ? sampleCurve(controlPoints(edge)) : sampledEdge(graph, edge);
        for (let i = 1; i < samples.length; i++) {
          start.setXYZ(range.start + i - 1, ...samples[i - 1]);
          end.setXYZ(range.start + i - 1, ...samples[i]);
        }
        edgeChanged = true;
      }
      if (edgeChanged) start.needsUpdate = true;
      const position = dots.geometry.getAttribute('position');
      for (const id of vertices) {
        const index = vertexIndices.get(id);
        if (index !== undefined) position.setXYZ(index, ...positionOf(id));
      }
      if (vertices.size) position.needsUpdate = true;
      // Original bounds are valid again after the affected ranges are restored.
      lines.frustumCulled = !moving && !objectMotion;
      dots.frustumCulled = !moving && !objectMotion;
      lastMove = moving;
      lastObjectMotion = objectMotion;
    }

    const nextColors = new Map<Id, Color>();
    for (const id of paint.snapIds) nextColors.set(id, snapColor);
    if (paint.hover) nextColors.set(paint.hover.id, hoverColor);
    for (const { id, kind } of paint.selection.values()) {
      nextColors.set(id, selectedColor);
      if (kind === 'surface') {
        for (const { edgeId } of graph.surfaces.get(id)?.boundary ?? []) nextColors.set(edgeId, selectedColor);
      }
    }
    for (const id of paint.contour) nextColors.set(id, boundaryColor);
    const startColor = lines.geometry.getAttribute('instanceColorStart');
    const endColor = lines.geometry.getAttribute('instanceColorEnd');
    const dotColor = dots.geometry.getAttribute('color');
    for (const id of new Set([...highlights.keys(), ...nextColors.keys()])) {
      const color = nextColors.get(id);
      const previous = highlights.get(id);
      if (previous && color?.equals(previous)) continue;
      const range = edgeRanges.get(id), index = vertexIndices.get(id);
      if (range) {
        const { r, g, b } = color ?? edgeColor;
        for (let i = range.start; i < range.end; i++) {
          startColor.setXYZ(i, r, g, b);
          endColor.setXYZ(i, r, g, b);
        }
        startColor.needsUpdate = true;
      }
      if (index !== undefined) {
        const { r, g, b } = color ?? vertexColor;
        dotColor.setXYZ(index, r, g, b);
        dotColor.needsUpdate = true;
      }
    }
    highlights = nextColors;

    setLinePositions(draftLine, polylinePositions(paint.draftPath));
    const singleEdge = paint.selection.size === 1 ? graph.edges.get(paint.selection.keys().next().value!) : undefined;
    const points = singleEdge && !paint.hiddenEdges.has(singleEdge.id) ? controlPoints(singleEdge) : undefined;
    const handlePositions = points?.length === 4 ? [points[1], points[2]] : [];
    const guidePositions = points?.length === 4 ? [...points[0], ...points[1], ...points[3], ...points[2]] : [];
    setLinePositions(guides, guidePositions);
    handles.visible = handlePositions.length > 0;
    if (handles.visible) {
      const startColor = paint.activeHandle === 'start' ? selectedColor : handleColor;
      const endColor = paint.activeHandle === 'end' ? selectedColor : handleColor;
      handles.geometry.dispose();
      handles.geometry = new BufferGeometry()
        .setAttribute('position', new Float32BufferAttribute(handlePositions.flat(), 3))
        .setAttribute('color', new Float32BufferAttribute([...startColor.toArray(), ...endColor.toArray()], 3));
    }

    draftDots.visible = paint.draftPoints.length > 0;
    if (draftDots.visible) {
      draftDots.geometry.dispose();
      draftDots.geometry = new BufferGeometry().setAttribute('position', new Float32BufferAttribute(paint.draftPoints.flat(), 3));
    }
  }

  return { group, update };
}
