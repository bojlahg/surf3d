import { BufferGeometry, Color, DoubleSide, Float32BufferAttribute, Group, InstancedMesh, LineBasicMaterial,
  LineSegments, Matrix4, MeshLambertMaterial, MeshStandardMaterial, Quaternion, Vector3 } from 'three';
import type { Raycaster } from 'three';
import { sampledEdge } from '../core/graph.ts';
import type { ConstructionGraph, Id, ObjectTransform, Vec2, Vec3 } from '../core/model.ts';
import { composeObjectTransforms, constructionObjects, objectTransformFunctions } from '../core/objects.ts';
import type { ObjectMotion } from '../core/objects.ts';
import type { DisplayMode } from './generated-mesh.ts';
import type { SurfaceMesh } from '../core/surfaces.ts';
import { sub } from '../core/vector.ts';
import { studioNormals, writeStudioNormals } from './studio-normals.ts';
import { materialWithAppearance } from './materials.ts';
import type { MaterialPaint } from './materials.ts';

interface SourceBatch {
  ids: Id[];
  origin: Vec3;
  mesh?: InstancedMesh;
  material?: MeshLambertMaterial | MeshStandardMaterial;
  wires: LineSegments[];
  wireGeometry: BufferGeometry;
}

export function createInstanceView(checker: MeshLambertMaterial) {
  const group = new Group();
  const surfaceMaterial = new MeshLambertMaterial({ side: DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
  const studioMaterial = new MeshStandardMaterial({ side: DoubleSide, roughness: 0.42, metalness: 0.06 });
  const checkerMaterial = checker.clone();
  checkerMaterial.vertexColors = false;
  const wireMaterial = new LineBasicMaterial({ color: 0x91b6cc });
  const selectedWire = new LineBasicMaterial({ color: 0x82e3cf });
  const normal = new Color(0x435869), selected = new Color(0x62b8a9);
  const studioBase = new Color(0xffffff), studioSelected = new Color(0x8cffff);
  const matrix = new Matrix4(), position = new Vector3(), rotation = new Quaternion(), scale = new Vector3();
  let batches: SourceBatch[] = [];
  let revision: { graph: ConstructionGraph; meshes: ReadonlyMap<Id, SurfaceMesh>; mode: DisplayMode; visibility: number;
    materials: ReadonlyMap<Id, MaterialPaint>; uv?: ReadonlyMap<Id, readonly Vec2[]> } | undefined;
  let paintedSelection: ReadonlySet<Id> | undefined, paintedMotion: ObjectMotion | null | undefined;

  function place(graph: ConstructionGraph, motion: ObjectMotion | null) {
    const delta = motion && { ...motion.transform, translation: objectTransformFunctions(motion.target.pivot, motion.transform).point([0, 0, 0]) };
    for (const { ids, origin, mesh, wires } of batches) {
      ids.forEach((id, i) => {
        const original = graph.instances!.get(id)!.transform;
        const transform: ObjectTransform = delta && motion!.target.instances.has(id) ? composeObjectTransforms(delta, original) : original;
        position.fromArray(objectTransformFunctions([0, 0, 0], transform).point(origin));
        rotation.fromArray(transform.quaternion);
        scale.setScalar(transform.scale);
        mesh?.setMatrixAt(i, matrix.compose(position, rotation, scale));
        wires[i]?.position.copy(position);
        wires[i]?.quaternion.copy(rotation);
        wires[i]?.scale.copy(scale);
      });
      if (mesh) {
        mesh.instanceMatrix.needsUpdate = true;
        mesh.boundingSphere = mesh.boundingBox = null;
      }
    }
  }

  function update(graph: ConstructionGraph, meshes: ReadonlyMap<Id, SurfaceMesh>, hidden: ReadonlySet<Id>,
    mode: DisplayMode, visibility: number, selection: ReadonlySet<Id>, motion: ObjectMotion | null,
    uv: ReadonlyMap<Id, readonly Vec2[]> | undefined, materials: ReadonlyMap<Id, MaterialPaint>) {
    if (!graph.instances?.size && !batches.length) return false;
    const studio = mode === 'studio';
    const rebuild = !revision || revision.graph.vertices !== graph.vertices || revision.graph.edges !== graph.edges ||
      revision.graph.instances !== graph.instances || revision.meshes !== meshes || revision.mode !== mode ||
      revision.visibility !== visibility || revision.uv !== uv || revision.materials !== materials;
    if (rebuild) {
      for (const batch of batches) {
        batch.mesh?.geometry.dispose();
        batch.mesh?.dispose();
        batch.material?.dispose();
        batch.wireGeometry.dispose();
      }
      group.clear();
      batches = [];
      revision = { graph, meshes, mode, visibility, uv, materials };
      const { objects } = constructionObjects(graph);
      const smoothed = studio ? studioNormals(meshes) : undefined;
      const sources = new Map<Id, Id[]>();
      for (const [id, { source }] of graph.instances ?? []) {
        if (!sources.has(source)) sources.set(source, []);
        sources.get(source)!.push(id);
      }
      for (const [source, ids] of sources) {
        const part = objects.get(source)!;
        const appearance = mode === 'uv' || mode === 'wire' ? undefined : materials.get(source);
        const coordinates = mode === 'uv' || appearance?.map ? uv : undefined;
        const origin = graph.vertices.get(part.vertices.values().next().value!)!.position;
        const points: number[] = [], faces: number[] = [], texcoords: number[] = [], lines: number[] = [];
        const offsets = new Map<Id, number>();
        for (const id of part.surfaces) {
          const patch = meshes.get(id);
          if (!patch || hidden.has(id)) continue;
          const offset = points.length / 3;
          if (smoothed) offsets.set(id, offset);
          for (const vertex of patch.vertices) points.push(...sub(vertex, origin));
          if (coordinates) for (const point of coordinates.get(id) ?? []) texcoords.push(...point);
          for (const [a, b, c, d] of patch.quads) {
            faces.push(offset + a, offset + b, offset + c, offset + a, offset + c, offset + d);
            if (mode === 'overlay') for (const [from, to] of [[a, b], [b, c], [c, d], [d, a]]) {
              lines.push(...sub(patch.vertices[from], origin), ...sub(patch.vertices[to], origin));
            }
          }
        }
        if (mode === 'wire' || !faces.length) {
          for (const id of part.edges) {
            const vertices = sampledEdge(graph, graph.edges.get(id)!);
            for (let i = 1; i < vertices.length; i++) lines.push(...sub(vertices[i - 1], origin), ...sub(vertices[i], origin));
          }
        }
        const wireGeometry = new BufferGeometry().setAttribute('position', new Float32BufferAttribute(lines, 3));
        const wires = lines.length ? ids.map(() => new LineSegments(wireGeometry, wireMaterial)) : [];
        if (wires.length) group.add(...wires);
        let mesh: InstancedMesh | undefined;
        let material: MeshLambertMaterial | MeshStandardMaterial | undefined;
        if (faces.length) {
          const geometry = new BufferGeometry().setAttribute('position', new Float32BufferAttribute(points, 3)).setIndex(faces);
          geometry.computeVertexNormals();
          if (smoothed) for (const [id, offset] of offsets) writeStudioNormals(geometry.getAttribute('normal'), smoothed.get(id), offset);
          const textured = texcoords.length === points.length / 3 * 2;
          if (textured) geometry.setAttribute('uv', new Float32BufferAttribute(texcoords, 2));
          const base = studio ? studioMaterial : mode === 'uv' ? checkerMaterial : surfaceMaterial;
          material = appearance && materialWithAppearance(base, appearance);
          mesh = new InstancedMesh(geometry, material ?? base, ids.length);
          mesh.castShadow = mesh.receiveShadow = studio;
          mesh.visible = mode !== 'wire';
          group.add(mesh);
        }
        batches.push({ ids, origin, mesh, material, wires, wireGeometry });
      }
    }
    const moved = rebuild || paintedMotion !== motion;
    if (moved) { place(graph, motion); paintedMotion = motion; }
    if (rebuild || paintedSelection !== selection) {
      for (const { ids, mesh, material, wires } of batches) {
        const color = studio || material ? studioBase : normal;
        const highlight = studio || material ? studioSelected : selected;
        ids.forEach((id, i) => {
          mesh?.setColorAt(i, selection.has(id) ? highlight : color);
          if (wires[i]) wires[i].material = selection.has(id) ? selectedWire : wireMaterial;
        });
        if (mesh?.instanceColor) mesh.instanceColor.needsUpdate = true;
      }
      paintedSelection = selection;
    }
    return moved;
  }

  function pick(ray: Raycaster) {
    let closest: { id: Id; distance: number } | undefined;
    for (const { mesh, ids } of batches) {
      if (!mesh) continue;
      const [hit] = ray.intersectObject(mesh, false);
      if (hit?.instanceId !== undefined && (!closest || hit.distance < closest.distance)) closest = { distance: hit.distance, id: ids[hit.instanceId] };
    }
    return closest;
  }

  return { group, update, pick, studioMaterial };
}
