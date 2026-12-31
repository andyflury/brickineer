// The one light setup of every three.js scene: room environment light, one key light that moves with the camera and neutral tone mapping.
import { DirectionalLight, NeutralToneMapping, PMREMGenerator } from "three";
import type { Camera, Scene, Texture, WebGLRenderer } from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

export const ENVIRONMENT_INTENSITY = 0.8;
export const KEY_INTENSITY = 1.5;
export const KEY_POSITION: readonly [number, number, number] = [-0.64, 0.61, 0.47]; // camera space, towards the key light from what the camera looks at: upper left, on the camera's side
export const ROOM_BLUR = 0.04; // PMREM blur sigma, radians

const environments = new WeakMap<WebGLRenderer, Texture>();

function environment(renderer: WebGLRenderer): Texture {
  let texture = environments.get(renderer);
  if (!texture) {
    const pmrem = new PMREMGenerator(renderer);
    texture = pmrem.fromScene(new RoomEnvironment(), ROOM_BLUR).texture;
    pmrem.dispose();
    environments.set(renderer, texture);
  }
  return texture;
}

// Sets the renderer's tone mapping and lights the scene for `camera`: the key light and its target are the camera's children, so the key keeps its place in the picture wherever the camera turns. Adds the camera to the scene when it has no parent. Call it once per camera. The environment texture is made once per renderer.
export function light(renderer: WebGLRenderer, scene: Scene, camera: Camera): void {
  renderer.toneMapping = NeutralToneMapping;
  renderer.toneMappingExposure = 1;
  scene.environment = environment(renderer);
  scene.environmentIntensity = ENVIRONMENT_INTENSITY;
  if (camera.parent === null) scene.add(camera);
  const key = new DirectionalLight(0xffffff, KEY_INTENSITY);
  key.target.position.set(0, 0, -1);
  key.position.set(KEY_POSITION[0], KEY_POSITION[1], KEY_POSITION[2] - 1);
  camera.add(key, key.target);
}

// Makes the scene's environment texture anew after the renderer's lost WebGL context was restored: the texture's pixels went with the context. The key light stays as it is.
export function relight(renderer: WebGLRenderer, scene: Scene): void {
  environments.delete(renderer);
  scene.environment = environment(renderer);
}
