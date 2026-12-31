// Reads an official set file for the miner: its open model sections through the importer, as a view and the network of its bodies.
import { basename, dirname } from "node:path";
import { ModelView } from "../../checks/view.ts";
import { LOOSE, Reduction } from "../../checks/mechanism/network.ts";
import type { Network } from "../../checks/mechanism/network.ts";
import { toModelJson } from "../../dsl/export.ts";
import { importDocument, readDocument } from "../../import/import.ts";
import { ImportError } from "../../import/parse.ts";
import type { LdrawDocument } from "../../import/parse.ts";
import { kit } from "../../kit.ts";

const SET = /^([a-z0-9]+-\d+)(?![a-z0-9])/i;

// What of a file was not read, and why.
export interface LeftOut {
  what: string; // a part's LDraw number, a section or the file
  count: number; // lines that place it
  why: string;
}

export interface ReadSet {
  set: string; // such as "42083-1"
  file: string;
  author: string | null; // as the file names them
  licence: string | null;
  left: LeftOut[];
  read: { doc: LdrawDocument; view: ModelView; net: Network } | null; // null: nothing of the file was read; `doc` places no closed section
}

// The set a file belongs to: the folder it is in when that is a set's number, else the number its name begins with.
export function setOf(file: string): string {
  const number = SET.exec(basename(dirname(file)))?.[0] === basename(dirname(file)) ? basename(dirname(file)) : SET.exec(basename(file))?.[1];
  if (number === undefined) throw new Error(`${file} names no set; its name must begin with a set's number, such as 42083-1.mpd`);
  return number.toLowerCase();
}

const licenceWhy = (licence: string | null): string => (licence === null ? "it has no licence line" : `a licence line of it is not open: ${licence}`);

// Takes every line that places a closed section out of the others, and lists those sections.
function openOnly(doc: LdrawDocument): LeftOut[] {
  const placed = new Map<string, number>();
  for (const f of doc.files.values()) {
    f.steps = f.steps.map((refs) => refs.filter((r) => {
      const closed = doc.files.get(r.file)?.closed === true;
      if (closed) placed.set(r.file, (placed.get(r.file) ?? 0) + 1);
      return !closed;
    }));
  }
  return [...placed].map(([what, count]) => ({ what, count, why: licenceWhy(doc.files.get(what)!.licence) }));
}

// Reads one file. A file whose main section is closed or that the importer refuses is left out whole; a closed section, a part the catalog lacks and a line without a true rotation are left out by name.
export function readSet(file: string): ReadSet {
  const out: ReadSet = { set: setOf(file), file, author: null, licence: null, left: [], read: null };
  const without = (why: string): ReadSet => ({ ...out, left: [{ what: basename(file), count: 1, why }] });
  try {
    const doc = readDocument(file);
    const main = doc.files.get(doc.main)!;
    [out.author, out.licence] = [main.author, main.licence];
    if (main.closed) return without(licenceWhy(main.licence));
    out.left = openOnly(doc);
    const { model, skipped } = importDocument(doc, { name: out.set, language: "en", skipUnknown: true });
    out.left.push(...skipped.map((u) => ({ what: u.ldraw, count: u.count, why: u.fault ? `the line is ${u.fault}` : "the catalog holds no such part, or none with a connector" })));
    const view = new ModelView(toModelJson(model));
    const net = new Reduction(view, false, LOOSE, kit().mining.motion);
    net.tidy();
    out.read = { doc, view, net };
    return out;
  } catch (e) {
    if (e instanceof ImportError) return without(e.message);
    throw e;
  }
}
