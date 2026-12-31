// `catalog propose`: builds one part of the workspace's catalog alone with the data proposed for it, renders it with its connectors and, asked to, sends it to the parts library for review.
import { readFileSync } from "node:fs";
import { renderSheets } from "../render/render.ts";
import { translated } from "../viewer/names.ts";
import { buildSnapshot } from "./build.ts";
import { completeLibrary, ldrawIo } from "./complete.ts";
import type { LdrawIo } from "./complete.ts";
import { storedSources, storeOf } from "./geometry-file.ts";
import { catalogPart, catalogVersion } from "./load.ts";
import { downloadedSnapshot, proposePart } from "./library.ts";
import type { LibraryPart, PartProposal } from "./library.ts";
import type { LibraryClient } from "../library/client.ts";
import type { CatalogPart, PartData, Verification } from "./types.ts";

export interface CatalogProposal {
  client: LibraryClient; // with the write key, which only sending needs
  id: string;
  note: string;
  by: "person" | "agent";
  data?: PartData; // default the part's data in the snapshot the catalog was built from
  send: boolean; // false: nothing leaves this computer
  outDir: string; // the render is written here
  render?: (part: CatalogPart, outDir: string) => Promise<string>; // the picture's path; default the reviewer's sheet of render-part --connectors
  root: string; // where catalog snapshots are kept
  geometryRoot: string; // where their geometry files are
  ldraw?: LdrawIo; // default the network
}

export interface ProposalResult {
  site: string;
  proposal: Pick<PartProposal, "id" | "name" | "nameDe" | "by" | "note" | "data">;
  render: string; // the picture's path
  verification: Verification; // the part built alone with the proposed data
  sent: unknown; // the library's answer; null: nothing was sent
}

const sheet = async (part: CatalogPart, outDir: string): Promise<string> => (await renderSheets([part], { outDir, cell: 320 }))[0];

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
  const render = await (p.render ?? sheet)(part, p.outDir);
  const proposal = { id: p.id, name: entry.name, nameDe: entry.nameDe, by: p.by, note: p.note, data: entry.data };
  const sent = p.send ? await proposePart({ client: p.client, ...proposal, render: readFileSync(render) }) : null;
  return { site: p.client.site, proposal, render, verification: part.verification, sent };
}
