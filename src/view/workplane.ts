import { BufferGeometry, GridHelper, Group, LineBasicMaterial, LineDashedMaterial, LineSegments, Vector3 } from 'three';
import { workplaneAxis } from '../tools/plane-snap.ts';
import type { Workplane } from '../tools/plane-snap.ts';

const gridDivisions = 100;

export function createWorkplaneGrid() {
  const planeGroup = new Group();
  const grid = new GridHelper(gridDivisions, gridDivisions, 0x668b9d, 0x354752);
  const zeroCross = new LineSegments(
    new BufferGeometry().setFromPoints([
      new Vector3(-2, 0, 0), new Vector3(2, 0, 0), new Vector3(0, 0, -2), new Vector3(0, 0, 2),
    ]),
    new LineBasicMaterial({ color: 0x53606b }),
  );
  const offsetLine = new LineSegments(
    new BufferGeometry().setFromPoints([new Vector3(), new Vector3()]),
    new LineDashedMaterial({ color: 0xa5dcd0, dashSize: 0.075, gapSize: 0.05, depthTest: false }),
  );
  offsetLine.frustumCulled = false;
  offsetLine.renderOrder = 1;
  planeGroup.add(grid);

  const guides = new Group();
  guides.add(planeGroup, zeroCross, offsetLine);

  function update(plane: Workplane, offset: number, step: number, visible: boolean) {
    const axis = workplaneAxis[plane];
    planeGroup.rotation.set(plane === 'XY' ? Math.PI / 2 : 0, 0, plane === 'YZ' ? Math.PI / 2 : 0);
    planeGroup.position.set(0, 0, 0).setComponent(axis, offset);
    grid.scale.setScalar(step);
    grid.visible = visible;

    zeroCross.rotation.copy(planeGroup.rotation);
    zeroCross.visible = visible && offset !== 0;
    offsetLine.visible = offset !== 0;
    if (offsetLine.visible) {
      const points = offsetLine.geometry.attributes.position;
      points.setXYZ(1, planeGroup.position.x, planeGroup.position.y, planeGroup.position.z);
      points.needsUpdate = true;
      offsetLine.computeLineDistances();
    }
  }

  return { guides, update };
}
