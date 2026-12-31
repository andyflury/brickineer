// By which name a part of an inventory is told.
import { existsSync, readFileSync } from "node:fs";
import type { Catalog } from "../catalog/types.ts";

// The name that says what a part is, such as its category: the one in the catalog file, which is the library's for every part the library has, and the inventory's own for a part the file lacks. A file that is absent or cannot be read names none, so that no inventory command and no catalog build stops at it.
export function toldBy(catalogJson: string): (id: string, name: string) => string {
  const names = new Map<string, string>();
  try {
    if (existsSync(catalogJson)) for (const p of (JSON.parse(readFileSync(catalogJson, "utf8")) as Pick<Catalog, "parts">).parts) names.set(p.id, p.name);
  } catch {
    names.clear();
  }
  return (id, name) => names.get(id) ?? name;
}
