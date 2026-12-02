import { Camera, GLSL3, Mesh, PlaneGeometry, Scene, ShaderMaterial } from 'three';
import type { Texture, WebGLRenderTarget, WebGLRenderer } from 'three';
import { shaderChannels } from './material-shader.ts';

export function createBakeResolve(source: Texture) {
  const scene = new Scene(), camera = new Camera(), geometry = new PlaneGeometry(2, 2);
  const material = new ShaderMaterial({
    glslVersion: GLSL3, depthTest: false, depthWrite: false, toneMapped: false,
    uniforms: { supersampled: { value: source }, bakeChannel: { value: 0 } },
    vertexShader: /* glsl */`
      void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }
    `,
    fragmentShader: /* glsl */`
      uniform sampler2D supersampled;
      uniform int bakeChannel;
      out vec4 pixel;

      vec3 decodeSrgb(vec3 c) {
        return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c));
      }
      vec3 encodeSrgb(vec3 c) {
        return mix(12.92 * c, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
      }
      void main() {
        ivec2 first = 2 * ivec2(gl_FragCoord.xy);
        vec3 sum = vec3(0.0);
        float weight = 0.0;
        bool srgb = bakeChannel == ${shaderChannels.indexOf('Base color')} || bakeChannel == ${shaderChannels.indexOf('Emission')};
        bool normal = bakeChannel == ${shaderChannels.indexOf('Normal')};
        for (int y = 0; y < 2; y++) for (int x = 0; x < 2; x++) {
          vec4 value = texelFetch(supersampled, first + ivec2(x, y), 0);
          // Element IDs are categorical. Select a covered subsample instead of inventing a blended ID.
          if (bakeChannel == ${shaderChannels.indexOf('Element ID')} && value.a > 0.0) { pixel = vec4(value.rgb, 1.0); return; }
          vec3 rgb = srgb ? decodeSrgb(value.rgb) : value.rgb;
          if (normal) rgb = rgb * 2.0 - 1.0;
          sum += rgb * value.a;
          weight += value.a;
        }
        if (weight == 0.0) { pixel = vec4(0.0); return; }
        vec3 rgb = sum / weight;
        if (srgb) rgb = encodeSrgb(rgb);
        if (normal) rgb = normalize(rgb) * 0.5 + 0.5;
        pixel = vec4(rgb, 1.0);
      }
    `,
  });
  const quad = new Mesh(geometry, material);
  quad.frustumCulled = false;
  scene.add(quad);
  return {
    draw(renderer: WebGLRenderer, target: WebGLRenderTarget, channel: number) {
      material.uniforms.bakeChannel.value = channel;
      renderer.setRenderTarget(target);
      renderer.render(scene, camera);
    },
    dispose() { material.dispose(); geometry.dispose(); },
  };
}
