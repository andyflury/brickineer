// The 3D view: instanced parts, per-instance state, camera framing and thumbnails. With orbit the camera follows drags and the wheel; without it the canvas takes no pointer input, so a page scrolls over it.
import {
  Box3, BufferGeometry, Color, CylinderGeometry, DoubleSide, Group, InstancedBufferAttribute, InstancedBufferGeometry, InstancedMesh,
  LineBasicMaterial, LineSegments, Matrix4, Mesh, MeshStandardMaterial, OrthographicCamera, PerspectiveCamera, Scene, ShaderMaterial, Vector3, WebGLRenderer,
} from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { light, relight } from "../../render/light.ts";
import type { ViewerData } from "../types.ts";
import type { DecodedShape } from "./decode.ts";
import { FOV, framing, instanceMatrix, modelBox } from "./framing.ts";
import type { Fit, Framing } from "./framing.ts";

export type PartState = "normal" | "dim" | "active";

export interface ShownPart {
  instance: number;
  state: PartState;
}

const DIM = 0.62; // share of the background in a dimmed colour
const ACTIVE_EDGE = "#ff5a00";
const THUMB_SIZE = 128;
const THUMB_VIEW = new Vector3(1, 0.8, 1);
const STRAND_RADIUS = 1.5; // LDU
const UP = new Vector3(0, 1, 0);

const EDGE_VERTEX = `
attribute mat4 iMatrix;
attribute vec3 iColor;
varying vec3 vColor;
void main() {
  vColor = iColor;
  gl_Position = projectionMatrix * modelViewMatrix * iMatrix * vec4(position, 1.0);
}`;
const EDGE_FRAGMENT = `
varying vec3 vColor;
void main() {
  gl_FragColor = vec4(vColor, 1.0);
  #include <colorspace_fragment>
}`;

interface Batch {
  shape: DecodedShape;
  matrices: InstancedBufferAttribute;
  meshes: { mesh: InstancedMesh; colour: number | null; colours: InstancedBufferAttribute }[];
  shown: Int32Array; // slot to instance
  lines: LineSegments;
  lineGeometry: InstancedBufferGeometry;
  lineColours: InstancedBufferAttribute;
  count: number;
}

export class PartScene {
  readonly camera = new PerspectiveCamera(FOV, 1, 1, 10000);
  readonly matrices: Matrix4[];
  private readonly data: ViewerData;
  private readonly shapes: DecodedShape[];
  private readonly renderer: WebGLRenderer;
  private readonly controls: OrbitControls | null;
  private readonly scene = new Scene();
  private readonly root = new Group(); // LDraw has Y down
  private readonly batches: Batch[];
  private readonly strands: Group[];
  private readonly slots: Int32Array;
  private readonly material = new MeshStandardMaterial({ roughness: 0.45, metalness: 0, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1, side: DoubleSide });
  private readonly canvas: HTMLCanvasElement;
  private readonly edgeTint: number;
  private background = new Color("#ffffff");
  private framed: { box: Box3; view: Vector3; fit: Fit } | null = null;
  private pending = false;
  private disposed = false;

  // `edgeTint`: the share of a part's colour mixed into its edge lines, 0 for the edge colour alone.
  constructor(canvas: HTMLCanvasElement, data: ViewerData, shapes: DecodedShape[], options: { orbit: boolean; edgeTint?: number }) {
    this.canvas = canvas;
    this.edgeTint = options.edgeTint ?? 0;
    this.data = data;
    this.shapes = shapes;
    this.matrices = data.instances.map(instanceMatrix);
    this.slots = new Int32Array(data.instances.length).fill(-1);
    this.renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setClearColor(0x000000, 0);
    this.controls = options.orbit ? new OrbitControls(this.camera, canvas) : null;
    this.controls?.addEventListener("change", () => this.invalidate());
    this.root.rotation.x = Math.PI;
    this.scene.add(this.root);
    light(this.renderer, this.scene, this.camera);
    // After the renderer's own listener, which its constructor adds.
    canvas.addEventListener("webglcontextrestored", () => {
      if (this.disposed) return;
      relight(this.renderer, this.scene);
      this.invalidate();
    });
    const edgeMaterial = new ShaderMaterial({ vertexShader: EDGE_VERTEX, fragmentShader: EDGE_FRAGMENT });
    this.batches = shapes.map((shape, index) => {
      const capacity = data.instances.filter((p) => p.shape === index).length;
      const matrices = new InstancedBufferAttribute(new Float32Array(16 * capacity), 16);
      const meshes = shape.chunks.map((chunk) => {
        const mesh = new InstancedMesh(chunk.geometry, this.material, capacity);
        const colours = new InstancedBufferAttribute(new Float32Array(3 * capacity), 3);
        mesh.instanceMatrix = matrices;
        mesh.instanceColor = colours;
        mesh.frustumCulled = false;
        this.root.add(mesh);
        return { mesh, colour: chunk.colour, colours };
      });
      const lineGeometry = new InstancedBufferGeometry();
      lineGeometry.setAttribute("position", shape.lines);
      const lineColours = new InstancedBufferAttribute(new Float32Array(3 * capacity), 3);
      lineGeometry.setAttribute("iMatrix", matrices);
      lineGeometry.setAttribute("iColor", lineColours);
      const lines = new LineSegments(lineGeometry, edgeMaterial);
      lines.frustumCulled = false;
      this.root.add(lines);
      return { shape, matrices, meshes, shown: new Int32Array(capacity), lines, lineGeometry, lineColours, count: 0 };
    });
    this.strands = data.strands.map((t) => {
      const group = new Group();
      const material = new MeshStandardMaterial({ color: data.colours[t.colour].value, roughness: 0.8 });
      for (let i = 1; i < t.points.length; i += 1) {
        const [a, b] = [new Vector3(...t.points[i - 1]), new Vector3(...t.points[i])];
        const tube = new Mesh(new CylinderGeometry(STRAND_RADIUS, STRAND_RADIUS, a.distanceTo(b), 8), material);
        tube.position.copy(a).add(b).multiplyScalar(0.5);
        tube.quaternion.setFromUnitVectors(UP, b.clone().sub(a).normalize());
        group.add(tube);
      }
      group.visible = false;
      group.matrixAutoUpdate = false;
      this.root.add(group);
      return group;
    });
  }

  setBackground(css: string): void {
    this.background = new Color(css);
  }

  // Replaces what is drawn. Instances and strands not listed disappear and instance transforms return to the built position.
  show(entries: ShownPart[], strands: number[]): void {
    const shown = new Set(strands);
    this.strands.forEach((g, i) => {
      g.visible = shown.has(i);
      g.matrix.identity();
      const points = this.data.strands[i].points;
      if (points.length > 1) this.reelStrand(i, new Vector3(...points[points.length - 1]).distanceTo(new Vector3(...points[points.length - 2])));
    });
    this.slots.fill(-1);
    for (const b of this.batches) b.count = 0;
    const colour = new Color();
    const tint = new Color();
    for (const { instance, state } of entries) {
      const p = this.data.instances[instance];
      const b = this.batches[p.shape];
      const slot = b.count;
      b.count += 1;
      this.slots[instance] = slot;
      b.shown[slot] = instance;
      this.matrices[instance].toArray(b.matrices.array, slot * 16);
      for (const m of b.meshes) {
        this.tinted(colour.set(this.data.colours[m.colour ?? p.colour].value), state).toArray(m.colours.array, slot * 3);
      }
      const edge = state === "active" ? colour.set(ACTIVE_EDGE) : this.tinted(colour.set(this.data.colours[p.colour].edge).lerp(tint.set(this.data.colours[p.colour].value), this.edgeTint), state);
      edge.toArray(b.lineColours.array, slot * 3);
    }
    for (const b of this.batches) {
      b.matrices.needsUpdate = true;
      b.lineColours.needsUpdate = true;
      b.lineGeometry.instanceCount = b.count;
      b.lines.visible = b.count > 0 && b.shape.lines.count > 0;
      for (const m of b.meshes) {
        m.mesh.count = b.count;
        m.mesh.visible = b.count > 0;
        m.colours.needsUpdate = true;
      }
    }
    this.invalidate();
  }

  private tinted(colour: Color, state: PartState): Color {
    return state === "dim" ? colour.lerp(this.background, DIM) : colour;
  }

  // Moves an instance for this frame; one not shown stays hidden.
  place(instance: number, matrix: Matrix4): void {
    if (this.slots[instance] < 0) return;
    const b = this.batches[this.data.instances[instance].shape];
    matrix.toArray(b.matrices.array, this.slots[instance] * 16);
    b.matrices.needsUpdate = true;
  }

  // Moves a strand for this frame.
  placeStrand(strand: number, matrix: Matrix4): void {
    this.strands[strand].matrix.copy(matrix);
  }

  // Draws a strand's last segment at a length along its built direction, from its built first point.
  reelStrand(strand: number, length: number): void {
    const points = this.data.strands[strand].points;
    const [a, b] = [new Vector3(...points[points.length - 2]), new Vector3(...points[points.length - 1])];
    const tube = this.strands[strand].children[points.length - 2] as Mesh;
    tube.scale.y = length / a.distanceTo(b);
    tube.position.copy(b.sub(a).setLength(length / 2).add(a));
    tube.visible = length > 0;
  }

  // The box of instances and strands as built, in display coordinates.
  boxOf(instances: number[], strands: number[] = []): Box3 {
    return modelBox(this.data, this.shapes, instances, strands);
  }

  // Frames a box in display coordinates from a direction, and makes that the reset pose.
  frame(box: Box3, view: Vector3, fit: Fit = "sphere"): void {
    this.framed = { box, view, fit };
    this.resetCamera();
  }

  // Puts the camera at a framing for this frame, without orbit controls.
  look({ position, target, near, far }: Omit<Framing, "distance">): void {
    this.camera.near = near;
    this.camera.far = far;
    this.camera.updateProjectionMatrix();
    this.camera.position.copy(position);
    this.camera.lookAt(target);
    this.invalidate();
  }

  resetCamera(): void {
    if (!this.framed) return;
    const { box, view, fit } = this.framed;
    const f = framing(box, view, this.camera.aspect, fit);
    if (this.controls === null) {
      this.look(f);
      return;
    }
    this.camera.near = f.near;
    this.camera.far = f.far;
    this.camera.updateProjectionMatrix();
    this.camera.position.copy(f.position);
    this.controls.target.copy(f.target);
    this.controls.minDistance = f.distance * 0.15;
    this.controls.maxDistance = f.distance * 3;
    this.controls.update();
    this.invalidate();
  }

  resize(): void {
    const { clientWidth: w, clientHeight: h } = this.canvas.parentElement!;
    if (w === 0 || h === 0) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.resetCamera();
    this.invalidate();
  }

  invalidate(): void {
    if (this.pending || this.disposed) return;
    this.pending = true;
    requestAnimationFrame(() => {
      this.pending = false;
      if (!this.disposed) this.renderer.render(this.scene, this.camera);
    });
  }

  // Frees the renderer; the scene draws nothing after.
  dispose(): void {
    this.disposed = true;
    this.controls?.dispose();
    this.renderer.dispose();
  }

  // Renders one picture per list of parts on a transparent background, or of a strand as it runs. Returns PNG data URLs.
  thumbnails(items: ({ shape: number; colour: number; matrix?: Matrix4 }[] | { strand: number })[]): string[] {
    const renderer = new WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    renderer.setSize(THUMB_SIZE, THUMB_SIZE);
    renderer.setClearColor(0x000000, 0);
    const edge = new LineBasicMaterial();
    const material = new MeshStandardMaterial({ roughness: 0.45, metalness: 0, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1, side: DoubleSide });
    const urls = items.map((list) => {
      const scene = new Scene();
      const group = new Group();
      group.rotation.x = Math.PI;
      scene.add(group);
      if (!Array.isArray(list)) {
        const strand = this.strands[list.strand].clone();
        strand.visible = true;
        group.add(strand);
      } else for (const { shape, colour, matrix } of list) {
        const s = this.shapes[shape];
        for (const c of s.chunks) {
          const mesh = new Mesh(c.geometry, material.clone());
          mesh.material.color.set(this.data.colours[c.colour ?? colour].value);
          if (matrix) mesh.applyMatrix4(matrix);
          group.add(mesh);
        }
        const line = new LineSegments(new BufferGeometry().setAttribute("position", s.lines), edge.clone());
        line.material.color.set(this.data.colours[colour].edge);
        if (matrix) line.applyMatrix4(matrix);
        group.add(line);
      }
      group.updateMatrixWorld(true);
      const box = new Box3().setFromObject(group);
      const centre = box.getCenter(new Vector3());
      const radius = Math.max(box.getSize(new Vector3()).length() / 2, 5) * 1.05;
      const camera = new OrthographicCamera(-radius, radius, radius, -radius, 0.1, radius * 8);
      camera.position.copy(centre).addScaledVector(THUMB_VIEW.clone().normalize(), radius * 4);
      camera.lookAt(centre);
      light(renderer, scene, camera);
      renderer.render(scene, camera);
      return renderer.domElement.toDataURL("image/png");
    });
    renderer.forceContextLoss();
    renderer.dispose();
    return urls;
  }
}
