// Part names for the child: German names from the catalog's library data or else the kit's rules on the English catalog name, English names by the kit's rules or else the catalog name itself.
import type { Language } from "../settings.ts";
import { loadCatalog } from "../catalog/load.ts";
import { kit } from "../kit.ts";

// The German name of a part by its id and English catalog name, or null.
export const translated = (id: string, name: string): string | null => loadCatalog().get(id)?.nameDe ?? kit().parts.named(name, "de");

// The name of a part bent between others, with the length of one that is cut to it.
export function bentName({ part, cm }: { part: string; cm: number | null }, language: Language): string {
  const name = kit().parts.flexible[part].name?.[language] ?? partName(part, loadCatalog().get(part)!.name, language);
  return cm === null ? name : `${name}, ${cm} cm`;
}

export const partName = (id: string, name: string, language: Language): string => (language === "de" ? translated(id, name) : kit().parts.named(name, "en")) ?? name;
