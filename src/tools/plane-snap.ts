export type Workplane = 'XY' | 'XZ' | 'YZ';

interface ViewDirection {
  x: number;
  y: number;
  z: number;
}

const planeNormals = {
  XZ: 'y',
  XY: 'z',
  YZ: 'x',
} as const;

const planePriority = ['XZ', 'XY', 'YZ'] as const;
const switchMargin = 0.10;

export function chooseWorkplane(direction: ViewDirection, current?: Workplane): Workplane {
  const score = (plane: Workplane) => Math.abs(direction[planeNormals[plane]]);
  const best = planePriority.reduce((winner, plane) => score(plane) > score(winner) ? plane : winner);

  if (current && score(best) < score(current) + switchMargin) return current;
  return best;
}
