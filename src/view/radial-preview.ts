import {
  BufferGeometry, Color, DoubleSide, Float32BufferAttribute, Group, InstancedMesh,
  LineBasicMaterial, LineSegments, Matrix4, MeshBasicMaterial, Quaternion, Vector3,
} from 'three';
import { sampledEdge } from '../core/graph.ts';
import type { ConstructionGraph, Id, Vec3 } from '../core/model.ts';
import { objectTransformFunctions } from '../core/objects.ts';
import type { planRadialArray, RadialArraySettings } from '../core/radial-array.ts';
import type { SurfaceMesh } from '../core/surfaces.ts';
import { sub } from '../core/vector.ts';

export function createRadialPreview() {
  const group = new Group();
  const material = new MeshBasicMaterial({ color: 0x73cfc1, side: DoubleSide, transparent: true, opacity: 0.3, depthWrite: false });
  const lines = new LineSegments(new BufferGeometry(), new LineBasicMaterial({ vertexColors: true, depthTest: false }));
  lines.renderOrder = 8;
  group.add(lines);
  let preview: InstancedMesh | undefined;

  function update(graph: ConstructionGraph, meshes: ReadonlyMap<Id, SurfaceMesh>,
    settings?: RadialArraySettings, plan?: ReturnType<typeof planRadialArray>) {
    if (preview) {
      group.remove(preview);
      preview.geometry.dispose();
      preview.dispose();
      preview = undefined;
    }
    lines.geometry.dispose();
    lines.geometry = new BufferGeometry();
    lines.visible = false;
    if (!plan || !settings) return;

    const origin = graph.vertices.get(plan.part.vertices.values().next().value!)!.position;
    const positions: number[] = [], indices: number[] = [], paths: number[] = [], colors: number[] = [];
    for (const id of plan.part.surfaces) {
      const mesh = meshes.get(id);
      if (!mesh) continue;
      const offset = positions.length / 3;
      for (const point of mesh.vertices) positions.push(...sub(point, origin));
      for (const [a, b, c, d] of mesh.quads) indices.push(offset + a, offset + b, offset + c, offset + a, offset + c, offset + d);
    }
    if (indices.length) {
      const geometry = new BufferGeometry().setAttribute('position', new Float32BufferAttribute(positions, 3)).setIndex(indices);
      const matrix = new Matrix4(), point = new Vector3(), rotation = new Quaternion(), scale = new Vector3(1, 1, 1);
      preview = new InstancedMesh(geometry, material, plan.transforms.length - 1);
      for (const [i, transform] of plan.transforms.slice(1).entries()) {
        const rotate = objectTransformFunctions(settings.center, transform);
        matrix.compose(point.fromArray(rotate.point(origin)), rotation.fromArray(transform.quaternion), scale);
        preview.setMatrixAt(i, matrix);
      }
      preview.instanceMatrix.needsUpdate = true;
      group.add(preview);
    }
    const color = new Color();
    function path(id: Id, rgb: number, transform: (point: Vec3) => Vec3) {
      const points = sampledEdge(graph, graph.edges.get(id)!);
      color.setHex(rgb);
      for (let i = 1; i < points.length; i++) {
        paths.push(...sub(transform(points[i - 1]), origin), ...sub(transform(points[i]), origin));
        colors.push(color.r, color.g, color.b, color.r, color.g, color.b);
      }
    }
    if (!indices.length) {
      for (const transform of plan.transforms.slice(1)) {
        const rotate = objectTransformFunctions(settings.center, transform);
        for (const id of plan.part.edges) path(id, 0x73cfc1, rotate.point);
      }
    }
    const next = objectTransformFunctions(settings.center, plan.transforms[1]);
    for (const pair of plan.seam?.pairs ?? []) {
      const rgb = pair.gap > plan.seam!.tolerance ? 0xff715b : 0x71eab1;
      path(pair.end, rgb, point => point);
      path(pair.start, rgb, next.point);
    }
    if (paths.length) {
      lines.position.set(...origin);
      lines.geometry.setAttribute('position', new Float32BufferAttribute(paths, 3));
      lines.geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
      lines.visible = true;
    }
  }

  return { group, update };
}
