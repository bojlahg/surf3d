import {
  AxesHelper,
  Mesh,
  MeshBasicMaterial,
  MOUSE,
  OrthographicCamera,
  PerspectiveCamera,
  Scene,
  SphereGeometry,
  Vector3,
  WebGLRenderer,
} from 'three';
import type { LineBasicMaterial } from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { chooseWorkplane } from '../tools/plane-snap';
import type { Workplane } from '../tools/plane-snap';
import { createWorkplaneGrid } from './workplane';

const viewPositions = {
  perspective: [9, 7, 11],
  front: [0, 0, 12],
  right: [12, 0, 0],
  top: [0, 12, 0],
} as const;

export type View = keyof typeof viewPositions;
export type PlaneMode = Workplane | 'auto';

export function createViewport(container: HTMLElement, onPlaneChange: (plane: Workplane) => void) {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('webgl2', { antialias: true, alpha: true });
  if (!context) return;

  const renderer = new WebGLRenderer({ canvas, context });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  container.prepend(canvas);

  const scene = new Scene();
  const workplane = createWorkplaneGrid();
  const axes = new AxesHelper(3);
  axes.setColors(0xf98992, 0x99d9a0, 0x8ebffc);
  const axesMaterial = axes.material as LineBasicMaterial;
  axesMaterial.depthTest = false;
  axes.renderOrder = 1;
  const origin = new Mesh(new SphereGeometry(0.075), new MeshBasicMaterial({ color: 0xf4f5f7 }));
  scene.add(workplane.grid, axes, origin);

  const perspective = new PerspectiveCamera(45, 1, 0.01, 2000);
  const orthographic = new OrthographicCamera(-8, 8, 8, -8, 0.01, 2000);
  let camera: PerspectiveCamera | OrthographicCamera = perspective;
  let activeView: View = 'perspective';
  let controls: OrbitControls | undefined;
  let planeMode: PlaneMode = 'auto';
  let activePlane: Workplane | undefined;
  let cameraGesture = false;
  const direction = new Vector3();

  function draw() {
    if (!cameraGesture) {
      const plane = planeMode === 'auto' ? chooseWorkplane(camera.getWorldDirection(direction), activePlane) : planeMode;
      if (plane !== activePlane) {
        activePlane = plane;
        workplane.setPlane(plane);
        onPlaneChange(plane);
      }
    }
    renderer.render(scene, camera);
  }

  function resize() {
    const { clientWidth: width, clientHeight: height } = container;
    if (width === 0 || height === 0) return;

    const aspect = width / height;
    perspective.aspect = aspect;
    perspective.updateProjectionMatrix();
    orthographic.left = -orthographic.top * aspect;
    orthographic.right = orthographic.top * aspect;
    orthographic.updateProjectionMatrix();
    renderer.setSize(width, height, false);
    draw();
  }

  function setView(view: View) {
    controls?.dispose();
    cameraGesture = false;
    activeView = view;
    camera = view === 'perspective' ? perspective : orthographic;
    camera.up.set(0, view === 'top' ? 0 : 1, view === 'top' ? -1 : 0);
    const [x, y, z] = viewPositions[view];
    camera.position.set(x, y, z);
    camera.zoom = 1;
    camera.updateProjectionMatrix();

    controls = new OrbitControls(camera, canvas);
    controls.enableRotate = view === 'perspective';
    controls.mouseButtons = { LEFT: null, MIDDLE: MOUSE.PAN, RIGHT: MOUSE.ROTATE };
    controls.minDistance = 0.25;
    controls.maxDistance = 100;
    controls.minZoom = 0.1;
    controls.maxZoom = 64;
    controls.addEventListener('start', () => { cameraGesture = true; });
    controls.addEventListener('change', draw);
    controls.addEventListener('end', () => {
      cameraGesture = false;
      draw();
    });
    draw();
  }

  setView('perspective');
  resize();
  new ResizeObserver(resize).observe(container);

  return {
    setView,
    setPlaneMode(mode: PlaneMode) {
      planeMode = mode;
      draw();
    },
    setGridVisible(visible: boolean) {
      workplane.grid.visible = visible;
      draw();
    },
    frameOrigin() {
      setView(activeView);
    },
  };
}
