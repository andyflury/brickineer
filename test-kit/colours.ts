// The three colours of Slats, with numbers of its own. No part says in which it exists.
import type { Colour, ColourTable } from "@brickineer/engine/kit.ts";

const COLOURS: readonly Colour[] = [
  { code: 301, bricklink: "1", name: { en: "Chalk", de: "Kreide" } },
  { code: 302, bricklink: "2", name: { en: "Moss", de: "Moos" } },
  { code: 303, bricklink: "3", name: { en: "Rust", de: "Rost" } },
];

const find = (is: (colour: Colour) => boolean): Colour | null => COLOURS.find(is) ?? null;
const byBricklink = (id: string): Colour | null => find((c) => c.bricklink === id);

export const colours: ColourTable = {
  COLOURS,
  colourFrom: { code: (n) => find((c) => c.code === n), bricklink: byBricklink },
  lotColour: byBricklink,
  colourName: (code, language = "en") => find((c) => c.code === code)?.name[language] ?? String(code),
  plainColour: (code) => code,
  coloursOf: () => null,
  existsIn: () => null,
  bodyColour: ({ code }) => code !== 301,
  STRUCTURE: ["slats"],
  usualColour: () => null,
};
