// What official sets confirm of a part's connectors, and what is said of it.
import { isMatable } from "../dsl/compat.ts";
import { dot, length, subVec } from "../math.ts";
import { SNAPSHOT_CONNECTOR_TYPES } from "./connectors.ts";
import type { CatalogPart, Connector, ConnectorType, Seen, VerificationStatus } from "./types.ts";
import { DERIVED } from "./derive.ts";

const SAME_PLACE = 0.5; // LDU
const SAME_LENGTH = 0.5; // LDU
const SAME_LINE = 0.9998; // cosine of 1 degree

type Spot = Pick<Connector, "type" | "mid">;

export const samePlace = (a: Spot, b: Spot): boolean => a.type === b.type && length(subVec(a.mid, b.mid)) <= SAME_PLACE;

// Whether sets can confirm a connector: another part can be seated on it, and a snapshot may name its type.
export const seatable = (c: Connector): boolean => isMatable(c) && (SNAPSHOT_CONNECTOR_TYPES as readonly ConnectorType[]).includes(c.type);

// The status sets give a part that would have `status`. `connectors` are the part's, `told` those the sets were counted on: the seatable ones before the app's own patch. Fewer than two different confirming sets change nothing. Only an open derived connector keeps a part set aside: sets confirm a part that would be `derived` by its derived connectors, any other by all of them. Where the app now finds other connectors than the sets were counted on, the part is `unverified`.
export function seenStatus(status: VerificationStatus, seen: Seen | undefined, connectors: Connector[], told: Connector[]): VerificationStatus {
  if (seen === undefined || new Set(seen.by).size < 2) return status;
  const isOpen = (c: Connector): boolean => seen.open.some((o) => samePlace(o, c));
  if (status === "derived" ? connectors.some((c) => c.source.startsWith(DERIVED) && isOpen(c)) : status !== "unverified" || seen.open.length > 0) return status;
  return told.length > 0 && told.length === seen.joining && connectors.every((c) => seatable(c) || !isMatable(c)) ? "confirmed" : "unverified";
}

// Whether two parts have the same connectors that can mate, by type, place, line and length.
export function sameConnectors(a: Connector[], b: Connector[]): boolean {
  const [own, rest] = [a.filter(isMatable), b.filter(isMatable)];
  return own.length === rest.length && own.every((c) => {
    const i = rest.findIndex((o) => samePlace(c, o) && Math.abs(c.length - o.length) <= SAME_LENGTH && Math.abs(dot(c.axis, o.axis)) >= SAME_LINE);
    if (i >= 0) rest.splice(i, 1);
    return i >= 0;
  });
}

// How official sets use the part, in words, or null when none is known to.
export function seenWords({ verification: { status, seen } }: CatalogPart): string | null {
  if (!seen) return null;
  return status === "confirmed" ? `confirmed by official sets ${seen.by.join(", ")}, not by a person` : `seated in ${seen.sets} of ${seen.of} sets`;
}
