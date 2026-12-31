// The models a test runs over that wants several kinds of them: the workspace's two, a crane with two strings and a wheel on a chain.
import { join } from "node:path";
import type { ModelModule } from "../../engine/src/checks/run.ts";
import { crane } from "./rigs/crane.ts";
import { wheel } from "./rigs/wheel.ts";
import { FIXTURE_WORKSPACE } from "./workspace.ts";

export async function smallModels(): Promise<[name: string, module: ModelModule][]> {
  const own = await Promise.all(["rolling-chassis", "tracked-vehicle"].map(async (name): Promise<[string, ModelModule]> => [name, (await import(join(FIXTURE_WORKSPACE.modelsDir, name, "model.ts"))) as ModelModule]));
  return [...own, ["crane", { default: () => crane() }], ["wheel", { default: wheel }]];
}
