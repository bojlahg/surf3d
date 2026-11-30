import { GridHelper } from 'three';
import type { Workplane } from '../tools/plane-snap';

export const planeLabels: Record<Workplane, string> = {
  XY: 'XY · Z=0.00 m',
  XZ: 'XZ · Y=0.00 m',
  YZ: 'YZ · X=0.00 m',
};

export function createWorkplaneGrid() {
  const grid = new GridHelper(20, 20, 0x89a7bf, 0x465566);

  function setPlane(plane: Workplane) {
    grid.rotation.set(plane === 'XY' ? Math.PI / 2 : 0, 0, plane === 'YZ' ? Math.PI / 2 : 0);
  }

  return { grid, setPlane };
}
