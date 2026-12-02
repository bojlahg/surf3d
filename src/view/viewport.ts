import {
  Box3, Matrix4, Mesh, MeshBasicMaterial, MOUSE, Object3D, OrthographicCamera, PerspectiveCamera,
  Raycaster, Scene, SphereGeometry, Vector2, Vector3, WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import type { ConstructionGraph, EntityRef, Id, MoveTarget, ObjectTransform, ObjectTransformMode, Vec3 } from '../core/model.ts';
import type { ObjectMotion, ObjectTarget } from '../core/objects.ts';
import { sub } from '../core/vector.ts';
import { constructionObjects } from '../core/objects.ts';
import { chooseWorkplane, workplaneAxis } from '../tools/plane-snap.ts';
import type { ScreenPoint, Workplane } from '../tools/plane-snap.ts';
import { createWorkplaneGrid } from './workplane.ts';
import { createWire } from './wire.ts';
import type { FrameworkPaint } from './wire.ts';
import { indexEdges } from './picking.ts';
import { createFly } from './fly.ts';
import { createWorldAxes } from './axes.ts';
import { createSurfaceView } from './generated-mesh.ts';
import { createRadialPreview } from './radial-preview.ts';
import type { SurfacePaint } from './generated-mesh.ts';
import { createStudio, defaultStudioSettings } from './studio.ts';
import type { StudioSettings } from './studio.ts';
import type { MaterialPaint } from './materials.ts';
import { views } from './views.ts';
import type { View } from './views.ts';
export type PlaneMode = Workplane | 'auto';

interface ViewportEvents {
  draw: () => void;
  move: (target: MoveTarget, position: Vec3) => void;
  endMove: (target: MoveTarget, position: Vec3 | null) => void;
  moveObject: (motion: ObjectMotion) => void;
  endObject: (transform: ObjectTransform | null) => void;
}

interface MovePlane { point: Vec3; normal: Vec3 }
interface ObjectHandle { target: ObjectTarget; mode: ObjectTransformMode }
const modelOrigin: Vec3 = [0, 0, 0];

export function createViewport(container: HTMLElement) {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('webgl2', { antialias: true, alpha: true });
  if (!context) return;

  const renderer = new WebGLRenderer({ canvas, context });
  container.prepend(canvas);
  const scene = new Scene();
  const workplane = createWorkplaneGrid();
  const wire = createWire();
  const surfaces = createSurfaceView();
  const radialPreview = createRadialPreview();
  const axes = createWorldAxes(2.5);
  const origin = new Mesh(new SphereGeometry(0.026), new MeshBasicMaterial({ color: 0xf4f5f7 }));
  const perspective = new PerspectiveCamera(45, 1, 0.01, 2000);
  const orthographic = new OrthographicCamera(-4, 4, 4, -4, 0.01, 2000);
  let camera: PerspectiveCamera | OrthographicCamera = perspective;
  let activeView: View = 'perspective';
  let orbit: OrbitControls;
  const transform = new TransformControls(camera, canvas);
  const handle = new Object3D();
  transform.setSize(0.75);
  scene.add(workplane.guides, axes, origin, surfaces.group, wire.group, radialPreview.group, handle, transform.getHelper());

  let planeMode: PlaneMode = 'auto';
  let activePlane: Workplane = 'XY';
  const offsets: Record<Workplane, number> = { XY: 0, XZ: 0, YZ: 0 };
  let gridStep = 0.1;
  let gridVisible = true;
  let orbitGesture = false;
  let pointerHeld = false;
  let frameQueued = false;
  let moveTarget: MoveTarget | null = null;
  let objectHandle: ObjectHandle | undefined;
  let movePlane: { point: Vector3; normal: Vector3 } | undefined;
  let canceled = false;
  let events: ViewportEvents | undefined;
  let paintedGrid = '';
  const direction = new Vector3();
  const raycaster = new Raycaster();
  let orbitRadius = 8;
  let flightOrbit: OrbitControls | undefined;
  let navigationActive = false;
  let projectionKey = '';
  let navigationFrame = false;
  let studio: ReturnType<typeof createStudio> | undefined;
  let studioActive = false;
  let studioSettings = defaultStudioSettings;
  let studioBoundsDirty = true;
  let lastObjectMotion: ObjectMotion | null = null;
  const modelBounds = new Box3();
  const transformedBounds = new Box3();
  const modelOffset = new Vector3();
  let edgePicker: { graph: ConstructionGraph; projection: string; pick: ReturnType<typeof indexEdges> } | undefined;
  const modelGesture = () => transform.dragging || (pointerHeld && !orbitGesture);
  const fly = createFly(perspective, canvas, requestDraw, active => {
    if (active) {
      flightOrbit = orbit;
      orbitRadius = camera.position.distanceTo(orbit.target);
      orbit.enabled = false;
      transform.enabled = false;
    } else {
      if (orbit === flightOrbit) orbit.target.copy(camera.position).addScaledVector(camera.getWorldDirection(direction), orbitRadius);
      flightOrbit = undefined;
      orbit.enabled = !transform.dragging;
      transform.enabled = true;
    }
  }, () => navigationActive && activeView === 'perspective' && !modelGesture());

  const locked = () => orbitGesture || pointerHeld || transform.dragging;

  function configureStudio() {
    if (studioActive) studio ??= createStudio(renderer, scene, requestDraw);
    studio?.configure(studioSettings, studioActive);
    surfaces.setStudio(studioActive, studioSettings.modelColor);
    const hideGuides = studioActive && !studioSettings.guides;
    workplane.guides.visible = axes.visible = origin.visible = !hideGuides;
    container.toggleAttribute('data-studio-clean', hideGuides);
    requestDraw();
  }

  function renderStudio() {
    if (studioBoundsDirty) {
      modelBounds.makeEmpty();
      surfaces.content.updateWorldMatrix(true, true);
      surfaces.content.traverseVisible(object => {
        if (!object.castShadow || !(object instanceof Mesh)) return;
        transformedBounds.setFromObject(object);
        modelBounds.union(transformedBounds);
      });
      studio!.fit(modelBounds);
      studioBoundsDirty = false;
    }
    studio!.render(camera);
  }

  function requestDraw() {
    if (frameQueued) return;
    frameQueued = true;
    requestAnimationFrame(now => {
      frameQueued = false;
      if (container.clientWidth === 0 || container.clientHeight === 0) return;
      const movingCamera = fly.advance(now, orbit.target);
      camera.updateMatrixWorld();
      const projection = projectionStamp();
      navigationFrame = projection !== projectionKey;
      projectionKey = projection;
      if (planeMode === 'auto') {
        if (!modelGesture()) activePlane = chooseWorkplane(camera.getWorldDirection(direction), activePlane);
      } else if (!locked()) {
        activePlane = planeMode;
      }
      const offset = offsets[activePlane];
      const gridKey = `${activePlane}:${offset}:${gridStep}:${gridVisible}`;
      if (gridKey !== paintedGrid) {
        workplane.update(activePlane, offset, gridStep, gridVisible);
        paintedGrid = gridKey;
      }
      events?.draw();
      if (studioActive) renderStudio();
      else renderer.render(scene, camera);
      if (movingCamera) requestDraw();
    });
  }

  function resize() {
    const { clientWidth: width, clientHeight: height } = container;
    if (width === 0 || height === 0) {
      studio?.releaseOcclusion();
      return;
    }
    const aspect = width / height;
    perspective.aspect = aspect;
    perspective.updateProjectionMatrix();
    orthographic.left = -orthographic.top * aspect;
    orthographic.right = orthographic.top * aspect;
    orthographic.updateProjectionMatrix();
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height, false);
    requestDraw();
  }

  function setView(view: View, preserveFraming = false) {
    fly.stop();
    const definition = views[view];
    const target = new Vector3();
    const eye = new Vector3(...definition.position);
    const fovScale = Math.tan(perspective.fov * Math.PI / 360);
    let zoom = 1;
    if (preserveFraming && orbit) {
      target.copy(orbit.target);
      const distance = camera.position.distanceTo(target);
      const halfHeight = (camera === perspective ? distance * fovScale : orthographic.top) / camera.zoom;
      if (!views[activeView].plane && !definition.plane) eye.copy(camera.position);
      else eye.setLength(distance).add(target);
      // Match the visible height at the orbit target when changing projection.
      zoom = (view === 'perspective' ? distance * fovScale : orthographic.top) / halfHeight;
    }
    orbit?.dispose();
    orbitGesture = false;
    pointerHeld = false;
    activeView = view;
    camera = view === 'perspective' ? perspective : orthographic;
    camera.up.set(...definition.up);
    camera.position.copy(eye);
    camera.zoom = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
    camera.updateProjectionMatrix();
    transform.camera = camera;
    orbit = new OrbitControls(camera, canvas);
    orbit.enableRotate = definition.plane === null;
    orbit.mouseButtons = { LEFT: null, MIDDLE: MOUSE.PAN, RIGHT: MOUSE.ROTATE };
    orbit.minDistance = 0.04;
    orbit.maxDistance = 500;
    orbit.minZoom = 0.05;
    orbit.maxZoom = 256;
    orbit.target.copy(target);
    camera.position.copy(eye);
    orbit.update();
    orbit.addEventListener('start', () => { orbitGesture = true; });
    orbit.addEventListener('change', requestDraw);
    orbit.addEventListener('end', () => {
      orbitGesture = false;
      requestDraw();
    });
    requestDraw();
  }

  function projectVector(point: Vector3): ScreenPoint | null {
    const projected = point.project(camera);
    if (!Number.isFinite(projected.x) || !Number.isFinite(projected.y) || projected.z < -1 || projected.z > 1) return null;
    return { x: (projected.x + 1) * canvas.clientWidth / 2, y: (1 - projected.y) * canvas.clientHeight / 2 };
  }

  function projectionStamp() {
    return `${canvas.clientWidth}:${canvas.clientHeight}:${camera.matrixWorld.elements.join(',')}:${camera.projectionMatrix.elements.join(',')}`;
  }

  function projectSegment(start: Vec3, end: Vec3): [ScreenPoint, ScreenPoint] | null {
    const a = new Vector3(...start), b = new Vector3(...end);
    const near = camera.near * 1.001, far = camera.far * 0.999;
    const da = -a.clone().applyMatrix4(camera.matrixWorldInverse).z;
    const db = -b.clone().applyMatrix4(camera.matrixWorldInverse).z;
    if ((da < near && db < near) || (da > far && db > far)) return null;
    const first = projectVector(a.clone().lerp(b, da < near ? (near - da) / (db - da) : da > far ? (far - da) / (db - da) : 0));
    const last = projectVector(b.clone().lerp(a, db < near ? (near - db) / (da - db) : db > far ? (far - db) / (da - db) : 0));
    return first && last ? [first, last] : null;
  }

  function aimRay(point: ScreenPoint) {
    const cursor = new Vector2(2 * point.x / canvas.clientWidth - 1, 1 - 2 * point.y / canvas.clientHeight);
    raycaster.setFromCamera(cursor, camera);
  }

  transform.addEventListener('change', requestDraw);
  transform.addEventListener('dragging-changed', () => { orbit.enabled = !transform.dragging; });
  function constrainHandle() {
    if (!movePlane) return;
    const distance = handle.position.clone().sub(movePlane.point).dot(movePlane.normal);
    handle.position.addScaledVector(movePlane.normal, -distance);
  }
  function readObjectTransform(): ObjectTransform {
    const { target, mode } = objectHandle!;
    const factors = handle.scale.toArray();
    return {
      translation: mode === 'translate' ? sub(handle.position.toArray(), target.pivot) : modelOrigin,
      quaternion: mode === 'rotate' ? handle.quaternion.toArray() : [0, 0, 0, 1],
      // Axis handles use the same uniform factor as the center handle.
      scale: mode === 'scale' ? factors.reduce((a, b) => Math.abs(b - 1) > Math.abs(a - 1) ? b : a, 1) : 1,
    };
  }
  transform.addEventListener('objectChange', () => {
    if (objectHandle && !canceled) events?.moveObject({ target: objectHandle.target, transform: readObjectTransform() });
    if (moveTarget && !canceled) {
      constrainHandle();
      events?.move(moveTarget, handle.position.toArray());
    }
  });
  transform.addEventListener('mouseUp', () => {
    if (objectHandle) events?.endObject(canceled ? null : readObjectTransform());
    if (moveTarget) {
      constrainHandle();
      events?.endMove(moveTarget, canceled ? null : handle.position.toArray());
    }
  });
  function cancelMove() {
    if (!transform.dragging) return;
    canceled = true;
    transform.reset();
    transform.pointerUp(null);
    canceled = false;
  }

  setView('perspective');
  resize();
  new ResizeObserver(resize).observe(container);

  return {
    canvas,
    setView,
    cancelMove,
    requestDraw,
    get studioSettings() { return studioSettings; },
    setStudioSettings(settings: StudioSettings) {
      studioSettings = settings;
      if (studioActive) configureStudio();
    },
    setStudioActive(active: boolean) {
      if (studioActive === active) return;
      studioActive = active;
      studioBoundsDirty = true;
      configureStudio();
    },
    setNavigationActive(active: boolean) { navigationActive = active; },
    get kind() { return activeView; },
    get flying() { return fly.active; },
    get flyDragLook() { return fly.dragLook; },
    stopFly: fly.stop,
    toggleFly() {
      if (fly.active) fly.stop();
      else if (activeView === 'perspective' && !locked()) fly.start();
    },
    get plane() { return activePlane; },
    get offset() { return offsets[activePlane]; },
    get locked() { return locked(); },
    get transforming() { return transform.dragging; },
    get navigating() { return orbitGesture || navigationFrame; },
    subscribe(callbacks: ViewportEvents) { events = callbacks; },
    setHeld(held: boolean) {
      pointerHeld = held;
      requestDraw();
    },
    setPlaneMode(mode: PlaneMode) {
      planeMode = mode;
      requestDraw();
    },
    setOffset(offset: number) {
      if (locked()) return;
      offsets[activePlane] = offset;
      requestDraw();
    },
    setGrid(step: number, visible: boolean) {
      gridStep = step;
      gridVisible = visible;
      requestDraw();
    },
    towardsCamera() {
      const axis = workplaneAxis[activePlane];
      const side = camera.position.getComponent(axis) - offsets[activePlane];
      return Math.sign(side) || -Math.sign(camera.getWorldDirection(direction).getComponent(axis)) || 1;
    },
    pointer(event: PointerEvent): ScreenPoint {
      const rect = canvas.getBoundingClientRect();
      return { x: event.clientX - rect.left, y: event.clientY - rect.top };
    },
    castRay(point: ScreenPoint) {
      aimRay(point);
      return { origin: raycaster.ray.origin.toArray(), direction: raycaster.ray.direction.toArray() };
    },
    pickSurface(point: ScreenPoint) {
      aimRay(point);
      return surfaces.pick(raycaster);
    },
    pickObjectSurface(point: ScreenPoint) {
      aimRay(point);
      const instance = surfaces.instances.pick(raycaster);
      const surface = surfaces.pickHit(raycaster);
      return instance && (!surface || instance.distance < surface.distance)
        ? { id: instance.id, instance: true }
        : surface && { id: surface.id, instance: false };
    },
    project(position: Vec3) { return projectVector(new Vector3(...position)); },
    pickEdge(graph: ConstructionGraph, point: ScreenPoint, hidden: ReadonlySet<Id>) {
      camera.updateMatrixWorld();
      const projection = projectionStamp();
      if (edgePicker?.graph !== graph || edgePicker.projection !== projection) {
        const width = canvas.clientWidth, height = canvas.clientHeight;
        const projectionView = new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
        const view = camera.matrixWorldInverse.elements;
        const near = camera.near * 1.001, far = camera.far * 0.999;
        const scratch = new Vector3();
        const pick = indexEdges(graph, width, height, ([x, y, z]) => {
          const depth = -(view[2] * x + view[6] * y + view[10] * z + view[14]);
          if (depth < near || depth > far) return null;
          const point = scratch.set(x, y, z).applyMatrix4(projectionView);
          return Number.isFinite(point.x) && Number.isFinite(point.y)
            ? { x: (point.x + 1) * width / 2, y: (1 - point.y) * height / 2 } : null;
        }, projectSegment);
        edgePicker = { graph, projection, pick };
      }
      return edgePicker.pick(point, hidden);
    },
    paint(graph: ConstructionGraph, state: FrameworkPaint) { wire.update(graph, state); },
    paintSurfaces(state: SurfacePaint, showFramework: boolean, selection: ReadonlyMap<Id, EntityRef>,
      graph: ConstructionGraph, materials: ReadonlyMap<Id, MaterialPaint>) {
      wire.group.visible = showFramework;
      const owners = materials.size ? constructionObjects(graph).owners : undefined;
      surfaces.update(state, selection, id => {
        const owner = owners?.get(id);
        return owner ? materials.get(owner) : undefined;
      });
      studioBoundsDirty = true;
    },
    setModelOffset(offset: Vec3 | null) {
      const position = offset ?? modelOrigin;
      if (modelOffset.x === position[0] && modelOffset.y === position[1] && modelOffset.z === position[2]) return;
      modelOffset.set(...position);
      wire.group.position.set(...position);
      surfaces.setOffset(position);
      studioBoundsDirty = true;
    },
    paintObjectMotion(motion: ObjectMotion | null) {
      surfaces.paintObjectMotion(motion);
      if (lastObjectMotion !== motion) studioBoundsDirty = true;
      lastObjectMotion = motion;
    },
    paintInstances(...args: Parameters<typeof surfaces.instances.update>) {
      if (surfaces.instances.update(...args)) studioBoundsDirty = true;
    },
    paintRadialArray: radialPreview.update,
    showMoveHandle(target: MoveTarget | null, position?: Vec3, plane?: MovePlane, object?: ObjectHandle) {
      moveTarget = target;
      objectHandle = object;
      const pivot = object?.target.pivot ?? position;
      if ((target || object) && pivot) {
        movePlane = plane && { point: new Vector3(...plane.point), normal: new Vector3(...plane.normal) };
        handle.position.set(...pivot);
        handle.scale.setScalar(1);
        if (movePlane) handle.quaternion.setFromUnitVectors(new Vector3(0, 0, 1), movePlane.normal);
        else handle.quaternion.identity();
        transform.setSpace(movePlane ? 'local' : 'world');
        transform.setMode(object?.mode ?? 'translate');
        transform.showZ = !movePlane;
        transform.attach(handle);
      } else {
        movePlane = undefined;
        transform.detach();
      }
      requestDraw();
    },
    frameOrigin() { setView(activeView); },
    framePoint(point: Vec3) {
      const target = new Vector3(...point);
      camera.position.add(target.clone().sub(orbit.target));
      orbit.target.copy(target);
      orbit.update();
      requestDraw();
    },
  };
}
