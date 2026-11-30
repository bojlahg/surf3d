import {
  BufferGeometry, Color, DirectionalLight, DoubleSide, Float32BufferAttribute, Group, HemisphereLight,
  LineBasicMaterial, LineSegments, Mesh, MeshBasicMaterial, MeshLambertMaterial, Points, PointsMaterial,
} from 'three';
import type { Intersection, Raycaster } from 'three';
import type { EntityRef, Id, MoveTarget, Vec3 } from '../core/model.ts';
import type { SurfaceGuideView, SurfaceMesh } from '../core/surfaces.ts';
import { createSurfaceGeometry } from './surface-geometry.ts';

export type DisplayMode = 'wire' | 'surface' | 'overlay';

export interface SurfacePaint {
  meshes: ReadonlyMap<Id, SurfaceMesh>;
  hidden: ReadonlySet<Id>;
  previewId: Id | null;
  mode: DisplayMode;
  guides: ReadonlyArray<SurfaceGuideView & { surfaceId: Id; color: number }>;
  ribbons: ReadonlyArray<{ points: ReadonlyArray<readonly [Vec3, Vec3]>; color: number }>;
  activeGuide: Extract<MoveTarget, { kind: 'guide' }> | null;
}

export function createSurfaceView() {
  const group = new Group();
  const content = new Group();
  const patches = new Group();
  const guides = new Group();
  const fills = new Map<Id, Mesh<BufferGeometry, MeshLambertMaterial>>();
  const wire = new LineSegments(new BufferGeometry(), new LineBasicMaterial({ color: 0xc6d4e0, transparent: true, opacity: 0.65 }));
  const handles = new Points(new BufferGeometry(), new PointsMaterial({ size: 9, sizeAttenuation: false, vertexColors: true, depthTest: false, depthWrite: false }));
  const stems = new LineSegments(new BufferGeometry(), new LineBasicMaterial({ vertexColors: true, depthTest: false, depthWrite: false }));
  const ribbons = new Mesh(new BufferGeometry(), new MeshBasicMaterial({ side: DoubleSide, vertexColors: true, transparent: true, opacity: 0.22, depthWrite: false }));
  wire.renderOrder = 2;
  stems.renderOrder = 5;
  handles.renderOrder = 6;
  guides.add(ribbons, stems, handles);
  ribbons.renderOrder = 4;
  const keyLight = new DirectionalLight(0xffffff, 1.15);
  keyLight.position.set(3, 6, 4);
  content.add(patches, wire, guides);
  group.add(content, keyLight, new HemisphereLight(0xe1ecff, 0x8399ac, 1.15));
  let lastMeshes: ReadonlyMap<Id, SurfaceMesh> | undefined;

  function update(paint: SurfacePaint, selection: ReadonlyMap<Id, EntityRef>) {
    if (lastMeshes !== paint.meshes) {
      for (const mesh of fills.values()) {
        mesh.geometry.dispose();
        mesh.material.dispose();
      }
      fills.clear();
      patches.clear();
      for (const [id, data] of paint.meshes) {
        const geometry = createSurfaceGeometry(data);
        const mesh = new Mesh(geometry, new MeshLambertMaterial({ side: DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }));
        mesh.position.fromArray(data.origin);
        fills.set(id, mesh);
        patches.add(mesh);
      }
      lastMeshes = paint.meshes;
    }

    const linePositions: number[] = [];
    for (const [id, mesh] of fills) {
      const preview = id === paint.previewId;
      mesh.visible = preview || (paint.mode !== 'wire' && !paint.hidden.has(id));
      mesh.material.color.setHex(preview ? 0x62d4bf : selection.has(id) ? 0x688caa : 0x435869);
      mesh.material.transparent = preview;
      mesh.material.opacity = preview ? 0.55 : 1;
      mesh.material.depthWrite = !preview;
      mesh.renderOrder = preview ? 1 : 0;
      if (!mesh.visible || (paint.mode !== 'overlay' && !preview)) continue;
      const data = paint.meshes.get(id)!;
      const drawn = new Set<number>();
      for (const quad of data.quads) {
        for (let i = 0; i < 4; i++) {
          const a = quad[i], b = quad[(i + 1) % 4];
          const key = Math.min(a, b) * data.vertices.length + Math.max(a, b);
          if (drawn.has(key)) continue;
          drawn.add(key);
          linePositions.push(...data.vertices[a], ...data.vertices[b]);
        }
      }
    }
    wire.geometry.dispose();
    wire.geometry = new BufferGeometry().setAttribute('position', new Float32BufferAttribute(linePositions, 3));
    wire.visible = linePositions.length > 0;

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

  function pick(ray: Raycaster, previewId: Id | null): Id | null {
    let best: Intersection | undefined;
    let selection: Id | null = null;
    for (const [id, mesh] of fills) {
      if (!mesh.visible || id === previewId) continue;
      const [hit] = ray.intersectObject(mesh, false);
      if (hit && (!best || hit.distance < best.distance)) {
        best = hit;
        selection = id;
      }
    }
    return selection;
  }

  return { group, update, pick, setOffset(offset: Vec3) { content.position.set(...offset); } };
}
