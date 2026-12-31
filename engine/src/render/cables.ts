// The LDraw text of a model without the coiled cables of its Power Functions parts.
import type { Library } from "../catalog/ldraw.ts";
import { kit } from "../kit.ts";

const IDENTITY_PLACEMENT = [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1];

// What stays of the LDraw shortcut `file` without its coiled cable: its body file, null for an extension wire, which is a cable between two plugs, and undefined for a file that carries no cable. A cabled shortcut is accepted only as one cable line plus one plug, or one body of colour 16 at identity; any other shape is refused, naming the part.
function withoutCable(file: string, library: Library): string | null | undefined {
  const { coil, plug } = kit().parts.cable;
  const refs = (library.lines(file) ?? []).map((l) => l.trim().split(/\s+/)).filter((t) => t[0] === "1");
  const cables = refs.filter((t) => coil.test(t.slice(14).join(" ")));
  if (cables.length === 0) return undefined;
  const [body] = refs.filter((t) => !cables.includes(t));
  const alone = refs.length === 2 && cables.length === 1;
  if (alone && plug.test(body[14])) return null;
  if (!alone || body[1] !== "16" || body.length !== 15 || !IDENTITY_PLACEMENT.every((v, i) => Number(body[i + 2]) === v)) {
    throw new Error(`${file.replace(/\.dat$/i, "")} carries a coiled cable but is not one cable and one body of colour 16 at identity; its cable cannot be left out`);
  }
  return body[14];
}

// The MPD text with every reference to a Power Functions part that carries a coiled cable replaced by the part's body, keeping the reference's colour and matrix, and without every extension wire. `library` holds the files the text names.
export function withoutCables(mpd: string, library: Library): string {
  const rests = new Map<string, string | null | undefined>();
  return mpd.split("\n").flatMap((line) => {
    const t = line.trim().split(/\s+/);
    if (t[0] !== "1" || t.length !== 15) return [line];
    if (!rests.has(t[14])) rests.set(t[14], withoutCable(t[14], library));
    const rest = rests.get(t[14]);
    if (rest === undefined) return [line];
    return rest === null ? [] : [[...t.slice(0, 14), rest].join(" ")];
  }).join("\n");
}
