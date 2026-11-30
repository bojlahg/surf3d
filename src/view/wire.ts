import { BufferGeometry, CanvasTexture, Color, Float32BufferAttribute, Group, Points, PointsMaterial } from 'three';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import type { ConstructionGraph, EntityRef, Id, Vec3 } from '../core/model.ts';

export interface FrameworkPaint {
  selection: EntityRef | null;
  hover: EntityRef | null;
  snapIds: ReadonlySet<Id>;
  draftPoints: readonly Vec3[];
  moving: { id: Id; position: Vec3 } | null;
}

const edgeColor = new Color(0x96a9b9);
const vertexColor = new Color(0xe5edf2);
const hoverColor = new Color(0xffffff);
const selectedColor = new Color(0xffbd70);
const snapColor = new Color(0x73d6c2);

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
    size: 11, sizeAttenuation: false, vertexColors: true, map: markerTexture(),
    transparent: true, alphaTest: 0.3, depthTest: false, depthWrite: false,
  }));
  lines.renderOrder = 2;
  draftLine.renderOrder = 3;
  dots.renderOrder = 4;
  group.add(lines, draftLine, dots);
  for (const object of group.children) object.visible = false;

  function update(graph: ConstructionGraph, paint: FrameworkPaint) {
    const positionOf = (id: Id) => paint.moving?.id === id ? paint.moving.position : graph.vertices.get(id)!.position;
    const colorOf = (kind: EntityRef['kind'], id: Id, normal: Color) => {
      if (paint.selection?.kind === kind && paint.selection.id === id) return selectedColor;
      if (paint.hover?.kind === kind && paint.hover.id === id) return hoverColor;
      return normal;
    };

    const linePositions: number[] = [];
    const lineColors: number[] = [];
    for (const edge of graph.edges.values()) {
      linePositions.push(...positionOf(edge.startVertexId), ...positionOf(edge.endVertexId));
      const { r, g, b } = colorOf('edge', edge.id, edgeColor);
      lineColors.push(r, g, b, r, g, b);
    }
    lines.visible = linePositions.length > 0;
    if (lines.visible) {
      lines.geometry.dispose();
      lines.geometry = new LineSegmentsGeometry().setPositions(linePositions).setColors(lineColors);
    }

    draftLine.visible = paint.draftPoints.length === 2;
    if (draftLine.visible) {
      draftLine.geometry.dispose();
      draftLine.geometry = new LineSegmentsGeometry().setPositions(paint.draftPoints.flat());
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
