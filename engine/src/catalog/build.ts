// Generates a workspace's catalog/catalog.json from LDraw, the LDCad shadow library, its inventory, the library's catalog snapshot, and the kit's behaviour of parts and the figures in its knowledge/, cross-checked against BrickNet.
import { readFileSync } from "node:fs";
import { geometryComplete } from "./ldraw.ts";
import type { Library } from "./ldraw.ts";
import { SnapResolver } from "./snap.ts";
import { dedupe, direction, roundVec, SNAPSHOT_CONNECTOR_TYPES, toConnectors } from "./connectors.ts";
import type { Connector, ConnectorType } from "./connectors.ts";
import { Mapper } from "./mapping.ts";
import { candidates, completeLibrary, ldrawIo } from "./complete.ts";
import type { Completion, LdrawIo } from "./complete.ts";
import { GEOMETRY_ROOT, storedSources, storeOf, writeWhole } from "./geometry-file.ts";
import type { PartSources } from "./geometry-file.ts";
import { blockedBores, collectEvidence, forEachTriangle, samplePoints, unmatched } from "./geometry.ts";
import type { Evidence } from "./geometry.ts";
import { DERIVED, deriveHoles } from "./derive.ts";
import { seatable, seenStatus } from "./seen.ts";
import { BRICKNET_FILE, BRICKNET_SOURCE, compareWithBricknet, fetchBricknet, loadBricknet } from "./bricknet.ts";
import type { BricknetComparison } from "./bricknet.ts";
import { measureGear } from "./gears.ts";
import { mirrorPartners } from "./mirrors.ts";
import { CATALOG_ROOT, catalogSnapshot, ensureGeometry } from "./library.ts";
import type { CatalogSnapshot } from "./library.ts";
import { usable } from "./load.ts";
import type { Body, Catalog, CatalogConnector, CatalogPart, ConnectorPatch, Joint, PartData, PartLogic, Piece, Semantics, Slide, Verification, VerificationStatus } from "./types.ts";
import { parseRecords } from "../inventory/csv.ts";
import { rebuildInventory } from "../inventory/rebuild.ts";
import { kit } from "../kit.ts";
import type { Assertion } from "../kit.ts";
import { known, knownIfAny, sourceOf } from "../knowledge/load.ts";
import { round } from "../geometry/holes.ts";
import { addVec, IDENTITY, length, mulVec, scaleVec, subVec } from "../math.ts";
import type { Mat3 } from "../math.ts";
import { workspace } from "../paths.ts";
import type { WorkspacePaths } from "../paths.ts";
import { LIBRARY_SITE, loadSettings } from "../settings.ts";

type PartOverride = Omit<PartLogic & PartData, "connectors">;

const PREFIX: Record<ConnectorType, string> = {
  stud: "stud", "anti-stud": "antistud", pin: "end", "pin-hole": "hole", axle: "axle", "axle-hole": "axlehole", bar: "bar",
  "bar-hole": "barhole", clip: "clip", notch: "notch", finger: "finger", ball: "ball", socket: "socket", generic: "generic", "other-cyl": "cyl",
  towball: "towball", "towball-socket": "towsocket", "cv-ball": "cvball", "cv-cup": "cvcup", spindle: "spindle",
};

const compareVec = (a: readonly number[], b: readonly number[]): number => {
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
};

// Position order per type gives names that hold while the part's geometry holds.
export function nameConnectors(list: Connector[]): CatalogConnector[] {
  const sorted = [...list].sort((a, b) => a.type.localeCompare(b.type) || compareVec(a.mid, b.mid) || compareVec(a.axis, b.axis));
  const counts = new Map<ConnectorType, number>();
  return sorted.map((c) => {
    const i = counts.get(c.type) ?? 0;
    counts.set(c.type, i + 1);
    return { name: `${PREFIX[c.type]}${i}`, ...c };
  });
}

// The connectors after a patch from the library's data or from the kit, whose name `from` is in the error.
function patchConnectors(id: string, list: Connector[], patch: ConnectorPatch | undefined, from: string): Connector[] {
  if (!patch) return list;
  let out = list;
  for (const r of patch.remove ?? []) {
    const left = out.filter((c) => !(c.type === r.type && Math.hypot(c.mid[0] - r.near[0], c.mid[1] - r.near[1], c.mid[2] - r.near[2]) < 1));
    if (left.length === out.length) throw new Error(`${id}: ${from} removes no connector of type ${r.type} near ${r.near.join(" ")}`);
    out = left;
  }
  return [...out, ...(patch.add ?? []).map((c) => ({ ...c, source: "override" }))];
}

function skipsTriangles(lib: Library, ref: string, sub: string): boolean {
  let all = 0;
  let kept = 0;
  forEachTriangle(lib, ref, () => (all += 1));
  forEachTriangle(lib, ref, () => (kept += 1), [sub]);
  return kept < all;
}

// The type 1 lines of an LDraw file as pieces, or an error when the file draws lines or faces of its own.
function piecesIn(lib: Library, file: string): Piece[] | string {
  const lines = lib.lines(`${file}.dat`);
  if (!lines) return `${file}.dat is not in the LDraw library`;
  const pieces: Piece[] = [];
  for (const line of lines) {
    const t = line.trim().split(/\s+/);
    if (["2", "3", "4", "5"].includes(t[0])) return `${file}.dat draws lines or faces of its own, so it does not split into pieces`;
    if (t[0] !== "1" || t.length < 15) continue;
    const n = t.slice(1, 14).map(Number);
    pieces.push({ file: t.slice(14).join(" ").replace(/\.dat$/i, ""), colour: n[0], rotation: n.slice(4, 13) as Mat3, position: [n[1], n[2], n[3]] });
  }
  return pieces;
}

const samePlace = (a: Piece, b: Piece): boolean => a.file === b.file && a.rotation.every((v, i) => v === b.rotation[i]) && a.position.every((v, i) => v === b.position[i]);

// Body 1's slide between the joint's two pose files: the pieces both poses place alike stay, the rest move by one translation, retracted to extended.
function slideOf(lib: Library, file: string, joint: Joint, moving: Piece[]): Slide | string {
  if (!joint.poses) return "a slide joint names no poses";
  const [low, high] = joint.poses.map((f) => piecesIn(lib, f));
  if (typeof low === "string") return low;
  if (typeof high === "string") return high;
  const rest = [...high];
  const movedLow = low.filter((p) => {
    const i = rest.findIndex((q) => samePlace(p, q));
    if (i < 0) return true;
    rest.splice(i, 1);
    return false;
  });
  if (movedLow.length === 0 || movedLow.length !== rest.length) return `${joint.poses.join(" and ")} do not move the same pieces`;
  const d = subVec(rest[0].position, movedLow[0].position);
  const shifted = movedLow.every((p, i) => p.file === rest[i].file && p.rotation.every((v, k) => v === rest[i].rotation[k]) && length(subVec(subVec(rest[i].position, p.position), d)) < 1e-6);
  if (!shifted || length(d) < 1e-6) return `the pieces ${joint.poses.join(" and ")} move are not moved by one translation`;
  const at = file === joint.poses[0] ? 0 : length(d);
  const pose = at === 0 ? movedLow : rest;
  if (pose.length !== moving.length || !pose.every((p, i) => samePlace(p, moving[i]))) return `the pieces ${joint.poses.join(" and ")} move are not the pieces of body 1`;
  return { axis: direction(scaleVec(d, 1 / length(d))), travel: round(length(d)), at: round(at) };
}

// A part's connectors, bodies and slide from its LDraw pieces: each piece's connectors in part coordinates, deduped per mapped file, and each piece in the body whose named connector it yields, else in body 0; one that yields none, or only connectors of a group, is inner. `holesOf` derives the holes that a list of connectors leaves out, each with its piece as `body`; one without a piece is left out.
function splitBodies(lib: Library, resolver: SnapResolver, id: string, mapping: string[], joint: Joint, holesOf: (connectors: Connector[]) => Connector[]): { connectors: Connector[]; bodies: Body[]; slide: Slide | null } | { errors: string[] } {
  const fail = (why: string) => ({ errors: [`${id}: ${why}`] });
  if (joint.poses && !joint.poses.includes(mapping[0])) return fail(`the mapped file ${mapping[0]} is neither of the poses ${joint.poses.join(" and ")}`);
  const names = joint.bodies ?? [];
  let pieces: Piece[];
  if (mapping.length === 1) {
    const read = piecesIn(lib, mapping[0]);
    if (typeof read === "string") return fail(read);
    pieces = read;
  } else pieces = mapping.map((file) => ({ file, colour: 16, rotation: IDENTITY, position: [0, 0, 0] }));
  const tagged = (piece: Piece, index: number): Connector[] => resolver.resolve(`${piece.file}.dat`).flatMap(toConnectors).map((c) => ({
    ...c,
    base: roundVec(addVec(mulVec(piece.rotation, c.base), piece.position)),
    mid: roundVec(addVec(mulVec(piece.rotation, c.mid), piece.position)),
    axis: direction(mulVec(piece.rotation, c.axis)),
    ref: direction(mulVec(piece.rotation, c.ref)),
    body: index,
  }));
  const yielded = pieces.map(tagged);
  const perFile = mapping.length === 1 ? [yielded.flat()] : yielded;
  const own = perFile.flatMap(dedupe);
  const holes = holesOf(own).filter((c) => c.body !== undefined);
  const named = nameConnectors([...own, ...holes]);
  const bodyOf = pieces.map(() => 0);
  const claimed = new Set<number>();
  for (const [k, name] of names.entries()) {
    const piece = named.find((x) => x.name === name)?.body;
    if (piece === undefined) return fail(`no connector is named ${name}, which joint.bodies names`);
    if (claimed.has(piece)) return fail(`piece ${pieces[piece].file} yields two of the connectors ${names.join(", ")}`);
    claimed.add(piece);
    bodyOf[piece] = k;
  }
  const marked = pieces.map((p, i): Piece => ([...yielded[i], ...holes.filter((c) => c.body === i)].every((c) => c.group) ? { ...p, inner: true } : p));
  const bodies: Body[] = names.map((_, k) => ({ pieces: marked.filter((_, i) => bodyOf[i] === k) }));
  const connectors = named.map(({ name: _, ...c }) => ({ ...c, body: bodyOf[c.body!] }));
  if (joint.kind === "spring") {
    if (bodies.length !== 2 || joint.travel === undefined) return fail("a spring joint with bodies names two of them and its travel");
    const [from, to] = names.map((name) => named.find((x) => x.name === name)!.mid);
    const way = subVec(to, from);
    return { connectors, bodies, slide: { axis: direction(scaleVec(way, 1 / length(way))), travel: joint.travel, at: joint.travel } };
  }
  if (joint.kind !== "slide") return joint.poses ? fail("only a slide joint names poses") : { connectors, bodies, slide: null };
  if (bodies.length !== 2) return fail("a slide joint names two bodies");
  const slide = slideOf(lib, mapping[0], joint, bodies[1].pieces);
  return typeof slide === "string" ? fail(slide) : { connectors, bodies, slide };
}

export interface Row {
  id: string;
  name: string;
  source: "inventory" | "shared";
}

// The parts of a workspace's inventory.
export function inventoryRows(ws: WorkspacePaths = workspace()): Row[] {
  return parseRecords(readFileSync(ws.inventoryByPartCsv, "utf8")).map((r) => ({ id: r.part_id, name: r.name, source: "inventory" as const }));
}

const SEMANTIC_KEYS = ["sprocket", "joint", "tread", "clutch", "differential", "motor", "actuator", "ring", "catch", "bendLimit", "mass", "equivalentTo"] as const;

// What the catalog says of a part's behaviour, the figures of a motor, an actuator and a bend limit from the facts about the part, each by its lower end. An actuator has them only with its slide, which a part that is set aside may lack.
export function semantics(id: string, override: PartOverride, slide: Slide | null): Semantics {
  const low = (fact: string): number => known(fact)!.low;
  const { motor, actuator } = override;
  const travel = knownIfAny(`motor-${id}-travel`);
  const bend = knownIfAny(`bend-limit-${id}`);
  const turns = actuator && slide ? known(`actuator-${id}-turns`)! : null;
  const all: Semantics = {
    ...override,
    motor: motor && {
      noLoadRpm: low(`motor-${id}-no-load-speed`), noLoadCurrentA: low(`motor-${id}-no-load-current`), stallTorqueNcm: low(`motor-${id}-stall-torque`), stallCurrentA: low(`motor-${id}-stall-current`),
      output: motor.output, ...(travel ? { travelDegrees: travel.low } : {}), speedSource: sourceOf(`motor-${id}-no-load-speed`, "low"),
    },
    actuator: actuator && slide && turns ? {
      input: actuator.input, advanceLdu: slide.travel / turns.low, ...(turns.bases.every((b) => b === "formula") ? { derived: { slowest: slide.travel / turns.high } } : {}),
      source: sourceOf(`actuator-${id}-turns`, "low"),
    } : undefined,
    bendLimit: bend ? { degrees: bend.low, source: sourceOf(`bend-limit-${id}`, "low") } : undefined,
  };
  return Object.fromEntries(SEMANTIC_KEYS.flatMap((key) => (all[key] === undefined ? [] : [[key, all[key]]])));
}

// The hole, axle and stud primitives of an LDraw part that no connector covers, each with the issue that names it.
const unmatchedIn = (lib: Library, part: string, connectors: Connector[]): { issue: string; evidence: Evidence }[] =>
  unmatched(collectEvidence(lib, `${part}.dat`), connectors)
    .filter((e) => e.kind !== "axle-hole" || !kit().parts.exempt.has(part))
    .map((evidence) => ({ issue: `no connector at primitive ${part}:${evidence.kind}@${evidence.point.map((v) => Math.round(v * 10) / 10).join(" ")}`, evidence }));

// The primitive, bore and known-geometry checks of one connector set.
function verifyPart(lib: Library, row: Row, ldraw: string[], connectors: Connector[]): { issues: string[]; assertion: Assertion | null } {
  const found: string[] = [];
  for (const part of ldraw) {
    found.push(...unmatchedIn(lib, part, connectors).map((m) => m.issue));
    for (const b of blockedBores(samplePoints(lib, `${part}.dat`), connectors)) found.push(`mesh inside bore ${part}:${b}`);
  }
  const assertion = kit().parts.assert(row.id, row.name, connectors);
  found.push(...(assertion?.failures ?? []));
  return { issues: [...new Set(found)], assertion };
}

function status(hasRule: boolean, review: PartOverride["review"], bricknet: BricknetComparison, issues: string[]): VerificationStatus {
  if (issues.length > 0) return "partial";
  if (hasRule) return "complete";
  return review || bricknet.result === "agree" ? "reviewed" : "unverified";
}

export interface BuildResult {
  catalog: Catalog;
  errors: string[];
  warnings: string[]; // LDraw files that could not be fetched, and complete parts that BrickNet disagrees with: one of the two sources is wrong
  seatable: Map<string, Connector[]>; // by part, the connectors official sets can confirm, before the app's own patch
}

// Both poses of the slide joints among these parts.
export const posesOf = (ids: string[]): string[] => ids.flatMap((id) => kit().parts.behaviour[id]?.joint?.poses ?? []);

// The LDraw files a catalog needs, as completeLibrary takes them: those each part of the snapshot maps to, both poses of every slide joint in the catalog, and the numbers of the inventory's other parts.
export function wantedParts(owned: Row[], library: CatalogSnapshot, sources: PartSources): string[] {
  const mapper = new Mapper(sources.known, sources.keywords);
  const shared = new Set(library.parts.map((p) => p.id));
  const others = owned.map((row) => row.id).filter((id) => !shared.has(id));
  return [...library.parts.flatMap(({ id, name, data }) => mapper.map(id, name, data.mapping).ldraw), ...posesOf([...shared, ...others]), ...others];
}

// The catalog of the parts `owned` and every part of the library's snapshot, each with its library data, its behaviour from the kit and its figures from the knowledge base. A part of the snapshot is mapped on `sources.known` alone, any other on the whole of `sources.library`. `absent` and `failed` are what completeLibrary did not get: a part that lacks a file because the fetching failed is set aside with the file and the reason.
export function buildCatalog(owned: Row[], library: CatalogSnapshot, sources: PartSources, { absent, failed }: Pick<Completion, "absent" | "failed"> = { absent: [], failed: null }): BuildResult {
  const official = sources.library;
  const resolver = new SnapResolver(official, sources.shadow);
  const mapShared = new Mapper(sources.known, sources.keywords);
  const mapOther = new Mapper(official, sources.keywords);
  const bricknet = loadBricknet();
  const errors: string[] = [];
  const warnings: string[] = [];
  const retry = "run brickineer catalog build again when this computer is online";
  const unfetched: string[] = []; // parts
  const told = new Map<string, Connector[]>();

  // The first file a part lacks that LDraw was not asked for or did not send, or null. `names` are the files its number may stand for, tried in order until one is there.
  const notFetched = (names: string[], files: string[]): string | null => {
    if (failed === null) return null;
    const open = names.find((ref) => official.has(ref) || !absent.includes(ref));
    if (open !== undefined && !official.has(open)) return open;
    for (const file of files) {
      const missing = geometryComplete(official, `${file}.dat`).missing.find((ref) => !absent.includes(ref));
      if (missing !== undefined) return missing;
    }
    return null;
  };

  const entries = new Map(library.parts.map((p) => [p.id, p]));
  const rows = owned.map((row): Row => ({ ...row, name: entries.get(row.id)?.name ?? row.name })); // a library part has its library name, whatever the inventory calls it
  const listed = new Set(rows.map((r) => r.id));
  for (const { id, name } of library.parts) if (!listed.has(id)) rows.push({ id, name, source: "shared" });

  const parts = rows.map((row): CatalogPart => {
    const entry = entries.get(row.id);
    const own = kit().parts.behaviour[row.id] ?? {};
    const override: PartOverride = { ...own, ...entry?.data };
    const patches: [from: string, patch: ConnectorPatch | undefined][] = [["the library data", entry?.data.connectors], ["kit/parts/behaviour.ts", own.connectors]];
    const seen = entry?.data.seen;
    for (const { type } of own.connectors?.add ?? []) if ((SNAPSHOT_CONNECTOR_TYPES as readonly string[]).includes(type)) errors.push(`${row.id}: kit/parts/behaviour.ts adds a connector of type ${type}, which belongs in the library data`);
    const mapping = (entry ? mapShared : mapOther).map(row.id, row.name, override.mapping);
    const titles = mapping.ldraw.map((l) => official.read(`${l}.dat`)?.title ?? "");
    const head = {
      id: row.id,
      name: row.name,
      ...(entry?.nameDe ? { nameDe: entry.nameDe } : {}),
      source: row.source,
      ldraw: mapping.ldraw,
      ldrawTitle: titles.join(" + "),
      mapping: { method: mapping.method, note: mapping.note },
    };
    const poses = override.joint?.poses ?? [];
    const lacks = notFetched(entry ? [] : candidates(row.id, sources), [...mapping.ldraw, ...(override.actuator ? poses : [])]);
    if (lacks !== null) {
      unfetched.push(row.id);
      const finding = `its LDraw file ${lacks} was not fetched: ${failed!.why}; ${retry}`;
      return { ...head, ...semantics(row.id, override, null), connectors: [], verification: { status: "unusable", rule: null, review: override.review ?? null, bricknet: { result: "absent", discrepancies: [] }, discrepancies: [], findings: [finding] } };
    }
    // A part that no input drives stands rigid while a drawing of its slide is missing.
    const undrawn = override.actuator ? undefined : poses.flatMap((file) => geometryComplete(official, `${file}.dat`).missing)[0];
    const joint = undrawn === undefined ? override.joint : undefined;
    if (undrawn !== undefined) warnings.push(`${row.id} stands without its stroke: its LDraw file ${undrawn} ${absent.includes(undrawn) ? "is not in LDraw" : `was not fetched${failed ? `: ${failed.why}` : ""}; ${retry}`}`);
    const unusable: string[] = [];
    const findings: string[] = [];
    if (mapping.ldraw.length === 0) unusable.push("no LDraw mapping");

    for (const part of mapping.ldraw) {
      const geometry = geometryComplete(official, `${part}.dat`);
      if (!geometry.ok) findings.push(`incomplete geometry, missing ${geometry.missing.slice(0, 3).join(" ")}`);
    }
    let connectors: Connector[] = [];
    let shared: Connector[] = []; // before the app's own patch
    let split: { bodies: Body[]; slide: Slide | null } | null = null;
    const accepted = override.discrepancies ?? [];
    const holesOf = (list: Connector[]): Connector[] => deriveHoles(official, mapping.ldraw.flatMap((part, i) =>
      unmatchedIn(official, part, list).filter((m) => !accepted.includes(m.issue)).map(({ evidence }) => (mapping.ldraw.length > 1 ? { ...evidence, piece: i } : evidence))));
    if (joint?.bodies && mapping.ldraw.length > 0) {
      const result = splitBodies(official, resolver, row.id, mapping.ldraw, joint, holesOf);
      if ("errors" in result) (entry ? errors : unusable).push(...result.errors); // the library data that a part outside the snapshot lacks may be what its joint needs
      else {
        connectors = shared = result.connectors;
        split = result;
      }
      for (const [from, patch] of patches) if (patch) errors.push(`${row.id}: ${from} patches the connectors of a part with bodies`);
    } else {
      for (const part of mapping.ldraw) connectors.push(...dedupe(resolver.resolve(`${part}.dat`).flatMap(toConnectors)));
      for (const [from, patch] of patches) {
        shared = connectors;
        connectors = patchConnectors(row.id, connectors, patch, from);
      }
    }
    if (connectors.filter((c) => c.type !== "other-cyl").length === 0 && !Object.hasOwn(kit().parts.flexible, row.id) && override.review?.outcome !== "flagged") unusable.push("no usable connectors");
    for (const sub of override.flexible ?? []) if (!mapping.ldraw.some((part) => skipsTriangles(official, `${part}.dat`, sub))) errors.push(`${row.id}: flexible subfile ${sub} adds no triangles to the mesh`);

    if (!split && unusable.length === 0) {
      const added = holesOf(connectors).map(({ body: _, ...c }): Connector => c);
      connectors = [...connectors, ...added];
      shared = [...shared, ...added];
    }
    const derived = connectors.some((c) => c.source.startsWith(DERIVED));
    const verified = unusable.length > 0 ? null : verifyPart(official, row, mapping.ldraw, connectors);
    const issues = verified?.issues ?? [];
    for (const issue of issues) if (!accepted.includes(issue)) findings.push(issue);
    if (verified) for (const issue of accepted) if (!issues.includes(issue)) findings.push(`recorded discrepancy no longer occurs: ${issue}`);
    const assertion = verified?.assertion ?? null;
    const gear = override.gear ?? kit().parts.gear(titles[0] ?? "");
    const friction = connectors.some((c) => c.type === "pin") ? kit().parts.friction(titles[0] ?? "", row.name) : null;
    const named = nameConnectors(connectors);
    const cross = compareWithBricknet(bricknet, mapping.ldraw, named);
    const setAside = unusable.length > 0 ? "unusable" : findings.length > 0 ? "failed" : derived && !override.review && issues.length === 0 ? "derived" : null;
    const countable = shared.filter(seatable);
    told.set(row.id, countable);
    const verification: Verification = {
      status: seenStatus(setAside ?? status(assertion !== null && !assertion.weak, override.review, cross, issues), seen, connectors, countable),
      rule: assertion?.rule ?? null,
      review: override.review ?? null,
      ...(seen ? { seen: { sets: seen.sets, of: seen.of, by: seen.by, ...(seen.colours && { colours: seen.colours }) } } : {}),
      bricknet: cross,
      discrepancies: issues,
      ...(unusable.length + findings.length > 0 ? { findings: [...unusable, ...findings] } : {}),
    };
    if (verification.status === "complete" && cross.result === "disagree") warnings.push(`${row.id}: complete but BrickNet disagrees: ${cross.discrepancies.join("; ")}`);
    return {
      ...head,
      ...(friction ? { pinFriction: friction } : {}),
      ...(override.flexible ? { flexible: override.flexible } : {}),
      ...(gear ? { gear: { ...gear, ...measureGear(official, mapping.ldraw, gear, named, kit().parts.teeth, override.flexible) } } : {}),
      ...semantics(row.id, { ...override, joint }, split?.slide ?? null),
      ...(entry?.data.colours ? { colours: entry.data.colours } : {}),
      connectors: named,
      ...(split ? { bodies: split.bodies, ...(split.slide ? { slide: split.slide } : {}) } : {}),
      verification,
      ...(override.unverified ? { unverified: override.unverified } : {}),
    };
  });
  // A library part's mirror image is a library part, by the geometry file alone, so no other part changes its entry.
  const partners = new Map([...mirrorPartners(parts.filter((p) => entries.has(p.id)), sources.known), ...mirrorPartners(parts.filter((p) => !entries.has(p.id)), official)]);
  if (failed !== null) warnings.unshift(`the LDraw file ${failed.file} was not fetched: ${failed.why}; parts set aside: ${unfetched.join(", ") || "none"}; ${retry}`);

  const catalog: Catalog = {
    sources: {
      ldraw: `LDraw official library, release ${sources.ldrawRelease}`,
      shadow: `LDCad shadow library, RolandMelkert/LDCadShadowLibrary@${sources.shadowCommit.slice(0, 7)}`,
      bricknet: `BrickNet connector labels via BrickLayer, ${BRICKNET_SOURCE.repo}@${BRICKNET_SOURCE.commit} ${BRICKNET_SOURCE.path} (MIT)`,
      library: `Brickineer parts library, catalog snapshot ${library.version} (${library.licence})`,
      licence: "Derived from CC BY 4.0 (LDraw) and CC BY-SA 4.0 (LDCad) data; attribution and share-alike apply if distributed",
    },
    snapshot: { version: library.version, createdAt: library.createdAt },
    parts: parts.map((p) => (partners.has(p.id) ? { ...p, mirrorOf: partners.get(p.id) } : p)),
  };
  return { catalog, errors, warnings, seatable: told };
}

// The catalog of a snapshot's parts alone, without an inventory.
export const buildSnapshot = (library: CatalogSnapshot, sources: PartSources): BuildResult => buildCatalog([], library, sources);

// How many parts have each verification status, and why each part that design refuses is set aside.
export function verificationSummary(catalog: Catalog): { verification: Record<string, number>; setAside: Record<string, string> } {
  const verification: Record<string, number> = {};
  for (const p of catalog.parts) verification[p.verification.status] = (verification[p.verification.status] ?? 0) + 1;
  const setAside = Object.fromEntries(catalog.parts.filter((p) => !usable(p)).map((p) => [p.id, `${p.verification.status}: ${p.verification.findings?.join("; ") ?? `${p.connectors.filter((c) => c.source.startsWith(DERIVED)).length} connectors derived from LDraw hole primitives`}`]));
  return { verification, setAside };
}

export const serialiseCatalog = (catalog: Catalog): string => `${JSON.stringify(catalog, null, 1)}\n`;

export interface CatalogIo extends LdrawIo {
  catalogRoot: string; // where catalog snapshots are kept
  geometryRoot: string; // where their geometry files are
}

// The network and the app's data folder.
const appIo = (): CatalogIo => ({ ...ldrawIo(), catalogRoot: CATALOG_ROOT, geometryRoot: GEOMETRY_ROOT });

// Regenerates the inventory's generated files from inventory.csv, before the build, which reads one of them, and after it; downloads BrickNet data when absent, the snapshot the settings choose unless one is given (the pinned catalogSnapshot, or else the latest), its geometry file and the LDraw files that file lacks, then writes the catalog, or throws listing every error and leaves the file untouched. The warnings start with the stand-in snapshot when the library was out of reach.
export async function writeCatalog(ws: WorkspacePaths = workspace(), given?: CatalogSnapshot, io: CatalogIo = appIo()): Promise<{ catalog: Catalog; warnings: string[] }> {
  rebuildInventory(ws.inventoryDir);
  await fetchBricknet(BRICKNET_FILE, io.fetch, io.sleep);
  const settings = loadSettings(ws.dir);
  const client = { site: settings.librarySite ?? LIBRARY_SITE, fetch: io.fetch, sleep: io.sleep };
  const pin = settings.catalogSnapshot === undefined ? undefined : Number(settings.catalogSnapshot);
  if (given !== undefined) await ensureGeometry(client, given.version, io.geometryRoot);
  const { snapshot, warning } = given === undefined ? await catalogSnapshot({ client, pin, root: io.catalogRoot, geometryRoot: io.geometryRoot }) : { snapshot: given, warning: null };
  const stored = storedSources(snapshot.version, io.geometryRoot);
  const owned = inventoryRows(ws);
  const completed = await completeLibrary(stored, wantedParts(owned, snapshot, stored), io, storeOf(snapshot.version, io.geometryRoot));
  const { catalog, errors, warnings } = buildCatalog(owned, snapshot, completed.sources, completed);
  if (warning !== null) warnings.unshift(warning);
  if (errors.length > 0) throw new Error(`catalog build failed:\n  ${errors.join("\n  ")}`);
  writeWhole(ws.catalogJson, serialiseCatalog(catalog));
  rebuildInventory(ws.inventoryDir); // by the names in the new catalog
  return { catalog, warnings };
}
