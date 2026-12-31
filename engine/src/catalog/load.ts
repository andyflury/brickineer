// Reads the active workspace's generated catalog, and the LDraw files its parts are drawn from.
import { existsSync, readFileSync } from "node:fs";
import { kit } from "../kit.ts";
import { workspace } from "../paths.ts";
import { storedSources } from "./geometry-file.ts";
import type { Library } from "./ldraw.ts";
import { SET_ASIDE } from "./types.ts";
import type { Catalog, CatalogPart } from "./types.ts";

let cached: { file: string; parts: Map<string, CatalogPart>; snapshot: number } | null = null;

function load(): NonNullable<typeof cached> {
  const file = workspace().catalogJson;
  if (cached?.file !== file) {
    if (!existsSync(file)) throw new Error("the workspace has no catalog yet: run brickineer doctor --fix");
    const catalog = JSON.parse(readFileSync(file, "utf8")) as Partial<Catalog> & Pick<Catalog, "parts">;
    const version = catalog.snapshot?.version;
    if (version === undefined) throw new Error("the workspace's catalog names no catalog snapshot; run brickineer catalog build");
    cached = { file, parts: new Map(catalog.parts.map((p) => [p.id, p])), snapshot: version };
  }
  return cached;
}

export const loadCatalog = (): Map<string, CatalogPart> => load().parts;

// The version of the library's catalog snapshot the active catalog was built from.
export const catalogVersion = (): number => load().snapshot;

const libraries = new Map<number, Library>(); // by snapshot version

// The LDraw library of the active catalog: the geometry file of its snapshot and the files fetched singly. Made once per version, when it is first asked for.
export function partLibrary(): Library {
  const version = catalogVersion();
  let library = libraries.get(version);
  if (library === undefined) libraries.set(version, (library = storedSources(version).library));
  return library;
}

// False for a part whose status design refuses.
export const usable = (part: CatalogPart): boolean => !SET_ASIDE.includes(part.verification.status);

// Whether design may put the part at a place of its own: not one that only a string bends between others.
export const placeable = (part: CatalogPart): boolean => usable(part) && !Object.hasOwn(kit().parts.flexible, part.id);

// A part, an extension or a bend that a model asks for and the catalog does not allow.
export class PartRefused extends Error {}

// The catalog entry of any part, set aside or not, for inspection.
export function catalogPart(id: string): CatalogPart {
  const part = loadCatalog().get(id);
  if (!part) throw new PartRefused(`part ${id} is not in the catalog`);
  return part;
}

// The catalog entry of a part design may use.
export function getPart(id: string): CatalogPart {
  const part = catalogPart(id);
  if (usable(part)) return part;
  const { status, findings } = part.verification;
  const why = status === "derived" ? "its connectors are derived from LDraw hole primitives and not yet reviewed" : (findings ?? []).join("; ");
  throw new PartRefused(`part ${id} ${part.name} cannot be used in a design: catalog status ${status}, ${why}. CONTRIBUTING.md says how a part is reviewed`);
}
