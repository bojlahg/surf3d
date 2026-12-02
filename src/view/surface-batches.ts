import { BufferGeometry, Color, DataTexture, DoubleSide, Float32BufferAttribute, Group, LineBasicMaterial, LineSegments, Mesh, MeshLambertMaterial, MeshStandardMaterial, NearestFilter, RepeatWrapping } from 'three';
import type { Raycaster } from 'three';
import type { EntityRef, Id, Vec2, Vec3 } from '../core/model.ts';
import type { DisplayMode } from './generated-mesh.ts';
import type { SurfaceMesh } from '../core/surfaces.ts';
import { sub } from '../core/vector.ts';
import { objectTransformFunctions } from '../core/objects.ts';
import type { ObjectMotion } from '../core/objects.ts';
import { studioNormals, writeStudioNormals } from './studio-normals.ts';
import { materialWithAppearance } from './materials.ts';
import type { MaterialPaint } from './materials.ts';

type Entry = [Id, SurfaceMesh];
const batchSize = 64;
const normalColor = new Color(0x435869);
const selectedColor = new Color(0x688caa);
const previewColor = new Color(0x62d4bf);
const studioBase = new Color(0xffffff);
const studioSelected = new Color(0x8cffff);

export function createSurfaceBatches() {
  const group = new Group();
  const opaque = new MeshLambertMaterial({ side: DoubleSide, vertexColors: true, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
  const studioMaterial = new MeshStandardMaterial({ side: DoubleSide, vertexColors: true, roughness: 0.42, metalness: 0.06 });
  const transparent = opaque.clone();
  transparent.transparent = true;
  transparent.opacity = 0.55;
  transparent.depthWrite = false;
  const texture = new DataTexture(Uint8Array.of(242, 242, 242, 255, 73, 83, 94, 255, 73, 83, 94, 255, 242, 242, 242, 255), 2, 2);
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.repeat.set(12, 12);
  texture.magFilter = texture.minFilter = NearestFilter;
  texture.needsUpdate = true;
  const checker = opaque.clone();
  checker.map = texture;
  const lineMaterial = new LineBasicMaterial({ color: 0xc6d4e0, transparent: true, opacity: 0.65 });
  let batches = new Map<Id, ReturnType<typeof build>>();
  let paintedMotion: ObjectMotion | null | undefined;

  function build(origin: Vec3, entries: Entry[], preview: boolean, uv?: ReadonlyMap<Id, readonly Vec2[]>) {
    const vertices: number[] = [], faces: number[] = [], linePositions: number[] = [], texcoords: number[] = [];
    const owners: Id[] = [];
    const ranges = new Map<Id, { first: number; end: number }>();
    for (const [id, data] of entries) {
      const first = vertices.length / 3;
      const points = data.vertices.map(point => sub(point, origin));
      for (const point of points) vertices.push(...point);
      if (uv) for (const point of uv.get(id)!) texcoords.push(...point);
      ranges.set(id, { first, end: vertices.length / 3 });
      const drawn = new Set<number>();
      for (const [a, b, c, d] of data.quads) {
        faces.push(first + a, first + b, first + c, first + a, first + c, first + d);
        owners.push(id, id);
        const quad = [a, b, c, d];
        for (let i = 0; i < 4; i++) {
          const from = quad[i], to = quad[(i + 1) % 4];
          const key = Math.min(from, to) * points.length + Math.max(from, to);
          if (drawn.has(key)) continue;
          drawn.add(key);
          linePositions.push(...points[from], ...points[to]);
        }
      }
    }
    const geometry = new BufferGeometry().setAttribute('position', new Float32BufferAttribute(vertices, 3))
      .setAttribute('color', new Float32BufferAttribute(new Float32Array(vertices.length), 3)).setIndex(faces);
    geometry.computeVertexNormals();
    const displayNormals = geometry.getAttribute('normal');
    if (uv) geometry.setAttribute('uv', new Float32BufferAttribute(texcoords, 2));
    geometry.computeBoundingBox();
    const mesh = new Mesh<BufferGeometry, MeshLambertMaterial | MeshStandardMaterial>(geometry, preview ? transparent : opaque);
    mesh.position.set(...origin);
    mesh.renderOrder = preview ? 1 : 0;
    const wire = new LineSegments(new BufferGeometry().setAttribute('position', new Float32BufferAttribute(linePositions, 3)), lineMaterial);
    wire.position.set(...origin);
    wire.renderOrder = 2;
    group.add(mesh, wire);

    let activeSelection: ReadonlyMap<Id, EntityRef> | undefined;
    let baseMaterial: MeshLambertMaterial | MeshStandardMaterial | undefined;
    let appearance: MaterialPaint | undefined;
    let custom: MeshLambertMaterial | MeshStandardMaterial | undefined;
    let smoothed: ReturnType<typeof studioNormals> | undefined;
    let patchNormals: Float32Array | undefined;
    return {
      entries, origin, preview, mesh, wire, owners, uv,
      select(selection: ReadonlyMap<Id, EntityRef>, mode: DisplayMode, material: MaterialPaint | undefined, normals?: ReturnType<typeof studioNormals>) {
        const studio = mode === 'studio' && !preview;
        if (smoothed !== normals && !preview) {
          smoothed = normals;
          if (normals) patchNormals ??= (displayNormals.array as Float32Array).slice();
          if (patchNormals) displayNormals.array.set(patchNormals);
          if (normals) for (const [id, { first }] of ranges) writeStudioNormals(displayNormals, normals.get(id), first);
          displayNormals.needsUpdate = true;
        }
        const base = preview ? transparent : studio ? studioMaterial : mode === 'uv' ? checker : opaque;
        if (base !== baseMaterial || appearance !== material) {
          baseMaterial = base;
          appearance = material;
          custom?.dispose();
          custom = material && materialWithAppearance(base, material);
          mesh.material = custom ?? base;
          mesh.castShadow = mesh.receiveShadow = studio;
          activeSelection = undefined;
        }
        if (activeSelection === selection) return;
        const colors = geometry.getAttribute('color');
        let changed = false;
        for (const [id, { first, end }] of ranges) {
          if (activeSelection && selection.has(id) === activeSelection.has(id)) continue;
          const color = studio || appearance ? selection.has(id) ? studioSelected : studioBase : selection.has(id) ? selectedColor : normalColor;
          const { r, g, b } = preview ? previewColor : color;
          for (let i = first; i < end; i++) colors.setXYZ(i, r, g, b);
          changed = true;
        }
        if (changed) colors.needsUpdate = true;
        activeSelection = selection;
      },
      dispose() {
        group.remove(mesh, wire);
        geometry.dispose();
        wire.geometry.dispose();
        custom?.dispose();
      },
    };
  }

  function update(meshes: ReadonlyMap<Id, SurfaceMesh>, hidden: ReadonlySet<Id>, previewId: Id | null,
    mode: DisplayMode, selection: ReadonlyMap<Id, EntityRef>, uv?: ReadonlyMap<Id, readonly Vec2[]>,
    materialFor?: (surface: Id) => MaterialPaint | undefined) {
    // Validated patches share a packing origin per connected component. Keep that precision when batching.
    const components = new Map<Vec3, Entry[]>();
    const smoothed = mode === 'studio' ? studioNormals(meshes) : undefined;
    const next = new Map<Id, ReturnType<typeof build>>();
    function add(origin: Vec3, entries: Entry[], preview: boolean) {
      const id = entries[0][0];
      const material = preview || mode === 'uv' ? undefined : materialFor?.(id);
      const coordinates = !preview && (mode === 'uv' || material?.map) ? uv : undefined;
      let batch = batches.get(id);
      if (batch?.preview !== preview || batch.uv !== coordinates || batch.entries.length !== entries.length ||
          entries.some(([key, data], i) => key !== batch?.entries[i][0] || data !== batch.entries[i][1])) {
        batch?.dispose();
        batch = build(origin, entries, preview, coordinates);
      }
      batch.select(selection, mode, material, smoothed);
      batch.wire.visible = preview || mode === 'overlay';
      next.set(id, batch);
      batches.delete(id);
    }
    for (const entry of meshes) {
      const [id, mesh] = entry;
      if (id === previewId) add(mesh.origin, [entry], true);
      else if (mode !== 'wire' && !hidden.has(id)) {
        const component = components.get(mesh.origin);
        if (component) component.push(entry);
        else components.set(mesh.origin, [entry]);
      }
    }
    for (const [origin, entries] of components) {
      for (let i = 0; i < entries.length; i += batchSize) add(origin, entries.slice(i, i + batchSize), false);
    }
    for (const batch of batches.values()) batch.dispose();
    batches = next;
    paintedMotion = undefined;
  }

  function pickHit(ray: Raycaster) {
    let best = Infinity;
    let id: Id | null = null;
    for (const batch of batches.values()) {
      if (batch.preview) continue;
      const [hit] = ray.intersectObject(batch.mesh, false);
      if (hit?.faceIndex != null && hit.distance < best) {
        best = hit.distance;
        id = batch.owners[hit.faceIndex];
      }
    }
    return id === null ? undefined : { id, distance: best };
  }

  function paintObjectMotion(motion: ObjectMotion | null) {
    if (paintedMotion === motion) return;
    paintedMotion = motion;
    const point = motion && objectTransformFunctions(motion.target.pivot, motion.transform).point;
    for (const batch of batches.values()) {
      // A batch shares a surface-component origin, so all of its surfaces belong to the same object.
      if (motion && point && motion.target.surfaces.has(batch.entries[0][0])) {
        const position = point(batch.origin);
        for (const node of [batch.mesh, batch.wire]) {
          node.position.set(...position);
          node.quaternion.set(...motion.transform.quaternion);
          node.scale.setScalar(motion.transform.scale);
        }
      } else {
        for (const node of [batch.mesh, batch.wire]) {
          node.position.set(...batch.origin);
          node.quaternion.identity();
          node.scale.setScalar(1);
        }
      }
    }
  }

  return { group, update, pick: (ray: Raycaster) => pickHit(ray)?.id ?? null, pickHit, paintObjectMotion, checker, studioMaterial };
}
