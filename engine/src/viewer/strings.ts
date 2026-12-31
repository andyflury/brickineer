// What the child reads in the viewer and the library, one table per language.
import type { Source } from "../inventory/rebuild.ts";
import type { Language } from "../settings.ts";

export interface Strings {
  gather: string;
  build: string;
  parts: string;
  motion: string;
  done: string;
  replay: string;
  resetView: string;
  doneHeading: string;
  pause: string;
  play: string;
  movingOnly: string;
  gatherHeading: string;
  gatherHint: string;
  clearTicks: string;
  clearTicksConfirm: string;
  back: string;
  next: string;
  start: string;
  finish: string;
  loading: string;
  openInBrowser: string; // in place of `loading` where the page's scripts do not run
  allModels: string;
  credit: string; // of the part shapes in the page
  mainModel: string;
  base: string; // the part of a playable copy that stands on the table
  playing: string; // the scene of a playable copy
  playingAbout: string;
  load: string; // the weight that hangs on a playable copy
  locked: string;
  byHand: string; // in place of a motor's speeds
  library: string;
  tally: (done: number, all: number) => string;
  assembly: (n: number) => string;
  counter: (steps: number) => [string, string]; // text before and after the bold step number
  bag: (n: number) => string; // before the step that opens it
  context: (assembly: number, step: number, steps: number) => string;
  train: (motorRpm: number, outputRpm: string, ratio: string) => string;
  doneText: (parts: number, steps: number) => string;
  motor: (n: number) => string;
  allParts: (n: number) => string;
  error: (message: string) => string;
  meta: (parts: number, steps: number) => string;
  inventory: string;
  search: string;
  all: string;
  basis: Record<Source, string>;
  inventoryMeta: (parts: number, types: number) => string;
  shown: (n: string, all: string) => string;
  usable: (n: number) => string;
}

export const STRINGS: Record<Language, Strings> = {
  de: {
    gather: "Sammeln", build: "Bauen", parts: "Teile", motion: "Bewegung", done: "Fertig",
    replay: "Nochmal", resetView: "Ansicht zurücksetzen", doneHeading: "Geschafft!", pause: "Pause", play: "Abspielen", movingOnly: "Nur Bewegliches",
    gatherHeading: "Teile sammeln", gatherHint: "Lege die Teile jeder Baugruppe in eine eigene Schüssel.", clearTicks: "Häkchen löschen", clearTicksConfirm: "Wirklich alle löschen?",
    back: "Zurück", next: "Weiter", start: "Los geht's!", finish: "Fertig!", loading: "Wird geladen …", openInBrowser: "Öffne diese Datei in einem Browser.", allModels: "Alle Modelle",
    credit: "Teileformen: umgewandelt aus der LDraw.org Parts Library, CC BY 4.0 (www.ldraw.org, creativecommons.org/licenses/by/4.0/deed.de)",
    mainModel: "Hauptmodell", base: "Basis", playing: "Spielen", playingAbout: "Das Modell mit den Reglern selbst bewegen", load: "Last", locked: "Getriebe blockiert", byHand: "Von Hand gedreht", library: "Unsere Modelle",
    tally: (done, all) => `${done} von ${all}`,
    assembly: (n) => `Baugruppe ${n}`,
    counter: (steps) => ["Schritt ", ` von ${steps}`],
    bag: (n) => `Öffne Beutel ${n}`,
    context: (assembly, step, steps) => `Baugruppe ${assembly}, Teilschritt ${step} von ${steps}`,
    train: (motorRpm, outputRpm, ratio) => `Motor ${motorRpm} U/min, Abtrieb ${outputRpm} U/min, Übersetzung ${ratio} : 1`,
    doneText: (parts, steps) => `${parts} Teile in ${steps} Schritten verbaut.`,
    motor: (n) => `Motor ${n}`,
    allParts: (n) => `Alle Teile: ${n}`,
    error: (message) => `Fehler: ${message}`,
    meta: (parts, steps) => `${parts} Teile · ${steps} Schritte`,
    inventory: "Unsere Teile", search: "Teil suchen", all: "Alle",
    basis: { scan: "gescannt", counted: "gezählt", set: "aus Set", estimate: "geschätzt", ordered: "bestellt" },
    inventoryMeta: (parts, types) => `${parts} Teile · ${types} Sorten`,
    shown: (n, all) => `${n} von ${all} Sorten`,
    usable: (n) => `${n} nutzbar`,
  },
  en: {
    gather: "Collect", build: "Build", parts: "Parts", motion: "Motion", done: "Done",
    replay: "Replay", resetView: "Reset view", doneHeading: "Well done!", pause: "Pause", play: "Play", movingOnly: "Moving parts only",
    gatherHeading: "Collect the parts", gatherHint: "Put the parts of each assembly in a bowl of its own.", clearTicks: "Clear ticks", clearTicksConfirm: "Really clear them all?",
    back: "Back", next: "Next", start: "Let's go!", finish: "Finish!", loading: "Loading …", openInBrowser: "Open this file in a browser.", allModels: "All models",
    credit: "Part shapes: converted from the LDraw.org Parts Library, CC BY 4.0 (www.ldraw.org, creativecommons.org/licenses/by/4.0)",
    mainModel: "Main model", base: "Base", playing: "Play", playingAbout: "Move the model yourself with the sliders", load: "Load", locked: "Gears locked", byHand: "Turned by hand", library: "Our models",
    tally: (done, all) => `${done} of ${all}`,
    assembly: (n) => `Assembly ${n}`,
    counter: (steps) => ["Step ", ` of ${steps}`],
    bag: (n) => `Open bag ${n}`,
    context: (assembly, step, steps) => `Assembly ${assembly}, step ${step} of ${steps}`,
    train: (motorRpm, outputRpm, ratio) => `Motor ${motorRpm} rpm, output ${outputRpm} rpm, ratio ${ratio} : 1`,
    doneText: (parts, steps) => `${parts} parts built in ${steps} steps.`,
    motor: (n) => `Motor ${n}`,
    allParts: (n) => `All parts: ${n}`,
    error: (message) => `Error: ${message}`,
    meta: (parts, steps) => `${parts} parts · ${steps} steps`,
    inventory: "Our parts", search: "Find a part", all: "All",
    basis: { scan: "scanned", counted: "counted", set: "from set", estimate: "estimated", ordered: "ordered" },
    inventoryMeta: (parts, types) => `${parts} parts · ${types} part types`,
    shown: (n, all) => `${n} of ${all} part types`,
    usable: (n) => `${n} usable`,
  },
};
