import { InstancedMesh, LoadingManager, Matrix3, Matrix4, Mesh, MeshStandardMaterial, Quaternion, SkinnedMesh, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { StudioModel, StudioPart } from './model.ts';

function validateGlb(data: ArrayBuffer) {
  if (data.byteLength < 20) throw new Error('Choose a valid binary glTF file.');
  const header = new DataView(data);
  const jsonLength = header.getUint32(12, true);
  if (header.getUint32(0, true) !== 0x46546c67 || header.getUint32(4, true) !== 2 ||
      header.getUint32(8, true) !== data.byteLength || jsonLength > data.byteLength - 20 || header.getUint32(16, true) !== 0x4e4f534a) {
    throw new Error('Choose a valid GLB 2.0 file.');
  }
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(data, 20, jsonLength)));
  for (const accessor of json.accessors ?? []) {
    if (!Number.isInteger(accessor.count) || accessor.count < 0 || accessor.count > 3_000_000) throw new Error('A GLB attribute exceeds the studio geometry limit.');
  }
  for (const resource of [...json.buffers ?? [], ...json.images ?? []]) {
    if (resource.uri !== undefined && (typeof resource.uri !== 'string' || !resource.uri.startsWith('data:'))) {
      throw new Error('Open a self-contained GLB with embedded resources.');
    }
  }
}

export async function loadGlbModel(data: ArrayBuffer, name: string): Promise<StudioModel> {
  validateGlb(data);
  const manager = new LoadingManager();
  manager.setURLModifier(url => {
    if (!url.startsWith('data:') && !url.startsWith('blob:')) throw new Error('External resources are unavailable in Material Studio.');
    return url;
  });
  const placeholder = new MeshStandardMaterial();
  // Geometry imports leave source materials and their images on disk.
  const loader = new GLTFLoader(manager).register(() => ({ name: 'StudioGeometry', loadMaterial: async () => placeholder }));
  const { scene } = await loader.parseAsync(data, '');
  scene.updateMatrixWorld(true);
  const parts: StudioPart[] = [];
  let vertexCount = 0, indexCount = 0;
  const instanceMatrix = new Matrix4();
  try {
    scene.traverse(object => {
      if (!(object instanceof Mesh)) return;
      if (object instanceof SkinnedMesh || object.morphTargetInfluences?.some(value => value !== 0)) {
        throw new Error('Use a static GLB with skinning and morph targets baked into the mesh.');
      }
      const geometry = object.geometry;
      const position = geometry.getAttribute('position');
      if (!position?.count) return;
      const normal = geometry.getAttribute('normal'), uv0 = geometry.getAttribute('uv'), index = geometry.getIndex();
      const length = index?.count ?? position.count;
      if (length % 3 || normal && normal.count !== position.count || uv0 && uv0.count !== position.count) {
        throw new Error('The GLB contains inconsistent triangle attributes.');
      }
      geometry.computeBoundingBox();
      const count = object instanceof InstancedMesh ? object.count : 1;
      vertexCount += position.count * count;
      indexCount += length * count;
      if (vertexCount > 1_000_000 || indexCount > 3_000_000) throw new Error('This model exceeds the studio geometry limit.');
      for (let instance = 0; instance < count; instance++) {
        const world = object.matrixWorld.clone();
        if (object instanceof InstancedMesh) { object.getMatrixAt(instance, instanceMatrix); world.multiply(instanceMatrix); }
        const determinant = world.determinant();
        if (!Number.isFinite(determinant) || determinant === 0) throw new Error('A GLB object has a singular or non-finite transform.');
        const pivot = geometry.boundingBox!.getCenter(new Vector3()).applyMatrix4(world);
        const rotation = new Quaternion();
        world.decompose(new Vector3(), rotation, new Vector3());
        rotation.normalize();
        const inverse = rotation.clone().invert();
        const normalMatrix = new Matrix3().getNormalMatrix(world);
        const positions = new Float32Array(position.count * 3), normals = normal && new Float32Array(position.count * 3);
        const uv = uv0 && new Float32Array(position.count * 2);
        const point = new Vector3();
        for (let i = 0; i < position.count; i++) {
          point.set(position.getX(i), position.getY(i), position.getZ(i)).applyMatrix4(world).sub(pivot).applyQuaternion(inverse);
          point.toArray(positions, i * 3);
          if (normal) point.set(normal.getX(i), normal.getY(i), normal.getZ(i)).applyNormalMatrix(normalMatrix)
            .applyQuaternion(inverse).toArray(normals!, i * 3);
          // glTF's first texture row is v=0. The studio uses bottom-up UVs internally.
          if (uv0) uv!.set([uv0.getX(i), 1 - uv0.getY(i)], i * 2);
        }
        if (!positions.every(Number.isFinite) || normals && !normals.every(Number.isFinite)) throw new Error('A GLB mesh contains non-finite coordinates.');
        const indices = new Uint32Array(length);
        const at = (i: number) => index?.getX(i) ?? i;
        for (let i = 0; i < length; i += 3) {
          const a = at(i), b = at(i + 1), c = at(i + 2);
          if ([a, b, c].some(value => !Number.isInteger(value) || value < 0 || value >= position.count)) throw new Error('A GLB mesh has an invalid index.');
          indices.set(determinant < 0 ? [a, c, b] : [a, b, c], i);
        }
        const label = object.name || object.parent?.name || `Object ${parts.length + 1}`;
        parts.push({ id: `mesh-${parts.length + 1}`, name: count > 1 ? `${label} ${instance + 1}` : label,
          position: pivot.toArray(), rotation: rotation.toArray(), geometry: { positions, normals, indices, uv } });
      }
    });
  } finally {
    scene.traverse(object => {
      if (!(object instanceof Mesh)) return;
      object.geometry.dispose();
      for (const material of Array.isArray(object.material) ? object.material : [object.material]) material.dispose();
    });
    placeholder.dispose();
  }
  if (!parts.length) throw new Error('The GLB does not contain triangle meshes.');
  return { name, parts };
}
