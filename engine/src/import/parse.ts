// Reads LDraw .ldr and .mpd text into files of steps of type 1 references. Text only: nothing in the file is executed.
import { normalise } from "../catalog/ldraw.ts";
import { det, mulMat, orthonormal, transpose } from "../math.ts";
import type { Mat3, Vec3 } from "../math.ts";

const ROUNDING = 0.05; // largest entry by which a rotation written with few decimals misses R times its transpose = identity

export class ImportError extends Error {}

export type Fault = "mirrored" | "scaled"; // a sheared transform counts as scaled

export interface LdrawRef {
  line: number; // one-based line in the input
  color: number;
  rotation: Mat3; // exact, or as written on a line with a fault
  position: Vec3;
  file: string; // lowercased, forward slashes
  fault?: Fault; // why the line cannot be placed
}

export interface LdrawModelFile {
  name: string; // lowercased FILE name
  title: string | null; // the first comment line, when it is not a meta command
  author: string | null;
  licence: string | null; // its first licence line that is not open, else its last one
  closed: boolean; // one of its licence lines is not open, or it has none
  steps: LdrawRef[][]; // non-empty steps in file order
}

export interface LdrawDocument {
  main: string; // name of the first file that is a model
  files: Map<string, LdrawModelFile>;
}

const META = /^(FILE|NOFILE|STEP|ROTSTEP|Name:|Author:|!|BFC|\/\/|CLEAR|PAUSE|SAVE|PRINT|WRITE)/i;

const DRAWS_PART = /^!LDRAW_ORG\s+(Unofficial_)?(Part|Subpart|Shortcut|Primitive)\b/i;

const OPEN = /^(?:Redistributable under CCAL version 2\.0|Licen[sc]ed under CC BY (?:2\.0 and CC BY )?4\.0) : see CAreadme\.txt$/i; // the whole line, as the LDraw library words it

function faultOf(r: Mat3): Fault | null {
  if (det(r) < 0) return "mirrored";
  const rrt = mulMat(r, transpose(r));
  const off = rrt.reduce((worst, v, i) => Math.max(worst, Math.abs(v - (i % 4 === 0 ? 1 : 0))), 0);
  return off > ROUNDING ? "scaled" : null;
}

// The file name is what follows the 14th value, with the spaces it has.
function parseRef(raw: string, tokens: string[], line: number): LdrawRef {
  if (tokens.length < 15) throw new ImportError(`line ${line}: a type 1 line needs a colour, 12 numbers and a file name`);
  const n = tokens.slice(1, 14).map(Number);
  if (n.some((x) => !Number.isFinite(x))) throw new ImportError(`line ${line}: a type 1 line has a value that is not a number`);
  const written = n.slice(4, 13) as Mat3;
  const fault = faultOf(written);
  const placed = { line, color: n[0], position: [n[1], n[2], n[3]] as Vec3, file: normalise(/^\s*(?:\S+\s+){14}([^]*)$/.exec(raw)![1]) };
  return fault ? { ...placed, rotation: written, fault } : { ...placed, rotation: orthonormal(written) };
}

// One file per `0 FILE` section, or the whole text as one file named `fallback` when it has none. Lines of types 2 to 5 are left out, and so is a section that draws a part: one named .dat, or with an LDraw header that says so.
export function parseLdraw(text: string, fallback: string): LdrawDocument {
  const files = new Map<string, LdrawModelFile>();
  const lines = text.split(/\r?\n/);
  const sectioned = lines.some((l) => /^\s*0\s+FILE\s/i.test(l));
  let current: LdrawModelFile | null = null;
  let step: LdrawRef[] = [];
  const drawn = new Set<string>();
  const open = (name: string): void => {
    close();
    if (files.has(name)) throw new ImportError(`the file names ${name} twice`);
    current = { name, title: null, author: null, licence: null, closed: true, steps: [] };
    files.set(name, current);
    if (name.endsWith(".dat")) drawn.add(name);
  };
  const endStep = (): void => {
    if (current && step.length > 0) current.steps.push(step);
    step = [];
  };
  const close = (): void => {
    endStep();
    current = null;
  };
  if (!sectioned) open(normalise(fallback));
  lines.forEach((raw, i) => {
    const line = i + 1;
    const tokens = raw.trim().split(/\s+/);
    if (tokens[0] === "0") {
      const rest = raw.trim().slice(1).trim();
      if (/^FILE\s/i.test(rest)) return open(normalise(rest.slice(5)));
      if (/^NOFILE\b/i.test(rest)) return close();
      const file = current as LdrawModelFile | null;
      if (!file) return;
      if (/^(STEP|ROTSTEP)\b/i.test(rest)) return endStep();
      if (DRAWS_PART.test(rest)) drawn.add(file.name);
      if (/^!LICENSE\s/i.test(rest)) {
        const licence = rest.slice(9).trim();
        if (file.licence === null || !file.closed) [file.closed, file.licence] = [!OPEN.test(licence), licence];
      } else if (/^Author:/i.test(rest)) file.author ??= rest.slice(7).trim();
      else if (file.title === null && file.steps.length === 0 && step.length === 0 && rest && !META.test(rest)) file.title = rest;
      return;
    }
    if (tokens[0] !== "1" || !current || drawn.has((current as LdrawModelFile).name)) return;
    step.push(parseRef(raw, tokens, line));
  });
  close();
  for (const name of drawn) files.delete(name);
  const [main] = files.keys();
  if (main === undefined) throw new ImportError("the file holds no model");
  return { main, files };
}
