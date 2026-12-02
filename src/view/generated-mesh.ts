import {
  BufferGeometry, Color, DirectionalLight, DoubleSide, Float32BufferAttribute, Group, HemisphereLight,
  LineBasicMaterial, LineSegments, Mesh, MeshBasicMaterial, Points, PointsMaterial,
} from 'three';
import type { EntityRef, Id, MoveTarget, Vec2, Vec3 } from '../core/model.ts';
import type { SurfaceGuideView, SurfaceMesh } from '../core/surfaces.ts';
import { createSurfaceBatches } from './surface-batches.ts';
import { createInstanceView } from './instances.ts';
import type { MaterialPaint } from './materials.ts';

export type DisplayMode = 'wire' | 'surface' | 'overlay' | 'uv' | 'studio';

export interface SurfacePaint {
  meshes: ReadonlyMap<Id, SurfaceMesh>;
  hidden: ReadonlySet<Id>;
  previewId: Id | null;
  mode: DisplayMode;
  uv?: ReadonlyMap<Id, readonly Vec2[]>;
  guides: ReadonlyArray<SurfaceGuideView & { surfaceId: Id; color: number }>;
  ribbons: ReadonlyArray<{ points: ReadonlyArray<readonly [Vec3, Vec3]>; color: number }>;
  activeGuide: Extract<MoveTarget, { kind: 'guide' }> | null;
}

export function createSurfaceView() {
  const group = new Group();
  const content = new Group();
  const patches = createSurfaceBatches();
  const instances = createInstanceView(patches.checker);
  const guides = new Group();
  const handles = new Points(new BufferGeometry(), new PointsMaterial({ size: 9, sizeAttenuation: false, vertexColors: true, depthTest: false, depthWrite: false }));
  const stems = new LineSegments(new BufferGeometry(), new LineBasicMaterial({ vertexColors: true, depthTest: false, depthWrite: false }));
  const ribbons = new Mesh(new BufferGeometry(), new MeshBasicMaterial({ side: DoubleSide, vertexColors: true, transparent: true, opacity: 0.22, depthWrite: false }));
  stems.renderOrder = 5;
  handles.renderOrder = 6;
  guides.add(ribbons, stems, handles);
  ribbons.renderOrder = 4;
  const keyLight = new DirectionalLight(0xffffff, 1.15);
  const ambient = new HemisphereLight(0xe1ecff, 0x8399ac, 1.15);
  keyLight.position.set(3, 6, 4);
  content.add(patches.group, instances.group, guides);
  group.add(content, keyLight, ambient);

  function update(paint: SurfacePaint, selection: ReadonlyMap<Id, EntityRef>, materialFor: (surface: Id) => MaterialPaint | undefined) {
    patches.update(paint.meshes, paint.hidden, paint.previewId, paint.mode, selection, paint.uv, materialFor);

    const pointColors: number[] = [];
    const lineColors: number[] = [];
    const pointPositions: number[] = [];
    const stemPositions: number[] = [];
    const color = new Color();
    const ribbonPositions: number[] = [];
    const ribbonColors: number[] = [];
    for (const ribbon of paint.ribbons) {
      color.setHex(ribbon.color);
      for (let i = 1; i < ribbon.points.length; i++) {
        const [a, b] = ribbon.points[i - 1];
        const [c, d] = ribbon.points[i];
        ribbonPositions.push(...a, ...c, ...d, ...a, ...d, ...b);
        for (let vertex = 0; vertex < 6; vertex++) ribbonColors.push(color.r, color.g, color.b);
      }
    }
    ribbons.geometry.dispose();
    ribbons.geometry = new BufferGeometry()
      .setAttribute('position', new Float32BufferAttribute(ribbonPositions, 3))
      .setAttribute('color', new Float32BufferAttribute(ribbonColors, 3));
    ribbons.visible = ribbonPositions.length > 0;
    for (const guide of paint.guides) {
      const active = paint.activeGuide;
      const selected = active?.id === guide.surfaceId && active.edgeId === guide.edgeId && active.t === guide.t;
      color.setHex(selected ? 0xffcf77 : guide.color);
      pointColors.push(color.r, color.g, color.b);
      lineColors.push(color.r, color.g, color.b, color.r, color.g, color.b);
      pointPositions.push(...guide.position);
      stemPositions.push(...guide.base, ...guide.position);
    }
    for (const [object, positions, colors] of [[handles, pointPositions, pointColors], [stems, stemPositions, lineColors]] as const) {
      object.geometry.dispose();
      object.geometry = new BufferGeometry()
        .setAttribute('position', new Float32BufferAttribute(positions, 3))
        .setAttribute('color', new Float32BufferAttribute(colors, 3));
      object.visible = positions.length > 0;
    }
  }

  return { group, content, update, pick: patches.pick, pickHit: patches.pickHit, instances,
    setStudio(active: boolean, color: string) {
      keyLight.visible = ambient.visible = !active;
      patches.studioMaterial.color.set(color);
      instances.studioMaterial.color.set(color);
    },
    paintObjectMotion: patches.paintObjectMotion, setOffset(offset: Vec3) { content.position.set(...offset); } };
}
