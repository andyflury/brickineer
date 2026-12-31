// The colours the parts of the library exist in, by LDraw's code, BrickLink's number and name, and the colour official sets give a part. Reads no file.
import type { Colour, ColourTable, KitLooks } from "@brickineer/engine/kit.ts";
import type { Language } from "@brickineer/engine/settings.ts";
import { categoryOf } from "../parts/category.ts";
import type { Category } from "../parts/category.ts";
import type { CatalogPart } from "@brickineer/engine/catalog/types.ts";

export const COLOURS: readonly Colour[] = [
  { code: 0, bricklink: "11", name: { en: "black", de: "Schwarz" } },
  { code: 15, bricklink: "1", name: { en: "white", de: "Weiss" } },
  { code: 71, bricklink: "86", name: { en: "light bluish grey", de: "Hellgrau" } },
  { code: 72, bricklink: "85", name: { en: "dark bluish grey", de: "Dunkelgrau" } },
  { code: 4, bricklink: "5", name: { en: "red", de: "Rot" } },
  { code: 320, bricklink: "59", name: { en: "dark red", de: "Dunkelrot" } },
  { code: 25, bricklink: "4", name: { en: "orange", de: "Orange" } },
  { code: 484, bricklink: "68", name: { en: "dark orange", de: "Dunkelorange" } },
  { code: 191, bricklink: "110", name: { en: "bright light orange", de: "Hellorange" } },
  { code: 14, bricklink: "3", name: { en: "yellow", de: "Gelb" } },
  { code: 27, bricklink: "34", name: { en: "lime", de: "Limettengrün" } },
  { code: 10, bricklink: "36", name: { en: "bright green", de: "Hellgrün" } },
  { code: 2, bricklink: "6", name: { en: "green", de: "Grün" } },
  { code: 288, bricklink: "80", name: { en: "dark green", de: "Dunkelgrün" } },
  { code: 378, bricklink: "48", name: { en: "sand green", de: "Sandgrün" } },
  { code: 1, bricklink: "7", name: { en: "blue", de: "Blau" } },
  { code: 73, bricklink: "42", name: { en: "medium blue", de: "Mittelblau" } },
  { code: 272, bricklink: "63", name: { en: "dark blue", de: "Dunkelblau" } },
  { code: 379, bricklink: "55", name: { en: "sand blue", de: "Sandblau" } },
  { code: 321, bricklink: "153", name: { en: "dark azure", de: "Dunkelazur" } },
  { code: 322, bricklink: "156", name: { en: "medium azure", de: "Mittelazur" } },
  { code: 19, bricklink: "2", name: { en: "tan", de: "Beige" } },
  { code: 28, bricklink: "69", name: { en: "dark tan", de: "Dunkelbeige" } },
  { code: 70, bricklink: "88", name: { en: "reddish brown", de: "Rotbraun" } },
  { code: 179, bricklink: "95", name: { en: "flat silver", de: "Silber" } },
  { code: 297, bricklink: "115", name: { en: "pearl gold", de: "Perlgold" } },
  { code: 47, bricklink: "12", name: { en: "clear", de: "Transparent" }, clear: true },
  { code: 36, bricklink: "17", name: { en: "transparent red", de: "Transparentrot" }, clear: true },
  { code: 46, bricklink: "19", name: { en: "transparent yellow", de: "Transparentgelb" }, clear: true },
  { code: 57, bricklink: "98", name: { en: "transparent orange", de: "Transparentorange" }, clear: true },
  { code: 33, bricklink: "14", name: { en: "transparent blue", de: "Transparentblau" }, clear: true },
  { code: 40, bricklink: "13", name: { en: "transparent black", de: "Transparentschwarz" }, clear: true },
  { code: 7, bricklink: "9", name: { en: "light grey", de: "Altes Hellgrau" }, countsAs: 71 },
  { code: 8, bricklink: "10", name: { en: "dark grey", de: "Altes Dunkelgrau" }, countsAs: 72 },
  { code: 3, bricklink: "39", name: { en: "dark turquoise", de: "Dunkeltürkis" } },
  { code: 85, bricklink: "89", name: { en: "dark purple", de: "Dunkellila" } },
  { code: 84, bricklink: "150", name: { en: "medium nougat", de: "Mittelnougat" } },
  { code: 29, bricklink: "104", name: { en: "bright pink", de: "Knallrosa" } },
  { code: 6, bricklink: "8", name: { en: "brown", de: "Braun" } },
  { code: 26, bricklink: "71", name: { en: "magenta", de: "Magenta" } },
  { code: 5, bricklink: "47", name: { en: "dark pink", de: "Dunkelrosa" } },
  { code: 212, bricklink: "105", name: { en: "bright light blue", de: "Hellblau" } },
  { code: 402, bricklink: "167", name: { en: "reddish orange", de: "Rotorange" } },
  { code: 330, bricklink: "155", name: { en: "olive green", de: "Olivgrün" } },
  { code: 30, bricklink: "157", name: { en: "medium lavender", de: "Mittellavendel" } },
  { code: 308, bricklink: "120", name: { en: "dark brown", de: "Dunkelbraun" } },
  { code: 226, bricklink: "103", name: { en: "bright light yellow", de: "Hellgelb" } },
  { code: 78, bricklink: "90", name: { en: "light nougat", de: "Hellnougat" } },
  { code: 31, bricklink: "154", name: { en: "lavender", de: "Lavendel" } },
  { code: 323, bricklink: "152", name: { en: "light aqua", de: "Hellaqua" } },
  { code: 135, bricklink: "66", name: { en: "pearl light grey", de: "Perlhellgrau" } },
  { code: 368, bricklink: "236", name: { en: "neon yellow", de: "Neongelb" } },
  { code: 80, bricklink: "67", name: { en: "metallic silver", de: "Metallicsilber" } },
  { code: 353, bricklink: "220", name: { en: "coral", de: "Koralle" } },
  { code: 326, bricklink: "158", name: { en: "yellowish green", de: "Blassgelbgrün" } },
  { code: 92, bricklink: "28", name: { en: "nougat", de: "Nougat" } },
  { code: 22, bricklink: "24", name: { en: "purple", de: "Lila" } },
  { code: 43, bricklink: "15", name: { en: "transparent light blue", de: "Transparenthellblau" }, clear: true },
  { code: 148, bricklink: "77", name: { en: "pearl dark grey", de: "Perldunkelgrau" } },
  { code: 371, bricklink: "241", name: { en: "medium tan", de: "Mittelbeige" } },
  { code: 313, bricklink: "72", name: { en: "maersk blue", de: "Maersk-Blau" } },
  { code: 82, bricklink: "65", name: { en: "metallic gold", de: "Metallicgold" } },
  { code: 431, bricklink: "174", name: { en: "blue violet", de: "Blauviolett" } },
  { code: 38, bricklink: "18", name: { en: "transparent neon orange", de: "Transparentneonorange" }, clear: true },
  { code: 462, bricklink: "31", name: { en: "medium orange", de: "Mittelorange" } },
  { code: 351, bricklink: "94", name: { en: "medium dark pink", de: "Mittelrosa" } },
  { code: 42, bricklink: "16", name: { en: "transparent neon green", de: "Transparentneongrün" }, clear: true },
  { code: 13, bricklink: "23", name: { en: "pink", de: "Rosa" } },
  { code: 35, bricklink: "108", name: { en: "transparent bright green", de: "Transparenthellgrün" }, clear: true },
  { code: 34, bricklink: "20", name: { en: "transparent green", de: "Transparentgrün" }, clear: true },
  { code: 52, bricklink: "51", name: { en: "transparent purple", de: "Transparentlila" }, clear: true },
  { code: 151, bricklink: "99", name: { en: "very light bluish grey", de: "Blassgrau" } },
  { code: 335, bricklink: "58", name: { en: "sand red", de: "Sandrot" } },
  { code: 18, bricklink: "33", name: { en: "light yellow", de: "Blassgelb" } },
  { code: 37, bricklink: "50", name: { en: "transparent dark pink", de: "Transparentdunkelrosa" }, clear: true },
  { code: 225, bricklink: "172", name: { en: "warm yellowish orange", de: "Gelborange" } },
  { code: 329, bricklink: "159", name: { en: "glow in dark white", de: "Nachtleuchtend Weiss" }, clear: true },
  { code: 137, bricklink: "78", name: { en: "pearl sand blue", de: "Perlsandblau" } },
  { code: 86, bricklink: "91", name: { en: "light brown", de: "Hellbraun" } },
  { code: 430, bricklink: "175", name: { en: "warm pink", de: "Warmrosa" } },
  { code: 10375, bricklink: "251", name: { en: "transparent black 2023", de: "Transparentschwarz 2023" }, clear: true },
  { code: 118, bricklink: "41", name: { en: "aqua", de: "Aqua" } },
  { code: 41, bricklink: "74", name: { en: "transparent medium blue", de: "Transparentmittelblau" }, clear: true },
  { code: 68, bricklink: "96", name: { en: "very light orange", de: "Zartorange" } },
  { code: 112, bricklink: "73", name: { en: "medium violet", de: "Mittelveilchenblau" } },
  { code: 362, bricklink: "223", name: { en: "satin transparent light blue", de: "Satin-Transparenthellblau" }, clear: true },
  { code: 89, bricklink: "97", name: { en: "royal blue", de: "Königsblau" } },
  { code: 69, bricklink: "93", name: { en: "light purple", de: "Hell-Lila" } },
  { code: 74, bricklink: "37", name: { en: "medium green", de: "Mittelgrün" } },
  { code: 77, bricklink: "56", name: { en: "rose pink", de: "Zartrosa" } },
  { code: 110, bricklink: "43", name: { en: "violet", de: "Veilchenblau" } },
  { code: 232, bricklink: "87", name: { en: "sky blue", de: "Himmelblau" } },
  { code: 383, bricklink: "22", name: { en: "chrome silver", de: "Chromsilber" } },
  { code: 115, bricklink: "76", name: { en: "medium lime", de: "Mittellimettengrün" } },
  { code: 81, bricklink: "70", name: { en: "metallic green", de: "Metallicgrün" } },
  { code: 125, bricklink: "32", name: { en: "light orange", de: "Blassorange" } },
  { code: 334, bricklink: "21", name: { en: "chrome gold", de: "Chromgold" } },
  { code: 360, bricklink: "228", name: { en: "satin white", de: "Satinweiss" }, clear: true },
  { code: 20, bricklink: "44", name: { en: "light violet", de: "Hellveilchenblau" } },
  { code: 79, bricklink: "60", name: { en: "milky white", de: "Milchweiss" }, clear: true },
  { code: 216, bricklink: "27", name: { en: "rust", de: "Rostrot" } },
  { code: 10366, bricklink: "232", name: { en: "satin transparent dark blue", de: "Satin-Transparentdunkelblau" }, clear: true },
  { code: 294, bricklink: "118", name: { en: "glow in dark trans", de: "Nachtleuchtend Transparent" }, clear: true },
  { code: 302, bricklink: "162", name: { en: "glitter transparent light blue", de: "Glitzer-Transparenthellblau" }, clear: true },
  { code: 11, bricklink: "40", name: { en: "light turquoise", de: "Helltürkis" } },
  { code: 12, bricklink: "25", name: { en: "salmon", de: "Lachs" } },
  { code: 21, bricklink: "46", name: { en: "glow in dark opaque", de: "Nachtleuchtend Undurchsichtig" }, clear: true },
  { code: 114, bricklink: "100", name: { en: "glitter transparent dark pink", de: "Glitzer-Transparentdunkelrosa" }, clear: true },
  { code: 117, bricklink: "101", name: { en: "glitter clear", de: "Glitzer-Transparent" }, clear: true },
  { code: 120, bricklink: "35", name: { en: "light lime", de: "Hell-Limettengrün" } },
  { code: 129, bricklink: "102", name: { en: "glitter transparent purple", de: "Glitzer-Transparentlila" }, clear: true },
  { code: 363, bricklink: "229", name: { en: "satin transparent black", de: "Satin-Transparentschwarz" }, clear: true },
  { code: 365, bricklink: "230", name: { en: "satin transparent purple", de: "Satin-Transparentlila" }, clear: true },
  { code: 367, bricklink: "233", name: { en: "satin transparent bright green", de: "Satin-Transparenthellgrün" }, clear: true },
  { code: 23, bricklink: "109", name: { en: "dark blue violet", de: "Dunkelblauviolett" } },
  { code: 54, bricklink: "121", name: { en: "transparent neon yellow", de: "Transparentneongelb" }, clear: true },
  { code: 100, bricklink: "26", name: { en: "light salmon", de: "Hell-Lachs" } },
  { code: 134, bricklink: "84", name: { en: "copper", de: "Kupfer" } },
  { code: 364, bricklink: "224", name: { en: "satin transparent dark pink", de: "Satin-Transparentdunkelrosa" }, clear: true },
  { code: 366, bricklink: "29", name: { en: "earth orange", de: "Erdorange" } },
  { code: 376, bricklink: "170", name: { en: "satin transparent yellow", de: "Satin-Transparentgelb" }, clear: true },
  { code: 9, bricklink: "62", name: { en: "light blue", de: "Blassblau" } },
  { code: 60, bricklink: "57", name: { en: "chrome antique brass", de: "Chrom-Altmessing" } },
  { code: 128, bricklink: "225", name: { en: "dark nougat", de: "Dunkelnougat" } },
  { code: 150, bricklink: "119", name: { en: "pearl very light grey", de: "Perlblassgrau" } },
  { code: 178, bricklink: "81", name: { en: "flat dark gold", de: "Dunkelgold" } },
  { code: 189, bricklink: "235", name: { en: "reddish gold", de: "Rotgold" } },
  { code: 219, bricklink: "245", name: { en: "lilac", de: "Dunkelflieder" } },
  { code: 339, bricklink: "163", name: { en: "glitter transparent neon green", de: "Glitzer-Transparentneongrün" }, clear: true },
  { code: 370, bricklink: "240", name: { en: "medium brown", de: "Mittelbraun" } },
  { code: 373, bricklink: "54", name: { en: "sand purple", de: "Sandlila" } },
  { code: 423, bricklink: "168", name: { en: "umber", de: "Umbra" } },
  { code: 503, bricklink: "49", name: { en: "very light grey", de: "Altes Blassgrau" } },
  { code: 17, bricklink: "38", name: { en: "light green", de: "Blassgrün" } },
  { code: 227, bricklink: "226", name: { en: "transparent light bright green", de: "Transparentblassgrün" }, clear: true },
];

export const DEFAULTS: KitLooks["defaults"] = { part: 71, strand: 0 };

const byCode = new Map(COLOURS.map((c) => [c.code, c]));
const byBricklink = new Map(COLOURS.map((c) => [c.bricklink, c]));

// The colour of the table that has exactly this LDraw code or BrickLink number, or null.
export const colourFrom: ColourTable["colourFrom"] = {
  code: (n: number): Colour | null => byCode.get(n) ?? null,
  bricklink: (id: string): Colour | null => byBricklink.get(id) ?? null,
};

// The colour a lot of the stock with this BrickLink number counts in, an old grey as the new one, or null where the table lacks it.
export const lotColour: ColourTable["lotColour"] = (bricklink) => {
  const colour = colourFrom.bricklink(bricklink);
  return colour?.countsAs === undefined ? colour : colourFrom.code(colour.countsAs);
};

// The name of a colour by LDraw's code.
export const colourName = (code: number, language: Language = "en"): string => colourFrom.code(code)?.name[language] ?? `LDraw colour ${code}`;

// The old greys and the rubber, chrome, pearl and metal finishes, by the plain colour each counts as.
const FINISHES: [plain: number, codes: number[]][] = [[0, [64, 256]], [71, [7, 80, 179, 375, 383, 494, 496, 503, 504]], [72, [8, 87, 148]], [15, [511]], [4, [324]], [14, [65]], [25, [350]], [272, [406]]];
const PLAIN = new Map(FINISHES.flatMap(([plain, codes]) => codes.map((code) => [code, plain])));

// LDraw's code of a colour, the finishes of a colour as one.
export const plainColour = (code: number): number => PLAIN.get(code) ?? code;

// The colours a part exists in by the source its data names, else those the mined sets show it in, or null where neither is known.
export const coloursOf: ColourTable["coloursOf"] = ({ colours, verification: { seen } }) => colours ?? (seen?.colours?.length ? { source: null, in: seen.colours } : null);

// Whether a part exists in a colour. A source lists every colour by its own code. The mined sets, which count a finish as its plain colour, rule none out: null where they do not show it.
export const existsIn: ColourTable["existsIn"] = (part, colour) => {
  const known = coloursOf(part);
  if (known === null) return null;
  const listed = (code: number): boolean => known.in.some(([c]) => c === code);
  return known.source === null ? listed(plainColour(colour)) || null : listed(colour);
};

export const NEUTRAL: readonly number[] = [0, 71, 72]; // black and the two greys
const PALE_GREYS = [135, 150, 151]; // greys that count as colours of their own in what sets show

// Whether a body of owned parts may take a colour: none that is transparent, black, a grey or a finish of one.
export const bodyColour: ColourTable["bodyColour"] = ({ code, clear }) => !clear && !NEUTRAL.includes(plainColour(code)) && !PALE_GREYS.includes(code);

export const STRUCTURE: readonly Category[] = ["beams", "panels", "bricks", "plates"]; // the categories a body is built of
const LEAST_SETS = 5; // that use a part, for a usual colour

// The colour that at least half of the sets that use the part show it in, or null where fewer than LEAST_SETS use it, where no colour is that common, where the catalog does not say, and for a part whose colour is the model's to choose.
export function usualColour({ name, verification: { seen } }: CatalogPart): number | null {
  const category = categoryOf(name);
  if (category === "other" || STRUCTURE.includes(category) || !seen?.colours?.length || seen.sets < LEAST_SETS) return null;
  const [[code, sets]] = seen.colours;
  return sets * 2 >= seen.sets ? code : null;
}
