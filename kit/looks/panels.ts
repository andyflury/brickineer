// Which parts are the panels of a body, and what the body card calls them.
import { CARD } from "../parts/card.ts";
import { categoryOf } from "../parts/category.ts";

export const panelName = (name: string): string | null => (categoryOf(name) === "panels" ? CARD.short(name).replace(/^Panel /, "") : null);
