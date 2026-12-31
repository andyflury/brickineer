// `brickineer render`: which pictures it writes and what they show. One call of the command goes through each of its options; every other picture is drawn by the function behind it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { toMpd } from "../../engine/src/dsl/ldraw-output.ts";
import { buildModel } from "../../engine/src/checks/run.ts";
import { APP } from "../../engine/src/paths.ts";
import { renderTarget } from "../../engine/src/render/render.ts";
import type { ShotRequest } from "../../engine/src/render/shots.ts";
import { NO_CHROMIUM } from "../../test/fixtures/chromium.ts";
import { apart, blankPage, CELL, cli, drawing, pixelStats, sizeOf } from "../../test/fixtures/drawn.ts";
import { NO_GEOMETRY } from "../../test/fixtures/workspace.ts";

// A blue brick, labelled spot, behind a red one that hides it from the front; in the pose `open` the red one stands beside it.
const HIDDEN = `import { getPart } from "${APP}/engine/src/catalog/load.ts";
import { Model } from "${APP}/engine/src/dsl/model.ts";
const build = (x: number): Model => Model.fromPlacements("hidden", [{ text: "Two bricks", items: [
  { part: getPart("3001"), color: 4, rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1], position: [x, 0, -60], label: "front", line: 4 },
  { part: getPart("3001"), color: 1, rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1], position: [0, 0, 0], label: "spot-blue", line: 5 },
] }]);
export default () => build(0);
export const poses = { open: () => build(100), aside: () => build(-100) };
`;

// The pictures of a model, drawn into `outDir` by the renderer of this file.
const pictures = async (model: string, outDir: string, request: ShotRequest = {}): Promise<string[]> => renderTarget(model, { outDir, ...request }, await drawing());

// The folder of the model `hidden` in a new one for its pictures.
function hiddenIn(dir: string): string {
  const model = join(dir, "hidden");
  mkdirSync(model);
  writeFileSync(join(model, "model.ts"), HIDDEN);
  return model;
}

test("a model renders by name, in a pose, and close up on a label", { skip: NO_GEOMETRY || NO_CHROMIUM, timeout: 240000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "brickineer-render-"));
  try {
    const model = hiddenIn(dir);
    const views = ["front"];
    const [whole] = await pictures(model, dir, { views });
    const [open] = await pictures(model, dir, { views, poses: ["open"] });
    const [label] = await pictures(model, dir, { views, focus: ["spot"] });
    const near = cli("render", model, "--views", "front", "--focus", "0,-0.6,0", "--distance", "4", "--out", dir);
    assert.equal(near.stderr, "");
    const [point] = near.paths;
    assert.deepEqual([whole, open, label, point], ["hidden-front.png", "hidden-open-front.png", "hidden-spot-front.png", "hidden-0_-0.6_0-front.png"].map((f) => join(dir, f)));
    const blue = (await pixelStats([whole, open, label, point].map((p) => readFileSync(p)))).map((s) => s.blue);
    assert.equal(blue[0], 0, "the red brick hides the blue one");
    assert.ok(blue[1] > 1000, `${blue[1]} blue pixels in the pose`);
    assert.ok(blue[2] > 2 * blue[1], `${blue[2]} blue pixels close up, ${blue[1]} in the pose`);
    assert.ok(blue[3] > 1000 && blue[3] < blue[2], `${blue[3]} blue pixels round the point`);

    // A red brick over a blue plate, its top in front of the box round a point under it and its middle not: it is drawn whole, not cut open.
    const lid = join(dir, "lid");
    mkdirSync(lid);
    writeFileSync(join(lid, "model.ts"), `import { Sketch } from "${APP}/engine/src/sketch/sketch.ts";
export default () => {
  const s = new Sketch("lid");
  s.brick("3020", [-2, -1], -1, { color: 1 });
  s.brick("3001", [-2, -1], 0, { color: 4 });
  s.step("Lid");
  return s.build();
};
`);
    const [top] = await pictures(lid, dir, { views: ["top"], focus: ["0,-0.15,0"], distance: 3 });
    const [seen] = await pixelStats([readFileSync(top)]);
    assert.ok(seen.covered > 0.2, "the red brick is drawn");
    assert.equal(seen.blue, 0, "and hides the plate under it");
    // A part hidden in one view is back in the next.
    const [before, , after] = await pixelStats([readFileSync(cli("render", model, "--views", "iso-back, front,iso-back", "--focus", "spot", "--out", dir).paths[0])], CELL);
    assert.ok(before.covered > 0.02, "the two bricks are drawn");
    assert.equal(after.silhouette, before.silhouette);

    for (const [request, message] of [
      [{ focus: ["nothing"] }, /no part, submodel or string named nothing; its names: front, spot-blue/],
      [{ focus: [""] }, /no part, submodel or string named ""; its names: front, spot-blue/],
      [{ views: ["sideways"] }, /no view sideways; the views are iso, /],
    ] as [ShotRequest, RegExp][]) await assert.rejects(renderTarget(model, { outDir: dir, ...request }), message);
    const shut = cli("render", model, "--pose", "shut", "--out", dir);
    assert.equal(shut.status, 1);
    assert.match(shut.stderr, /has no pose shut; poses: open, aside/);
    const checked = cli("check", model, "--pose", "open", "--pose", "aside");
    assert.equal(checked.status, 1);
    assert.match(checked.stderr, /check takes one --pose/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// The folder of the rig `covered` in a new one for its pictures, its body in blue, with the pose `up`.
function coveredIn(dir: string): string {
  const model = join(dir, "covered");
  mkdirSync(model);
  writeFileSync(join(model, "model.ts"), `import { covered } from "${APP}/test/fixtures/rigs/covered.ts";
const scheme = { body: 1, frame: 71, accent: 4 };
export default () => covered({ scheme });
export const poses = { up: () => covered({ scheme, arm: 45 }) };
`);
  return model;
}

test("a render without covers shows the frame alone", { skip: NO_GEOMETRY || NO_CHROMIUM, timeout: 240000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "brickineer-render-"));
  try {
    const model = coveredIn(dir);
    const [whole] = await pictures(model, dir, { views: ["iso", "iso-back"] });
    const [bare] = await pictures(model, dir, { views: ["iso", "iso-back"], bare: true });
    assert.deepEqual([whole, bare], ["covered-iso+iso-back.png", "covered-bare-iso+iso-back.png"].map((f) => join(dir, f)));
    const [all, frame] = await pixelStats([whole, bare].map((p) => readFileSync(p)));
    assert.ok(all.blue > 1000, `${all.blue} blue pixels with the hood`);
    assert.equal(frame.blue, 0);
    assert.ok(frame.covered > 0.02, "the frame is drawn");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

type Paint = "red" | "yellow" | "green" | "blue";
interface Shown {
  size: number[]; // of the picture
  outline: { left: number; right: number; top: number; bottom: number }; // of what is not white, as shares of the picture's sides
  paint: Record<Paint, { count: number; width: number }>; // the pixels of a colour, and how many columns they span
  black: number; // pixels in the middle of 3 x 3 that all have the colour of a black part, which is bluish and which no edge line and no shadow has
}

// What PNGs show.
async function shownIn(pngs: Buffer[]): Promise<Shown[]> {
  return (await blankPage()).evaluate((list) => Promise.all(list.map(async (data) => {
    const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
    const [w, h] = [image.width, image.height];
    const c = new OffscreenCanvas(w, h).getContext("2d")!;
    c.drawImage(image, 0, 0);
    const px = c.getImageData(0, 0, w, h).data;
    const outline = { left: w, right: 0, top: h, bottom: 0 };
    const spans = { red: [w, 0, 0], yellow: [w, 0, 0], green: [w, 0, 0], blue: [w, 0, 0] };
    const isBlack = new Uint8Array(w * h);
    for (let k = 0; k < w * h; k += 1) {
      const [r, g, b] = [px[4 * k], px[4 * k + 1], px[4 * k + 2]];
      if (Math.min(r, g, b) >= 245) continue;
      const [x, y] = [k % w, Math.floor(k / w)];
      Object.assign(outline, { left: Math.min(outline.left, x), right: Math.max(outline.right, x + 1), top: Math.min(outline.top, y), bottom: Math.max(outline.bottom, y + 1) });
      const most = Math.max(r, g, b);
      const paint = most < 60 ? null : r > 2 * g && r > 2 * b ? "red" : r > 2 * b && g > 1.6 * b ? "yellow" : g > 1.5 * r && g > 1.2 * b ? "green" : b > 1.8 * r && b > 1.3 * g ? "blue" : null;
      if (paint) spans[paint] = [Math.min(spans[paint][0], x), Math.max(spans[paint][1], x + 1), spans[paint][2] + 1];
      if (most < 100 && b - r > 12 && b - r < 45) isBlack[k] = 1;
    }
    let black = 0;
    for (let y = 1; y < h - 1; y += 1) for (let x = 1; x < w - 1; x += 1) {
      if ([-1, 0, 1].every((dy) => [-1, 0, 1].every((dx) => isBlack[(y + dy) * w + x + dx]))) black += 1;
    }
    const of = ([from, to, count]: number[]): { count: number; width: number } => ({ count, width: Math.max(to - from, 0) });
    return {
      size: [w, h], outline: { left: outline.left / w, right: outline.right / w, top: outline.top / h, bottom: outline.bottom / h },
      paint: { red: of(spans.red), yellow: of(spans.yellow), green: of(spans.green), blue: of(spans.blue) }, black,
    };
  })), pngs.map((b) => b.toString("base64")));
}

// The folder of a new model in `dir` that holds each part at a place in LDraw coordinates, unturned.
function placed(dir: string, name: string, parts: [id: string, color: number, position: number[]][]): string {
  const model = join(dir, name);
  mkdirSync(model);
  writeFileSync(join(model, "model.ts"), `import { getPart } from "${APP}/engine/src/catalog/load.ts";
import { Model } from "${APP}/engine/src/dsl/model.ts";
const parts = ${JSON.stringify(parts)};
export default () => Model.fromPlacements(${JSON.stringify(name)}, [{ text: "Parts", items: parts.map(([id, color, position], k) => (
  { part: getPart(id), color, rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1], position, label: id, line: k + 1 }
)) }]);
`);
  return model;
}

test("a camera shows the model in perspective, whole, in the middle and without its cables", { skip: NO_GEOMETRY || NO_CHROMIUM, timeout: 240000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "brickineer-render-"));
  try {
    // A yellow servo motor and a blue extension wire between two beams of the same length, a red one in front and a green one at the back.
    const model = placed(dir, "wired", [["99498c01", 14, [0, 0, 0]], ["60656", 1, [120, 0, 0]], ["32316", 4, [0, -60, -120]], ["32316", 2, [0, 60, 120]]]);
    const whole = await pictures(model, dir, { views: ["front"] });
    const seen = await pictures(model, dir, { camera: "0,0" });
    const askew = await pictures(model, dir, { camera: "-139,18.5" });
    assert.deepEqual([seen, askew], [[join(dir, "wired-0_0.png")], [join(dir, "wired--139_18.5.png")]]);
    const mpd = join(dir, "wired.mpd");
    writeFileSync(mpd, toMpd((await buildModel(model, [], false)).builds[0].model));
    const file = await pictures(mpd, join(dir, "file"), { camera: "0,0" });
    assert.ok(readFileSync(file[0]).equals(readFileSync(seen[0])), "a model file is drawn the same way");

    const [cabled, front, turned] = await shownIn([whole, seen, askew].map(([path]) => readFileSync(path)));
    assert.ok(cabled.black > 1000, `${cabled.black} black pixels with the cables`);
    assert.ok(front.black < 100, `${front.black} black pixels, more than the two dots on the motor's hub`);
    assert.ok(cabled.paint.blue.count > 1000 && front.paint.blue.count === 0, `${front.paint.blue.count} pixels of the extension wire`);
    for (const { size, outline: { left, right, top, bottom } } of [front, turned]) {
      assert.deepEqual(size, [1500, 1000]);
      const longer = Math.max(right - left, bottom - top);
      assert.ok(Math.abs(longer - 0.94) <= 0.01, `the outline covers ${longer.toFixed(3)} of one side`);
      for (const middle of [(left + right) / 2, (top + bottom) / 2]) assert.ok(Math.abs(middle - 0.5) <= 0.01, `the middle is at ${middle.toFixed(3)}`);
    }
    const { red, green } = front.paint;
    assert.ok(red.width > 1.1 * green.width && green.width > 50, `the near beam is ${red.width} pixels wide, the far one ${green.width}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("azimuth 90 shows the right side", { skip: NO_GEOMETRY || NO_CHROMIUM, timeout: 240000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "brickineer-render-"));
  try {
    // Two grey bricks on each other, and on each of their four sides a small plate of its own colour.
    const model = placed(dir, "sides", [["3001", 71, [0, 0, 0]], ["3001", 71, [0, -24, 0]], ["3024", 4, [0, 0, -30]], ["3024", 14, [50, 0, 0]], ["3024", 2, [0, 0, 30]], ["3024", 1, [-50, 0, 0]]]);
    const sides = [["0,0", "red", "green"], ["90,0", "yellow", "blue"]] as const;
    const paths: string[] = [];
    for (const [camera] of sides) paths.push(...await pictures(model, dir, { camera }));
    for (const [k, { paint }] of (await shownIn(paths.map((p) => readFileSync(p)))).entries()) {
      const [camera, near, far] = sides[k];
      assert.ok(paint[near].count > 1000, `at ${camera} ${paint[near].count} ${near} pixels`);
      assert.equal(paint[far].count, 0, `at ${camera} nothing ${far}`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a camera with a focus or views is refused with what goes with it", { skip: NO_GEOMETRY || NO_CHROMIUM, timeout: 240000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "brickineer-render-"));
  try {
    const model = coveredIn(dir);
    const refused = (request: ShotRequest, message: RegExp): Promise<void> => assert.rejects(renderTarget(model, { outDir: dir, ...request }), message);
    for (const [other, option] of [[{ focus: ["hood"] }, "--focus"], [{ views: ["front"] }, "--views"], [{ distance: 4 }, "--distance"], [{ poses: ["up", "up"] }, "a second --pose"]] as [ShotRequest, string][]) {
      await refused({ camera: "139,18", ...other }, new RegExp(`--camera goes with one --pose and with --bare, not with ${option}`));
    }
    for (const camera of ["139", "139,18,35", "north,18", "0,90"]) {
      await refused({ camera }, /--camera takes an azimuth and an elevation in degrees, such as 139,18, the elevation between -90 and 90/);
    }
    const drawn = cli("render", model, "--camera", "-139,18", "--pose", "up", "--bare", "--out", dir);
    assert.deepEqual(drawn.paths, [join(dir, "covered-bare-up--139_18.png")], drawn.stderr);
    const [{ blue, covered }] = await pixelStats([readFileSync(drawn.paths[0])]);
    assert.equal(blue, 0, "the hood is left out");
    assert.ok(covered > 0.02, "the frame is drawn");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("without options one picture shows four sides, each drive in section and every pose", { skip: NO_GEOMETRY || NO_CHROMIUM, timeout: 240000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "brickineer-render-"));
  try {
    const { paths, stderr } = cli("render", "rolling-chassis", "--out", dir);
    assert.deepEqual(paths, [join(dir, "rolling-chassis.png")], stderr);
    const png = readFileSync(paths[0]);
    assert.deepEqual(sizeOf(png), [3 * CELL, 2 * CELL], "four sides and the two sections of its motor");
    const cells = await pixelStats([png], CELL);
    for (const [k, { covered }] of cells.entries()) assert.ok(covered > 0.02, `the model covers ${(covered * 100).toFixed(1)} % of cell ${k + 1}`);

    // A model without a motor: its sides, then its poses.
    const posed = await pictures(hiddenIn(dir), dir);
    assert.deepEqual(posed, [join(dir, "hidden.png")]);
    const [iso, , , , open, aside] = (await pixelStats([readFileSync(posed[0])], CELL)).map((s) => s.silhouette);
    for (const [a, b] of [[iso, open], [iso, aside], [open, aside]]) assert.ok(apart(a, b) > 0.02, `${(apart(a, b) * 100).toFixed(2)} % of pixels differ`);

    // A blue servo, whose cable leaves it on one side, is drawn in both its sections.
    const steered = join(dir, "steered");
    mkdirSync(steered);
    writeFileSync(join(steered, "model.ts"), `import { Sketch } from "${APP}/engine/src/sketch/sketch.ts";
export default () => {
  const s = new Sketch("steered");
  s.part("99498c01", { axlehole0: [0, 3, 0] }, { front: "+x", up: "+y", color: 1, label: "servo" });
  s.on("4519", [1, 3, 0], "x");
  s.step("Servo");
  return s.build();
};
`);
    const servo = await pictures(steered, dir);
    const [front, above] = (await pixelStats([readFileSync(servo[0])], CELL)).slice(4).map((s) => s.blue);
    assert.ok(front > 10000 && above > 10000, `${front} blue pixels from the front, ${above} from above`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("several names and poses share one picture, and the thirteenth cell starts a second", { skip: NO_GEOMETRY || NO_CHROMIUM, timeout: 240000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "brickineer-render-"));
  try {
    const model = hiddenIn(dir);
    const both = cli("render", model, "--pose", "open", "--pose", "aside", "--focus", "spot", "--focus", "front", "--out", dir);
    assert.deepEqual(both.paths, [join(dir, "hidden-open+aside-spot+front.png")], both.stderr);
    const eight = readFileSync(both.paths[0]);
    assert.deepEqual(sizeOf(eight), [3 * CELL, 3 * CELL], "from iso and front, each name in each pose");
    // iso and front of the blue brick, then of the red one, in either pose.
    const blue = (await pixelStats([eight], CELL)).map((s) => s.blue);
    for (const k of [1, 5]) assert.ok(blue[k] > 1000, `${blue[k]} blue pixels in cell ${k + 1}`);
    assert.equal(blue[8], 0, "the ninth cell is empty");

    const names = ["spot", "front", ...Array.from({ length: 11 }, (_, k) => `0,0,${k}`)];
    const more = await pictures(model, dir, { views: ["front"], focus: names });
    const name = join(dir, `hidden-${names.join("+").replaceAll(",", "_")}`.slice(0, 80));
    assert.deepEqual(more, [`${name}.png`, `${name}-2.png`]);
    assert.deepEqual(more.map((p) => sizeOf(readFileSync(p))), [[3 * CELL, 4 * CELL], [CELL, CELL]]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("every part of a model built by its name has the line of model.ts that placed it", { skip: NO_GEOMETRY }, async () => {
  const { builds: [{ model }] } = await buildModel("tracked-vehicle", [], false);
  const placed = model.flat();
  assert.ok(placed.length > 100, String(placed.length));
  assert.deepEqual(placed.filter((p) => p.line === undefined).map((p) => p.label), []);
});

test("a value that starts with a dash and a digit or a dot is no option", { skip: NO_GEOMETRY || NO_CHROMIUM, timeout: 240000 }, () => {
  const dir = mkdtempSync(join(tmpdir(), "brickineer-render-"));
  try {
    const model = hiddenIn(dir);
    const points = cli("render", model, "--focus", "-2,3,0", "--focus", "-.5,0,0", "--views", "front", "--out", dir);
    assert.deepEqual(points.paths, [join(dir, "hidden--2_3_0+-.5_0_0-front.png")], points.stderr);
    assert.match(cli("render", model, "--focus", "spot", "--distance", "-3", "--out", dir).stderr, /--distance is a number of studs above 0/);
    assert.match(cli("render", model, "--focus", "--out", dir).stderr, /'--focus' argument is ambiguous|'--focus <value>' argument missing/, "another option is no value");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
