import { BufferGeometry, CanvasTexture, Color, Float32BufferAttribute, Group, Points, PointsMaterial } from 'three';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import { sampleCurve } from '../core/curves.ts';
import { edgeCurve } from '../core/graph.ts';
import type { ConstructionGraph, EntityRef, Handle, Id, MoveTarget, Vec3 } from '../core/model.ts';
import { add, sub } from '../core/vector.ts';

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
  const guides = new LineSegments2(new LineSegmentsGeometry(), new LineMaterial({
    linewidth: 1, color: handleColor, transparent: true, opacity: 0.7, depthTest: false, depthWrite: false,
  }));
  const handles = new Points(new BufferGeometry(), new PointsMaterial({
    size: 8, sizeAttenuation: false, vertexColors: true, depthTest: false, depthWrite: false,
  }));
  lines.renderOrder = 2;
  draftLine.renderOrder = 3;
  dots.renderOrder = 4;
  guides.renderOrder = 3;
  handles.renderOrder = 5;
  group.add(lines, draftLine, dots, guides, handles);
  for (const object of group.children) object.visible = false;

  function update(graph: ConstructionGraph, paint: FrameworkPaint) {
    const { moving } = paint;
    const shift = moving?.target.kind === 'vertices' ? sub(moving.position, moving.target.pivot) : undefined;
    const positionOf = (id: Id) => {
      if (moving?.target.kind === 'vertex' && moving.target.id === id) return moving.position;
      const position = graph.vertices.get(id)!.position;
      return shift && moving?.target.kind === 'vertices' && moving.target.ids.has(id) ? add(position, shift) : position;
    };
    const boundaryColor = new Color(paint.contourColor);
    const colorOf = (kind: EntityRef['kind'], id: Id, normal: Color) => {
      if (kind === 'edge' && paint.contour.has(id)) return boundaryColor;
      if (paint.selection.has(id)) return selectedColor;
      if (paint.hover?.kind === kind && paint.hover.id === id) return hoverColor;
      return normal;
    };

    const linePositions: number[] = [];
    const lineColors: number[] = [];
    let handlePositions: Vec3[] = [];
    let guidePositions: number[] = [];
    for (const edge of graph.edges.values()) {
      if (paint.hiddenEdges.has(edge.id)) continue;
      let points = edgeCurve(graph, edge, positionOf);
      if (points.length === 4) {
        if (moving?.target.kind === 'handle' && moving.target.id === edge.id) {
          points = [points[0], moving.target.handle === 'start' ? moving.position : points[1], moving.target.handle === 'end' ? moving.position : points[2], points[3]];
        }
        if (paint.selection.size === 1 && paint.selection.has(edge.id)) {
          handlePositions = [points[1], points[2]];
          guidePositions = [...points[0], ...points[1], ...points[3], ...points[2]];
        }
      }
      const samples = sampleCurve(points);
      for (const component of polylinePositions(samples)) linePositions.push(component);
      const { r, g, b } = colorOf('edge', edge.id, edgeColor);
      for (let i = 1; i < samples.length; i++) lineColors.push(r, g, b, r, g, b);
    }
    lines.visible = linePositions.length > 0;
    if (lines.visible) {
      lines.geometry.dispose();
      lines.geometry = new LineSegmentsGeometry().setPositions(linePositions).setColors(lineColors);
    }

    setLinePositions(draftLine, polylinePositions(paint.draftPath));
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

    const dotPositions: number[] = [];
    const dotColors: number[] = [];
    for (const vertex of graph.vertices.values()) {
      dotPositions.push(...positionOf(vertex.id));
      const { r, g, b } = colorOf('vertex', vertex.id, paint.snapIds.has(vertex.id) ? snapColor : vertexColor);
      dotColors.push(r, g, b);
    }
    for (const point of paint.draftPoints) {
      dotPositions.push(...point);
      dotColors.push(snapColor.r, snapColor.g, snapColor.b);
    }
    dots.visible = dotPositions.length > 0;
    if (dots.visible) {
      dots.geometry.dispose();
      dots.geometry = new BufferGeometry()
        .setAttribute('position', new Float32BufferAttribute(dotPositions, 3))
        .setAttribute('color', new Float32BufferAttribute(dotColors, 3));
    }
  }

  return { group, update };
}
