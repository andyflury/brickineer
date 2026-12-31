// Runs in headless Chromium. Exposes renderViews, renderShots, renderCamera and renderSheet, which load models through LDrawLoader and return PNG data URLs, renderPart, which does so for a part's picture as WebP, and sheetOf, which lays such pictures into one.
import * as THREE from "three";
import { LDrawLoader } from "three/addons/loaders/LDrawLoader.js";
import { LDrawConditionalLineMaterial } from "three/addons/materials/LDrawConditionalLineMaterial.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { GTAOPass } from "three/addons/postprocessing/GTAOPass.js";
import { SimplexNoise } from "three/addons/math/SimplexNoise.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { light } from "/light.js";

const COLOURS = {
  stud: "#e6194b", "anti-stud": "#f58231", pin: "#00a000", "pin-hole": "#0050ff", axle: "#a000c8", "axle-hole": "#ff00c8",
  bar: "#008080", "bar-hole": "#00b0b0", clip: "#808000", notch: "#b0a000", finger: "#a06000", ball: "#7000ff", socket: "#c04080",
  towball: "#00a0ff", "towball-socket": "#003060", "cv-ball": "#c02000", "cv-cup": "#ff9060", spindle: "#40c000",
  generic: "#606060", "other-cyl": "#000000",
};

// Unit direction from the model towards the camera, in display coordinates (Y up, front faces +Z).
const VIEWS = {
  iso: [1, 0.8, 1], "iso-back": [-1, 0.8, -1], "iso-low": [-1, -0.7, 1], front: [0, 0, 1], back: [0, 0, -1],
  left: [-1, 0, 0], right: [1, 0, 0], top: [0, 1, 0], bottom: [0, -1, 0],
};

const loader = new LDrawLoader();
loader.smoothNormals = true;
loader.setConditionalLineMaterial(LDrawConditionalLineMaterial);
loader.setPartsLibraryPath("/ldraw/");
await loader.preloadMaterials("/ldraw/LDConfig.ldr");

const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, alpha: false });
renderer.setClearColor(0xffffff);

function buildScene(model) {
  const scene = new THREE.Scene();
  scene.add(model);
  return scene;
}

// The camera looking along `towards` (from the model towards the camera), lit by the key light it carries; the caller removes it from the scene after rendering.
function litCamera(scene, towards, box) {
  const camera = makeCamera(towards, box);
  light(renderer, scene, camera);
  return camera;
}

// Linear white far above 1, so neutral tone mapping writes it as pure white through the composer.
const WHITE = new THREE.Color(40, 40, 40);

// The noise by which GTAO's result is smoothed, 64 x 64 RGBA like its own but from a fixed seed: the same model gives the same picture every time.
const NOISE = (() => {
  let seed = 1;
  const simplex = new SimplexNoise({ random: () => (seed = (seed * 16807) % 2147483647) / 2147483647 });
  return Uint8Array.from({ length: 64 * 64 * 4 }, (_, k) => {
    const [x, y, c] = [Math.floor(k / 256), Math.floor(k / 4) % 64, k % 4];
    return (simplex.noise(x + 64 * (c % 2), y + 64 * Math.floor(c / 2)) * 0.5 + 0.5) * 255;
  });
})();

// Renders one view through ambient occlusion (GTAO) onto the renderer's canvas.
function renderWithOcclusion(scene, camera, width, height = width) {
  const composer = new EffectComposer(renderer);
  composer.setPixelRatio(1);
  composer.setSize(width, height);
  composer.addPass(new RenderPass(scene, camera));
  const gtao = new GTAOPass(scene, camera, width, height);
  gtao.blendIntensity = 1;
  gtao.pdNoiseTexture.image.data.set(NOISE);
  gtao.updateGtaoMaterial({ radius: 40, distanceExponent: 1, thickness: 60, scale: 1.5, samples: 16, distanceFallOff: 1, screenSpaceRadius: false });
  gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 8, radiusExponent: 1, rings: 2, samples: 16 });
  composer.addPass(gtao);
  composer.addPass(new OutputPass());
  scene.background = WHITE;
  composer.render();
  scene.background = null;
  gtao.dispose();
  composer.dispose();
}

function makeCamera(towards, box) {
  const centre = box.getCenter(new THREE.Vector3());
  const radius = Math.max(box.getBoundingSphere(new THREE.Sphere()).radius, 10) * 1.1;
  const dir = new THREE.Vector3(...towards).normalize();
  const camera = new THREE.OrthographicCamera(-radius, radius, radius, -radius, 0.1, radius * 8);
  camera.position.copy(centre).addScaledVector(dir, radius * 4);
  camera.up.set(0, 1, 0);
  if (Math.abs(dir.y) > 0.99) camera.up.set(0, 0, -Math.sign(dir.y));
  camera.lookAt(centre);
  camera.updateMatrixWorld();
  return camera;
}

function setGhost(model, opacity) {
  const seen = new Set();
  model.traverse((o) => {
    if (o.isConditionalLine) o.visible = false;
    if (!o.isMesh || !o.material) return;
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      if (seen.has(m)) continue;
      seen.add(m);
      m.transparent = opacity < 1;
      m.opacity = opacity;
      m.depthWrite = opacity >= 1;
      m.side = THREE.DoubleSide;
    }
  });
}

// Draws one connector: dot at the seat, shaft to the far end, arrowhead at the tip, name next to the tip; a derived connector is dashed and its name starred.
function drawConnector(ctx, camera, c, ox, oy, w, h, placed) {
  const toScreen = (p) => {
    const v = new THREE.Vector3(p[0], -p[1], -p[2]).project(camera);
    return [ox + ((v.x + 1) / 2) * w, oy + ((1 - v.y) / 2) * h];
  };
  const tipPoint = c.mid.map((v, i) => v + (c.axis[i] * c.length) / 2);
  const [bx, by] = toScreen(c.base);
  const [tx, ty] = toScreen(tipPoint);
  const colour = COLOURS[c.type];
  const derived = c.source.startsWith("derived:");
  ctx.strokeStyle = colour;
  ctx.fillStyle = colour;
  ctx.lineWidth = 3;
  ctx.setLineDash(derived ? [6, 4] : []);
  ctx.beginPath();
  ctx.moveTo(bx, by);
  ctx.lineTo(tx, ty);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.beginPath();
  ctx.arc(bx, by, 5, 0, Math.PI * 2);
  ctx.fill();
  const angle = Math.atan2(ty - by, tx - bx);
  if (Math.hypot(tx - bx, ty - by) > 8) {
    ctx.beginPath();
    ctx.moveTo(tx, ty);
    ctx.lineTo(tx - 12 * Math.cos(angle - 0.45), ty - 12 * Math.sin(angle - 0.45));
    ctx.lineTo(tx - 12 * Math.cos(angle + 0.45), ty - 12 * Math.sin(angle + 0.45));
    ctx.closePath();
    ctx.fill();
  }
  ctx.font = "bold 13px sans-serif";
  const text = derived ? `${c.name}*` : c.name;
  const tw = ctx.measureText(text).width;
  let lx = tx + 6;
  let ly = ty - 6;
  for (let i = 0; i < 12 && placed.some((b) => Math.abs(b[0] - lx) < tw && Math.abs(b[1] - ly) < 14); i += 1) ly += 14;
  placed.push([lx, ly]);
  ctx.fillStyle = "rgba(255,255,255,0.8)";
  ctx.fillRect(lx - 1, ly - 12, tw + 2, 15);
  ctx.fillStyle = colour;
  ctx.fillText(text, lx, ly);
}

function drawLegend(ctx, connectors, x, y) {
  ctx.font = "bold 14px sans-serif";
  for (const type of [...new Set(connectors.map((c) => c.type))]) {
    const count = connectors.filter((c) => c.type === type).length;
    ctx.fillStyle = COLOURS[type];
    ctx.fillRect(x, y - 11, 14, 14);
    ctx.fillText(`${type} x${count}`, x + 18, y);
    x += ctx.measureText(`${type} x${count}`).width + 34;
  }
  if (connectors.some((c) => c.source.startsWith("derived:"))) {
    ctx.fillStyle = "#000";
    ctx.fillText("* dashed: derived from LDraw hole primitives", x, y);
  }
}

const STRAND_RADIUS = 1.5; // LDU
const isPart = (o) => ["Part", "Unofficial_Part"].includes(o.userData.type);

// Lines a model file draws itself, not inside a part, are strands: each segment also gets a tube in the colour's main value.
function thickenStrands(group) {
  const strands = [];
  group.traverse((o) => {
    if (o.isLineSegments && !o.isConditionalLine && o.parent && !isPart(o.parent)) strands.push(o);
  });
  const up = new THREE.Vector3(0, 1, 0);
  for (const line of strands) {
    const p = line.geometry.getAttribute("position");
    const materials = Array.isArray(line.material) ? line.material : [line.material];
    const ranges = line.geometry.groups.length > 0 ? line.geometry.groups : [{ start: 0, count: p.count, materialIndex: 0 }];
    for (const r of ranges) {
      const main = loader.getMaterial(String(materials[r.materialIndex ?? 0].userData.code));
      const material = new THREE.MeshStandardMaterial({ color: main ? main.color : 0x000000, roughness: 0.8 });
      for (let i = r.start; i + 1 < r.start + r.count; i += 2) {
        const a = new THREE.Vector3().fromBufferAttribute(p, i);
        const b = new THREE.Vector3().fromBufferAttribute(p, i + 1);
        const tube = new THREE.Mesh(new THREE.CylinderGeometry(STRAND_RADIUS, STRAND_RADIUS, a.distanceTo(b), 8), material);
        tube.position.copy(a).add(b).multiplyScalar(0.5);
        tube.quaternion.setFromUnitVectors(up, b.clone().sub(a).normalize());
        line.parent.add(tube);
      }
    }
  }
}

const holdsParts = (o) => o.children.some((c) => isPart(c) || holdsParts(c));
const drawsItself = (o) => o.children.some((c) => c.isMesh || c.isLineSegments);

async function load(url) {
  const group = await loader.loadAsync(url);
  thickenStrands(group);
  group.rotation.x = Math.PI;
  group.updateMatrixWorld(true);
  return group;
}

// Moves a camera onto a focus, a box of display coordinates, and hides every part whose middle stands in front of the box, each part by itself of one that only puts others together, such as a servo with its cable; `whole` is the model's box, which stays visible behind it. Returns what shows the hidden parts again.
function closeUp(camera, towards, { centre, half, reach }, whole, model) {
  const dir = new THREE.Vector3(...towards).normalize();
  const middle = new THREE.Vector3(...centre);
  const front = dir.dot(middle) + dir.toArray().reduce((sum, v, i) => sum + Math.abs(v) * half[i], 0) + 1;
  const hidden = [];
  const look = (o) => {
    if (!isPart(o) || (holdsParts(o) && !drawsItself(o))) return o.children.forEach(look);
    if (new THREE.Box3().setFromObject(o).getCenter(new THREE.Vector3()).dot(dir) > front) hidden.push(o);
  };
  look(model);
  for (const o of hidden) o.visible = false;
  const size = whole.getSize(new THREE.Vector3()).length();
  camera.position.copy(middle).addScaledVector(dir, 2 * size);
  Object.assign(camera, { left: -reach, right: reach, top: reach, bottom: -reach, near: 0.1, far: 4 * size });
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
  return () => hidden.forEach((o) => { o.visible = true; });
}

// A model as it is drawn solid: its scene and its box.
async function sceneOf(url) {
  const model = await load(url);
  setGhost(model, 1);
  return { model, scene: buildScene(model), box: new THREE.Box3().setFromObject(model) };
}

// Draws a model seen along `towards` onto the renderer's canvas, `size` pixels square; `focus` frames a box instead of the model.
function drawView({ model, scene, box }, towards, focus, size) {
  const camera = litCamera(scene, towards, box);
  const restore = focus ? closeUp(camera, towards, focus, box, model) : () => {};
  renderWithOcclusion(scene, camera, size);
  restore();
  scene.remove(camera);
}

// One PNG per view at the given size; `directions` names further views by their direction towards the camera. Without `edges` no line is drawn; strings and hoses are bodies and stay.
window.renderViews = async ({ url, views, size, directions, edges }) => {
  const drawn = await sceneOf(url);
  if (!edges) drawn.model.traverse((o) => { if (o.isLineSegments) o.visible = false; });
  renderer.setSize(size, size);
  const images = {};
  for (const view of views) {
    drawView(drawn, directions[view] ?? VIEWS[view], null, size);
    images[view] = renderer.domElement.toDataURL("image/png");
  }
  return images;
};

// A canvas filled with the CSS colour `ground`.
function groundOf(width, height, ground) {
  const picture = document.createElement("canvas");
  picture.width = width;
  picture.height = height;
  const ctx = picture.getContext("2d");
  ctx.fillStyle = ground;
  ctx.fillRect(0, 0, width, height);
  return { picture, ctx };
}

const builds = new Map(); // by url, each loaded once for all pictures of the page

// One PNG of several shots, `columns` in a row of cells `cell` pixels square, each with its title at the top left; `shot.build` is the index of its model in `urls`. A shot without a title fills its cell.
window.renderShots = async ({ urls, shots, cell, columns }) => {
  const { picture, ctx } = groundOf(columns * cell, Math.ceil(shots.length / columns) * cell, "#fff");
  ctx.font = "bold 17px sans-serif";
  renderer.setSize(cell, cell);
  for (const [i, { build, title, view, focus }] of shots.entries()) {
    const url = urls[build];
    if (!builds.has(url)) builds.set(url, await sceneOf(url));
    drawView(builds.get(url), VIEWS[view], focus, cell);
    const x = (i % columns) * cell;
    const y = Math.floor(i / columns) * cell;
    ctx.drawImage(renderer.domElement, x, y);
    if (!title) continue;
    ctx.fillStyle = "rgba(255,255,255,0.8)";
    ctx.fillRect(x, y, Math.min(ctx.measureText(title).width, cell - 16) + 16, 28);
    ctx.fillStyle = "#222";
    ctx.fillText(title, x + 8, y + 20, cell - 16);
  }
  return picture.toDataURL("image/png");
};

// The camera in perspective in the direction `towards` from the middle of `box`, as near as shows all of it; `fov`: degrees from top to bottom.
function nearestCamera(towards, box, fov, aspect) {
  const centre = box.getCenter(new THREE.Vector3());
  const radius = box.getSize(new THREE.Vector3()).length() / 2;
  const camera = new THREE.PerspectiveCamera(fov, aspect);
  camera.position.set(...towards);
  camera.lookAt(0, 0, 0);
  const own = camera.quaternion.clone().invert();
  const up = Math.tan((fov * Math.PI) / 360); // of the half view
  const corners = [box.min.x, box.max.x].flatMap((x) => [box.min.y, box.max.y].flatMap((y) => [box.min.z, box.max.z].map((z) => new THREE.Vector3(x, y, z).sub(centre).applyQuaternion(own))));
  const distance = Math.max(...corners.map((c) => c.z + Math.max(Math.abs(c.x) / aspect, Math.abs(c.y)) / up));
  camera.position.setLength(distance).add(centre);
  camera.near = Math.max(distance - radius, radius / 1000);
  camera.far = distance + radius;
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
  return camera;
}

// One PNG of a model seen in perspective along `towards` (from the model towards the camera), `fov` degrees from top to bottom before the view is cut to what the model's meshes cover: that lies in the middle and fills `fill` of the picture's width or height, whichever it reaches first.
window.renderCamera = async ({ url, towards, fov, width, height, fill }) => {
  const { model, scene, box } = await sceneOf(url);
  const camera = nearestCamera(towards, box, fov, width / height);
  const seen = extentOf(model, new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  const { x, y } = seen.getCenter(new THREE.Vector3());
  const extent = seen.getSize(new THREE.Vector3());
  const zoom = (2 * fill) / Math.max(extent.x, extent.y);
  camera.projectionMatrix.premultiply(new THREE.Matrix4().makeScale(zoom, zoom, 1).multiply(new THREE.Matrix4().makeTranslation(-x, -y, 0)));
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
  light(renderer, scene, camera);
  renderer.setSize(width, height);
  renderWithOcclusion(scene, camera, width, height);
  return renderer.domElement.toDataURL("image/png");
};

// One PNG with a grid of views of a ghosted part and its connectors, for visual review.
window.renderSheet = async ({ url, title, connectors, views, cols, cell }) => {
  const model = await load(url);
  setGhost(model, 0.4);
  const box = new THREE.Box3().setFromObject(model);
  const scene = buildScene(model);
  renderer.setSize(cell, cell);
  const head = 48;
  const { picture, ctx } = groundOf(cols * cell, Math.ceil(views.length / cols) * cell + head, "#fff");
  ctx.fillStyle = "#000";
  ctx.font = "bold 16px sans-serif";
  ctx.fillText(title, 8, 19);
  drawLegend(ctx, connectors, 8, 40);
  views.forEach((view, i) => {
    const camera = litCamera(scene, VIEWS[view], box);
    renderer.render(scene, camera);
    scene.remove(camera);
    const ox = (i % cols) * cell;
    const oy = head + Math.floor(i / cols) * cell;
    ctx.drawImage(renderer.domElement, ox, oy);
    ctx.fillStyle = "#555";
    ctx.font = "13px sans-serif";
    ctx.fillText(view, ox + 6, oy + 16);
    const placed = [];
    for (const c of connectors) drawConnector(ctx, camera, c, ox, oy, cell, cell, placed);
  });
  return picture.toDataURL("image/png");
};

// The box of what the model's meshes cover, in the coordinates into which `view` carries those of the world.
function extentOf(model, view) {
  const extent = new THREE.Box3();
  const corner = new THREE.Vector3();
  model.traverse((o) => {
    if (!o.isMesh) return;
    const p = o.geometry.getAttribute("position");
    const toView = new THREE.Matrix4().multiplyMatrices(view, o.matrixWorld);
    for (let i = 0; i < p.count; i += 1) extent.expandByPoint(corner.fromBufferAttribute(p, i).applyMatrix4(toView));
  });
  if (extent.isEmpty()) throw new Error("its LDraw files hold no surface");
  return extent;
}

// Frames an orthographic camera on what the model's meshes cover in its view: centred on the middle of their extent, whose longer side is `fill` of the picture's.
function frame(camera, model, fill) {
  const extent = extentOf(model, camera.matrixWorldInverse);
  const { x, y } = extent.getCenter(new THREE.Vector3());
  const size = extent.getSize(new THREE.Vector3());
  const reach = Math.max(size.x, size.y) / 2 / fill;
  Object.assign(camera, { left: x - reach, right: x + reach, top: y + reach, bottom: y - reach });
  camera.updateProjectionMatrix();
}

// A part seen from above and in front as one WebP, `size` pixels square: its longer side is `fill` of the picture's, and `ground` stands in place of white.
window.renderPart = async ({ url, size, fill, ground, quality }) => {
  const { model, scene, box } = await sceneOf(url);
  const camera = litCamera(scene, VIEWS.iso, box);
  frame(camera, model, fill);
  renderer.setSize(size, size);
  renderWithOcclusion(scene, camera, size);
  const { picture, ctx } = groundOf(size, size, ground);
  ctx.globalCompositeOperation = "multiply";
  ctx.drawImage(renderer.domElement, 0, 0);
  return picture.toDataURL("image/webp", quality);
};

// One WebP of small pictures, `cols` in a row of cells `cell` pixels square, each scaled down from a data URL; null leaves its cell `ground`.
window.sheetOf = async ({ pictures, cell, cols, rows, ground, quality }) => {
  const { picture, ctx } = groundOf(cols * cell, rows * cell, ground);
  for (const [i, url] of pictures.entries()) {
    if (url === null) continue;
    const small = await createImageBitmap(await (await fetch(url)).blob(), { resizeWidth: cell, resizeHeight: cell, resizeQuality: "high" });
    ctx.drawImage(small, (i % cols) * cell, Math.floor(i / cols) * cell);
    small.close();
  }
  return picture.toDataURL("image/webp", quality);
};

window.pageReady = true;
