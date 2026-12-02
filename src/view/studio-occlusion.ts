import { DoubleSide, PerspectiveCamera, Vector2 } from 'three';
import type { OrthographicCamera, Scene, WebGLRenderer } from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { FXAAPass } from 'three/addons/postprocessing/FXAAPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';

type ViewCamera = PerspectiveCamera | OrthographicCamera;

export function createOcclusion(renderer: WebGLRenderer, scene: Scene, camera: ViewCamera) {
  const composer = new EffectComposer(renderer);
  const beauty = new RenderPass(scene, camera);
  const ao = new GTAOPass(scene, camera);
  const output = new OutputPass();
  const antialias = new FXAAPass();
  ao.blendIntensity = 0.86;
  ao.normalMaterial.side = DoubleSide;
  ao.updateGtaoMaterial({ samples: 16, distanceFallOff: 0.85 });
  ao.updatePdMaterial({ samples: 12, radius: 5 });
  for (const pass of [beauty, ao, output, antialias]) composer.addPass(pass);
  const size = new Vector2();
  let resolution = '';

  return {
    render(view: ViewCamera, radius: number) {
      if (ao.camera !== view) {
        ao.camera = beauty.camera = view;
        ao.gtaoMaterial.defines.PERSPECTIVE_CAMERA = view instanceof PerspectiveCamera ? 1 : 0;
        ao.gtaoMaterial.needsUpdate = true;
      }
      renderer.getSize(size);
      const ratio = Math.min(renderer.getPixelRatio(), 1.25);
      const stamp = `${size.x}:${size.y}:${ratio}`;
      if (stamp !== resolution) {
        composer.setPixelRatio(ratio);
        composer.setSize(size.x, size.y);
        resolution = stamp;
      }
      ao.updateGtaoMaterial({ radius: radius * 0.23, thickness: radius * 0.33 });
      composer.render();
    },
    dispose() {
      ao.dispose();
      // These two materials are not released by GTAOPass.dispose in Three r187.
      ao.gtaoMaterial.dispose();
      ao.blendMaterial.dispose();
      output.dispose();
      antialias.dispose();
      composer.dispose();
    },
  };
}
