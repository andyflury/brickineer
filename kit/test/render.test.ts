import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { transformSync } from "esbuild";
import { kit } from "../../engine/src/kit.ts";
import type { Category } from "../parts/category.ts";
import { refOf, Library } from "../../engine/src/catalog/ldraw.ts";
import { getPart, partLibrary } from "../../engine/src/catalog/load.ts";
import { toMpd } from "../../engine/src/dsl/ldraw-output.ts";
import { Model } from "../../engine/src/dsl/model.ts";
import { buildModel } from "../../engine/src/checks/run.ts";
import { SHOP_LIMITS, SHOP_PICTURES } from "../../engine/src/library/contract.ts";
import type { Focus } from "../../engine/src/render/focus.ts";
import { CHROME_ARGS } from "../../engine/src/render/browser.ts";
import { drawParts, partSheets, PICTURE, PICTURE_RULES, pictureKey, pictureText, writePictures } from "../../engine/src/render/part-picture.ts";
import type { ColouredPart } from "../../engine/src/render/part-picture.ts";
import { bytesOf, drawable, renderModel, renderTarget } from "../../engine/src/render/render.ts";
import { columnsOf, pictureName, picturesOf, shotsOf } from "../../engine/src/render/shots.ts";
import { Sketch } from "../../engine/src/sketch/sketch.ts";
import { APP, WORKSPACE_ENV } from "../../engine/src/paths.ts";
import { buildTestBeam } from "../../test/fixtures/test-beam.ts";
import { filesUnder } from "../../test/fixtures/ldraw.ts";
import { labelled, strung } from "../../test/fixtures/models.ts";
import { belt, hose } from "../../test/fixtures/rigs/belt.ts";
import { NO_CHROMIUM } from "../../test/fixtures/chromium.ts";
import { apart, blankPage, cli, darkOf, drawing, orderPictures, pixelStats, sizeOf } from "../../test/fixtures/drawn.ts";
import { inWorkspace } from "../../test/fixtures/shop.ts";
import { NO_GEOMETRY } from "../../test/fixtures/workspace.ts";
import { chromium } from "playwright-core";

// Of each picture the width and the height of what is blue, how far apart its highest and lowest blue are halfway across, as a share of that height, and the width of everything drawn, in pixels.
async function blueBoxes(pngs: Buffer[]): Promise<{ wide: number; high: number; middle: number; brick: number }[]> {
  return (await blankPage()).evaluate(async (list) => Promise.all(list.map(async (data) => {
    const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
    const c = new OffscreenCanvas(image.width, image.height).getContext("2d")!;
    c.drawImage(image, 0, 0);
    const px = c.getImageData(0, 0, image.width, image.height).data;
    const points = Array.from({ length: px.length / 4 }, (_, i) => ({ x: i % image.width, y: Math.floor(i / image.width), r: px[4 * i], g: px[4 * i + 1], b: px[4 * i + 2] }));
    const size = (own: { x: number; y: number }[], k: "x" | "y"): number => own.reduce((m, p) => Math.max(m, p[k]), -Infinity) - own.reduce((m, p) => Math.min(m, p[k]), Infinity);
    const blue = points.filter((p) => p.b > p.r + 60 && p.b > p.g + 30);
    const half = blue.reduce((m, p) => Math.min(m, p.x), Infinity) + size(blue, "x") / 2;
    return { wide: size(blue, "x"), high: size(blue, "y"), middle: size(blue.filter((p) => Math.abs(p.x - half) <= 1), "y") / size(blue, "y"), brick: size(points.filter((p) => p.r < 245), "x") };
  })), pngs.map((png) => png.toString("base64")));
}

test("renders on white with the shared light and ambient occlusion", { skip: NO_GEOMETRY || NO_CHROMIUM, timeout: 120000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "brickineer-render-"));
  try {
    const mpd = join(dir, "test-beam.mpd");
    writeFileSync(mpd, toMpd(buildTestBeam()));
    const [path] = await renderModel(mpd, { outDir: dir, size: 300, views: ["iso"] }, await drawing());
    const [{ corners, covered }] = await pixelStats([readFileSync(path)]);
    for (const corner of corners) assert.ok(corner.every((v) => v >= 250), `corner ${corner.join(",")}`);
    assert.ok(covered > 0.02, `model covers ${(covered * 100).toFixed(1)} % of the picture`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a model gives the same picture every time", { skip: NO_GEOMETRY || NO_CHROMIUM, timeout: 120000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "brickineer-render-"));
  try {
    const mpd = join(dir, "test-beam.mpd");
    writeFileSync(mpd, toMpd(buildTestBeam()));
    const picture = async (): Promise<Buffer> => readFileSync((await renderModel(mpd, { outDir: dir, size: 300, views: ["iso"] }))[0]);
    assert.ok((await picture()).equals(await picture()));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("renders a strand as a tube in its colour", { skip: NO_GEOMETRY || NO_CHROMIUM, timeout: 120000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "brickineer-render-"));
  try {
    const pngs: Buffer[] = [];
    for (const strands of [true, false]) {
      const mpd = join(dir, `strung-${strands}.mpd`);
      writeFileSync(mpd, toMpd(strung(strands)));
      const [path] = await renderModel(mpd, { outDir: dir, size: 300, views: ["front"] }, await drawing());
      pngs.push(readFileSync(path));
    }
    const [withStrands, without] = (await pixelStats(pngs)).map((p) => p.blue);
    assert.equal(without, 0);
    assert.ok(withStrands > 100, `${withStrands} blue pixels`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a belt is drawn round both pulleys", { skip: NO_GEOMETRY || NO_CHROMIUM, timeout: 120000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "brickineer-render-"));
  try {
    const pngs: Buffer[] = [];
    for (const [name, options] of [["round", {}], ["crossed", { crossed: true }]] as const) {
      const mpd = join(dir, `${name}.mpd`);
      writeFileSync(mpd, toMpd(belt({ color: 1, load: "none", ...options })));
      const [path] = await renderModel(mpd, { outDir: dir, size: 600, views: ["front"] }, await drawing());
      pngs.push(readFileSync(path));
    }
    // The blue of the belt reaches from the outer side of one pulley to that of the other, 6 studs of the 16 of the brick, and over and under both; crossed it covers more columns between them once.
    const [round, crossed] = await blueBoxes(pngs);
    for (const { wide, high, brick } of [round, crossed]) {
      assert.ok(Math.abs(wide / brick - (60 + 2 * 29.4) / 320) < 0.03, `${wide} of ${brick}`);
      assert.ok(Math.abs(high / brick - (2 * 29.4) / 320) < 0.03, `${high} of ${brick}`);
    }
    assert.ok(round.middle > 0.8 && crossed.middle < 0.35, `the runs are ${round.middle} and ${crossed.middle} of its height apart halfway`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a view named by its direction renders as the named view along it", { skip: NO_GEOMETRY || NO_CHROMIUM, timeout: 120000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "brickineer-render-"));
  try {
    const mpd = join(dir, "test-beam.mpd");
    writeFileSync(mpd, toMpd(buildTestBeam()));
    const paths = await renderModel(mpd, { outDir: dir, size: 200, views: ["front", "along", "iso"], directions: { along: [0, 0, 1] } }, await drawing());
    const [f, a, i] = (await pixelStats(paths.map((p) => readFileSync(p)))).map((s) => s.silhouette);
    assert.ok(apart(f, a) < 0.005, `along differs from front in ${(apart(f, a) * 100).toFixed(2)} % of pixels`);
    assert.ok(apart(f, i) > 0.02, `iso differs from front in ${(apart(f, i) * 100).toFixed(2)} % of pixels`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("one open session draws each model as it is, also after another of the same name", { skip: NO_GEOMETRY || NO_CHROMIUM, timeout: 120000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "brickineer-render-"));
  try {
    const file = join(dir, "brick.mpd");
    const blue: number[] = [];
    for (const colour of [1, 4]) {
      // The brick stands in a submodel, whose name the two models share too.
      writeFileSync(file, ["0 FILE brick.ldr", "1 16 0 0 0 1 0 0 0 1 0 0 0 1 inner.ldr", "0 NOFILE", "0 FILE inner.ldr", `1 ${colour} 0 0 0 1 0 0 0 1 0 0 0 1 3001.dat`, "0 NOFILE", ""].join("\r\n"));
      const paths = [...await renderTarget(file, { outDir: dir, views: ["front"] }, await drawing()), ...await renderModel(file, { outDir: join(dir, "model"), size: 300, views: ["front"] }, await drawing())];
      blue.push(...(await pixelStats(paths.map((p) => readFileSync(p)))).map((s) => s.blue));
    }
    assert.ok(blue[0] > 1000 && blue[1] > 1000, `${blue} blue pixels`);
    assert.deepEqual(blue.slice(2), [0, 0], "the second brick is red");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a model file that names what is not here is drawn without it, and nobody is asked", { skip: NO_GEOMETRY || NO_CHROMIUM, timeout: 240000 }, async (t) => {
  const asked: string[] = [];
  const said: unknown[] = [];
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request) => {
    asked.push(String(input));
    return new Response("", { status: 404 });
  });
  t.mock.method(console, "error", (text: unknown) => void said.push(text));
  // A model file with a blue brick in a submodel, and further names in the model and in the submodel.
  const line = (file: string): string => `1 1 0 0 0 1 0 0 0 1 0 0 0 1 ${file}`;
  const tower = (names: string[], inSubmodel: string[]): string => ["0 FILE Turm.ldr", line("wand  links.ldr"), ...names.map(line), "0 NOFILE", "0 FILE Wand  links.ldr", line("3001.dat"), ...inSubmodel.map(line), "0 NOFILE", ""].join("\r\n");
  const drawn = (names: string[], inSubmodel: string[]): string => drawable(tower(names, inSubmodel), "Turm.mpd");
  const whole = drawn([], []);
  assert.equal(whole, tower([], []));
  assert.deepEqual(said, [], "nothing is missing");
  assert.equal(drawn(["turm.dat"], ["1-4rin99.dat", "turm.dat"]), whole, "the catalog part is drawn as without them");
  assert.equal(drawn(["Türmchen.ldr"], []), whole);
  assert.equal(drawn(Array.from({ length: 12 }, (_, i) => `s\\turm${i}.dat`), []), whole);
  const reasons = [
    "Turm.mpd names turm.dat, 1-4rin99.dat, which are neither in it nor on this computer; they are left out of the picture",
    "Turm.mpd names türmchen.ldr, which is neither in it nor on this computer; it is left out of the picture",
    `Turm.mpd names ${Array.from({ length: 10 }, (_, i) => `s/turm${i}.dat`).join(", ")} and 2 more, which are neither in it nor on this computer; they are left out of the picture`,
  ];
  assert.deepEqual(said, reasons);

  const dir = mkdtempSync(join(tmpdir(), "brickineer-render-"));
  try {
    writeFileSync(join(dir, "Turm.mpd"), tower(["turm.dat"], ["1-4rin99.dat", "turm.dat"]));
    const [path] = await renderTarget(join(dir, "Turm.mpd"), { outDir: dir, views: ["front"] }, await drawing());
    const [{ blue }] = await pixelStats([readFileSync(path)]);
    assert.ok(blue > 1000, `${blue} blue pixels`);
    assert.deepEqual(said.slice(3), reasons.slice(0, 1));
    assert.deepEqual(asked, [], "no name leaves the computer");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the shots of a model", { skip: NO_GEOMETRY }, async () => {
  const { builds: [chassis] } = await buildModel("rolling-chassis", [], true);
  const raised = { ...chassis, pose: "raised" };
  const titles = (...args: Parameters<typeof shotsOf>): string[] => shotsOf(...args).map((s) => `${s.build} ${s.title}`);

  // Nothing asked for: four sides, the motor's drive in section, then every pose.
  const key = labelled(chassis.model, "motor").key;
  const sides = ["0 iso", "0 iso-back", "0 front", "0 right"];
  assert.deepEqual(titles({}, [chassis, raised]), [...sides, `0 motor ${key}: section from the front`, `0 motor ${key}: section from above`, "1 raised, iso"]);
  assert.deepEqual(titles({}, [{ pose: null, model: null }]), sides, "a model file has no motors to find");

  // Views, close-ups and poses, build by build and name by name.
  assert.deepEqual(titles({ views: ["left", "top"] }, [chassis]), ["0 left", "0 top"]);
  assert.deepEqual(titles({ poses: ["raised", "raised"], views: ["left"] }, [raised, raised]), ["0 raised, left", "1 raised, left"]);
  assert.deepEqual(titles({ poses: ["raised"] }, [raised]), ["0 raised, iso", "0 raised, front"]);
  assert.deepEqual(titles({ focus: ["pinion", "0,1,0"] }, [chassis]), ["0 pinion, iso", "0 pinion, front", "0 0,1,0, iso", "0 0,1,0, front"]);
  assert.deepEqual(titles({ poses: ["raised"], focus: ["pinion"], views: ["top"] }, [raised]), ["0 raised, pinion, top"]);
  const near = shotsOf({ focus: ["pinion", "0,1,0"], distance: 4 }, [chassis]).map((s) => s.focus!);
  assert.deepEqual(near.map((f) => f.reach), [80, 80, 80, 80], "4 studs round each");
  assert.deepEqual(near[2].centre, [0, 20, 0]);

  // Six motors along z, each with a 3L axle in its output: five in section, and the sixth named in the last title.
  const s = new Sketch("motors");
  for (let k = 0; k < 6; k += 1) {
    s.on("58120c01", [6 * k, 3, 0], "+z", { up: "+y", function: `F${k + 1}` });
    s.on("4519", [6 * k, 3, 1], "z");
  }
  s.step("Six motors");
  const builds = [{ pose: null, model: s.build() }, ...Array.from({ length: 10 }, (_, k) => ({ pose: `p${k}`, model: null }))];
  const shots = shotsOf({}, builds);
  assert.deepEqual(shots.slice(4, 14).map((x) => [x.title, x.view]), [1, 2, 3, 4, 5].flatMap((k) => [
    [`F${k} p${2 * k - 2}: section from the right`, "right"], [`F${k} p${2 * k - 2}: section from above${k === 5 ? "; not shown: F6 p10" : ""}`, "top"],
  ]));
  // Through the middle of the second motor's body, 120 LDU long from its face at z 10, and framed round it and, as its train has no gear, its axle, which ends at z 50.
  const [right, above] = shots.slice(6, 8).map((x) => x.focus!);
  const about = (a: number, b: number): boolean => Math.abs(a - b) < 0.6;
  assert.ok(about(right.centre[0], 120) && about(right.centre[2], -30) && about(right.reach, 88), JSON.stringify(right));
  assert.ok(about(above.centre[1], 60) && about(above.centre[2], -30) && about(above.reach, 88), JSON.stringify(above));
  assert.deepEqual([right.half[0], above.half[1]], [0.5, 0.5], "one LDU deep");

  // Two motors with one function are told apart by their keys; a gear ends the frame, not the axle that runs on through it.
  const twin = new Sketch("twins");
  for (const x of [0, 8]) {
    twin.on("58120c01", [x, 3, 0], "+z", { up: "+y", function: "Track" });
    twin.on("3706", [x, 3, 2.5], "z");
    twin.on("3647", [x, 3, 1], "z");
  }
  twin.step("Two motors");
  const twins = shotsOf({}, [{ pose: null, model: twin.build() }]).slice(4);
  assert.deepEqual(twins.map((x) => x.title), ["p0", "p3"].flatMap((k) => [`Track ${k}: section from the right`, `Track ${k}: section from above`]));
  for (const { focus } of twins) assert.ok(about(focus!.centre[2], -40) && about(focus!.reach, 77), `round the motor from z -110 and the gear to z 30: ${JSON.stringify(focus)}`);

  // Twelve to a picture, whatever they show.
  const sizes = (list: typeof shots): number[] => picturesOf(list).map((p) => p.length);
  assert.deepEqual([shots, shots.slice(0, 13), shots.slice(0, 12), shots.slice(0, 1)].map(sizes), [[12, 12], [12, 1], [12], [1]]);
  assert.deepEqual([1, 2, 3, 4, 5, 12].map(columnsOf), [1, 2, 3, 2, 3, 3]);

  assert.equal(pictureName("crane", {}), "crane");
  assert.equal(pictureName("crane", { poses: ["high", "low"], focus: ["hub", "0,-0.6,0", "Tür links/a"], views: ["iso", "top"] }), "crane-high+low-hub+0_-0.6_0+Tür_links_a-iso+top");
  assert.equal(pictureName("crane", { focus: Array.from({ length: 30 }, () => "hub") }).length, 80);
});

test("a close-up of a belt, a hose or a string shows it with the parts at its ends", { skip: NO_GEOMETRY }, () => {
  const focusOf = (model: Model, name: string): Focus => shotsOf({ focus: [name], views: ["front"] }, [{ pose: null, model }])[0].focus!;
  const about = (a: number[], b: number[]): void => assert.ok(a.every((v, i) => Math.abs(v - b[i]) < 2), `${a}, not ${b}`);
  // Two pulleys 3 studs apart, their middles at x -60 and 0, y -10 and z 20.
  const around = focusOf(belt(), "belt");
  about(around.centre, [-30, -10, 20]);
  const { half: [across, high, deep] } = focusOf(belt(), "driven");
  about(around.half, [30 + across, high, deep]);

  // In a submodel, moved, turned and mirrored with it.
  const s = new Sketch("outer");
  const pair = new Sketch("pair");
  const [a, b] = [0, 3].map((x) => pair.on("4185", [x, 0, 0], "z", { label: "pulley" }));
  pair.string([[a, "axlehole0"]], { to: b, of: "x90", label: "band" });
  pair.step("Pair");
  s.place(pair, [10, 0, 0], { label: "plain" });
  s.place(pair, [20, 0, 0], { mirror: "x", label: "image" });
  s.step("Two pairs");
  // The first pair stands at x 200 to 260, the image at 340 to 400.
  const both = focusOf(s.build(), "band");
  about(both.centre, [300, 0, 0]);
  about(both.half, [100 + across, high, deep]);

  // A hose through a point 4 studs up, and a string of the builders between the same two parts.
  const holds = ({ centre, half }: Focus, p: number[]): boolean => p.every((v, i) => Math.abs(v - centre[i]) <= half[i] + 0.01);
  for (const tied of ["hose", "string"] as const) {
    const model = hose(tied);
    const whole = focusOf(model, tied);
    for (const end of ["switch", "cylinder"]) {
      const { centre, half } = focusOf(model, end);
      for (const sign of [-1, 1]) assert.ok(holds(whole, centre.map((v, i) => v + sign * half[i])), `${tied}: ${end}`);
    }
    assert.ok(tied === "string" || holds(whole, [0, 80, 60]), "the point the hose runs through");
  }
  assert.throws(() => focusOf(belt(), "nothing"), /^Error: belt has no part, submodel or string named nothing; its names: .*\bdriven\b.*\bbelt\b/);
});

type Colour = "red" | "yellow" | "green" | "ground";
interface OnStage {
  size: number[]; // of the whole picture
  corners: number[][]; // RGB of the four corner pixels
  extent: { left: number; right: number; top: number; bottom: number }; // of the pixels that are not the ground's, as shares of the side
  share: Record<Colour, number>; // the ground's of all pixels, a colour's of those that are not the ground
}

// What WebPs show on the stage's colour. With `cell`, each square of that many pixels in them, row by row.
async function onStage(webps: Buffer[], cell?: number): Promise<OnStage[]> {
  return (await blankPage()).evaluate(async ({ list, cell, ground }) => (await Promise.all(list.map(async (data) => {
    const image = await createImageBitmap(await (await fetch(`data:image/webp;base64,${data}`)).blob());
    const side = cell ?? image.width;
    const c = new OffscreenCanvas(image.width, image.height).getContext("2d")!;
    c.drawImage(image, 0, 0);
    const across = image.width / side;
    return Array.from({ length: across * (image.height / side) }, (_, k) => {
      const px = c.getImageData((k % across) * side, Math.floor(k / across) * side, side, side).data;
      const extent = { left: side, right: 0, top: side, bottom: 0 };
      const count = { red: 0, yellow: 0, green: 0, ground: 0 };
      for (let i = 0; i < px.length; i += 4) {
        const [r, g, b] = [px[i], px[i + 1], px[i + 2]];
        if (Math.max(Math.abs(r - ground[0]), Math.abs(g - ground[1]), Math.abs(b - ground[2])) <= 12) {
          count.ground += 1;
          continue;
        }
        const [x, y] = [(i / 4) % side, Math.floor(i / 4 / side)];
        Object.assign(extent, { left: Math.min(extent.left, x), right: Math.max(extent.right, x + 1), top: Math.min(extent.top, y), bottom: Math.max(extent.bottom, y + 1) });
        if (r > 1.5 * g && r > 1.5 * b) count.red += 1;
        else if (r > 0.8 * g && r > 1.5 * b && g > 1.3 * b) count.yellow += 1;
        else if (g > 1.2 * r && g > 1.2 * b) count.green += 1;
      }
      const drawn = Math.max(side * side - count.ground, 1);
      return {
        size: [image.width, image.height],
        corners: [0, side - 1, (side - 1) * side, side * side - 1].map((n) => [px[4 * n], px[4 * n + 1], px[4 * n + 2]]),
        extent: { left: extent.left / side, right: extent.right / side, top: extent.top / side, bottom: extent.bottom / side },
        share: { red: count.red / drawn, yellow: count.yellow / drawn, green: count.green / drawn, ground: count.ground / (side * side) },
      };
    });
  }))).flat(), { list: webps.map((b) => b.toString("base64")), cell, ground: GROUND });
}

const GROUND = [1, 3, 5].map((k) => parseInt(PICTURE.ground.slice(k, k + 2), 16));

// Runs a step without a workspace.
async function withoutWorkspace<T>(run: () => Promise<T>): Promise<T> {
  const own = process.env[WORKSPACE_ENV];
  delete process.env[WORKSPACE_ENV];
  try {
    return await run();
  } finally {
    process.env[WORKSPACE_ENV] = own;
  }
}

const inCategory = (id: string, category: Category): ColouredPart => ({ part: getPart(id), colour: kit().parts.catalogue.colour[category] });
const drawnOf = async (parts: ColouredPart[]): Promise<Buffer[]> => (await drawParts(parts, partLibrary())).pictures.map((p) => p!);

test("a part's picture is 1,280 px, filled by the part and on the stage's colour", { skip: NO_GEOMETRY || NO_CHROMIUM, timeout: 240000 }, async () => {
  const parts = [inCategory("32524", "beams"), inCategory("3001", "bricks"), inCategory("75c11", "pneumatics")];
  const seen = await onStage(await drawnOf(parts));
  assert.equal(seen.length, 3);
  for (const [k, { part: { id } }] of parts.entries()) {
    const { size, corners, extent: { left, right, top, bottom } } = seen[k];
    assert.deepEqual(size, [1280, 1280], id);
    for (const corner of corners) assert.ok(corner.every((v, i) => Math.abs(v - GROUND[i]) <= 3), `${id}: corner ${corner.join(",")}`);
    const longer = Math.max(right - left, bottom - top);
    assert.ok(longer >= 0.86 && longer <= 0.9, `${id}: the longer side is ${longer.toFixed(3)} of the picture`);
    for (const middle of [(left + right) / 2, (top + bottom) / 2]) assert.ok(Math.abs(middle - 0.5) <= 0.01, `${id}: the middle is at ${middle.toFixed(3)}`);
  }
});

test("a part is drawn in the colour of its category", { skip: NO_GEOMETRY || NO_CHROMIUM, timeout: 240000 }, async () => {
  const [brick, beam, plate] = (await onStage(await drawnOf([inCategory("3001", "bricks"), inCategory("32524", "beams"), inCategory("3020", "plates")]))).map((s) => s.share);
  assert.ok(brick.red > 0.6, `${brick.red} of the brick is red`);
  assert.ok(beam.yellow > 0.6, `${beam.yellow} of the beam is yellow`);
  assert.ok(plate.green > 0.6, `${plate.green} of the plate is green`);
});

test("the two tiles with a car maker's mark are drawn as the plain tile, and other prints stay", () => {
  const plain = pictureText(inCategory("98138", "plates"));
  for (const id of ["98138pb087", "98138pb169"]) assert.equal(pictureText(inCategory(id, "plates")), plain);
  const gauge = pictureText(inCategory("98138pb010", "plates"));
  assert.match(plain, /^1 2 .* 98138\.dat$/m);
  assert.match(gauge, /^1 2 .* 98138pc1\.dat$/m);
});

test("a picture is drawn once, and again only when shape, colour or rules change", { skip: NO_GEOMETRY || NO_CHROMIUM, timeout: 240000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "brickineer-pictures-"));
  try {
    const library = partLibrary();
    const brick = inCategory("3001", "bricks");
    const list = [{ ...brick, part: { ...brick.part, id: "bare", ldraw: [] } }, brick];
    const text = pictureText(brick);
    const key = pictureKey(PICTURE_RULES, text, library);
    const first = await withoutWorkspace(() => drawParts(list, library, { root: dir }));
    assert.deepEqual([first.drawn, first.pictures.map((p) => p === null)], [1, [true, false]], "a part without a shape has no picture");
    assert.deepEqual(filesUnder(dir), [`${key}.webp`]);
    const second = await drawParts(list, library, { root: dir });
    assert.equal(second.drawn, 0);
    assert.ok(second.pictures[1]!.equals(first.pictures[1]!));

    // The library with one file of another text.
    const altered = (ref: string): Library => new Library({ keys: () => library.keys(), text: (k) => `${library.text(refOf(k))}${refOf(k) === ref ? "\r\n0 // altered" : ""}` });
    const keys = {
      "the same": pictureKey(PICTURE_RULES, text, altered("none")),
      "a stud": pictureKey(PICTURE_RULES, text, altered("stud.dat")),
      "a file the brick does not use": pictureKey(PICTURE_RULES, text, altered("3020.dat")),
      "the colour table": pictureKey(PICTURE_RULES, text, altered("ldconfig.ldr")),
      "another colour": pictureKey(PICTURE_RULES, pictureText({ ...brick, colour: 2 }), library),
      "other rules": pictureKey(PICTURE_RULES + 1, text, library),
    };
    assert.deepEqual(Object.entries(keys).filter(([, k]) => k === key).map(([what]) => what), ["the same", "a file the brick does not use"]);
    assert.equal(new Set(Object.values(keys)).size, 5);

    await assert.rejects(drawParts([{ ...brick, part: { ...brick.part, ldraw: ["nope"] } }], library, { root: dir }), /^Error: part 3001 cannot be drawn: the LDraw library lacks nope\.dat$/);
    await assert.rejects(writePictures([list[0].part], join(dir, "out")), /part bare has no picture: the catalog names no LDraw file for it/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a small picture is kept beside the large one, and one part that cannot be drawn costs no other its picture", { skip: NO_GEOMETRY || NO_CHROMIUM, timeout: 240000 }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), "brickineer-pictures-"));
  try {
    const library = partLibrary();
    const brick = inCategory("3001", "bricks");
    const [broken, bare] = [["nope"], []].map((ldraw, i) => ({ ...brick, part: { ...brick.part, id: ["broken", "bare"][i], ldraw } }));
    const key = pictureKey(PICTURE_RULES, pictureText(brick), library);
    const lost: string[] = [];
    const { pictures } = await drawParts([broken, bare, brick], library, { root, size: 64, lost });
    assert.deepEqual(lost, ["part broken cannot be drawn: the LDraw library lacks nope.dat", "the catalog names no LDraw file for part bare"]);
    assert.deepEqual(pictures.map((p) => p === null), [true, true, false]);
    assert.deepEqual((await onStage([pictures[2]!]))[0].size, [64, 64]);
    assert.deepEqual(filesUnder(root), [`${key}-64.webp`]);
    const large = await drawParts([brick], library, { root });
    assert.deepEqual([large.drawn, filesUnder(root).sort()], [1, [`${key}-64.webp`, `${key}.webp`]]);

    // Without Chromium what is kept is read, and Chromium is asked for once.
    const launch = t.mock.method(chromium, "launch", async () => { throw new Error("no Chromium"); });
    const [green, black] = [2, 0].map((colour) => ({ ...brick, colour }));
    const without: string[] = [];
    const again = await drawParts([green, brick, black], library, { root, size: 64, lost: without });
    assert.deepEqual([again.pictures.map((p) => p === null), without], [[true, false, true], Array(2).fill("part 3001 cannot be drawn: no Chromium")]);
    assert.equal(launch.mock.callCount(), 1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("how a part's picture is drawn is recorded with its number", () => {
  const code = (file: string, loader: "js" | "ts"): string => transformSync(readFileSync(join(APP, "engine/src/render", file), "utf8"), { loader, minifyWhitespace: true, legalComments: "none" }).code;
  const { version } = JSON.parse(readFileSync(join(APP, "node_modules/three/package.json"), "utf8")) as { version: string };
  const digest = createHash("sha256").update(JSON.stringify([code("page.js", "js"), code("light.ts", "ts"), PICTURE, version])).digest("hex");
  assert.deepEqual({ rules: PICTURE_RULES, digest }, {
    rules: 1,
    digest: "d7e079bd82a369d87289b3d9615b80b4bb39d90c1f4d3578cbb38dc9c12661d2",
  }, "the code that draws a part's picture has changed: raise PICTURE_RULES in engine/src/render/part-picture.ts, so that no kept picture is read, and record its number and the new digest here; a change that cannot touch a part's picture, such as one to the legend of the reviewer's sheet, records the digest alone");
});

test("a sheet holds each picture in its cell and leaves a missing one empty", { skip: NO_CHROMIUM, timeout: 120000 }, async () => {
  const [red, green] = (await (await blankPage()).evaluate(() => ["#c00000", "#00a000"].map((colour) => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 200;
    const c = canvas.getContext("2d")!;
    c.fillStyle = colour;
    c.fillRect(0, 0, 200, 200);
    return canvas.toDataURL("image/webp", 1);
  }))).map(bytesOf);
  const sheets = await withoutWorkspace(() => partSheets([{ pictures: [red, null, green], cell: 64, cols: 2, rows: 2 }, { pictures: [green], cell: 32, cols: 3, rows: 1 }]));
  const [first, second] = await Promise.all([onStage([sheets[0]], 64), onStage([sheets[1]], 32)]);
  const shows = (cells: OnStage[]): string[] => cells.map(({ share }) => (["red", "green", "ground"] as const).find((colour) => share[colour] > 0.9) ?? JSON.stringify(share));
  assert.deepEqual([first[0].size, shows(first)], [[128, 128], ["red", "ground", "green", "ground"]]);
  assert.deepEqual([second[0].size, shows(second)], [[96, 32], ["green", "ground", "ground"]]);
});

test("an order's pictures are the model with its edges, a small one without them, and each line's part in its colour", { skip: NO_GEOMETRY || NO_CHROMIUM, timeout: 240000 }, (t) => inWorkspace([], async () => {
  const s = new Sketch("m");
  s.brick("3001", [0, 0], 0, { color: 14 });
  s.step("Build it");
  const lines = [["3001", 4], ["3020", 0], ["3001", 14], ["3001", 2]].map(([part, colour]) => ({ part: String(part), colour: Number(colour), count: 1 }));
  const launch = t.mock.method(chromium, "launch");
  const { picture, small, parts } = await orderPictures(s.build(), lines, { view: [1, 0.8, 1] });
  assert.equal(launch.mock.calls.filter((c) => c.arguments[0]?.args === CHROME_ARGS).length, 1, "one renderer draws them all");
  const [large, little] = await darkOf([{ type: SHOP_PICTURES.picture.type, bytes: picture }, { type: SHOP_PICTURES.small.type, bytes: small }]);
  assert.ok(Math.max(large.width, large.height) > 1000 && Math.max(large.width, large.height) <= SHOP_PICTURES.picture.side, JSON.stringify(large));
  assert.equal(Math.max(little.width, little.height), SHOP_PICTURES.small.side);
  assert.ok(large.dark > 1000, `${large.dark} dark pixels of edges`);
  assert.equal(little.dark, 0);
  const { cell, columns } = SHOP_PICTURES.parts;
  const cells = await onStage([parts], cell);
  assert.deepEqual(cells[0].size, [columns * cell, cell]);
  assert.deepEqual(cells.map(({ share }) => (["red", "yellow", "green", "ground"] as const).find((c) => share[c] > 0.6)), ["red", "ground", "yellow", "green", ...Array(4).fill("ground")], "a part without an LDraw file has an empty cell");
}, (parts) => void Object.assign(parts.find((p) => p.id === "3020")!, { ldraw: [] })));

test("a small picture over its limit is made smaller, and a full sheet of parts stays under its own", { skip: NO_GEOMETRY || NO_CHROMIUM, timeout: 240000 }, async () => {
  // Plates of one stud in five colours at five heights, seen from above: a picture that packs badly.
  const [colours, heights] = [[4, 14, 1, 2, 15], [0, 8, 16, 24, 32]];
  const model = Model.fromPlacements("mosaic", [{ text: "Plates", items: Array.from({ length: 48 * 48 }, (_, k) => [k, ...createHash("sha256").update(String(k)).digest()]).map(([k, c, h]) => (
    { part: getPart("3024"), color: colours[c % 5], rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1], position: [20 * (k % 48), heights[h % 5], 20 * Math.floor(k / 48)], label: `plate ${k}`, line: k + 1 }
  )) }]);
  const lines = Array.from({ length: SHOP_LIMITS.lines }, (_, i) => ({ part: ["3648", "3673", "32198"][i % 3], colour: [4, 14, 1, 71][i % 4], count: 1 }));
  const drawn = await orderPictures(model, lines, { view: [0.3, 1, 0.3] });
  for (const [name, bytes] of Object.entries(drawn)) assert.ok(bytes.length <= SHOP_PICTURES[name as keyof typeof drawn].bytes, `${name}: ${bytes.length}`);
  const [small] = await darkOf([{ type: SHOP_PICTURES.small.type, bytes: drawn.small }]);
  assert.ok([400, 320].includes(Math.max(small.width, small.height)), JSON.stringify(small));
});

test("render-part writes the catalogue's picture, and with --connectors the reviewer's sheet", { skip: NO_GEOMETRY || NO_CHROMIUM, timeout: 240000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "brickineer-render-"));
  try {
    const pictures = cli("render-part", "3001", "3673", "--out", dir);
    assert.deepEqual(pictures.paths, [join(dir, "3001.webp"), join(dir, "3673.webp")], pictures.stderr);
    const [brick, pin] = await onStage(pictures.paths.map((p) => readFileSync(p)));
    assert.deepEqual([brick.size, pin.size], [[1280, 1280], [1280, 1280]]);
    assert.ok(brick.share.red > 0.6, "a brick is red");
    const sheet = cli("render-part", "3673", "--out", dir, "--connectors");
    assert.deepEqual(sheet.paths, [join(dir, "3673.png")], sheet.stderr);
    assert.deepEqual(sizeOf(readFileSync(sheet.paths[0])), [3 * 460, 48 + 2 * 460], "six views under a title");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a module that draws loads the browser driver with its first browser only", () => {
  const hook = "data:text/javascript,import{registerHooks}from'node:module';registerHooks({resolve(s,c,n){if(s==='playwright-core')throw new Error('loaded playwright-core');return n(s,c)}})";
  const load = (then: string) => spawnSync(process.execPath, ["--import", hook, "--input-type=module", "-e", `
    for (const name of ["render/render", "render/part-picture", "render/picture-file", "community/bake", "concept/image"]) await import(${JSON.stringify(pathToFileURL(join(APP, "engine/src")).href)} + "/" + name + ".ts");
    ${then}`], { encoding: "utf8" });
  assert.deepEqual([load("").stderr, load("").status], ["", 0]);
  assert.match(load(`await (await import(${JSON.stringify(pathToFileURL(join(APP, "engine/src/render/browser.ts")).href)})).launch();`).stderr, /loaded playwright-core/);
});

test("without a browser a render ends with the reason", { skip: NO_GEOMETRY }, () => {
  const dir = mkdtempSync(join(tmpdir(), "brickineer-render-"));
  try {
    const run = spawnSync(process.execPath, [join(APP, "bin/brickineer.ts"), "render-part", "3673", "--connectors", "--out", dir], { encoding: "utf8", timeout: 60000, env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: dir } });
    assert.equal(run.status, 1, `${run.signal ?? "no signal"}: ${run.stderr}`);
    assert.match(run.stderr, /^.*Executable doesn't exist at \S+\nrun brickineer doctor --fix, which installs Chromium\n$/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
