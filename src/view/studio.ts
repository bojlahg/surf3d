import {
  Box3, BufferGeometry, Color, DirectionalLight, Float32BufferAttribute, HemisphereLight,
  Mesh, MeshStandardMaterial, NeutralToneMapping, NoToneMapping, Sphere, Vector3,
} from 'three';
import type { OrthographicCamera, PerspectiveCamera, Scene, WebGLRenderer } from 'three';

type ViewCamera = PerspectiveCamera | OrthographicCamera;

export interface StudioSettings {
  occlusion: boolean;
  shadows: boolean;
  backdrop: 'sweep' | 'floor' | 'none';
  ground: 'model' | 'origin';
  modelColor: string;
  backdropColor: string;
  exposure: number;
  guides: boolean;
}

export const defaultStudioSettings: Readonly<StudioSettings> = {
  occlusion: true, shadows: true, backdrop: 'sweep', ground: 'model',
  modelColor: '#bd8264', backdropColor: '#7e919d', exposure: 1, guides: false,
};
const keyOffset = new Vector3(-3.5, 6, 4);
const fillOffset = new Vector3(4, 2, 1);
const rimOffset = new Vector3(2, 4, -5);

function stageGeometry(sweep: boolean) {
  const profile = [[24, 0], [-2, 0]];
  if (sweep) {
    for (let i = 1; i <= 24; i++) {
      const angle = (Math.PI / 2) * i / 24;
      profile.push([-2 - Math.sin(angle), 1 - Math.cos(angle)]);
    }
    profile.push([-3, 16]);
  } else profile[1][0] = -24;

  const positions = profile.flatMap(([z, y]) => [-24, y, z, 24, y, z]);
  const indices = profile.slice(1).flatMap((_, i) => {
    const a = i * 2;
    return [a, a + 1, a + 2, a + 1, a + 3, a + 2];
  });
  const geometry = new BufferGeometry().setAttribute('position', new Float32BufferAttribute(positions, 3)).setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

export function createStudio(renderer: WebGLRenderer, scene: Scene, requestDraw: () => void) {
  const key = new DirectionalLight(0xffe8d3, 2.55);
  const fill = new DirectionalLight(0xccdeff, 0.65);
  const rim = new DirectionalLight(0xf4f7ff, 1.5);
  const sky = new HemisphereLight(0xe8f2ff, 0x887363, 1.08);
  const ground = new MeshStandardMaterial({ roughness: 0.89 });
  const floor = new Mesh(stageGeometry(false), ground);
  const sweep = new Mesh(stageGeometry(true), ground);
  const background = new Color();
  const visibleBounds = new Box3();
  const sphere = new Sphere();
  const cameraDirection = new Vector3();
  let settings = defaultStudioSettings;
  let createOcclusion: typeof import('./studio-occlusion.ts').createOcclusion | undefined;
  let loadingOcclusion: Promise<void> | undefined;
  let occlusion: ReturnType<NonNullable<typeof createOcclusion>> | undefined;
  let active = false;

  key.shadow.mapSize.setScalar(Math.min(2048, renderer.capabilities.maxTextureSize));
  key.shadow.radius = 9;
  key.shadow.intensity = 0.77;
  key.shadow.bias = -0.00012;
  floor.receiveShadow = sweep.receiveShadow = true;
  scene.add(key, key.target, fill, fill.target, rim, rim.target, sky, floor, sweep);

  function fit() {
    if (visibleBounds.isEmpty()) sphere.set(sphere.center.set(0, 0, 0), 1);
    else visibleBounds.getBoundingSphere(sphere);
    const r = sphere.radius = Math.max(sphere.radius, 0.001);
    const center = sphere.center;
    const y = settings.ground === 'model' && !visibleBounds.isEmpty() ? visibleBounds.min.y : 0;
    for (const stage of [floor, sweep]) {
      stage.position.set(center.x, y - r * 0.0005, center.z);
      stage.scale.setScalar(r);
    }
    key.target.position.copy(center);
    fill.target.position.copy(center);
    rim.target.position.copy(center);
    key.position.copy(center).addScaledVector(keyOffset, r);
    fill.position.copy(center).addScaledVector(fillOffset, r);
    rim.position.copy(center).addScaledVector(rimOffset, r);
    const field = r * 2.3;
    Object.assign(key.shadow.camera, { left: -field, right: field, bottom: -field, top: field, near: r * 0.04, far: r * 14 });
    key.shadow.camera.updateProjectionMatrix();
    key.shadow.normalBias = r * 0.0016;
    renderer.shadowMap.needsUpdate = active && settings.shadows;
  }

  function configure(next: Readonly<StudioSettings>, enabled: boolean) {
    const refit = active !== enabled || settings.ground !== next.ground || settings.shadows !== next.shadows;
    active = enabled;
    settings = next;
    key.visible = fill.visible = rim.visible = sky.visible = active;
    key.castShadow = renderer.shadowMap.enabled = active && settings.shadows;
    renderer.shadowMap.autoUpdate = !active;
    renderer.toneMapping = active ? NeutralToneMapping : NoToneMapping;
    renderer.toneMappingExposure = active ? settings.exposure : 1;
    scene.background = active ? background.set(settings.backdropColor) : null;
    ground.color.set(settings.backdropColor);
    floor.visible = active && settings.backdrop === 'floor';
    sweep.visible = active && settings.backdrop === 'sweep';
    if (refit) fit();
    if (!active || !settings.occlusion) releaseOcclusion();
    if (!key.castShadow && key.shadow.map) {
      key.shadow.map.dispose();
      key.shadow.map = null;
    }
  }

  function releaseOcclusion() {
    occlusion?.dispose();
    occlusion = undefined;
  }

  configure(settings, false);
  return {
    configure,
    releaseOcclusion,
    fit(bounds: Box3) { visibleBounds.copy(bounds); fit(); },
    render(camera: ViewCamera) {
      camera.getWorldDirection(cameraDirection);
      const hasHorizon = Math.hypot(cameraDirection.x, cameraDirection.z) > 0.08;
      sweep.visible = settings.backdrop === 'sweep' && hasHorizon;
      floor.visible = settings.backdrop === 'floor' || (settings.backdrop === 'sweep' && !hasHorizon);
      if (sweep.visible) sweep.rotation.y = Math.atan2(-cameraDirection.x, -cameraDirection.z);
      if (settings.occlusion && renderer.extensions.has('EXT_color_buffer_float')) {
        if (createOcclusion) {
          occlusion ??= createOcclusion(renderer, scene, camera);
          occlusion.render(camera, sphere.radius);
          return;
        }
        // Load the post-processing shaders when a viewport first requests AO.
        loadingOcclusion ??= import('./studio-occlusion.ts').then(module => {
          createOcclusion = module.createOcclusion;
          if (active && settings.occlusion) requestDraw();
        }).catch(error => console.warn('Studio ambient occlusion could not be loaded.', error));
      }
      renderer.render(scene, camera);
    },
  };
}
