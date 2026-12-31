// The instruction viewer's page logic.
import { Matrix4, Vector3 } from "three";
import { gatherGroups, lineInstances, lineKey, partCount } from "../gather.ts";
import type { MotionTrain, PartLine, ViewerData, ViewerStep } from "../types.ts";
import { decodeShapes } from "./decode.ts";
import { fly } from "./flight.ts";
import { heroView } from "./framing.ts";
import { motionPlay } from "./motion-play.ts";
import { STRINGS } from "../strings.ts";
import { PartScene } from "./scene.ts";
import type { PartState } from "./scene.ts";

const SWIPE_MIN = 70; // px
const SWIPE_MAX_MS = 400;
const FOCUS_SHARE = 0.7; // a step's parts fill at least this share of the frame
const CONFIRM_MS = 4000;

type Mode = "gather" | "build" | "list" | "motion" | "done";
const MODES: Mode[] = ["gather", "build", "list", "motion", "done"];

interface TestState {
  mode: Mode;
  step: number;
  visible: number;
  active: number;
  strands: number;
  position: number; // of the drive train's driver, from the built pose
  rest: number[]; // column-major matrix of the parts the drive train does not move
  reeled: number[]; // last segment length of each wound strand of the drive train
}

declare global {
  interface Window {
    viewerState?: TestState; // read by the browser test
  }
}

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

const data = JSON.parse($("viewer-data").textContent!) as ViewerData;
const ui = STRINGS[data.language];
const storageKey = `lego-viewer:${data.id}`;
const ticksKey = `lego-gather:${data.id}`;
const bagged = data.steps.some((s) => s.bag !== undefined); // the parts lie in numbered bags, so nothing is collected first

// The remembered step, or null before building has started.
function loadStep(): number | null {
  try {
    const stored = localStorage.getItem(storageKey);
    if (stored === null) return null;
    const n = Number(stored);
    return Number.isInteger(n) && n >= 0 && n < data.steps.length ? n : 0;
  } catch {
    return null;
  }
}

function saveStep(n: number): void {
  try {
    localStorage.setItem(storageKey, String(n));
  } catch {
    // The step is simply not remembered.
  }
}

function loadTicks(): Set<string> {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(ticksKey) ?? "[]");
    return new Set(Array.isArray(list) ? list.filter((x): x is string => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}

function saveTicks(ticks: Set<string>): void {
  try {
    if (ticks.size === 0) localStorage.removeItem(ticksKey);
    else localStorage.setItem(ticksKey, JSON.stringify([...ticks]));
  } catch {
    // The ticks last until the page closes.
  }
}

async function main(): Promise<void> {
  const shapes = await decodeShapes(data.shapes, Uint8Array.from(atob($("viewer-geometry").textContent!), (c) => c.charCodeAt(0)));
  const scene = new PartScene($<HTMLCanvasElement>("view"), data, shapes, { orbit: true });
  const stored = loadStep();
  const state: TestState = { mode: "build", step: stored ?? 0, visible: 0, active: 0, strands: 0, position: 0, rest: [], reeled: [] };
  window.viewerState = state;
  let raf = 0;
  let land = (): void => undefined; // stops the running flight
  let train: MotionTrain | null = data.trains[0] ?? null;
  let playing = true;
  let isolated = false;
  let motionSeconds = 0;

  const thumbKey = (l: { shape: number; colour: number }): string => `${l.shape}:${l.colour}`;
  // A part's picture draws every body of its first part at its built offset from body 0, that of a part bent between others its first strand.
  const partPicture = (l: PartLine): { shape: number; colour: number; matrix?: Matrix4 }[] | { strand: number } => {
    const [first, ...rest] = lineInstances(data, l);
    if (first === undefined) return { strand: data.strands.findIndex((s) => s.shape === l.shape && s.colour === l.colour) };
    const back = scene.matrices[first].clone().invert();
    return [{ shape: l.shape, colour: l.colour }, ...rest.map((i) => ({ shape: data.instances[i].shape, colour: data.instances[i].colour, matrix: back.clone().multiply(scene.matrices[i]) }))];
  };
  const thumbOf = (parts: number[]): { shape: number; colour: number; matrix: Matrix4 }[] => parts.map((i) => ({ shape: data.instances[i].shape, colour: data.instances[i].colour, matrix: scene.matrices[i] }));
  const thumbs = scene.thumbnails([...data.totals.map(partPicture), ...data.assemblies.map((a) => thumbOf(a.parts)), thumbOf(data.instances.map((_, i) => i))]);
  const modelThumb = thumbs.pop()!;
  const assemblyThumbs = thumbs.splice(data.totals.length);
  const partThumbs = new Map(data.totals.map((l, i) => [thumbKey(l), thumbs[i]]));

  const row = (count: number, thumb: string, name: string, id: string | null): HTMLLIElement => {
    const li = document.createElement("li");
    li.className = "row";
    const img = document.createElement("img");
    img.src = thumb;
    img.alt = "";
    const c = document.createElement("span");
    c.className = "count";
    c.textContent = `${count}×`;
    const n = document.createElement("span");
    n.className = "name";
    n.textContent = name;
    if (id) {
      const small = document.createElement("small");
      small.className = "pid";
      small.textContent = id;
      n.append(small);
    }
    li.dataset.count = String(count);
    li.append(img, c, n);
    return li;
  };
  const partRow = (l: PartLine): HTMLLIElement => row(l.count, partThumbs.get(thumbKey(l))!, data.shapes[l.shape].name, data.shapes[l.shape].id);

  const ticks = loadTicks();
  const groups = gatherGroups(data.steps);
  const tally = (group: HTMLElement, keys: string[]): void => {
    const done = keys.filter((k) => ticks.has(k)).length;
    group.querySelector(".tally")!.textContent = ui.tally(done, keys.length);
    group.dataset.done = String(done === keys.length);
  };
  const gatherList = groups.map((g) => {
    const section = document.createElement("section");
    section.className = "group";
    const head = document.createElement("h3");
    const img = document.createElement("img");
    img.src = g.assembly === null ? modelThumb : assemblyThumbs[g.assembly];
    img.alt = "";
    const label = document.createElement("span");
    label.className = "label";
    label.textContent = g.assembly === null ? ui.mainModel : ui.assembly(g.assembly + 1);
    const count = document.createElement("span");
    count.className = "tally";
    head.append(img, label, count);
    const keys = g.lines.map((l) => lineKey(data, g, l));
    const list = document.createElement("ul");
    list.className = "rows";
    list.append(...g.lines.map((l, k) => {
      const li = document.createElement("li");
      const pick = document.createElement("button");
      const line = partRow(l);
      pick.className = "row pick";
      pick.dataset.count = line.dataset.count;
      pick.setAttribute("aria-pressed", String(ticks.has(keys[k])));
      const tick = document.createElement("span");
      tick.className = "tick";
      pick.append(...line.childNodes, tick);
      pick.addEventListener("click", () => {
        if (ticks.has(keys[k])) ticks.delete(keys[k]);
        else ticks.add(keys[k]);
        pick.setAttribute("aria-pressed", String(ticks.has(keys[k])));
        tally(section, keys);
        saveTicks(ticks);
      });
      li.append(pick);
      return li;
    }));
    section.append(head, list);
    tally(section, keys);
    return { section, keys };
  });

  const showGather = (): void => {
    $<HTMLButtonElement>("prev").disabled = true;
    $("next").textContent = ui.start;
    $("progress-bar").style.width = "0";
  };

  const stop = (): void => {
    cancelAnimationFrame(raf);
    raf = 0;
    land();
    land = () => undefined;
  };

  const flyIn = (step: ViewerStep): void => {
    stop();
    land = fly(scene, step);
  };

  const showStep = (animate: boolean): void => {
    const step = data.steps[state.step];
    const entries = [
      ...step.earlier.map((instance) => ({ instance, state: "dim" as PartState })),
      ...step.current.map((instance) => ({ instance, state: "active" as PartState })),
    ];
    stop();
    scene.show(entries, step.strands);
    state.visible = entries.length;
    state.active = step.current.length;
    state.strands = step.strands.length;
    const box = scene.boxOf([...step.earlier, ...step.current], step.strands);
    const focus = step.current.length > 0 ? scene.boxOf(step.current) : step.ownStrands.length > 0 ? scene.boxOf([], step.ownStrands) : box;
    const whole = box.getSize(new Vector3()).length();
    if (focus.getSize(new Vector3()).length() < whole * FOCUS_SHARE) {
      const grow = whole * FOCUS_SHARE - focus.getSize(new Vector3()).length();
      focus.expandByScalar(grow / (2 * Math.sqrt(3)));
      scene.frame(focus, new Vector3(...step.view));
    } else {
      scene.frame(box, new Vector3(...step.view));
    }
    const number = document.createElement("b");
    number.textContent = String(state.step + 1);
    const [before, after] = ui.counter(data.steps.length);
    $("counter").replaceChildren(before, number, after);
    $("progress-bar").style.width = `${((state.step + 1) / data.steps.length) * 100}%`;
    $("context").textContent = step.assemblyStep ? ui.context(step.assembly! + 1, step.assemblyStep[0], step.assemblyStep[1]) : "";
    $("bag").textContent = step.bag === undefined ? "" : ui.bag(step.bag);
    $("bag").hidden = step.bag === undefined;
    $("text").textContent = step.text;
    $<HTMLButtonElement>("prev").disabled = bagged && state.step === 0;
    $("next").textContent = state.step === data.steps.length - 1 ? ui.finish : ui.next;
    $("parts").replaceChildren(...step.placed.map((a) => row(1, assemblyThumbs[a], ui.assembly(a + 1), null)), ...step.lines.map(partRow));
    $<HTMLButtonElement>("replay").disabled = step.flyFrom.every((o) => o === null);
    saveStep(state.step);
    if (animate) flyIn(step);
  };

  const go = (delta: number): void => {
    if (state.mode === "gather") {
      if (delta > 0) setMode("build");
      return;
    }
    const next = state.step + delta;
    if (state.mode !== "build") return;
    if (next < 0) {
      if (!bagged) setMode("gather");
      return;
    }
    if (next === data.steps.length) {
      setMode("done");
      return;
    }
    state.step = next;
    showStep(true);
  };

  // A train by its function, or else by the part that drives it.
  const nameOf = (train: MotionTrain): string => train.name ?? data.shapes[data.instances[train.driver].shape].name;
  const trainText = (train: MotionTrain): HTMLLIElement[] => {
    const lines = train.locked ? [ui.locked]
      : train.hand ? [`${train.name}: ${ui.byHand}`]
      : train.noLoadRpm === 0 ? [nameOf(train)]
      : train.shafts.filter((s) => s.terminal).map((s) => ui.train(train.noLoadRpm, Math.abs(s.rpm).toFixed(0), String(Number(s.ratio.toFixed(1)))));
    return lines.map((text) => {
      const li = document.createElement("li");
      li.className = "row";
      li.textContent = text;
      return li;
    });
  };

  const showDone = (): void => {
    stop();
    const all = data.instances.map((_, i) => i);
    scene.show(all.map((instance) => ({ instance, state: "normal" as PartState })), data.strands.map((_, i) => i));
    state.visible = all.length;
    state.strands = data.strands.length;
    state.active = 0;
    scene.frame(scene.boxOf(all), heroView(data));
    $("done-text").textContent = ui.doneText(partCount(data), data.steps.length);
    $("progress-bar").style.width = "100%";
  };

  const showMotion = (): void => {
    stop();
    const t = train!;
    const play = motionPlay(scene, data, t, isolated);
    scene.show(play.entries, play.strands);
    state.visible = play.entries.length;
    state.active = play.moving.size;
    scene.frame(scene.boxOf(isolated ? [...play.moving] : data.instances.map((_, i) => i)), heroView(data));
    $("ratios").replaceChildren(...trainText(t));
    const pose = (): void => {
      const { position, rest, reeled } = play.pose(motionSeconds);
      state.position = position;
      state.reeled = reeled;
      state.rest = rest;
    };
    let last = performance.now();
    const tick = (now: number): void => {
      if (playing) {
        motionSeconds += (now - last) / 1000;
        pose();
      }
      last = now;
      raf = requestAnimationFrame(tick);
    };
    pose();
    raf = requestAnimationFrame(tick);
  };

  const setMode = (mode: Mode): void => {
    state.mode = mode;
    for (const m of MODES) $(`tab-${m}`).setAttribute("aria-selected", String(m === mode));
    const full = mode === "list" || mode === "gather";
    $("stage").hidden = full;
    $("side").hidden = full;
    $("list").hidden = mode !== "list";
    $("gather").hidden = mode !== "gather";
    $("footer").hidden = mode !== "build" && mode !== "gather";
    $("build-side").hidden = mode !== "build";
    $("motion-side").hidden = mode !== "motion";
    $("done-side").hidden = mode !== "done";
    $("replay").hidden = mode !== "build";
    stop();
    if (mode === "gather") showGather();
    if (full) return;
    scene.resize();
    if (mode === "build") showStep(false);
    else if (mode === "done") showDone();
    else showMotion();
  };

  $("title").textContent = data.name;
  $("list-title").textContent = ui.allParts(partCount(data));
  $("all-parts").replaceChildren(...data.totals.map(partRow));
  $("gather-groups").replaceChildren(...gatherList.map((g) => g.section));
  // The first tap asks, a second tap within CONFIRM_MS clears every tick.
  let armed = 0;
  const disarm = (): void => {
    clearTimeout(armed);
    armed = 0;
    $("gather-reset").textContent = ui.clearTicks;
  };
  $("gather-reset").addEventListener("click", () => {
    if (armed === 0) {
      $("gather-reset").textContent = ui.clearTicksConfirm;
      armed = window.setTimeout(disarm, CONFIRM_MS);
      return;
    }
    disarm();
    ticks.clear();
    saveTicks(ticks);
    for (const g of gatherList) {
      for (const b of g.section.querySelectorAll(".pick")) b.setAttribute("aria-pressed", "false");
      tally(g.section, g.keys);
    }
  });
  $("tab-motion").hidden = data.trains.length === 0;
  $("tab-gather").hidden = bagged;
  for (const m of MODES) $(`tab-${m}`).addEventListener("click", () => setMode(m));
  $("prev").addEventListener("click", () => go(-1));
  $("next").addEventListener("click", () => go(1));
  $("reset").addEventListener("click", () => scene.resetCamera());
  $("replay").addEventListener("click", () => flyIn(data.steps[state.step]));
  $("play").addEventListener("click", () => {
    playing = !playing;
    $("play").textContent = playing ? ui.pause : ui.play;
  });
  $("isolate").addEventListener("click", () => {
    isolated = !isolated;
    $("isolate").setAttribute("aria-pressed", String(isolated));
    showMotion();
  });
  if (data.trains.length > 1) {
    $("trains").replaceChildren(...data.trains.map((t, i) => {
      const b = document.createElement("button");
      b.textContent = t.noLoadRpm === 0 ? nameOf(t) : ui.motor(i + 1);
      b.addEventListener("click", () => {
        train = t;
        motionSeconds = 0;
        showMotion();
      });
      return b;
    }));
  }
  window.addEventListener("keydown", (e) => {
    if (e.key === "ArrowLeft") go(-1);
    if (e.key === "ArrowRight") go(1);
  });
  window.addEventListener("resize", () => scene.resize());

  // A quick horizontal flick outside the 3D view changes the step; a drag on the 3D view orbits.
  const touches = new Set<number>();
  let flick: { x: number; y: number; t: number } | null = null;
  window.addEventListener("pointerdown", (e) => {
    touches.add(e.pointerId);
    flick = e.pointerType !== "mouse" && touches.size === 1 && e.target !== $("view") ? { x: e.clientX, y: e.clientY, t: e.timeStamp } : null;
  }, true);
  window.addEventListener("pointercancel", (e) => {
    touches.delete(e.pointerId);
    flick = null;
  }, true);
  window.addEventListener("pointerup", (e) => {
    touches.delete(e.pointerId);
    if (!flick) return;
    const [dx, dy, dt] = [e.clientX - flick.x, e.clientY - flick.y, e.timeStamp - flick.t];
    flick = null;
    if (Math.abs(dx) >= SWIPE_MIN && Math.abs(dx) > 2 * Math.abs(dy) && dt <= SWIPE_MAX_MS) go(dx < 0 ? 1 : -1);
  }, true);

  scene.setBackground(getComputedStyle(document.documentElement).getPropertyValue("--color-stage").trim());
  setMode(location.hash === "#done" ? "done" : stored === null && !bagged ? "gather" : "build");
  $("loading").hidden = true;
  document.body.dataset.ready = "true";
}

main().catch((e: unknown) => {
  $("loading").textContent = ui.error(e instanceof Error ? e.message : String(e));
  throw e;
});
