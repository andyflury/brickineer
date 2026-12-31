// `catalog propose`: builds one part of the workspace's catalog alone with the data proposed for it, renders it with its connectors and sends it to the parts library for review.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderSheets } from "../render/render.ts";
import { translated } from "../viewer/names.ts";
import { buildSnapshot } from "./build.ts";
import { completeLibrary, ldrawIo } from "./complete.ts";
import type { LdrawIo } from "./complete.ts";
import { storedSources, storeOf } from "./geometry-file.ts";
import { catalogPart, catalogVersion } from "./load.ts";
import { downloadedSnapshot, proposePart } from "./library.ts";
import type { LibraryPart } from "./library.ts";
import type { LibraryClient } from "../library/client.ts";
import type { CatalogPart, PartData, Verification } from "./types.ts";

export interface CatalogProposal {
  client: LibraryClient; // with the write key
  id: string;
  note: string;
  by: "person" | "agent";
  data?: PartData; // default the part's data in the snapshot the catalog was built from
  render?: (part: CatalogPart) => Promise<Uint8Array>; // default the reviewer's sheet of render-part --connectors
  root: string; // where catalog snapshots are kept
  geometryRoot: string; // where their geometry files are
  ldraw?: LdrawIo; // default the network
}

export interface ProposalResult {
  verification: Verification; // the part built alone with the proposed data
  sent: unknown;
}

async function sheet(part: CatalogPart): Promise<Uint8Array> {
  const dir = mkdtempSync(join(tmpdir(), "brickineer-propose-"));
  try {
    const [png] = await renderSheets([part], { outDir: dir, cell: 320 });
    return readFileSync(png);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export async function proposeCatalogPart(p: CatalogProposal): Promise<ProposalResult> {
  const listed = catalogPart(p.id);
  const version = catalogVersion();
  const current = downloadedSnapshot(version, p.root)?.parts.find((x) => x.id === p.id);
  if (p.data === undefined && current === undefined) throw new Error(`${p.id} has no data in the downloaded catalog snapshot ${version}; pass --data with the part's data`);
  const entry: LibraryPart = {
    id: p.id, revision: 1, name: current?.name ?? listed.name, nameDe: current?.nameDe ?? translated(p.id, listed.name), by: p.by, data: p.data ?? current!.data,
  };
  const { sources, failed } = await completeLibrary(storedSources(version, p.geometryRoot), entry.data.mapping?.ldraw ?? [p.id], p.ldraw ?? ldrawIo(), storeOf(version, p.geometryRoot));
  if (failed !== null) throw new Error(`nothing was sent: the LDraw file ${failed.file} of ${p.id} was not fetched: ${failed.why}`);
  // Mapped on the completed library: the geometry file of the snapshot that takes the part will hold its files.
  const { catalog, errors } = buildSnapshot({ version, createdAt: "", licence: "", parts: [entry] }, { ...sources, known: sources.library });
  if (errors.length > 0) throw new Error(`${p.id} does not build with the proposed data:\n  ${errors.join("\n  ")}`);
  const [part] = catalog.parts;
  const render = await (p.render ?? sheet)(part);
  const sent = await proposePart({ client: p.client, id: p.id, name: entry.name, nameDe: entry.nameDe, by: p.by, note: p.note, data: entry.data, render });
  return { verification: part.verification, sent };
}
