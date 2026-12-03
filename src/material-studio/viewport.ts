import { ACESFilmicToneMapping, Box3, BoxHelper, BufferAttribute, BufferGeometry, Color, DataTexture,
  DirectionalLight, DoubleSide, GridHelper, Group, HemisphereLight, LinearFilter, LinearMipmapLinearFilter, Mesh, MeshPhysicalMaterial, MeshStandardMaterial, MOUSE,
  MeshBasicMaterial, Object3D, PerspectiveCamera, PMREMGenerator, Raycaster, Scene, ShaderMaterial, SRGBColorSpace, Vector2, Vector3, WebGLRenderer } from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { bakeTextures } from './baker.ts';
import type { BakeChannel, BakeOptions, BakeResult } from './baker.ts';
import { projectionGeometry } from './layout-plane.ts';
import { createMaterialUniforms, createPreviewMaterial, setEdgeBindings, updateMaterialUniforms } from './material-shader.ts';
import type { EdgeBindings } from './material-shader.ts';
import { defaultMaterial } from './model.ts';
import type { MaterialAssignment, PartGeometry, StudioModel, StudioPart } from './model.ts';
import type { SelectionAction } from './face-groups.ts';
import type { EdgeField } from './edge-fields.ts';
import type { Vec3 } from '../core/model.ts';
import { createDecalBindings, setDecalBindings } from './decal-render.ts';
import type { DecalBindings } from './decal-render.ts';
import { createPartGeometry, indexSurfaceFaces, uploadEdgeField } from './render-geometry.ts';
import { layeredSteelFamily } from './steel-layers.ts';

export const geometryPreviewChannels = { ao: 'Ambient occlusion', curvature: 'Curvature' } as const;
export type GeometryPreviewMode = keyof typeof geometryPreviewChannels;
export type PreviewMode = 'studio' | 'base' | 'baked' | 'mask' | GeometryPreviewMode;

export function isGeometryPreviewMode(mode: string): mode is GeometryPreviewMode {
  return Object.hasOwn(geometryPreviewChannels, mode);
}

type Projection = Pick<MaterialAssignment, 'offset' | 'rotation'>;
interface FacePick { readonly barycentric?: Vec3; readonly regionId: string }

function geometryMapMaterial(texture: DataTexture) {
  return new ShaderMaterial({ side: DoubleSide, toneMapped: false, uniforms: { geometryMap: { value: texture } },
    vertexShader: /* glsl */`
      varying vec2 mapUv;
      void main() {
        mapUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */`
      uniform sampler2D geometryMap;
      varying vec2 mapUv;
      void main() {
        // Match the atlas preview's grayscale bytes, including mid-gray for zero curvature.
        gl_FragColor = vec4(vec3(texture2D(geometryMap, mapUv).r), 1.0);
      }
    `,
  });
}

function createBakedPreview(result: BakeResult, anisotropy: number) {
  const textures = new Map<BakeChannel, DataTexture>();
  const map = (channel: BakeChannel) => {
    const cached = textures.get(channel);
    if (cached) return cached;
    const texture = new DataTexture(result.maps.get(channel)!, result.size, result.size);
    texture.magFilter = LinearFilter;
    texture.minFilter = LinearMipmapLinearFilter;
    texture.generateMipmaps = true;
    texture.anisotropy = anisotropy;
    if (channel === 'Base color' || channel === 'Emission') texture.colorSpace = SRGBColorSpace;
    texture.needsUpdate = true;
    textures.set(channel, texture);
    return texture;
  };
  const opacity = result.maps.has('Opacity'), transmission = result.maps.has('Transmission'), emission = result.maps.has('Emission');
  const material = new MeshPhysicalMaterial({ side: DoubleSide, map: map('Base color'), normalMap: map('Normal'),
    metalness: 1, metalnessMap: map('Metallic'), roughness: 1, roughnessMap: map('Roughness'),
    aoMap: result.maps.has('Ambient occlusion') ? map('Ambient occlusion') : null,
    transparent: opacity, depthWrite: !opacity, alphaTest: opacity ? 0.005 : 0, alphaMap: opacity ? map('Opacity') : null,
    transmission: Number(transmission), transmissionMap: transmission ? map('Transmission') : null, thickness: 0.035,
    emissive: emission ? 0xffffff : 0x000000, emissiveMap: emission ? map('Emission') : null,
  });
  const fields = new Map<GeometryPreviewMode, ShaderMaterial>();
  for (const mode of ['ao', 'curvature'] as const) {
    const channel = geometryPreviewChannels[mode];
    if (result.maps.has(channel)) fields.set(mode, geometryMapMaterial(map(channel)));
  }
  return {
    result, material, fields,
    dispose() {
      material.dispose();
      for (const field of fields.values()) field.dispose();
      for (const texture of textures.values()) texture.dispose();
    },
  };
}

export function createStudioViewport(container: HTMLElement, decalImages: ReadonlyMap<string, HTMLCanvasElement>, onSelect: (id: string | undefined) => void,
  onProjection: (id: string, projection: Projection, begin: boolean) => void,
  onFace: (partId: string | undefined, face: number | undefined, action: SelectionAction, pick?: FacePick) => void) {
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
  const unbaked = new MeshBasicMaterial({ color: 0x35434e, side: DoubleSide, toneMapped: false });
  const views = new Map<string, ReturnType<typeof createEntry>>();
  const edgeTextures = new Map<string, DataTexture>();
  const ids = new Map<Object3D, string>();
  let selection: string | undefined, grid: GridHelper | undefined;
  let projector: { id: string; projection: Projection } | undefined;
  let gizmoSpace: 'local' | 'world' = 'local', gizmoMode: 'translate' | 'rotate' = 'rotate';
  let mode: PreviewMode = 'studio';
  let mask = 1;
  let previewScale = 1;
  let baked: ReturnType<typeof createBakedPreview> | undefined;
  let pending = 0, busy = false, pickFaces = false, visible = true;
  const animated = new Set<string>();
  const motion = matchMedia('(prefers-reduced-motion: reduce)');

  function draw() {
    if (pending || !visible) return;
    pending = requestAnimationFrame(time => {
      pending = 0;
      if (!visible) return;
      let continueAnimation = false;
      if (!busy && !motion.matches && !isGeometryPreviewMode(mode)) for (const id of animated) {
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
      const weights = hit?.barycoord?.toArray();
      onFace(part?.sourceId ?? part?.id, localFace == null ? undefined : part?.sourceFaces?.[localFace] ?? localFace, action,
        id ? { barycentric: weights && [weights[0], weights[1], weights[2]], regionId: id } : undefined);
    } else onSelect(id);
  });

  function createEntry(part: StudioPart, assignment: MaterialAssignment) {
    let geometry = geometryPool.get(part.geometry);
    if (!geometry) {
      geometry = createPartGeometry(part.geometry);
      geometryPool.set(part.geometry, geometry);
    }
    const projection = projectionGeometry(part.projectionPositions ?? part.geometry.positions);
    const uniforms = createMaterialUniforms(assignment, projection.plane, projection.size);
    if (uniforms.studioAnimated.value) animated.add(part.id);
    const studio = createPreviewMaterial(uniforms, true), base = createPreviewMaterial(uniforms, false);
    const mesh = new Mesh<BufferGeometry, MeshStandardMaterial | MeshBasicMaterial | ShaderMaterial>(geometry, studio);
    mesh.position.fromArray(part.position);
    if (part.rotation) mesh.quaternion.fromArray(part.rotation);
    mesh.scale.setScalar(part.scale ?? 1);
    objects.add(mesh);
    ids.set(mesh, part.id);
    const entry = { mesh, studio, base, uniforms, part, assignment, geometry,
      expanded: undefined as BufferGeometry | undefined, edges: undefined as EdgeBindings | undefined, decals: undefined as DecalBindings | undefined };
    bindSurface(entry);
    return entry;
  }

  function bindSurface(entry: ReturnType<typeof createEntry>) {
    const { part, geometry, uniforms, assignment } = entry;
    const texture = uniforms.studioFamily.value === layeredSteelFamily ? edgeTextures.get(part.sourceId ?? part.id) : undefined;
    entry.edges = texture && { texture, width: texture.image.width, scale: part.scale ?? 1 };
    setEdgeBindings(uniforms, entry.edges);
    const previous = entry.decals;
    if (assignment.decals !== previous?.decals) {
      entry.decals = assignment.decals?.length ? createDecalBindings(part, assignment.decals, decalImages, previous) : undefined;
      if (previous?.atlas !== entry.decals?.atlas) previous?.atlas?.dispose();
      if (previous?.membership !== entry.decals?.membership) previous?.membership.dispose();
      setDecalBindings(uniforms, entry.decals);
    }
    const needsFaceIndex = !!(texture || entry.decals);
    if (needsFaceIndex && !entry.expanded) entry.expanded = indexSurfaceFaces(geometry, part);
    entry.mesh.geometry = needsFaceIndex ? entry.expanded! : geometry;
  }

  function updateDisplay() {
    const field = isGeometryPreviewMode(mode) ? baked?.fields.get(mode) : undefined;
    for (const [id, entry] of views) {
      entry.uniforms.studioMaskView.value = mode === 'mask' && mask < 8 ? mask : 0;
      entry.uniforms.studioDecalMaskView.value = mode === 'mask' && mask === 8;
      const surface = baked?.result.parts.has(id) ? baked.material : undefined;
      if (field) entry.mesh.material = surface ? field : unbaked;
      else if (mode === 'base' || mode === 'mask') entry.mesh.material = entry.base;
      else entry.mesh.material = mode === 'baked' && surface ? surface : entry.studio;
    }
    draw();
  }

  function setBake(result?: BakeResult) {
    baked?.dispose();
    baked = result && createBakedPreview(result, Math.min(8, renderer.capabilities.getMaxAnisotropy()));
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

  function configureGizmo() {
    const editing = !!projector && projector.id === selection;
    gizmo.showX = gizmo.showY = !editing || gizmoMode === 'translate';
    gizmo.setSpace(editing ? 'local' : gizmoSpace);
  }

  function select(id: string | undefined) {
    const entry = id && views.get(id);
    gizmo.detach();
    anchor.removeFromParent();
    selection = entry ? id : undefined;
    const editProjection = !pickFaces && !isGeometryPreviewMode(mode);
    gizmo.enabled = !busy && editProjection;
    outline.visible = !!entry && editProjection;
    configureGizmo();
    if (entry && editProjection) {
      entry.mesh.add(anchor);
      attach(projector?.id === id ? projector!.projection : entry.assignment);
      outline.setFromObject(entry.mesh);
    }
    draw();
  }

  resize();
  return {
    frame, select,
    setFaceMode(value: boolean) {
      pickFaces = value;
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
    setMode(value: PreviewMode) {
      const changedGeometryMode = isGeometryPreviewMode(mode) !== isGeometryPreviewMode(value);
      mode = value;
      if (changedGeometryMode) select(selection);
      updateDisplay();
    },
    setMask(value: number) { mask = value; updateDisplay(); },
    setEdgeField(partId: string, field: EdgeField) {
      const texture = uploadEdgeField(field);
      edgeTextures.get(partId)?.dispose();
      edgeTextures.set(partId, texture);
      for (const entry of views.values()) if ((entry.part.sourceId ?? entry.part.id) === partId) bindSurface(entry);
      draw();
    },
    setPreviewScale(value: number) { previewScale = value; resize(); },
    setVisible(value: boolean) { visible = value; if (visible) resize(); },
    setGizmoMode(value: 'translate' | 'rotate') { gizmoMode = value; gizmo.setMode(value); configureGizmo(); draw(); },
    setGizmoSpace(value: 'local' | 'world') { gizmoSpace = value; configureGizmo(); draw(); },
    setBusy(value: boolean) { busy = value; gizmo.enabled = !busy && !pickFaces && !isGeometryPreviewMode(mode); draw(); },
    setBake,
    setProjector(id?: string, projection?: Projection) {
      const previous = projector?.id;
      projector = id && projection ? { id, projection } : undefined;
      if (selection && (selection === previous || selection === id) && !gizmo.dragging) select(selection);
    },
    bake(partIds: readonly string[], parts: readonly StudioPart[], options: BakeOptions, signal: AbortSignal,
      progress: (done: number, stage?: string) => void, uv?: BakeResult['uv']) {
      const targets = partIds.map(id => {
        const { part, mesh, assignment, edges, decals } = views.get(id)!;
        return { part, geometry: mesh.geometry, assignment, edges, decals };
      });
      return bakeTextures(renderer, targets, parts, options, signal, progress, uv);
    },
    setAssignment(id: string, value: MaterialAssignment) {
      const entry = views.get(id)!;
      entry.assignment = value;
      updateMaterialUniforms(entry.uniforms, value, entry.studio, entry.base);
      bindSurface(entry);
      if (entry.uniforms.studioAnimated.value) animated.add(id);
      else animated.delete(id);
      if (id === selection && !gizmo.dragging && !pickFaces && !isGeometryPreviewMode(mode)) attach(projector?.id === id ? projector.projection : value);
      draw();
    },
    install(model: StudioModel, assignments: ReadonlyMap<string, MaterialAssignment>, reframe = true) {
      select(undefined);
      for (const { studio, base, expanded, decals } of views.values()) {
        studio.dispose(); base.dispose(); expanded?.dispose(); decals?.atlas?.dispose(); decals?.membership.dispose();
      }
      for (const geometry of geometryPool.values()) geometry.dispose();
      geometryPool.clear();
      if (reframe) {
        for (const texture of edgeTextures.values()) texture.dispose();
        edgeTextures.clear();
      }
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
