import type { Vec3 } from '../core/model.ts';
import type { Workplane } from '../tools/plane-snap.ts';

export type View = 'top' | 'bottom' | 'left' | 'right' | 'front' | 'back' | 'perspective' | 'ortho';

interface ViewInfo {
  label: string;
  opposite: View;
  position: Vec3;
  up: Vec3;
  plane: Workplane | null;
}

export const views: Record<View, ViewInfo> = {
  top: { label: 'Top', opposite: 'bottom', position: [0, 8, 0], up: [0, 0, -1], plane: 'XZ' },
  bottom: { label: 'Bottom', opposite: 'top', position: [0, -8, 0], up: [0, 0, 1], plane: 'XZ' },
  left: { label: 'Left', opposite: 'right', position: [-8, 0, 0], up: [0, 1, 0], plane: 'YZ' },
  right: { label: 'Right', opposite: 'left', position: [8, 0, 0], up: [0, 1, 0], plane: 'YZ' },
  front: { label: 'Front', opposite: 'back', position: [0, 0, 8], up: [0, 1, 0], plane: 'XY' },
  back: { label: 'Back', opposite: 'front', position: [0, 0, -8], up: [0, 1, 0], plane: 'XY' },
  perspective: { label: 'Perspective', opposite: 'ortho', position: [5, 3.6, 6], up: [0, 1, 0], plane: null },
  ortho: { label: 'Ortho', opposite: 'perspective', position: [5, 3.6, 6], up: [0, 1, 0], plane: null },
};
