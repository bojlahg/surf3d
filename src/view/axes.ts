import { AxesHelper, Float32BufferAttribute, Group, LineDashedMaterial, LineSegments } from 'three';

export function createWorldAxes(length: number) {
  const positive = new AxesHelper(length).setColors(0xf98992, 0x99d9a0, 0x8ebffc);
  const material = Array.isArray(positive.material) ? positive.material[0] : positive.material;
  material.depthTest = false;
  material.depthWrite = false;
  positive.renderOrder = 1;

  const negativeGeometry = positive.geometry.clone().scale(-1, -1, -1);
  // Give each axis the same dash phase at the origin.
  negativeGeometry.setAttribute('lineDistance', new Float32BufferAttribute([0, length, 0, length, 0, length], 1));
  const negative = new LineSegments(negativeGeometry, new LineDashedMaterial({
    dashSize: 0.1, gapSize: 0.075, vertexColors: true, toneMapped: false, depthTest: false, depthWrite: false,
  }));
  negative.renderOrder = 1;

  return new Group().add(positive, negative);
}
