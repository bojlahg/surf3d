import { BufferGeometry, Camera, DirectionalLight, Float32BufferAttribute, HemisphereLight, Mesh,
  PerspectiveCamera, Scene, Uint32BufferAttribute, Vector3, WebGLRenderer, WebGLRenderTarget } from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { createBakeMaterial, createMaterialUniforms, createPreviewMaterial, shaderChannels,
  updateMaterialUniforms } from '../../src/material-studio/material-shader.ts';
import { assignPreset, library } from '../../src/material-studio/model.ts';

const tile = 24;
const normals = [
  [1.002, 1, 0.09], [1, 1.002, 0.09],
  [1.002, 0.09, 1], [1, 0.09, 1.002],
  [0.09, 1.002, 1], [0.09, 1, 1.002],
].map(([x, y, z]) => new Vector3(x, y, z).normalize().toArray());
const columns = normals.length;
const width = tile * columns, height = tile * shaderChannels.length;
// Tangent-space normals and categorical element IDs can change with the surface basis.
const channels = shaderChannels.map((name, index) => ({ name, index })).filter(({ name }) => name !== 'Normal' && name !== 'Element ID');

export function verifyMirroredUv(renderer: WebGLRenderer) {
  const plane = [-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0];
  const cards = new BufferGeometry()
    .setAttribute('position', new Float32BufferAttribute([...plane, ...plane], 3))
    .setAttribute('normal', new Float32BufferAttribute(Array.from({ length: 8 }, () => [0, 0, 1]).flat(), 3))
    .setAttribute('uv', new Float32BufferAttribute([0, 0, 0.5, 0, 0.5, 1, 0, 1, 1, 0, 0.5, 0, 0.5, 1, 1, 1], 2))
    .setIndex([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]);
  const material = createBakeMaterial(assignPreset('oak'));
  // A known height gradient makes the expected handedness independent of a preset's detail.
  material.fragmentShader = material.fragmentShader.replace('  s.rough = clamp(s.rough, 0.04, 1.0);',
    '  s.height = 0.35 * point.x + 0.20 * point.y;');
  material.uniforms.studioChannel.value = shaderChannels.indexOf('Normal');
  const scene = new Scene(), camera = new Camera(), target = new WebGLRenderTarget(64, 32);
  const mesh = new Mesh(cards, material);
  mesh.frustumCulled = false;
  scene.add(mesh);
  const previous = renderer.getRenderTarget(), left = new Uint8Array(4), right = new Uint8Array(4);
  try {
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
    renderer.readRenderTargetPixels(target, 16, 16, 1, 1, left);
    renderer.readRenderTargetPixels(target, 48, 16, 1, 1, right);
    if (!(left[0] < 110 && right[0] > 145 && Math.abs(left[0] + right[0] - 255) < 3
        && left[1] < 120 && Math.abs(left[1] - right[1]) < 2 && Math.abs(left[2] - right[2]) < 2)) {
      throw new Error(`Inconsistent mirrored tangent-space normals: ${left} / ${right}`);
    }
  } finally {
    renderer.setRenderTarget(previous);
    cards.dispose();
    material.dispose();
    target.dispose();
  }
}

function probeGeometry() {
  const uv: number[] = [], indices: number[] = [], vertexNormals: number[] = [];
  for (let row = 0; row < shaderChannels.length; row++) for (let col = 0; col < columns; col++) {
    const i = uv.length / 2;
    const left = col / columns, right = (col + 1) / columns;
    const bottom = row / shaderChannels.length, top = (row + 1) / shaderChannels.length;
    uv.push(left, bottom, right, bottom, right, top, left, top);
    indices.push(i, i + 1, i + 2, i, i + 2, i + 3);
    for (let vertex = 0; vertex < 4; vertex++) vertexNormals.push(...normals[col]);
  }
  return new BufferGeometry()
    .setAttribute('position', new Float32BufferAttribute(new Float32Array(vertexNormals.length), 3))
    .setAttribute('normal', new Float32BufferAttribute(vertexNormals, 3))
    .setAttribute('uv', new Float32BufferAttribute(uv, 2))
    .setIndex(new Uint32BufferAttribute(indices, 1));
}

function measure(pixels: Uint8Array) {
  let max = 0, channel = '';
  for (const { name, index } of channels) for (let y = 1; y < tile - 1; y++) for (let col = 0; col < columns; col += 2) {
    const start = ((index * tile + y) * width + col * tile) * 4;
    for (let x = 1; x < tile - 1; x++) for (let c = 0; c < 3; c++) {
      const i = start + x * 4 + c;
      const delta = Math.abs(pixels[i] - pixels[i + tile * 4]);
      if (delta > max) {
        max = delta;
        channel = name;
      }
    }
  }
  return { max, channel, covered: pixels.every((value, i) => i % 4 !== 3 || value === 255) };
}

export async function auditMaterials(onProgress?: (completed: number) => void) {
  const renderer = new WebGLRenderer();
  renderer.debug.onShaderError = (gl, program, vertex, fragment) => {
    throw new Error([gl.getProgramInfoLog(program), gl.getShaderInfoLog(vertex), gl.getShaderInfoLog(fragment)].join('\n'));
  };
  const world = new Scene(), diffuse = new DirectionalLight(0xffffff, 2.0);
  diffuse.position.set(1, 3, 2);
  world.add(diffuse, new HemisphereLight(0xf0f5ff, 0xb2a080, 0.9));
  const camera = new PerspectiveCamera(36, 1, 0.004, 15);
  camera.position.set(0.85, 0.62, 0.91);
  camera.lookAt(0, 0, 0);
  const rendered = new WebGLRenderTarget(52, 52);
  const atlas = new WebGLRenderTarget(width, height), bakeCamera = new Camera(), bakeScene = new Scene();
  const cards = probeGeometry(), box = new RoundedBoxGeometry(0.52, 0.46, 0.41, 2, 0.06);
  const first = assignPreset(library[0].id), size = [0.52, 0.46, 0.41] as const;
  const bake = createBakeMaterial(first, 'xz', size);
  const uniforms = createMaterialUniforms(first, 'xz', size);
  Object.assign(bake.uniforms, uniforms);
  // Pack the real baker's outputs in rows so all materials take just one readback each.
  bake.fragmentShader = bake.fragmentShader.replace('uniform int studioChannel;', '')
    .replace('void main() {', `void main() { int studioChannel = int(gl_FragCoord.y) / ${tile};`);
  const probe = new Mesh(cards, bake);
  probe.frustumCulled = false;
  bakeScene.add(probe);
  const live = createPreviewMaterial(uniforms, true);
  world.add(new Mesh(box, live));
  const pixels = new Uint8Array(width * height * 4), materials = [];
  try {
    verifyMirroredUv(renderer);
    for (const preset of library) {
      const assignment = assignPreset(preset.id, undefined, 17);
      updateMaterialUniforms(uniforms, assignment, bake, live);
      const extent = assignment.size * 0.52, position = cards.getAttribute('position');
      for (let i = 0; i < position.count; i += 4) {
        position.setXYZ(i, -extent * 0.86, -extent, 0.17 * extent);
        position.setXYZ(i + 1, extent * 0.94, -extent, 0.17 * extent);
        position.setXYZ(i + 2, extent * 0.94, extent * 0.82, 0.17 * extent);
        position.setXYZ(i + 3, -extent * 0.86, extent * 0.82, 0.17 * extent);
      }
      position.needsUpdate = true;
      renderer.setRenderTarget(atlas);
      renderer.render(bakeScene, bakeCamera);
      renderer.readRenderTargetPixels(atlas, 0, 0, width, height, pixels);
      renderer.setRenderTarget(rendered);
      renderer.render(world, camera);
      materials.push({ id: preset.id, name: preset.name, ...measure(pixels) });
      if (materials.length % 40 === 0) {
        onProgress?.(materials.length);
        await new Promise(resolve => setTimeout(resolve, 0));
      }
    }
    return { materials };
  } finally {
    box.dispose();
    cards.dispose();
    live.dispose();
    bake.dispose();
    atlas.dispose();
    rendered.dispose();
    renderer.dispose();
  }
}
