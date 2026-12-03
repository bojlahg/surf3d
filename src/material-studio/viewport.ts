import { ACESFilmicToneMapping, Box3, BoxHelper, BufferAttribute, BufferGeometry, Color, DataTexture,
  DirectionalLight, DoubleSide, GridHelper, Group, HemisphereLight, LinearFilter, LinearMipmapLinearFilter, Mesh, MeshPhysicalMaterial, MeshStandardMaterial, MOUSE,
  MeshBasicMaterial, Object3D, PerspectiveCamera, PMREMGenerator, Raycaster, Scene, SRGBColorSpace, Vector2, Vector3, WebGLRenderer } from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { bakeTextures } from './baker.ts';
import type { BakeChannel, BakeOptions, BakeResult } from './baker.ts';
import { projectionGeometry } from './layout-plane.ts';
import { createMaterialUniforms, createPreviewMaterial, updateMaterialUniforms } from './material-shader.ts';
import { defaultMaterial } from './model.ts';
import type { MaterialAssignment, PartGeometry, StudioModel, StudioPart } from './model.ts';
import type { SelectionAction } from './face-groups.ts';

export type PreviewMode = 'studio' | 'base' | 'baked';
type Projection = Pick<MaterialAssignment, 'offset' | 'rotation'>;

function createGeometry(source: PartGeometry) {
  const geometry = new BufferGeometry().setAttribute('position', new BufferAttribute(source.positions, 3))
    .setIndex(new BufferAttribute(source.indices, 1));
  if (source.normals) geometry.setAttribute('normal', new BufferAttribute(source.normals, 3));
  else geometry.computeVertexNormals();
  if (source.uv) geometry.setAttribute('uv', new BufferAttribute(source.uv, 2));
  return geometry;
}

function bakedMaterial(result: BakeResult, anisotropy: number) {
  const map = (channel: BakeChannel) => {
    const texture = new DataTexture(result.maps.get(channel)!, result.size, result.size);
    texture.magFilter = LinearFilter;
    texture.minFilter = LinearMipmapLinearFilter;
    texture.generateMipmaps = true;
    texture.anisotropy = anisotropy;
    if (channel === 'Base color' || channel === 'Emission') texture.colorSpace = SRGBColorSpace;
    texture.needsUpdate = true;
    return texture;
  };
  const opacity = result.maps.has('Opacity'), transmission = result.maps.has('Transmission'), emission = result.maps.has('Emission');
  return new MeshPhysicalMaterial({ side: DoubleSide, map: map('Base color'), normalMap: map('Normal'),
    metalness: 1, metalnessMap: map('Metallic'), roughness: 1, roughnessMap: map('Roughness'),
    aoMap: result.maps.has('Ambient occlusion') ? map('Ambient occlusion') : null,
    transparent: opacity, depthWrite: !opacity, alphaTest: opacity ? 0.005 : 0, alphaMap: opacity ? map('Opacity') : null,
    transmission: Number(transmission), transmissionMap: transmission ? map('Transmission') : null, thickness: 0.035,
    emissive: emission ? 0xffffff : 0x000000, emissiveMap: emission ? map('Emission') : null,
  });
}

export function createStudioViewport(container: HTMLElement, onSelect: (id: string | undefined) => void,
  onProjection: (id: string, projection: Projection, begin: boolean) => void,
  onFace: (partId: string | undefined, face: number | undefined, action: SelectionAction) => void) {
  const renderer = new WebGLRenderer({ antialias: true, alpha: true });
  renderer.setClearColor(0, 0);
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.06;
  renderer.domElement.setAttribute('aria-label', 'Model preview');
  container.prepend(renderer.domElement);
  const scene = new Scene(), objects = new Group();
  scene.add(objects);
  const room = new RoomEnvironment(), pmrem = new PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(room, 0.04).texture;
  scene.environmentIntensity = 0.78;
  pmrem.dispose();
  room.dispose();
  scene.add(new HemisphereLight(0xcdddf5, 0x77706a, 0.72));
  const key = new DirectionalLight(0xffead7, 1.85);
  key.position.set(3, 6, 4);
  scene.add(key);
  const rim = new DirectionalLight(0xc4dfff, 0.92);
  rim.position.set(-4, 3, -4);
  scene.add(rim);

  const camera = new PerspectiveCamera(39, 1, 0.005, 500);
  camera.position.set(4, 3, 5);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.mouseButtons = { LEFT: null, MIDDLE: MOUSE.PAN, RIGHT: MOUSE.ROTATE };
  const gizmo = new TransformControls(camera, renderer.domElement);
  gizmo.setSize(0.74);
  gizmo.setMode('rotate');
  gizmo.setSpace('local');
  scene.add(gizmo.getHelper());
  const anchor = new Object3D();
  const outline = new BoxHelper(objects, new Color('#80ddce'));
  outline.material.transparent = true;
  outline.material.opacity = 0.48;
  outline.visible = false;
  scene.add(outline);
  const highlighted = new Mesh(new BufferGeometry(), new MeshBasicMaterial({ color: 0x59e9cc, transparent: true,
    opacity: 0.55, side: DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
  highlighted.frustumCulled = false;
  highlighted.visible = false;
  highlighted.renderOrder = 1;
  scene.add(highlighted);
  const geometryPool = new Map<PartGeometry, BufferGeometry>();
  const views = new Map<string, ReturnType<typeof createEntry>>();
  const ids = new Map<Object3D, string>();
  let selection: string | undefined, grid: GridHelper | undefined;
  let mode: PreviewMode = 'studio';
  let previewScale = 1;
  let baked: { result: BakeResult; material: MeshPhysicalMaterial } | undefined;
  let pending = 0, busy = false, pickFaces = false;
  const animated = new Set<string>();
  const motion = matchMedia('(prefers-reduced-motion: reduce)');

  function draw() {
    if (pending) return;
    pending = requestAnimationFrame(time => {
      pending = 0;
      let continueAnimation = false;
      if (!busy && !motion.matches) for (const id of animated) {
        if (mode === 'baked' && baked?.result.parts.has(id)) continue;
        views.get(id)!.uniforms.studioTime.value = time * 0.001;
        continueAnimation = true;
      }
      renderer.render(scene, camera);
      if (continueAnimation) draw();
    });
  }
  motion.addEventListener('change', draw);

  function resize() {
    const { clientWidth: width, clientHeight: height } = container;
    if (!width || !height) return;
    const density = Math.min(Math.min(devicePixelRatio, 2) * previewScale, renderer.capabilities.maxTextureSize / Math.max(width, height));
    if (renderer.getPixelRatio() !== density) renderer.setPixelRatio(density);
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    draw();
  }
  new ResizeObserver(resize).observe(container);
  controls.addEventListener('change', draw);
  gizmo.addEventListener('change', draw);
  gizmo.addEventListener('dragging-changed', () => { controls.enabled = !gizmo.dragging; });
  let beginProjection = true;
  gizmo.addEventListener('mouseDown', () => { beginProjection = true; });
  gizmo.addEventListener('objectChange', () => {
    if (selection && gizmo.dragging) {
      onProjection(selection, { offset: anchor.position.toArray(), rotation: anchor.quaternion.toArray() }, beginProjection);
      beginProjection = false;
    }
  });

  const raycaster = new Raycaster();
  let press: Vector2 | undefined;
  renderer.domElement.addEventListener('pointerdown', event => {
    press = !busy && event.button === 0 && (!gizmo.enabled || !gizmo.axis) ? new Vector2(event.clientX, event.clientY) : undefined;
  });
  renderer.domElement.addEventListener('pointercancel', () => { press = undefined; });
  renderer.domElement.addEventListener('pointerup', event => {
    const start = press;
    press = undefined;
    if (busy || !start || Math.hypot(event.clientX - start.x, event.clientY - start.y) > 4) return;
    const r = renderer.domElement.getBoundingClientRect();
    raycaster.setFromCamera(new Vector2(2 * (event.clientX - r.left) / r.width - 1, 1 - 2 * (event.clientY - r.top) / r.height), camera);
    const hit = raycaster.intersectObjects(objects.children, false).find(item => item.object.visible);
    const id = hit && ids.get(hit.object);
    if (pickFaces) {
      const part = id ? views.get(id)!.part : undefined, localFace = hit?.faceIndex;
      const action = event.altKey ? 'subtract' : event.ctrlKey || event.metaKey ? 'toggle' : event.shiftKey ? 'add' : 'replace';
      onFace(part?.sourceId ?? part?.id, localFace == null ? undefined : part?.sourceFaces?.[localFace] ?? localFace, action);
    } else onSelect(id);
  });

  function createEntry(part: StudioPart, assignment: MaterialAssignment) {
    let geometry = geometryPool.get(part.geometry);
    if (!geometry) {
      geometry = createGeometry(part.geometry);
      geometryPool.set(part.geometry, geometry);
    }
    const projection = projectionGeometry(part.projectionPositions ?? part.geometry.positions);
    const uniforms = createMaterialUniforms(assignment, projection.plane, projection.size);
    if (uniforms.studioAnimated.value) animated.add(part.id);
    const studio = createPreviewMaterial(uniforms, true), base = createPreviewMaterial(uniforms, false);
    const mesh = new Mesh<BufferGeometry, MeshStandardMaterial | MeshBasicMaterial>(geometry, studio);
    mesh.position.fromArray(part.position);
    if (part.rotation) mesh.quaternion.fromArray(part.rotation);
    mesh.scale.setScalar(part.scale ?? 1);
    objects.add(mesh);
    ids.set(mesh, part.id);
    return { mesh, studio, base, uniforms, part, assignment };
  }

  function updateDisplay() {
    for (const [id, entry] of views) {
      entry.mesh.material = mode === 'base' ? entry.base : mode === 'baked' && baked?.result.parts.has(id) ? baked.material : entry.studio;
    }
    draw();
  }

  function setBake(result?: BakeResult) {
    if (baked) {
      const { map, normalMap, metalnessMap, roughnessMap, aoMap, alphaMap, transmissionMap, emissiveMap } = baked.material;
      for (const texture of [map, normalMap, metalnessMap, roughnessMap, aoMap, alphaMap, transmissionMap, emissiveMap]) texture?.dispose();
      baked.material.dispose();
    }
    baked = result && { result, material: bakedMaterial(result, Math.min(8, renderer.capabilities.getMaxAnisotropy())) };
    updateDisplay();
  }

  function frame() {
    const bounds = new Box3().setFromObject(objects);
    if (bounds.isEmpty()) return;
    const center = bounds.getCenter(new Vector3()), radius = Math.max(bounds.getSize(new Vector3()).length() / 2, 0.001);
    const angle = camera.fov * Math.PI / 360;
    const distance = radius / Math.sin(Math.min(angle, Math.atan(Math.tan(angle) * camera.aspect))) * 1.04;
    const direction = camera.position.clone().sub(controls.target).normalize();
    controls.target.copy(center);
    camera.position.copy(center).addScaledVector(direction, distance);
    camera.near = radius / 500;
    camera.far = distance + radius * 80;
    camera.updateProjectionMatrix();
    controls.minDistance = radius / 60;
    controls.maxDistance = radius * 30 + distance;
    controls.update();
    draw();
  }

  function attach(assignment: Projection) {
    anchor.position.fromArray(assignment.offset);
    anchor.quaternion.fromArray(assignment.rotation);
    gizmo.attach(anchor);
  }

  function select(id: string | undefined) {
    const entry = id && views.get(id);
    gizmo.detach();
    anchor.removeFromParent();
    selection = entry ? id : undefined;
    outline.visible = !!entry && !pickFaces;
    if (entry && !pickFaces) {
      entry.mesh.add(anchor);
      attach(entry.assignment);
      outline.setFromObject(entry.mesh);
    }
    draw();
  }

  resize();
  return {
    frame, select,
    setFaceMode(value: boolean) {
      pickFaces = value;
      gizmo.enabled = !busy && !value;
      select(selection);
    },
    showFaces(part?: StudioPart, faces?: ReadonlySet<number>) {
      highlighted.geometry.dispose();
      highlighted.geometry = new BufferGeometry();
      highlighted.visible = !!(part && faces?.size);
      if (part && faces?.size) {
        const { positions, indices } = part.geometry;
        const selection = new Uint32Array(faces.size * 3);
        let offset = 0;
        for (const face of faces) {
          selection.set(indices.subarray(face * 3, face * 3 + 3), offset);
          offset += 3;
        }
        highlighted.geometry.setAttribute('position', new BufferAttribute(positions, 3)).setIndex(new BufferAttribute(selection, 1));
        highlighted.position.fromArray(part.position);
        highlighted.quaternion.fromArray(part.rotation ?? [0, 0, 0, 1]);
        highlighted.scale.setScalar(part.scale ?? 1);
      }
      draw();
    },
    setVisibility(excluded: ReadonlySet<string>, isolated?: string) {
      for (const [id, { mesh }] of views) mesh.visible = !excluded.has(id) && (!isolated || id === isolated);
      draw();
    },
    setMode(value: PreviewMode) { mode = value; updateDisplay(); },
    setPreviewScale(value: number) { previewScale = value; resize(); },
    setGizmoMode(value: 'translate' | 'rotate') { gizmo.setMode(value); draw(); },
    setGizmoSpace(value: 'local' | 'world') { gizmo.setSpace(value); draw(); },
    setBusy(value: boolean) { busy = value; gizmo.enabled = !busy && !pickFaces; draw(); },
    setBake,
    bake(partIds: readonly string[], parts: readonly StudioPart[], options: BakeOptions, signal: AbortSignal,
      progress: (done: number, stage?: string) => void) {
      const targets = partIds.map(id => {
        const { part, mesh, assignment } = views.get(id)!;
        return { part, geometry: mesh.geometry, assignment };
      });
      return bakeTextures(renderer, targets, parts, options, signal, progress);
    },
    setAssignment(id: string, value: MaterialAssignment) {
      const entry = views.get(id)!;
      entry.assignment = value;
      updateMaterialUniforms(entry.uniforms, value, entry.studio, entry.base);
      if (entry.uniforms.studioAnimated.value) animated.add(id);
      else animated.delete(id);
      if (id === selection && !gizmo.dragging) attach(value);
      draw();
    },
    install(model: StudioModel, assignments: ReadonlyMap<string, MaterialAssignment>, reframe = true) {
      select(undefined);
      for (const { studio, base } of views.values()) { studio.dispose(); base.dispose(); }
      for (const geometry of geometryPool.values()) geometry.dispose();
      geometryPool.clear();
      views.clear();
      animated.clear();
      ids.clear();
      objects.clear();
      setBake();
      for (const part of model.parts) views.set(part.id, createEntry(part, assignments.get(part.id) ?? defaultMaterial));
      if (!reframe) { updateDisplay(); return; }
      const bounds = new Box3().setFromObject(objects);
      if (grid) { grid.removeFromParent(); grid.dispose(); }
      const extent = Math.max(bounds.getSize(new Vector3()).length(), 0.01);
      grid = new GridHelper(extent * 3.8, 48, 0x425260, 0x2a3540);
      grid.position.copy(bounds.getCenter(new Vector3()));
      grid.position.y = bounds.min.y - extent * 0.002;
      grid.material.opacity = 0.62;
      grid.material.transparent = true;
      scene.add(grid);
      updateDisplay();
      frame();
    },
  };
}
